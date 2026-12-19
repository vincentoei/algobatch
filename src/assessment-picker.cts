import type { Comparison } from "./publication.js"
import { moduleKey } from "./module-key.js"
import type { Locator, Page } from "playwright-core"
import { moduleAnchor } from "./library.cjs"
import { moduleTotals, type Assembly } from "./assessment.js"
import { assessmentControls, selectionControls, sequence } from "./assessment-controls.js"
import type { Fields } from "./assessment-settings.js"

const timeout = 6000
const labels: Fields = {
  Webcam: "Snapshot webcam", Screen: "Snapshot layar", [sequence]: "Kerjakan modul secara berurutan",
  Fullscreen: "Layar penuh", "Unique links": "Tautan unik untuk setiap peserta",
  "Desktop restriction": "Hanya Desktop/PC", "Score visibility": "Izinkan peserta melihat nilainya",
  "AI summarization": "AI Summarization", "Allow blank answers": "Izinkan jawaban kosong",
  "Randomize Questions": "Acak urutan pertanyaan", "Randomize Options": "Acak urutan pilihan",
}

export class Mismatch extends Error {
  constructor(readonly field: "selection" | "settings" | "wrongTitle") { super(field) }
}

async function checkFlags(scope: Locator, keys: readonly string[], settings: Fields, comparisons?: Comparison[], position?: number) {
  const actual = await scope.locator('input[type="checkbox"]:visible').evaluateAll(nodes =>
    (nodes as HTMLInputElement[]).map(input => ({
      label: input.labels?.[0]?.textContent?.replace(/\s*NEW$/i, "").trim().toLowerCase(),
      value: input.indeterminate ? "" : input.checked ? "Yes" : "No",
    })))
  if (actual.length !== keys.length) throw new Mismatch("settings")
  for (const key of keys) {
    const matches = actual.filter(flag => flag.label === key.toLowerCase() || flag.label === labels[key].toLowerCase())
    if (matches.length !== 1) throw new Mismatch("settings")
    comparisons?.push({ field: key, expected: settings[key], actual: matches[0].value, position })
    if (matches[0].value !== settings[key]) throw new Mismatch("settings")
  }
}

type Selection = Assembly["modules"][number]

// Both forms have already matched the name and stable identity at this position.
export function moduleComparison(selection: Selection, index: number, actual: { minutes: number, questions: number }) {
  const describe = ({ minutes, questions }: typeof actual) =>
    `${selection.item.name} · ${moduleKey(selection.item)} · ${minutes} min · ${questions} Q`
  return { field: "Module", position: index + 1, expected: describe(selection), actual: describe(actual) }
}

