import type { Comparison } from "./publication.js"
import { assessmentPicker, Mismatch, moduleComparison } from "./assessment-picker.cjs"
import type { Frame, Locator, Page } from "playwright-core"
import { moduleTotals, type Assembly } from "./assessment.js"
import { assemblyButtons, assessmentControls, indonesianControls } from "./assessment-controls.js"
import type { Fields } from "./assessment-settings.js"

const timeout = 4000
const excluded = ":is([hidden],[inert],[aria-hidden=true],[data-demo],[data-tutorial],[data-onboarding],[aria-busy=true])"
const usable = `:visible:not(${excluded},${excluded} *)`
const titles = { ...indonesianControls, "Assessment title": "Judul asesmen" } as Fields

function field(scope: Locator, key: string) {
  return scope.getByLabel(key, { exact: true }).or(scope.getByLabel(titles[key], { exact: true }))
    .and(scope.locator(usable))
}

async function toggles(scope: Locator, settings: Fields, apply: boolean, comparisons?: Comparison[], position?: number) {
  for (const [key, value] of Object.entries(settings)) {
    const control = field(scope, key)
    const kind = await control.evaluate(node => node instanceof HTMLSelectElement && !node.multiple ? "select" :
      node instanceof HTMLInputElement && node.type === "checkbox" && !node.indeterminate ? "checkbox" : "", undefined, { timeout })
    if (!await control.isEnabled()) throw new Mismatch("settings")
    if (kind === "checkbox") {
      if (apply) await control.setChecked(value === "Yes", { timeout })
      else {
        const actual = await control.isChecked() ? "Yes" : "No"
        comparisons?.push({ field: key, expected: value, actual, position })
        if (actual !== value) throw new Mismatch("settings")
      }
    } else if (kind === "select") {
      const labels = value === "Yes" ? ["Yes", "Ya"] : ["No", "Tidak"]
      const matches = await control.locator("option:enabled:not([hidden])").evaluateAll((options, labels) =>
        (options as HTMLOptionElement[]).filter(option => labels.includes(option.label.trim()))
          .map(option => ({ index: option.index, selected: option.selected })), labels)
      if (matches.length !== 1) throw new Mismatch("settings")
      if (apply) await control.selectOption({ index: matches[0].index }, { timeout })
      else {
        if (!matches[0].selected) throw new Mismatch("settings")
        const actual = await control.evaluate(node => (node as HTMLSelectElement).selectedOptions[0].label)
        comparisons?.push({ field: key, expected: value, actual, position })
      }
    } else throw new Mismatch("settings")
  }
}

type Selection = Assembly["modules"][number]

function link(scope: Locator | Page, { item }: Selection) {
  if (!/^[\w-]+$/.test(item.id)) throw Error("Invalid identity")
  // Match complete query parameters, even when two same-name IDs share a prefix.
  const parameter = (pair: string) =>
    `:is([href$="?${pair}"],[href$="&${pair}"],[href*="?${pair}&"],[href*="&${pair}&"])`
  return scope.locator("a" + parameter("show=" + item.id) + parameter("group=" + item.source) + usable)
    .filter({ hasText: item.name })
}

async function verifyLink(scope: Locator, selection: Selection) {
  const anchor = link(scope, selection)
  await anchor.waitFor({ timeout })
  if (await scope.locator('a[href*="show="]' + usable).count() !== 1) throw new Mismatch("selection")
  const url = new URL(await anchor.evaluate(node => (node as HTMLAnchorElement).href))
  if (url.origin !== "https://team2.algobash.com" || url.pathname !== "/modules" ||
    url.searchParams.getAll("show").join() !== selection.item.id ||
    url.searchParams.getAll("group").join() !== selection.item.source ||
    (await anchor.innerText()).trim() !== selection.item.name) throw new Mismatch("selection")
}

export type AssemblyResult = "ready" | "previous" | "form" | "wrongTitle" | "selection" | "settings"

export function pickerLink(page: Page) {
  return page.locator('a[href="/modules?ca=create"]' + usable).filter({ hasText: /^(Asesmen Baru|New Assessment)$/i })
}

