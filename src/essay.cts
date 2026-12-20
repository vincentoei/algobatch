import { errors } from "playwright-core"
import type { Locator, Page } from "playwright-core"
import type { Checkpoint, Creation, Progress } from "./editor.cjs"
import type { CreationResult } from "./preload.cjs"
import { readPrompt, writePrompt } from "./questions.cjs"

export const essayType = /^(Essay|Esai dan Papan Tulis)$/i
const positions = /^(Positions|Posisi)$/i
const save = /^(Save|Simpan)$/i
const text = ["Name", "Minutes", "Description", "Instructions"]
const selects = ["Language", "Difficulty", "Category", "AI Scoring"]
const formats = ["Paragraph", "File Upload", "Whiteboard"]

export async function runEssay(page: Page, { settings, questions }: Creation, jobs: string[], url: string,
  guard: () => Promise<void>, dispatch: (button: Locator, stage: "picker" | "saving") => Promise<void>,
  checkpoint: Checkpoint, progress?: Progress): Promise<CreationResult> {
  const form = page.getByRole("form", { name: essayType })
  const field = (key: string) => form.getByLabel(key, { exact: true }).filter({ visible: true })
  const frame = form.locator('iframe[title*="Rich Text Area" i]:visible').contentFrame().locator("body")
  const picked = form.getByRole("status", { name: positions })
  const confirmation = page.getByRole("status").filter({ hasText: /^(Module saved|Module saved successfully|Modul berhasil disimpan|Berhasil menyimpan modul)[.!]?$/i })
  const expected: Record<string, string> = { ...settings, Minutes: String(Number(settings.Minutes)), "AI Scoring": "None" }
  const prompt = questions[0].Question
  let evidence = "moduleId"

  async function checked(key: string) {
    return field(key).evaluate(node => {
      if (!(node instanceof HTMLInputElement) || node.type !== "checkbox" || node.indeterminate) throw Error()
      return node.checked
    })
  }

  async function compare(): Promise<CreationResult | undefined> {
    await guard()
    function difference(expected: string, observed: string): CreationResult {
      return { state: "difference", url, field: evidence, expected, observed }
    }
    for (const key of [...text, ...selects]) {
      evidence = key
      const value = selects.includes(key) ? await field(key).evaluate(node => {
        if (!(node instanceof HTMLSelectElement) || node.selectedOptions.length !== 1) throw Error()
        return node.selectedOptions[0].label
      }) : await field(key).inputValue()
      const target = selects.includes(key) ? expected[key].trim() : expected[key]
      if (value !== target) return difference(target, value)
    }
    evidence = "Positions"
    const actual = await picked.innerText()
    if (actual.split(/[,|]/).map(job => job.trim()).sort().join("|") !== [...jobs].sort().join("|")) {
      return difference(jobs.join(", "), actual)
    }
    evidence = "Format"
    const enabled = []
    for (const key of formats) if (await checked(key)) enabled.push(key)
    if (enabled.join(", ") !== "Paragraph") return difference("Paragraph", enabled.join(", "))
    evidence = "Question"
    const observed = await readPrompt(frame)
    if (observed !== prompt) return difference(prompt, observed)
    await guard()
  }

  async function recordState() {
    evidence = "confirmation"
    const state = form.getByRole("status", { name: /^(Module status|Status modul)$/i })
    if (!await state.isVisible()) throw Error()
    const label = (await state.innerText()).trim()
    if (/^(Saved|Tersimpan)$/i.test(label)) return "saved"
    if (/^(Unfinished|Belum selesai)$/i.test(label)) return "unfinished"
    throw Error()
  }

  async function write() {
    await frame.waitFor()
    await guard()
    if (await recordState() !== "unfinished") throw Error()
    for (const key of [...text, ...selects]) {
      evidence = key
      const value = await field(key).inputValue()
      if (value && !(key === "Name" && value === "Untitled Module")) throw Error()
    }
    evidence = "Positions"
    if (await picked.innerText()) throw Error()
    evidence = "Format"
    for (const key of formats) if (await checked(key)) throw Error()
    evidence = "Question"
    if (await readPrompt(frame)) throw Error()
    await guard()
    progress?.("writing", 1)
    for (const key of text) {
      evidence = key
      await field(key).fill(expected[key])
    }
    for (const key of selects) {
      evidence = key
      await field(key).selectOption({ label: expected[key].trim() })
    }
    evidence = "Positions"
    await form.getByRole("button", { name: positions }).click()
    const dialog = page.getByRole("dialog", { name: positions })
    for (const job of jobs) await dialog.getByRole("checkbox", { name: job, exact: true }).check()
    await dispatch(dialog.getByRole("button", { name: save }), "picker")
    await dialog.waitFor({ state: "hidden" })
    await guard()
    evidence = "Format"
    await field("Paragraph").check()
    evidence = "Question"
    await writePrompt(frame, prompt, "", guard)
    const mismatch = await compare()
    if (mismatch) return mismatch
    evidence = "confirmation"
    if (await confirmation.count()) throw Error()
    await dispatch(form.getByRole("button", { name: save }), "saving")
  }

  try {
    // Only this allocation can be restored, and only once within the same Run.
    for (let attempt = 0; ; attempt++) {
      const failure = await write()
      if (failure) return failure
      let confirmed = false
      try {
        await confirmation.waitFor()
        confirmed = true
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error
      }
      await guard()
      await page.goto(url, { waitUntil: "domcontentloaded" })
      await frame.waitFor()
      await guard()
      if (await recordState() === "saved") break
      if (confirmed || attempt) throw Error()
    }
    progress?.("checking", 1)
    const persisted = await compare()
    if (persisted) return persisted
    checkpoint("verified", url)
    progress?.("verified", 1)
    return { state: "verified", url }
  } catch {
    return { state: "missing", field: evidence, url }
  }
}
