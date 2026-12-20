import { reopen } from "./reopen.cjs"
import { guidanceText, requiresGuidance } from "./essay-settings.js"
import { unavailableOption } from "./workspace.cjs"
import { errors } from "playwright-core"
import type { Locator } from "playwright-core"
import type { Checkpoint, Creation, Progress } from "./editor.cjs"
import type { CreationResult } from "./preload.cjs"
import { promptFrame, readPrompt, writePrompt } from "./questions.cjs"

export const essayType = /^(Essay|Esai dan Papan Tulis)$/i
const text = ["Name", "Minutes", "Description", "Instructions"]
const selects = ["Language", "Difficulty", "Category", "AI Scoring"]
const formats = ["Paragraph", "File Upload", "Whiteboard"]

type EssayEditor = {
  recovery?: "restore" | "read"
  form: Locator
  field: (key: string) => Locator
  confirmation: Locator
  picked: Locator
  jobs: string[]
  pickPositions: () => Promise<void>
  guard: () => Promise<void>
  save: (target: Locator) => Promise<void>
  checkpoint: Checkpoint
  progress?: Progress
}

export async function runEssay({ settings, questions }: Creation, url: string,
  { recovery, form, field, confirmation, picked, jobs, pickPositions, guard, save, checkpoint, progress }: EssayEditor
): Promise<CreationResult> {
  const page = form.page()
  const frame = promptFrame(form)
  const state = page.getByRole("status", { name: /^(Module status|Status modul)$/i })
  const unfinished = form.filter({ has: state.filter({ hasText: /^(Unfinished|Belum selesai)$/i }) })
  const [question] = questions
  const mode = question["AI Scoring"].trim()
  const guided = requiresGuidance(mode)
  const expected: Record<string, string> = {
    ...settings, Minutes: String(Number(settings.Minutes)), "AI Scoring": mode,
    "AI Guidance": guided ? guidanceText(question["AI Guidance"]) : "",
  }
  const prompt = question.Question
  const responses = question.Format.trim().split(" + ")
  let evidence = "moduleId"

  async function verifyIdentity() {
    const previous = evidence
    evidence = "moduleId"
    await guard()
    evidence = previous
  }

  async function requireUnfinished() {
    await verifyIdentity()
    if (await recordState() !== "unfinished") throw Error()
  }

  async function checked(key: string) {
    return field(key).evaluate(node => {
      if (!(node instanceof HTMLInputElement) || node.type !== "checkbox" || node.indeterminate) throw Error()
      return node.checked
    })
  }

  async function compare(): Promise<CreationResult | undefined> {
    await verifyIdentity()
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
    evidence = "AI Guidance"
    if (guided || await field(evidence).count()) {
      const guidance = await field(evidence).inputValue()
      if (guidance !== expected[evidence]) return difference(expected[evidence], guidance)
    }
    evidence = "Positions"
    const actual = await picked.innerText()
    if (actual.split(/[,|]/).map(job => job.trim()).sort().join("|") !== [...jobs].sort().join("|")) {
      return difference(jobs.join(", "), actual)
    }
    evidence = "Format"
    const enabled = []
    for (const key of formats) if (await checked(key)) enabled.push(key)
    if (enabled.join(", ") !== responses.join(", ")) return difference(responses.join(", "), enabled.join(", "))
    evidence = "Question"
    if (await frame.locator("*:not(p,br,pre,span,div)").count()) throw Error()
    const observed = await readPrompt(frame)
    if (observed !== prompt) return difference(prompt, observed)
    await verifyIdentity()
  }

  async function recordState() {
    evidence = "confirmation"
    const status = form.locator(state)
    if (!await status.isVisible()) throw Error()
    const label = (await status.innerText()).trim()
    if (/^(Saved|Tersimpan)$/i.test(label)) return "saved"
    if (/^(Unfinished|Belum selesai)$/i.test(label)) return "unfinished"
    throw Error()
  }

  async function enterMetadata(key: string, initial: string) {
    const select = selects.includes(key)
    const value = select ? expected[key].trim() : expected[key]
    evidence = key
    const control = field(key)
    await control.focus()
    await requireUnfinished()
    evidence = key
    // Focusing one field can populate another. Check the original value and
    // write the same control in one browser task after focus handlers run.
    await control.evaluate((node, { url, initial, select, value, unavailableOption }) => {
      if (location.href !== url || !node.isConnected || document.activeElement !== node ||
        node.matches(":disabled,[readonly],[aria-disabled=true],[aria-readonly=true]")) throw Error()
      if (select) {
        if (!(node instanceof HTMLSelectElement) || node.multiple || node.value !== initial) throw Error()
        const matches = Array.from(node.options).filter(option => option.label === value && !option.closest(unavailableOption))
        if (matches.length !== 1) throw Error()
        node.selectedIndex = matches[0].index
        node.dispatchEvent(new Event("input", { bubbles: true }))
      } else {
        if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) ||
          node.validity.badInput || node.value !== initial) throw Error()
        if (node.maxLength >= 0 && value.length > node.maxLength) throw Error()
        const prototype = node instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")!.set!
        setter.call(node, value)
        node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }))
      }
      node.dispatchEvent(new Event("change", { bubbles: true }))
      node.blur()
    }, { url, initial, select, value, unavailableOption })
  }

  async function write() {
    await frame.waitFor()
    await requireUnfinished()
    const initial = new Map<string, string>()
    for (const key of [...text, ...selects]) {
      evidence = key
      const value = await field(key).inputValue()
      if (value && !(key === "Name" && value === "Untitled Module")) throw Error()
      initial.set(key, value)
    }
    evidence = "AI Guidance"
    if (await field(evidence).count() && await field(evidence).inputValue()) throw Error()
    evidence = "Positions"
    if (await picked.innerText()) throw Error()
    evidence = "Format"
    for (const key of formats) if (await checked(key)) throw Error()
    evidence = "Question"
    // An image-only prompt has empty innerText. Only known empty editor
    // markup can be replaced, and it must still match at the moment of entry.
    const emptyMarkup = await frame.innerHTML()
    if (!["", "<p></p>", '<p><br data-mce-bogus="1"></p>'].includes(emptyMarkup)) throw Error()
    await requireUnfinished()
    progress?.("writing", 1)
    for (const [key, value] of initial) {
      if (key !== "AI Scoring") await enterMetadata(key, value)
    }
    evidence = "Positions"
    await pickPositions()
    for (const key of responses) {
      await requireUnfinished()
      evidence = "Format"
      await field(key).check()
    }
    await enterMetadata("AI Scoring", "")
    if (guided) await enterMetadata("AI Guidance", "")
    evidence = "Question"
    await writePrompt(frame, prompt, "", requireUnfinished, emptyMarkup)
    const mismatch = await compare()
    if (mismatch) return mismatch
    evidence = "confirmation"
    if (await confirmation.count()) throw Error()
    await requireUnfinished()
    await save(unfinished)
  }

  try {
    // Only this allocation can be restored, and only once within the same Run.
    if (recovery) {
      await frame.waitFor()
      await verifyIdentity()
    }
    const alreadySaved = recovery && await recordState() === "saved"
    if (!alreadySaved && recovery === "read") throw Error()
    for (let attempt = recovery ? 1 : 0; !alreadySaved; attempt++) {
      if (attempt) checkpoint("restoring", url)
      const failure = await write()
      if (failure) return failure
      let confirmed = false
      try {
        await confirmation.waitFor()
        confirmed = true
        checkpoint("saved", url)
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error
      }
      await verifyIdentity()
      evidence = "moduleId"
      await reopen(page, url)
      await frame.waitFor()
      await verifyIdentity()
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
