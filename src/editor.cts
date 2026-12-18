import type { Page } from "playwright-core"
import type { CreationResult } from "./preload.cjs"
import type { singleCreation } from "./preview.js"

export type Creation = NonNullable<ReturnType<typeof singleCreation>>
export type Checkpoint = (stage: "created" | "picker" | "saving" | "verified", url: string) => void

export function editorId(href: string) {
  const url = new URL(href)
  if (url.origin !== "https://team2.algobash.com" || url.username || url.password || url.hash ||
    !/^\/modules\/edit(?:\/weighted)?\/?$/.test(url.pathname) ||
    url.searchParams.getAll("moduleId").length !== 1 ||
    [...url.searchParams.keys()].some(key => !["moduleId", "questionId"].includes(key))) return
  const id = url.searchParams.get("moduleId")!
  if (/^[\w-]+$/.test(id)) return id
}

const type = /^(Multiple Choice|Pilihan Ganda)$/i
const positions = /^(Positions|Posisi)$/i
const save = /^(save|simpan)$/i
const textFields = ["Name", "Minutes", "Description", "Instructions"]
const selects = ["Language", "Difficulty", "Category", "Randomize Questions", "Randomize Options", "Scoring"]

export function approvedFields({ settings, question }: Creation) {
  const options = [..."ABCDEFGH"].map(letter => question[letter]).filter(value => value.trim())
  const answer = question.Answer.trim().toUpperCase()
  if (!question.Question.trim() || options.length < 2 || options.some((value, i) => value !== question["ABCDEFGH"[i]]) ||
    !/^[A-H]$/.test(answer) || answer.charCodeAt(0) - 65 >= options.length) throw Error()
  return { options, answer, jobs: settings.Positions.split("|").map(job => job.trim()) }
}

export async function createModule(page: Page, creation: Creation, existing: Set<string>,
  verify: () => Promise<void>, checkpoint: Checkpoint): Promise<CreationResult> {
  const { settings, question } = creation
  const { options, answer, jobs } = approvedFields(creation)
  const expected: Record<string, string> = { ...settings, Minutes: String(Number(settings.Minutes)), Scoring: "Single" }
  const form = page.getByRole("form", { name: type })
  const field = (key: string) => form.getByLabel(key, { exact: true }).filter({ visible: true })
  const frame = form.locator('iframe[title*="Rich Text Area" i]:visible').contentFrame().locator("body")
  const group = form.getByRole("group", { name: /^(Options|Pilihan)$/i })
  const inputs = group.getByRole("textbox")
  const radios = group.getByRole("radio")
  const confirmation = page.getByRole("status").filter({ hasText: /^(Module saved|Modul berhasil disimpan)$/i })
  let evidence = "moduleId"
  let url: string | undefined
  try {
    await verify()
    await page.getByRole("button", { name: type }).click()
    await page.waitForURL(target => !!editorId(target.href), { waitUntil: "commit" })
    url = page.url()
    const id = editorId(url)
    if (!id || existing.has(id)) return { state: "changed" }
    checkpoint("created", url)
    async function checkIdentity() {
      evidence = "moduleId"
      await verify()
      if (editorId(page.url()) !== id) throw Error()
    }
    await form.waitFor()
    await checkIdentity()
    for (const key of textFields) {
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
    checkpoint("picker", url)
    await dialog.getByRole("button", { name: save }).click()
    await dialog.waitFor({ state: "hidden" })
    evidence = "Question"
    await frame.fill(question.Question)
    await frame.blur()
    for (const [index, value] of options.entries()) {
      evidence = "ABCDEFGH"[index]
      if (await inputs.count() === index) await form.getByRole("button", { name: /^(Add option|Tambah pilihan)$/i }).click()
      const input = inputs.nth(index)
      await input.focus()
      await input.press("ControlOrMeta+a")
      await page.keyboard.insertText(value)
      await input.press("Tab")
    }
    evidence = "Answer"
    await radios.nth(answer.charCodeAt(0) - 65).check()

    function difference(expected: string, observed: string): CreationResult {
      return { state: "difference", field: evidence, expected, observed, url }
    }

    async function compare() {
      await checkIdentity()
      for (const key of textFields) {
        evidence = key
        const value = await field(key).inputValue()
        if (value !== expected[key]) return difference(expected[key], value)
      }
      for (const key of selects) {
        evidence = key
        const selected = await field(key).evaluate(node => Array.from((node as HTMLSelectElement).selectedOptions, o => o.label))
        if (selected.length !== 1 || selected[0] !== expected[key].trim()) return difference(expected[key].trim(), selected.join(", "))
      }
      evidence = "Positions"
      const picked = await form.locator('output:is([aria-label="Positions"],[aria-label="Posisi"]):visible').innerText()
      if (picked.split(/[,|]/).map(job => job.trim()).sort().join("|") !== [...jobs].sort().join("|")) return difference(jobs.join(", "), picked)
      evidence = "Question"
      const prompt = await frame.innerText()
      if (prompt !== question.Question) return difference(question.Question, prompt)
      evidence = "Options"
      if (await inputs.count() !== options.length) return difference(String(options.length), String(await inputs.count()))
      if (await radios.count() !== options.length) throw Error()
      for (const [index, value] of options.entries()) {
        evidence = "ABCDEFGH"[index]
        const observed = await inputs.nth(index).inputValue()
        if (observed !== value) return difference(value, observed)
      }
      evidence = "Answer"
      const checked = await radios.evaluateAll(nodes => nodes.flatMap((node, i) =>
        (node as HTMLInputElement).checked ? ["ABCDEFGH"[i]] : []))
      if (checked.join() !== answer) return difference(answer, checked.join(", "))
      await checkIdentity()
    }

    const mismatch = await compare()
    if (mismatch) return mismatch
    evidence = "confirmation"
    if (await confirmation.count()) throw Error()
    checkpoint("saving", url)
    await form.getByRole("button", { name: save }).click()
    await confirmation.waitFor()
    await page.goto(url, { waitUntil: "domcontentloaded" })
    await form.waitFor()
    const persisted = await compare()
    if (persisted) return persisted
    checkpoint("verified", url)
    return { state: "verified", url }
  } catch {
    return { state: "missing", field: evidence, url }
  }
}
