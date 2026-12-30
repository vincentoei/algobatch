import type { Page } from "playwright-core"
import { readPage } from "./library.cjs"
import type { Workspace } from "./workspace.cjs"

export const allocation = "https://team2.algobash.com/modules/edit/weighted"
export const titleField = (page: Page) => page.locator('input[type=text][aria-disabled]:visible:not(table *):not([placeholder])')
export const categoryField = (page: Page) => page.getByPlaceholder(/^(Pilih Kategori|Select Category)$/i)
export const optionRows = (page: Page) => page.locator("tr:visible").filter({ has: page.locator('input[type=text]:visible') })
const questionNumbers = (page: Page) => page.getByRole("button", { name: /^\d+$/ })
export function starterOption(value: string, index: number) {
  return index < 2 && value === "Choice " + (index + 1)
}
export const scoringButtons = {
  Single: /^(1 Jawaban Benar|1 Correct Answer)$/i,
  Weighted: /^(Weighted|Weighted Scoring|Penilaian Skor|Berbobot|Bobot|Skor Berbobot|Poin per Jawaban|Skor per Jawaban)$/i,
}
export const single = (page: Page) => page.getByRole("button", { name: scoringButtons.Single, disabled: true })
export const duration = /^(\d+)(m|j|h)$/
export const difficulty = /^(Tidak Ada|None|Mudah|Easy|Medium|Kompleks|Complex)$/i
export const language = (value: string) => value === "English" ? "EN" : "ID"

export async function closeAccount(page: Page) {
  const menu = page.locator('[role=banner] button:is([aria-label="Menu akun"],[aria-label="Account menu"])[aria-expanded=true]:visible')
  if (await menu.count()) await menu.click()
}

export async function companyMenu(page: Page, verify: () => Promise<void>, name: string) {
  const target = new URL("/modules", allocation)
  target.search = new URLSearchParams({ pageIndex: "1", search: name, group: "company" }).toString()
  const cards = await readPage(page, verify, target, "company")
  await closeAccount(page)
  const menu = page.getByRole("button", { name: /^(Module Baru|Modul Baru|New Module)$/i })
  await menu.click()
  const link = page.getByRole("link", { name: /^(Pilihan Ganda|Multiple Choice)$/i })
    .and(page.locator('a[href="/modules/edit/weighted"]'))
  await link.waitFor()
  if (await link.evaluate(node => (node as HTMLAnchorElement).href) !== allocation) throw Error()
  return { cards, menu, link, target }
}

export async function referenceLink(page: Page, verify: () => Promise<void>, id: string, name: string) {
  const { cards, menu } = await companyMenu(page, verify, name)
  if (cards.filter(card => card.name === name).length !== 1 || !cards.some(card => card.name === name && card.id === id)) throw Error()
  await menu.click()
  const title = page.locator('a[href*="show="]:visible p[title]:visible').and(page.getByTitle(name, { exact: true }))
  // Open only the details for the identity returned by the Company filter.
  await title.evaluate((node, id) => {
    const link = node.closest("a")
    if (!(node instanceof HTMLElement) || !link || new URL(link.href).searchParams.get("show") !== id ||
      new URL(link.href).pathname !== "/modules" || new URL(link.href).origin !== location.origin) throw Error()
    node.click()
  }, id)
  await page.waitForURL(url => url.pathname === "/modules" && url.searchParams.get("show") === id)
  const url = allocation + "?moduleId=" + id
  await page.locator('a[href="/modules/edit/weighted?moduleId=' + id + '"]:visible').waitFor()
  return url
}

export async function readReference(page: Page, id: string, name: string, position: string): Promise<Omit<Workspace, "identity" | "library">> {
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true })
  await single(page).waitFor()
  if (await titleField(page).inputValue() !== name) throw Error()
  const category = await categoryField(page).inputValue()
  await button(position).waitFor()
  await button("1").waitFor()
  const rows = optionRows(page)
  const options = await rows.count()
  if (options < 2 || await rows.locator('input[type=text]:visible').count() !== options ||
    await rows.locator('input[type=radio]:checked').count() !== 1) throw Error()
  const numbers = await questionNumbers(page).allInnerTexts()
  if (!numbers.length || numbers.some((text, i) => text.trim() !== String(i + 1))) throw Error()
  const scoring = ["Single"]
  const weighted = button(scoringButtons.Weighted)
  if (await weighted.count() === 1 && await weighted.isEnabled()) scoring.push("Weighted")
  const languages = []
  for (const value of ["English", "Indonesian"]) {
    if (await button(language(value)).and(page.locator("[aria-selected]")).isEnabled()) languages.push(value)
  }
  // Read the menus without selecting any value on the existing Module.
  await button(duration).click()
  await button(duration).nth(1).waitFor()
  const minutes = new Set((await page.getByRole("button", { name: duration, disabled: false }).allInnerTexts()).map(text => {
    const match = text.trim().match(duration)!
    return Number(match[1]) * (match[2] === "m" ? 1 : 60)
  }))
  await button(difficulty).click()
  await button(difficulty).nth(1).waitFor()
  const levels = new Set((await page.getByRole("button", { name: difficulty, disabled: false }).allInnerTexts())
    .map(value => ({ Mudah: "Easy", Kompleks: "Complex", "Tidak Ada": "None" } as Record<string, string>)[value] ?? value))
  return {
    reference: { id, name, minutes: [...minutes].sort((a, b) => a - b), options,
      // Keep existing single-question approval fingerprints valid.
      ...(numbers.length > 1 && { questions: numbers.length }) },
    limits: {}, minimum: {}, step: {}, multiplePositions: false,
    operations: ["Multiple Choice"],
    choices: { Language: languages, Difficulty: [...levels].sort(), Category: [category], Positions: [position], Scoring: scoring },
  }
}

