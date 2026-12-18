import type { Locator, Page } from "playwright-core"
import { scoringButtons, type weightedEditor } from "./weighted.cjs"
import { letters } from "./workbook-validation.js"

export function questionFields(question: Record<string, string>) {
  const options = letters.map(letter => question[letter]).filter(value => value.trim())
  const answer = question.Answer.trim().toUpperCase()
  const mode = question.Scoring.trim()
  if (!question.Question.trim() || options.length < 2 || options.some((value, i) => value !== question[letters[i]])) throw Error()
  const scores = options.map((_, i) => question["Score " + letters[i]].trim())
  if (mode === "Weighted") {
    if (answer || scores.some(s => !s || !Number.isFinite(Number(s)) || Number(s) < 0) ||
      !scores.some(s => Number(s) > 0)) throw Error()
  } else if (mode !== "Single" || !/^[A-H]$/.test(answer) || letters.indexOf(answer) >= options.length) throw Error()
  return { prompt: question.Question, options, answer, mode, scores: scores.map(s => String(Number(s))) } as const
}

type Question = ReturnType<typeof questionFields>
export function questionEditor(page: Page, form: Locator, weighted: ReturnType<typeof weightedEditor> | undefined,
  evidence: (field: string) => void, guard: () => Promise<void>) {
  const frame = form.locator('iframe[title*="Rich Text Area" i]:visible').contentFrame().locator("body")
  const group = form.getByRole("group", { name: /^(Options|Pilihan)$/i })
  const inputs = weighted?.inputs ?? group.getByRole("textbox")
  const radios = weighted?.radios ?? group.getByRole("radio")
  const scores = (weighted?.rows ?? group).getByRole("spinbutton")
  const scoring = form.getByLabel("Scoring", { exact: true }).filter({ visible: true })
  const numbers = weighted?.questions ?? form.getByRole("navigation", { name: /^(Questions|Soal)$/i })
    .getByRole("button", { name: /^\d+$/ })

  async function active(index: number) {
    evidence("Questions")
    const target = numbers.nth(index)
    await target.and(page.locator(':disabled,[aria-disabled=true],[aria-current=true],[aria-selected=true]')).waitFor()
    if ((await target.innerText()).trim() !== String(index + 1)) throw Error()
    evidence("Question")
    await frame.waitFor()
    await guard()
  }

  async function starter(first: boolean) {
    evidence("Question")
    await frame.waitFor()
    if (await frame.innerText()) throw Error()
    evidence("Options")
    const values = await inputs.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))
    const defaults = weighted && first && values.length === 2 && values[0] === "Choice 1" && values[1] === "Choice 2"
    if ((!defaults && values.some(Boolean)) || await radios.filter({ visible: true }).and(page.locator(":checked")).count() ||
      (await scores.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))).some(Boolean)) throw Error()
  }

  async function associations({ mode, options }: Question) {
    evidence(mode === "Single" ? "Answer" : "Scoring")
    if (weighted) {
      const labels = await weighted.rows.evaluateAll((rows, mode) => rows.map(row =>
        row.querySelectorAll("input[type=text]").length === 1 &&
        row.querySelectorAll(mode === "Single" ? "input[type=radio]" : "input[type=number]").length === 1
          ? row.querySelector("td")?.innerText.trim() : undefined), mode)
      if (labels.length !== options.length || labels.some((label, i) => label !== letters[i] + ".")) throw Error()
    } else {
      const labels = await inputs.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")))
      const keys = mode === "Single" ? await radios.evaluateAll(nodes => nodes.map(n => n.getAttribute("value"))) :
        await scores.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label")?.replace(/^Score /, "")))
      if (labels.length !== options.length || keys.length !== options.length ||
        labels.some((label, i) => label !== letters[i] || keys[i] !== label)) throw Error()
    }
  }

  async function enter(q: Question, first: boolean) {
    evidence("Scoring")
    await guard()
    if (weighted) {
      const choice = weighted.button(scoringButtons[q.mode])
      if (await choice.isEnabled()) await choice.click()
      await choice.and(page.locator(':disabled,[aria-disabled=true]')).waitFor()
    } else await scoring.selectOption({ label: q.mode })
    await starter(first)
    evidence("Question")
    await guard()
    // Chromium fill inserts an extra line for empty paragraphs in contenteditable.
    await frame.focus()
    await guard()
    await frame.evaluate((body, prompt) => {
      if (!(body instanceof HTMLElement) || !body.isContentEditable || body.innerText) throw Error()
      body.innerText = prompt
      body.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }))
    }, q.prompt)
    await frame.blur()
    for (const [index, value] of q.options.entries()) {
      evidence(letters[index])
      await guard()
      if (await inputs.count() === index) {
        await form.getByRole("button", { name: /^(Add option|Tambah pilihan|Tambahkan Opsi)$/i }).click()
      }
      const input = inputs.nth(index)
      await input.focus()
      await guard()
      const initial = await input.inputValue()
      if (initial && !(weighted && first && index < 2 && initial === "Choice " + (index + 1))) throw Error()
      await input.press("ControlOrMeta+a")
      await guard()
      await page.keyboard.insertText(value)
      await input.press("Tab")
    }
    await associations(q)
    if (q.mode === "Single") {
      await guard()
      await radios.nth(letters.indexOf(q.answer)).check()
    } else for (const [i, value] of q.scores.entries()) {
      evidence("Score " + letters[i])
      await guard()
      if (await scores.nth(i).inputValue()) throw Error()
      await guard()
      await scores.nth(i).fill(value)
      await scores.nth(i).blur()
    }
  }

  async function compare(q: Question) {
    evidence("Scoring")
    const mode = weighted ? await weighted.button(scoringButtons.Single).isDisabled() ? "Single" :
      await weighted.button(scoringButtons.Weighted).isDisabled() ? "Weighted" : undefined :
      await scoring.evaluate(node => (node as HTMLSelectElement).selectedOptions[0]?.label)
    if (!mode) throw Error()
    if (mode !== q.mode) return { expected: q.mode, observed: mode }
    evidence("Question")
    const prompt = await frame.innerText()
    if (prompt !== q.prompt) return { expected: q.prompt, observed: prompt }
    evidence("Options")
    const count = await inputs.count()
    if (count !== q.options.length) return { expected: String(q.options.length), observed: String(count) }
    for (const [i, expected] of q.options.entries()) {
      evidence(letters[i])
      const observed = await inputs.nth(i).inputValue()
      if (observed !== expected) return { expected, observed }
    }
    await associations(q)
    if (q.mode === "Single") {
      const checked = await radios.evaluateAll(nodes => nodes.flatMap((node, index) =>
        (node as HTMLInputElement).checked ? ["ABCDEFGH"[index]] : []))
      if (checked.join() !== q.answer) return { expected: q.answer, observed: checked.join(", ") }
    } else for (const [i, expected] of q.scores.entries()) {
      evidence("Score " + letters[i])
      const observed = await scores.nth(i).inputValue()
      if (!observed.trim() || Number(observed) !== Number(expected)) return { expected, observed }
    }
  }
  return { active, numbers, starter, enter, compare }
}
