import type { Locator, Page } from "playwright-core"
import { scoringButtons, starterOption, type weightedEditor } from "./weighted.cjs"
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
export function promptFrame(form: Locator) {
  return form.locator('iframe[title*="Rich Text Area" i]:visible').contentFrame().locator("body")
}

async function dismissLeverPromotion(page: Page, button: Locator) {
  // The captured Indonesian card has an unnamed SVG close button. Scope its
  // exact icon to the Lever card so other icon-only actions never qualify.
  const card = page.locator('div:visible:has(> img[src="/images/lever-algo-logo.png"])')
    .filter({ has: page.getByRole("heading", { name: /^Algobash Sekarang Terintegrasi dengan Lever ATS!/i }) })
    .filter({ has: page.getByRole("link", { name: "Kunjungi Menu Integrasi", exact: true })
      .and(page.locator('a[href="/configurations/integrations"]')) })
  const icon = card.locator("> button")
    .and(page.locator('button:has(> svg > path[d="M6 18L18 6M6 6l12 12"])'))
    .and(page.getByRole("button", { name: "", exact: true }))
  const linked = page.locator("aside:visible").filter({
    has: page.locator('a[href="/integrations/lever"]:visible').filter({ hasText: /\bLever ATS\b/i }),
  })
  const named = linked.getByRole("button", { name: /^(Close|Tutup|Dismiss|×|✕|✖)$/i })
  const dismiss = icon.or(named)
    .and(page.locator('button:not(a *, dialog *, [role=dialog] *, [role=alertdialog] *, [aria-modal=true] *, [type=submit], [form], form *)'))
  const promotion = card.or(linked)
  if (await promotion.count() !== 1) throw Error()
  const banner = await promotion.elementHandle()
  try {
    const covered = await button.evaluate((target, banner) => {
      const rect = target.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      if (!hit || banner.contains(target) || hit.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')) return false
      // A shared wrapper can contain both the card and an unrelated notice's close button.
      for (let node: Element | null = hit; node; node = node.parentElement) {
        if (node === banner) return true
        if (getComputedStyle(node).position === "fixed") return false
      }
      return false
    }, banner)
    if (!covered) throw Error()
    if (await dismiss.count() !== 1) throw Error()
    const control = await dismiss.elementHandle({ timeout: 1000 })
    try {
      if (!await banner.evaluate((node, control) => node.contains(control), control)) throw Error()
      await control.click({ timeout: 1000 })
    } finally {
      await control.dispose()
    }
    // A new promotion can appear, but never click the same persistent banner twice.
    await banner.waitForElementState("hidden", { timeout: 1000 })
  } finally {
    await banner.dispose()
  }
}

export function questionEditor(page: Page, form: Locator, weighted: ReturnType<typeof weightedEditor> | undefined,
  evidence: (field: string) => void, guard: () => Promise<void>, verify: () => Promise<void>) {
  const frame = promptFrame(form)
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
    const selected = page.locator(':disabled,[aria-disabled=true],[aria-current=true],[aria-selected=true]')
    // Navigation can be disabled as a group while the previous frame is still visible.
    await target.and(selected).waitFor()
    await numbers.and(selected).nth(1).waitFor({ state: "hidden" })
    if (!await target.and(selected).isVisible()) throw Error()
    if ((await target.innerText()).trim() !== String(index + 1)) throw Error()
    evidence("Question")
    await frame.waitFor()
    await guard()
  }

  const defaultPrompt = "Write your description here ...."
  let stockStarter = false
  async function starter(first: boolean, entering = false) {
    evidence("Question")
    await frame.waitFor()
    const prompt = await frame.innerText()
    if (prompt && !(weighted && prompt === defaultPrompt)) throw Error()
    if (first && entering && !!prompt !== stockStarter) throw Error()
    evidence("Options")
    const values = await inputs.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))
    // Added questions can show the stock prompt with no options.
    const defaults = weighted && (first ? values.length === 2 && values.every(starterOption) : values.length === 0)
    if ((!defaults && (prompt || values.some(Boolean))) ||
      (await scores.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))).some(Boolean)) throw Error()
    evidence("Answer")
    const selected = await radios.evaluateAll(nodes => nodes.map(node => node.matches(":checked")))
    if (first && !entering && prompt && weighted) {
      // Only the complete, untouched starter on a newly allocated Module qualifies.
      if (await weighted.title.inputValue() !== "Untitled Module" || selected.length !== 2 ||
        !selected[0] || selected[1] || await readMode() !== "Single") throw Error()
      stockStarter = true
    }
    const defaultAnswer = first && stockStarter && await readMode() === "Single"
    if (selected.some((checked, i) => checked !== (defaultAnswer && i === 0)) ||
      (defaultAnswer && selected.length !== 2)) throw Error()
    return { prompt, defaultAnswer }
  }

  async function associations({ mode, options }: Question) {
    evidence(mode === "Single" ? "Answer" : "Scoring")
    if (weighted) {
      const rows = await weighted.rows.evaluateAll((rows, mode) => rows.map(row => ({
        label: row.querySelector("td")?.innerText.trim(),
        texts: row.querySelectorAll("input[type=text]").length,
        keys: row.querySelectorAll(mode === "Single" ? "input[type=radio]" : "input[type=number]").length,
      })), mode)
      if (rows.length !== options.length) throw Error()
      for (const [i, row] of rows.entries()) {
        if (row.label !== letters[i] + "." || row.texts !== 1) throw Error()
        if (row.keys !== 1) {
          if (mode === "Weighted") evidence("Score " + letters[i])
          throw Error()
        }
      }
    } else {
      const labels = await inputs.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")))
      const keys = mode === "Single" ? await radios.evaluateAll(nodes => nodes.map(n => n.getAttribute("value"))) :
        await scores.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label")?.replace(/^Score /, "")))
      if (labels.length !== options.length || labels.some((label, i) => label !== letters[i])) throw Error()
      const mismatch = labels.findIndex((label, i) => keys[i] !== label)
      if (mismatch >= 0 && mode === "Weighted") evidence("Score " + letters[mismatch])
      if (mismatch >= 0 || keys.length !== options.length) throw Error()
    }
  }

  async function readMode() {
    if (!weighted) return scoring.evaluate(node => (node as HTMLSelectElement).selectedOptions[0]?.label)
    const disabled = page.locator(':disabled,[aria-disabled=true]')
    const single = await weighted.button(scoringButtons.Single).and(disabled).count()
    const points = await weighted.button(scoringButtons.Weighted).and(disabled).count()
    if (single + points !== 1) throw Error()
    return single ? "Single" : "Weighted"
  }

  async function enterInput(field: Locator, type: "text" | "number", value: string, initial = "") {
    // Empty option textboxes can carry aria-disabled while accepting input.
    const editable = type === "number" ? "input:enabled:not([readonly],[aria-disabled=true])" : "input:enabled:not([readonly])"
    await field.and(page.locator(editable)).waitFor()
    const url = page.url()
    await guard()
    // A disabled field may populate while Playwright waits. Check and write
    // the same element in one browser task, including after focus handlers.
    await field.evaluate((input, { url, value, initial, type }) => {
      if (!(input instanceof HTMLInputElement) || location.href !== url) throw Error()
      input.focus()
      if (location.href !== url || !input.isConnected || document.activeElement !== input ||
        input.type !== type || input.matches(":disabled,[readonly]") ||
        (type === "number" && input.getAttribute("aria-disabled") === "true") ||
        input.validity.badInput || input.value !== initial) throw Error()
      // Use the native setter so controlled inputs see the change on input.
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(input, value)
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }))
      input.dispatchEvent(new Event("change", { bubbles: true }))
      input.blur()
    }, { url, value, initial, type })
  }

  async function addOption(index: number) {
    const action = "Add option " + letters[index]
    evidence(action)
    await guard()
    const button = form.getByRole("button", { name: /^(Add option|Tambah pilihan|Tambahkan Opsi)$/i })
    // Retry only the actionability check, never a click that could have added a row.
    for (let dismissed = 0; ; dismissed++) {
      try {
        await button.click({ trial: true, timeout: 750 })
        break
      } catch (error) {
        if (dismissed >= 2) throw error
        await guard()
        await dismissLeverPromotion(page, button)
        evidence("Workspace for option " + letters[index])
        await verify()
        evidence(action)
        await guard()
        const count = await inputs.count()
        if (count === index + 1) return
        if (count !== index) throw Error()
      }
    }
    // Playwright may otherwise wait and resolve a replacement after the trial.
    // Check identity, row count and the hit target in the same task as dispatch.
    const target = await button.elementHandle()
    try {
      const url = page.url()
      await guard()
      await inputs.evaluateAll((rows, { target, index, url }) => {
        if (location.href !== url) throw Error()
        if (rows.length === index + 1) return
        if (rows.length !== index || !(target instanceof HTMLElement) || !target.isConnected ||
          !target.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
          target.closest(":disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true]")) throw Error()
        const rect = target.getBoundingClientRect()
        if (!target.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw Error()
        target.click()
      }, { target, index, url })
    } finally {
      await target.dispose()
    }
  }

  // innerText alone cannot distinguish stock content from a manual image or link.
  async function stockMarkup() {
    evidence("Question")
    const markup = await frame.innerHTML()
    if (markup !== defaultPrompt && markup !== `<p>${defaultPrompt}</p>`) throw Error()
    return markup
  }

  async function enter(q: Question, first: boolean, recoveredMarkup?: string) {
    evidence("Scoring")
    await guard()
    if (weighted) {
      const choice = weighted.button(scoringButtons[q.mode])
      if (await choice.isEnabled()) await choice.click()
      await choice.and(page.locator(':disabled,[aria-disabled=true]')).waitFor()
    } else await scoring.selectOption({ label: q.mode })
    if (await readMode() !== q.mode) throw Error()
    const initialQuestion = await starter(first, true)
    evidence("Question")
    await guard()
    await writePrompt(frame, q.prompt, initialQuestion.prompt, guard, recoveredMarkup)
    const initialScores: string[] = []
    for (const [index, value] of q.options.entries()) {
      evidence(letters[index])
      if (await inputs.count() === index) {
        await addOption(index)
        evidence(letters[index])
        if (weighted && q.mode === "Weighted") {
          evidence("Score " + letters[index])
          const initial = await scores.nth(index).inputValue()
          if (initial !== "" && initial !== "0") throw Error()
          initialScores[index] = initial
          evidence(letters[index])
        }
      } else await guard()
      const input = inputs.nth(index)
      const initial = await input.inputValue()
      if (initial && !(weighted && first && starterOption(initial, index))) throw Error()
      await enterInput(input, "text", value, initial)
    }
    await associations(q)
    if (q.mode === "Single") {
      const index = letters.indexOf(q.answer)
      await radios.nth(index).click({ trial: true })
      const url = page.url()
      await guard()
      await radios.evaluateAll((nodes, { url, index, count, defaultAnswer }) => {
        const target = nodes[index]
        if (location.href !== url || nodes.length !== count || !(target instanceof HTMLInputElement) ||
          target.matches(":disabled,[aria-disabled=true]") ||
          nodes.some((node, i) => node.matches(":checked") !== (defaultAnswer && i === 0))) throw Error()
        if (!target.checked) target.click()
      }, { url, index, count: q.options.length, defaultAnswer: initialQuestion.defaultAnswer })
    } else for (const [i, value] of q.scores.entries()) {
      evidence("Score " + letters[i])
      await enterInput(scores.nth(i), "number", value, initialScores[i])
    }
  }

  async function compare(q: Question) {
    // The question can be selected before TinyMCE hydrates its empty body.
    evidence("Question")
    await frame.filter({ hasText: /\S/ }).waitFor()
    await guard()
    evidence("Scoring")
    const mode = await readMode()
    if (!mode) throw Error()
    if (mode !== q.mode) return { expected: q.mode, observed: mode }
    evidence("Question")
    const prompt = await readPrompt(frame)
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
  async function untouchedNext() {
    return !!weighted && await readMode() === "Single" && !await weighted.rows.count() &&
      !await scores.count() && await frame.innerText() === defaultPrompt
  }
  return { active, numbers, starter, enter, compare, untouchedNext, stockMarkup }
}

export async function writePrompt(frame: Locator, prompt: string, initial: string, guard: () => Promise<void>, emptyMarkup?: string) {
  // Chromium fill inserts an extra line for empty paragraphs in contenteditable.
  await frame.focus()
  await guard()
  await frame.evaluate((body, { prompt, initial, emptyMarkup }) => {
    // TinyMCE can adopt a body created in the parent window.
    if (body !== document.body || !document.body.isContentEditable) throw Error()
    if (emptyMarkup === undefined ? document.body.innerText !== initial : body.innerHTML !== emptyMarkup) throw Error()
    // TinyMCE trims spaces after line breaks in ordinary inline elements.
    const text = document.createElement("pre")
    text.style.whiteSpace = "pre-wrap"
    text.style.font = "inherit"
    text.textContent = prompt
    body.replaceChildren(text)
    body.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }))
  }, { prompt, initial, emptyMarkup })
  await frame.blur()
}

export function readPrompt(frame: Locator) {
  return frame.evaluate(body => {
    // innerText omits diagrams and other content the workbook cannot verify.
    // Check the markup and read the text in the same browser task.
    if (body.querySelector("*:not(p,br,pre,span,div)")) throw Error()
    // Plain text can reopen as text nodes and BRs without its original CSS.
    const nodes = Array.from(body.childNodes)
    if (nodes.every(node => node.nodeType === Node.TEXT_NODE || node.nodeName === "BR")) {
      return nodes.map(node => node.nodeName === "BR" ? "\n" : node.textContent).join("")
    }
    return (body as HTMLElement).innerText
  })
}