export function weightedEditor(page: Page) {
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true })
  const title = titleField(page)
  const category = categoryField(page)
  const selectedLanguage = button(/^(EN|ID)$/).and(page.locator('[aria-selected=true]'))
  const minutes = button(duration)
  const level = button(difficulty)
  const positions = button(/^(Pilih (Tag Pekerjaan|Pekerjaan|Posisi|Job)|Select (Job Tags?|Jobs?|Positions?)|Job Positions?|Posisi|Pekerjaan)$/i)
  const dialog = page.locator('[role=dialog]:visible,[aria-modal=true]:visible').filter({ has: page.getByPlaceholder(/^(Cari|Search)$/i) })
  const questions = questionNumbers(page)
  const rows = optionRows(page)
  const inputs = rows.locator('input[type=text]:visible')
  const radios = rows.getByRole("radio")

  async function waitForQuestion() {
    // The new editor renders its title before the question controls.
    await button("1").waitFor()
  }

  async function waitForStarter(evidence: (field: string) => void) {
    evidence("Questions")
    await waitForQuestion()
    evidence("Options")
    await inputs.nth(1).waitFor()
    evidence("Positions")
    await positions.waitFor()
  }

  async function fill(settings: Record<string, string>, evidence: (field: string) => void) {
    evidence("Name")
    const initialTitle = await title.inputValue()
    if (!["", "Untitled Module"].includes(initialTitle)) throw Error()
    evidence("Questions")
    if (await questions.count() !== 1 || !await button("1").isVisible()) throw Error()
    evidence("Options")
    const initial = await inputs.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))
    const defaults = initialTitle === "Untitled Module" && initial.length === 2 &&
      initial.every(starterOption)
    if (initial.length !== 2 || (!defaults && initial.some(Boolean))) throw Error()
    evidence("Name")
    await title.focus()
    await title.press("ControlOrMeta+a")
    await page.keyboard.insertText(settings.Name)
    await title.press("Tab")
    evidence("Language")
    if (await selectedLanguage.innerText() !== language(settings.Language)) {
      await button(language(settings.Language)).and(page.locator("[aria-selected=false]")).click()
    }
    evidence("Minutes")
    if (await read("Minutes") !== settings.Minutes) {
      await minutes.click()
      await button(settings.Minutes === "60" ? /^(60m|1j|1h)$/ : settings.Minutes + "m").click()
    }
    evidence("Difficulty")
    if (await read("Difficulty") !== settings.Difficulty) {
      await level.click()
      const choices: Record<string, RegExp> = { Easy: /^(Easy|Mudah)$/i, Complex: /^(Complex|Kompleks)$/i, None: /^(None|Tidak Ada)$/i }
      await button(choices[settings.Difficulty] ?? settings.Difficulty).click()
    }
    evidence("Category")
    if (await category.inputValue() !== settings.Category) {
      await category.click()
      await button(settings.Category).click()
    }
  }

  async function read(key: string) {
    switch (key) {
      case "Name": return title.inputValue()
      case "Category": return category.inputValue()
      case "Language": return await selectedLanguage.innerText() === "EN" ? "English" : "Indonesian"
      case "Minutes": {
        const match = (await minutes.innerText()).trim().match(duration)!
        return String(Number(match[1]) * (match[2] === "m" ? 1 : 60))
      }
      case "Difficulty": {
        const value = await level.innerText()
        return ({ Mudah: "Easy", Kompleks: "Complex", "Tidak Ada": "None" } as Record<string, string>)[value] ?? value
      }
      default: throw Error()
    }
  }
  return { title, waitForQuestion, waitForStarter, fill, read, positions, dialog, questions, rows, inputs, radios, button }
}
