import type { Locator, Page } from "playwright-core"
import { moduleTotals, type Assembly } from "./assessment.js"
import { assessmentControls, indonesianControls } from "./assessment-controls.js"
import type { Fields } from "./assessment-settings.js"

const timeout = 4000
const excluded = ":is([hidden],[inert],[aria-hidden=true],[data-demo],[data-tutorial],[data-onboarding],[aria-busy=true])"
const usable = `:visible:not(${excluded},${excluded} *)`
const titles = { ...indonesianControls, "Assessment title": "Judul asesmen" } as Fields

function field(scope: Locator, key: string) {
  return scope.getByLabel(key, { exact: true }).or(scope.getByLabel(titles[key], { exact: true }))
    .and(scope.locator(usable))
}

async function toggles(scope: Locator, settings: Fields, apply: boolean) {
  for (const [key, value] of Object.entries(settings)) {
    const control = field(scope, key)
    const kind = await control.evaluate(node => node instanceof HTMLSelectElement && !node.multiple ? "select" :
      node instanceof HTMLInputElement && node.type === "checkbox" && !node.indeterminate ? "checkbox" : "", undefined, { timeout })
    if (!await control.isEnabled()) throw Error("Unavailable setting")
    if (kind === "checkbox") {
      if (apply) await control.setChecked(value === "Yes", { timeout })
      else if (await control.isChecked() !== (value === "Yes")) throw Error("Setting changed")
    } else if (kind === "select") {
      const labels = value === "Yes" ? ["Yes", "Ya"] : ["No", "Tidak"]
      const matches = await control.locator("option:enabled:not([hidden])").evaluateAll((options, labels) =>
        (options as HTMLOptionElement[]).filter(option => labels.includes(option.label.trim()))
          .map(option => ({ index: option.index, selected: option.selected })), labels)
      if (matches.length !== 1) throw Error("Ambiguous choice")
      if (apply) await control.selectOption({ index: matches[0].index }, { timeout })
      else if (!matches[0].selected) throw Error("Setting changed")
    } else throw Error("Unknown setting")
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
  if (await scope.locator('a[href*="show="]' + usable).count() !== 1) throw Error("Ambiguous row")
  const url = new URL(await anchor.evaluate(node => (node as HTMLAnchorElement).href))
  if (url.origin !== "https://team2.algobash.com" || url.pathname !== "/modules" ||
    url.searchParams.getAll("show").join() !== selection.item.id ||
    url.searchParams.getAll("group").join() !== selection.item.source ||
    (await anchor.innerText()).trim() !== selection.item.name) throw Error("Wrong module")
}

export async function assembleAssessment(page: Page, plan: Assembly, verify: () => Promise<void>,
  checkpoint: (id?: string) => void) {
  const form = page.locator("form" + usable).filter({ has: page.getByRole("textbox", { name: /^(Assessment title|Judul asesmen)$/i }) })
  const list = form.getByRole("list", { name: /^(Selected modules|Modul terpilih)$/i })
  const slots = list.locator(":scope > li" + usable)
  // An unfamiliar occupied slot without an identity must not be counted as empty.
  const selected = slots.filter({ hasNotText: /^(?:Empty slot|Slot kosong)$/i })
  const results = form.locator('[aria-label="Module results"],[aria-label="Hasil modul"]')
  const search = form.getByPlaceholder(/^(Search|Cari)$/i).and(page.locator(usable))
  const title = field(form, "Assessment title")
  let remote: string | undefined
  async function guard() {
    const params = new URL(page.url()).searchParams
    const id = params.get("assessmentId")
    if (id && !remote) {
      checkpoint(id)
      remote = id
    }
    if (params.getAll("ca").join() !== "create" || params.getAll("assessmentId").length > 1 ||
      (remote && remote !== id) || await slots.count() !== plan.workspace.limits.Modules) throw Error("Form changed")
    await verify()
  }

  await verify()
  const open = page.getByRole("button", { name: /^(New Assessment|Asesmen Baru)$/i }).and(page.locator(usable))
  await open.click({ timeout })
  await page.waitForURL(url => url.searchParams.get("ca") === "create", { timeout })
  remote = new URL(page.url()).searchParams.get("assessmentId") || undefined
  checkpoint(remote)
  await slots.first().waitFor({ timeout })
  await guard()
  if (await selected.count()) throw Error("Nonempty selection")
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
    if (await selected.count() !== index || await search.inputValue() !== selection.item.name) throw Error("Stale selection")
    await row.getByRole("button", { name: /^(Use module|Gunakan modul)$/i })
      .and(page.locator('button[type="button"]' + usable)).click({ timeout })
    await guard()
    await verifyLink(slots.nth(index), selection)
    await guard()
    await toggles(slots.nth(index), selection.settings, true)
  }

  await guard()
  if (await selected.count() !== plan.modules.length || await title.inputValue() !== plan.settings.Title) throw Error("Assessment mismatch")
  for (const [index, selection] of plan.modules.entries()) {
    const slot = slots.nth(index)
    await verifyLink(slot, selection)
    const metadata = (await slot.innerText()).replace(selection.item.name, "")
    const actual = moduleTotals([{ ...selection.item, metadata }])
    if (actual.partialQuestions || actual.partialMinutes || actual.questions !== selection.questions ||
      actual.minutes !== selection.minutes) throw Error("Incorrect totals")
    await toggles(slot, selection.settings, false)
  }
  await toggles(form, settings, false)
  for (const [key, expected] of Object.entries(timing)) {
    const actual = await field(form, key).evaluate((node, key) =>
      node instanceof HTMLSelectElement && ["Start", "Deadline"].includes(key)
        ? node.selectedOptions[0].label : (node as HTMLInputElement).value, key, { timeout })
    if (actual !== expected) throw Error("Incorrect timing")
  }
  await guard()
}
