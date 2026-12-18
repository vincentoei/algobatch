import { errors } from "playwright-core"
import { searchLibrary } from "./library.cjs"
import { weightedEditor } from "./weighted.cjs"
import { letters } from "./workbook-validation.js"
import type { Locator, Page } from "playwright-core"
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
  const options = letters.map(letter => question[letter]).filter(value => value.trim())
  const answer = question.Answer.trim().toUpperCase()
  if (!question.Question.trim() || options.length < 2 || options.some((value, i) => value !== question[letters[i]]) ||
    !/^[A-H]$/.test(answer) || letters.indexOf(answer) >= options.length) throw Error()
  return { options, answer, jobs: settings.Positions.split("|").map(job => job.trim()) }
}

type Operation =
  | { kind: "create", existing: Set<string>, allocate?: () => Promise<void> }
  | { kind: "reconcile", url: string }

export async function runModule(page: Page, creation: Creation, operation: Operation,
  verify: (picker?: boolean) => Promise<void>, checkpoint: Checkpoint): Promise<CreationResult> {
  const { settings, question } = creation
  const { options, answer, jobs } = approvedFields(creation)
  const expected: Record<string, string> = { ...settings, Minutes: String(Number(settings.Minutes)), Scoring: "Single" }
  const weighted = operation.kind === "reconcile" || operation.allocate ? weightedEditor(page) : undefined
  const form = weighted ? page.locator("body") : page.getByRole("form", { name: type })
  const field = (key: string) => form.getByLabel(key, { exact: true }).filter({ visible: true })
  const frame = form.locator('iframe[title*="Rich Text Area" i]:visible').contentFrame().locator("body")
  const group = form.getByRole("group", { name: /^(Options|Pilihan)$/i })
  const inputs = weighted?.inputs ?? group.getByRole("textbox")
  const radios = weighted?.radios ?? group.getByRole("radio")
  const saved = /^(Module saved|Module saved successfully|Modul berhasil disimpan|Berhasil menyimpan modul)[.!]?$/i
  const confirmation = weighted ? page.getByText(saved).filter({ visible: true }) : page.getByRole("status").filter({ hasText: saved })
  let evidence = "moduleId"
  let url: string | undefined
  try {
    await verify()
    const ready = weighted?.title ?? form
    if (operation.kind === "reconcile") {
      url = operation.url
      const captured = editorId(url)
      if (!captured) throw Error()
      await confirmCompany(captured)
      return await reloadAndCompare(url)
    }
    if (operation.allocate) await operation.allocate()
    else await page.getByRole("button", { name: type }).click({ noWaitAfter: true })
    await page.waitForURL(target => !!editorId(target.href), { waitUntil: "commit" })
    url = page.url()
    const id = editorId(url)
    if (!id || operation.existing.has(id)) return { state: "changed" }
    checkpoint("created", url)
    async function checkIdentity(picker = false) {
      evidence = "moduleId"
      await verify(picker)
      const current = page.url()
      if (!url || editorId(current) !== editorId(url)) throw Error()
      return current
    }
    async function saveOnce(scope: Locator, stage: "picker" | "saving", captured: string) {
      const button = scope.getByRole("button", { name: save })
      await button.click({ trial: true })
      const current = await checkIdentity(stage === "picker")
      checkpoint(stage, captured)
      // Playwright can wait or resolve a new target after an identity check.
      // Keep the final URL guard and dispatch in the same browser task.
      await button.evaluate((element, expectedUrl) => {
        if (location.href !== expectedUrl || !(element instanceof HTMLElement) ||
          !element.isConnected || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
          element.closest(":disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true]")) throw Error()
        element.click()
      }, current)
    }
    await ready.waitFor()
    await weighted?.waitForStarter(field => { evidence = field })
    await checkIdentity()
    if (weighted) {
      await weighted.fill(expected, field => { evidence = field })
      await checkIdentity()
    } else {
      for (const key of textFields) {
        evidence = key
        await field(key).fill(expected[key])
      }
      for (const key of selects) {
        evidence = key
        await field(key).selectOption({ label: expected[key].trim() })
      }
    }
    evidence = "Positions"
    await (weighted?.positions ?? form.getByRole("button", { name: positions })).click()
    const dialog = weighted?.dialog ?? page.getByRole("dialog", { name: positions })
    for (const job of jobs) {
      if (weighted) await dialog.getByRole("button", { name: job, exact: true }).click()
      else await dialog.getByRole("checkbox", { name: job, exact: true }).check()
    }
    await saveOnce(dialog, "picker", url)
    evidence = "Positions"
    await dialog.waitFor({ state: "hidden" })
    await checkIdentity()
    evidence = "Question"
    await frame.fill(question.Question)
    await frame.blur()
    for (const [index, value] of options.entries()) {
      evidence = letters[index]
      if (await inputs.count() === index) await form.getByRole("button", { name: /^(Add option|Tambah pilihan|Tambahkan Opsi)$/i }).click()
      const input = inputs.nth(index)
      await input.focus()
      await input.press("ControlOrMeta+a")
      await page.keyboard.insertText(value)
      await input.press("Tab")
    }
    async function checkAssociations() {
      evidence = "Answer"
      if (weighted) {
        const labels = await weighted.rows.evaluateAll(rows => rows.map(row =>
          row.querySelectorAll("input[type=text]").length === 1 && row.querySelectorAll("input[type=radio]").length === 1
            ? row.querySelector("td")?.innerText.trim() : undefined))
        if (labels.length !== options.length || labels.some((label, i) => label !== letters[i] + ".")) throw Error()
        return
      }
      const labels = await inputs.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")))
      const values = await radios.evaluateAll(nodes => nodes.map(node => node.getAttribute("value")))
      if (labels.length !== options.length || values.length !== options.length ||
        labels.some((label, i) => label !== letters[i] || values[i] !== label)) throw Error()
    }
    await checkAssociations()
    await radios.nth(letters.indexOf(answer)).check()

    function difference(expected: string, observed: string): CreationResult {
      return { state: "difference", field: evidence, expected, observed, url }
    }

    async function compare() {
      await checkIdentity()
      for (const key of weighted ? ["Name", "Minutes", "Language", "Difficulty", "Category", "Scoring"] : textFields) {
        evidence = key
        const value = weighted ? await weighted.read(key) : await field(key).inputValue()
        if (value !== expected[key]) return difference(expected[key], value)
      }
      for (const key of weighted ? [] : selects) {
        evidence = key
        const selected = await field(key).evaluate(node => Array.from((node as HTMLSelectElement).selectedOptions, o => o.label))
        if (selected.length !== 1 || selected[0] !== expected[key].trim()) return difference(expected[key].trim(), selected.join(", "))
      }
      evidence = "Positions"
      const picked = weighted ? await weighted.button(jobs[0]).innerText() : await form.locator('output:is([aria-label="Positions"],[aria-label="Posisi"]):visible').innerText()
      if (picked.split(/[,|]/).map(job => job.trim()).sort().join("|") !== [...jobs].sort().join("|")) return difference(jobs.join(", "), picked)
      evidence = "Questions"
      await weighted?.waitForQuestion()
      const questions = weighted?.questions ?? form.getByRole("navigation", { name: /^(Questions|Soal)$/i }).getByRole("button")
      const count = await questions.count()
      if (!count) throw Error()
      if (count !== 1) return difference("1", String(count))
      evidence = "Question"
      const prompt = await frame.innerText()
      if (prompt !== question.Question) return difference(question.Question, prompt)
      evidence = "Options"
      if (await inputs.count() !== options.length) return difference(String(options.length), String(await inputs.count()))

      for (const [index, value] of options.entries()) {
        evidence = letters[index]
        const observed = await inputs.nth(index).inputValue()
        if (observed !== value) return difference(value, observed)
      }
      await checkAssociations()
      const checked = await radios.evaluateAll((nodes, byRow) => nodes.flatMap((node, index) =>
        (node as HTMLInputElement).checked ? [byRow ? "ABCDEFGH"[index] : (node as HTMLInputElement).value] : []), !!weighted)
      if (checked.join() !== answer) return difference(answer, checked.join(", "))
      await checkIdentity()
    }

    const mismatch = await compare()
    if (mismatch) return mismatch
    evidence = "confirmation"
    if (await confirmation.count()) throw Error()
    await saveOnce(form, "saving", url)
    evidence = "confirmation"
    try {
      await confirmation.waitFor()
    } catch (error) {
      if (!weighted || !(error instanceof errors.TimeoutError)) throw error
      await checkIdentity()
      await confirmCompany(id)
    }
    return await reloadAndCompare(url)

    async function confirmCompany(captured: string) {
      evidence = "confirmation"
      // A transient notification can be missed. Require an independent
      // Company listing for this exact ID before checking the saved fields.
      const cards = await searchLibrary(page, verify, settings.Name, ["company"])
      const matches = cards.filter(card => card.name === settings.Name)
      if (matches.length !== 1 || matches[0].id !== captured) throw Error()
    }

    async function reloadAndCompare(captured: string): Promise<CreationResult> {
      evidence = "moduleId"
      await page.goto(captured, { waitUntil: "domcontentloaded" })
      await ready.waitFor()
      if (weighted) {
        evidence = "Questions"
        await weighted.waitForQuestion()
        evidence = "Question"
        await frame.waitFor()
      }
      const persisted = await compare()
      if (persisted) return persisted
      checkpoint("verified", captured)
      return { state: "verified", url: captured }
    }
  } catch {
    return { state: "missing", field: evidence, url }
  }
}