export async function assembleAssessment(page: Page, plan: Assembly, verify: () => Promise<void>,
  intent: () => number | bigint, checkpoint: (id?: string) => void, comparisons: Comparison[]): Promise<AssemblyResult> {
  const open = plan.workspace.picker ? pickerLink(page) : page.getByRole("button", { name: new RegExp("^(" + assemblyButtons.Assessment.join("|") + ")$", "i") })
    .and(page.locator(usable))
  // The account menu used for preflight can cover the picker link.
  if (plan.workspace.picker) await verify()
  await open.click({ trial: true, timeout })
  await verify()
  if (!intent()) return "previous"

  // A draft ID can arrive while Playwright is waiting for a control that never appears.
  let remote: string | undefined
  let changed = false
  function capture(frame: Frame) {
    if (frame !== page.mainFrame()) return
    const params = new URL(frame.url()).searchParams
    const id = params.get("assessmentId")
    if (!id || params.get("ca") !== "create") return
    if (remote && remote !== id) changed = true
    if (!remote) {
      try {
        checkpoint(id)
        remote = id
      } catch { changed = true }
    }
  }
  async function guard() {
    capture(page.mainFrame())
    const params = new URL(page.url()).searchParams
    if (changed || params.getAll("ca").join() !== "create" || params.getAll("assessmentId").length > 1 ||
      (remote && remote !== params.get("assessmentId"))) throw Error("Form changed")
    await verify()
  }
  page.on("framenavigated", capture)
  try {
    await open.click({ timeout })
    await page.waitForURL(url => url.searchParams.get("ca") === "create", { timeout })
    if (!remote) checkpoint()
    if (plan.workspace.picker) return await assessmentPicker(page, plan, guard, comparisons).fill()
    return await populate(page, plan, guard, comparisons)
  } catch (error) {
    return error instanceof Mismatch ? error.field : "form"
  } finally {
    page.off("framenavigated", capture)
  }
}

async function populate(page: Page, plan: Assembly, verify: () => Promise<void>, comparisons: Comparison[]): Promise<"ready"> {
  const form = page.locator("form" + usable).filter({ has: page.getByRole("textbox", { name: /^(Assessment title|Judul asesmen)$/i }) })
  const list = form.getByRole("list", { name: /^(Selected modules|Modul terpilih)$/i })
  const slots = list.locator(":scope > li" + usable)
  // An unfamiliar occupied slot without an identity must not be counted as empty.
  const selected = slots.filter({ hasNotText: /^(?:Empty slot|Slot kosong)$/i })
  const results = form.locator('[aria-label="Module results"],[aria-label="Hasil modul"]')
  const search = form.getByPlaceholder(/^(Search|Cari)$/i).and(page.locator(usable))
  const title = field(form, "Assessment title")
  async function guard() {
    await verify()
    if (await slots.count() !== plan.workspace.limits.Modules) throw Error("Capacity changed")
  }
  await slots.first().waitFor({ timeout })
  await guard()
  if (await selected.count()) throw new Mismatch("selection")
  await title.fill(plan.settings.Title, { timeout })
  const settings = Object.fromEntries(assessmentControls.filter(key => key in plan.settings).map(key => [key, plan.settings[key]]))
  await toggles(form, settings, true)
  const timing: Fields = {}
  for (const key of ["Start", "Deadline", "Deadline timezone", "Deadline cutoff"]) {
    const value = plan.workspace.defaults?.[key]
    if (value !== undefined) timing[key] = value
  }
  if (plan.settings.Deadline) {
    timing.Deadline = plan.fields.Deadline.trim().slice(0, 10)
    await field(form, "Deadline").fill(timing.Deadline, { timeout })
  }

  for (const [index, selection] of plan.modules.entries()) {
    await guard()
    await search.fill("", { timeout })
    await search.fill(selection.item.name, { timeout })
    const row = results.getByRole("article").filter({ has: link(page, selection) })
    await verifyLink(row, selection)
    await guard()
    if (await selected.count() !== index || await search.inputValue() !== selection.item.name) throw new Mismatch("selection")
    await row.getByRole("button", { name: new RegExp("^(" + assemblyButtons.Reuse.join("|") + ")$", "i") })
      .and(page.locator('button[type="button"]' + usable)).click({ timeout })
    await guard()
    await verifyLink(slots.nth(index), selection)
    await guard()
    await toggles(slots.nth(index), selection.settings, true)
  }

  await guard()
  if (await selected.count() !== plan.modules.length) throw new Mismatch("selection")
  const actualTitle = await title.inputValue()
  comparisons.push({ field: "Title", expected: plan.settings.Title, actual: actualTitle })
  if (actualTitle !== plan.settings.Title) throw new Mismatch("wrongTitle")
  for (const [index, selection] of plan.modules.entries()) {
    const slot = slots.nth(index)
    await verifyLink(slot, selection)
    const metadata = (await slot.innerText()).replace(selection.item.name, "")
    const actual = moduleTotals([{ ...selection.item, metadata }])
    if (actual.partialQuestions || actual.partialMinutes || actual.questions !== selection.questions ||
      actual.minutes !== selection.minutes) throw new Mismatch("selection")
    comparisons.push(moduleComparison(selection, index, actual))
    await toggles(slot, selection.settings, false, comparisons, index + 1)
  }
  await toggles(form, settings, false, comparisons)
  for (const [key, expected] of Object.entries(timing)) {
    const actual = await field(form, key).evaluate((node, key) =>
      node instanceof HTMLSelectElement && ["Start", "Deadline"].includes(key)
        ? node.selectedOptions[0].label : (node as HTMLInputElement).value, key, { timeout })
    comparisons.push({ field: key, expected, actual })
    if (actual !== expected) throw new Mismatch("settings")
  }
  await guard()
  return "ready"
}