export function assessmentPicker(page: Page, plan: Assembly, verify: () => Promise<void>, comparisons: Comparison[]) {
  const title = page.locator('input:is([aria-label="Judul Ujian"],[aria-label="Assessment title"]):visible')
  const panel = title.locator("../../..")
  const modules = panel.getByRole("button", { name: /^1\s*Modul(?:es)?\b/i })
  const config = panel.getByRole("button", { name: /^2\s*(Konfigurasi|Configuration)\b/i })
  const slots = modules.locator("xpath=following-sibling::*[1]").locator(":scope > div > div:visible")
  const options = config.locator("xpath=following-sibling::*[1]").locator(":scope > div").first()

  async function guard() {
    await verify()
    if (new URL(page.url()).pathname !== "/modules" ||
      await page.locator("[data-demo]:visible,[data-tutorial]:visible,[data-onboarding]:visible,[aria-modal=true]:visible").count()) {
      throw Error("Unexpected picker")
    }
  }

  async function configuration(report?: Comparison[]) {
    await guard()
    if (!await panel.getByRole("button", { name: /^(Sekarang|Immediate|Now)$/i }).isVisible() ||
      !await panel.getByRole("button", { name: /^(Tdk\. ada deadline|No deadline)$/i }).isVisible()) throw new Mismatch("settings")
    report?.push({ field: "Start", expected: "Immediate", actual: "Immediate" },
      { field: "Deadline", expected: "No deadline", actual: "No deadline" })
    await config.click({ timeout })
    await options.locator('input[type=checkbox]:visible').first().waitFor({ timeout })
    await checkFlags(options, assessmentControls, plan.settings, report)
    await modules.click({ timeout })
    await slots.first().waitFor({ timeout })
  }

  // Selected rows replace numbered placeholders. Hidden placeholders remain
  // in the DOM. The ordered mod parameters identify same-name selections.
  async function checkSlots(used: number, capacity: number, report?: Comparison[]) {
    await guard()
    const ids = new URL(page.url()).searchParams.getAll("mod")
    const rows = await slots.allInnerTexts()
    if (capacity < plan.modules.length || rows.length !== capacity || ids.length !== used ||
      ids.some((id, i) => id !== plan.modules[i].item.id)) throw new Mismatch("selection")
    for (const [index, row] of rows.entries()) {
      if (index >= used) {
        if (!new RegExp("^#" + (index + 1) + " (Slot modul|Module slot)$", "i").test(row.trim())) throw Error("Unknown slot")
        continue
      }
      const { item, minutes, questions } = plan.modules[index]
      const name = slots.nth(index).getByRole("button", { name: item.name, exact: true })
      const actual = moduleTotals([{ ...item, metadata: row.replace(item.name, "") }])
      report?.push(moduleComparison(plan.modules[index], index, actual))
      if (!await name.isVisible() || actual.partialMinutes || actual.partialQuestions ||
        actual.minutes !== minutes || actual.questions !== questions) throw new Mismatch("selection")
    }
  }

  async function checkSelection(index: number, report?: Comparison[]) {
    const settings = plan.modules[index].settings
    if (!Object.keys(settings).length) return
    const slot = slots.nth(index)
    const gear = slot.getByRole("button", { name: /^(Pengaturan|Settings)$/i })
    await gear.click({ timeout })
    await slot.locator("input[type=checkbox]:visible").first().waitFor({ timeout })
    await checkFlags(slot, selectionControls, settings, report, index + 1)
    await gear.click({ timeout })
  }

  async function review(capacity: number) {
    await configuration(comparisons)
    await checkSlots(plan.modules.length, capacity)
    for (const index of plan.modules.keys()) await checkSelection(index, comparisons)
    await checkSlots(plan.modules.length, capacity, comparisons)
    const actual = await title.inputValue()
    comparisons.unshift({ field: "Title", expected: plan.settings.Title, actual })
    if (actual !== plan.settings.Title) throw new Mismatch("wrongTitle")
  }

  async function fill() {
    await title.waitFor({ timeout })
    await slots.first().waitFor({ timeout })
    const capacity = await slots.count()
    await checkSlots(0, capacity)
    await configuration()
    await checkSlots(0, capacity)
    await title.fill(plan.settings.Title, { timeout })
    for (const [index, selection] of plan.modules.entries()) {
      const row = await findResult(page, selection, () => checkSlots(index, capacity))
      await checkSlots(index, capacity)
      if (await title.inputValue() !== plan.settings.Title) throw new Mismatch("wrongTitle")
      // Account verification opens the menu, so hover the scoped row afterwards.
      await row.hover({ timeout })
      const add = row.getByRole("button", { name: /^(Gunakan modul|Use module)$/i })
      // Algobash omits the type attribute. Reject any implicit form submission.
      if (await add.evaluate(n => !(n instanceof HTMLButtonElement) || !!n.form, undefined, { timeout })) throw Error("Unsafe add")
      await add.click({ timeout })
      await page.waitForURL(url => url.searchParams.getAll("mod").length === index + 1, { timeout })
      await slots.nth(index).getByRole("button", { name: selection.item.name, exact: true }).waitFor({ timeout })
      await checkSlots(index + 1, capacity)
      await checkSelection(index)
    }
    await review(capacity)
    return "ready" as const
  }
  return { fill, review }
}

async function selectSource(page: Page, source: Selection["item"]["source"], recheck: () => Promise<void>) {
  const group = source === "company" ? /^(Company|Perusahaan)$/i : /^Algobash$/i
  // The dropdown repeats the active label. Bind the option to its own trigger.
  const trigger = page.getByRole("button", { name: /^(All Groups|Semua Grup|Company|Perusahaan|Algobash)$/i })
    .filter({ has: page.locator("span") })
  const option = trigger.locator("..").locator(":scope > div > button:visible").filter({ hasText: group })
  const selected = (url: URL) => url.pathname === "/modules" && url.searchParams.get("ca") === "create" &&
    url.searchParams.getAll("group").join() === source
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await recheck()
    if (selected(new URL(page.url())) && await trigger.filter({ hasText: group }).isVisible()) break
    try {
      if (!await option.isVisible()) await trigger.click({ timeout })
      await option.click({ timeout: 1800 })
      // The button updates before the router. Searching too early can discard the group.
      await page.waitForURL(selected, { timeout })
      break
    } catch (error) {
      // A result refresh can dismiss the menu. Only retry the read-only filter.
      if (attempt || !(error instanceof Error) || error.name !== "TimeoutError") throw error
    }
  }
  const active = trigger.filter({ hasText: group })
  await active.waitFor({ timeout })
  return active
}

async function findResult(page: Page, { item }: Selection, recheck: () => Promise<void>) {
  const choice = await selectSource(page, item.source, recheck)
  const search = page.getByPlaceholder(/^(Cari|Search)$/i)
  await search.fill(item.name, { timeout })
  await page.waitForURL(url => url.searchParams.get("group") === item.source && url.searchParams.get("search") === item.name, { timeout })
  const anchor = moduleAnchor(page, item)
  const url = new URL(await anchor.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }))
  if (!await choice.isVisible() || await search.inputValue() !== item.name || url.origin !== new URL(page.url()).origin ||
    url.pathname !== "/modules" || url.searchParams.getAll("show").join() !== item.id ||
    url.searchParams.getAll("group").join() !== item.source) throw new Mismatch("selection")
  const row = anchor.locator("../..")
  if (await row.locator('a[href*="show="]:visible p[title]:visible').count() !== 1) throw new Mismatch("selection")
  return row
}
