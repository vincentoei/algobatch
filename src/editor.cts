import { reopen } from "./reopen.cjs"
import { essayType, runEssay } from "./essay.cjs"
import { errors } from "playwright-core"
import { searchLibrary } from "./library.cjs"
import { allocation, weightedEditor } from "./weighted.cjs"
import { questionEditor, questionFields } from "./questions.cjs"
import type { Locator, Page } from "playwright-core"
import type { CreationResult, Difference } from "./preload.cjs"
import type { singleCreation } from "./preview.js"

export type Creation = NonNullable<ReturnType<typeof singleCreation>>
export type Progress = (phase: "writing" | "checking" | "verified", question: number) => void
export type OpenQuestion = { number: number, id: string }
const checkpoints = ["created", "picker", "picked", "question", "entered", "saving", "saved", "verified", "restoring"] as const
export type ModuleStage = typeof checkpoints[number] | "changed" | "intent"
export function moduleStage(value: unknown): ModuleStage {
  if (value === "changed" || value === "intent") return value
  const stage = checkpoints.find(stage => stage === value)
  if (!stage) throw Error()
  return stage
}
export type Checkpoint = (stage: typeof checkpoints[number], url: string, opened?: OpenQuestion) => void

export function editorId(href: string) {
  const url = new URL(href)
  if (url.origin !== "https://team2.algobash.com" || url.username || url.password || url.hash ||
    !/^\/modules\/edit(?:\/weighted)?\/?$/.test(url.pathname) ||
    url.searchParams.getAll("moduleId").length !== 1 || url.searchParams.getAll("questionId").length > 1 ||
    (url.searchParams.has("questionId") && !/^[\w-]+$/.test(url.searchParams.get("questionId")!)) ||
    [...url.searchParams.keys()].some(key => !["moduleId", "questionId"].includes(key))) return
  const id = url.searchParams.get("moduleId")!
  if (/^[\w-]+$/.test(id)) return id
}

const type = /^(Multiple Choice|Pilihan Ganda)$/i
const positions = /^(Positions|Posisi)$/i
const save = /^(save|simpan)$/i
const textFields = ["Name", "Minutes", "Description", "Instructions"]
const selects = ["Language", "Difficulty", "Category", "Randomize Questions", "Randomize Options"]

export function approvedFields({ settings, questions }: Creation) {
  const jobs = settings.Positions.split("|").map(job => job.trim())
  return { questions: settings.Type.trim() === "Essay" ? [] : questions.map(questionFields), jobs }
}

export type ModuleOperation =
  | { kind: "create", existing: Set<string>, weighted: boolean, intent: () => void, blockedBeforeClick: () => void }
  | { kind: "reconcile", url: string, weighted: boolean, stage?: ModuleStage, opened?: OpenQuestion, restore?: boolean }

export async function runModule(page: Page, creation: Creation, operation: ModuleOperation, allocate: () => Promise<string | false>,
  verify: (picker?: boolean) => Promise<void>, checkpoint: Checkpoint, progress?: Progress): Promise<CreationResult> {
  const { settings } = creation
  const { questions, jobs } = approvedFields(creation)
  const expected: Record<string, string> = { ...settings, Minutes: String(Number(settings.Minutes)) }
  const weighted = operation.weighted ? weightedEditor(page) : undefined
  const essay = settings.Type.trim() === "Essay"
  const form = weighted ? page.locator("body") : page.getByRole("form", { name: essay ? essayType : type })
  const field = (key: string) => form.getByLabel(key, { exact: true }).filter({ visible: true })
  const saved = /^(Module saved|Module saved successfully|Modul berhasil disimpan|Berhasil menyimpan modul|Modul Anda sudah tersimpan, klik di sini untuk melihat pratinjau)[.!]?$/i
  const confirmation = weighted ? page.getByText(saved).filter({ visible: true }) : page.getByRole("status").filter({ hasText: saved })
  const alerts = page.locator('[role=alert]:visible,[role=alertdialog]:visible')
  let discrepancy: Difference | undefined
  let question: number | undefined
  let currentQuestionUrl: string | undefined
  let evidence = "moduleId"
  let url: string | undefined
  try {
    await verify()
    async function guard() {
      if (await alerts.count()) throw Error()
      if (page.url() !== currentQuestionUrl) {
        evidence = "moduleId"
        throw Error()
      }
    }
    const editor = questionEditor(page, form, weighted, field => { evidence = field }, guard, verify)
    const ready = weighted?.title ?? form
    let start = 0
    let stockMarkup: string | undefined
    if (operation.kind === "reconcile") {
      url = operation.url
      const captured = editorId(url)
      if (!captured) throw Error()
      if (essay) await reopen(page, url)
      else {
        await openCaptured(url)
        // A blank form alone cannot prove ownership or rule out a pending save.
        const beforeQuestions = operation.stage === "created" || operation.stage === "picked"
        if (!weighted || !beforeQuestions || await weighted.read("Name") !== "Untitled Module" ||
          !await weighted.positions.isVisible()) {
          const result = await compareSaved(url, operation.stage === "entered" && weighted ? operation.opened : undefined)
          if (result.state !== "resume") return result
          start = result.questionIndex
        } else {
          evidence = "Positions"
          if (await weighted.button(jobs[0]).count()) throw Error()
          for (const [key, value] of Object.entries({ Minutes: "15", Difficulty: "None", Category: "", Language: "English" })) {
            evidence = key
            if (await weighted.read(key) !== value) throw Error()
          }
        }
      }
    } else {
      const source = !await alerts.count() && await allocate()
      if (!source) {
        operation.blockedBeforeClick()
        return { state: "changed" }
      }
      await page.waitForURL(target => !!editorId(target.href), { waitUntil: "commit" })
      // A manually opened draft can also have a new ID. Only follow the
      // allocation click or the weighted editor's intermediate redirect.
      const draft = await page.evaluate(() => ({ url: location.href, from: document.referrer }))
      const allocated = editorId(draft.url)
      if (!allocated || operation.existing.has(allocated) || page.url() !== draft.url ||
        (draft.from !== source && !(weighted && draft.from === allocation))) return { state: "changed" }
      url = draft.url
      checkpoint("created", url)
    }
    const id = editorId(url)!
    async function checkIdentity(picker = false) {
      evidence = "moduleId"
      await verify(picker)
      const current = page.url()
      if (!url || editorId(current) !== editorId(url)) throw Error()
      return current
    }
    async function dispatch(button: Locator, stage?: "picker" | "saving" | "question") {
      await button.click({ trial: true })
      const current = await checkIdentity(stage === "picker" || stage === "question")
      await guard()
      if (stage) checkpoint(stage, url!)
      // Playwright can wait or resolve a new target after an identity check.
      // Keep the final URL guard and dispatch in the same browser task.
      await button.evaluate((element, expectedUrl) => {
        if (location.href !== expectedUrl || !(element instanceof HTMLElement) ||
          !element.isConnected || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
          element.closest(":disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true]")) throw Error()
        element.click()
      }, current)
    }
    async function pickPositions() {
      await (weighted?.positions ?? form.getByRole("button", { name: positions })).click()
      const dialog = weighted?.dialog ?? page.getByRole("dialog", { name: positions })
      for (const job of jobs) {
        if (weighted) await dialog.getByRole("button", { name: job, exact: true }).click()
        else await dialog.getByRole("checkbox", { name: job, exact: true }).check()
      }
      await dispatch(dialog.getByRole("button", { name: save }), "picker")
      evidence = "Positions"
      await dialog.waitFor({ state: "hidden" })
      checkpoint("picked", url!)
    }
    if (essay) {
      const guardEssay = async () => {
        currentQuestionUrl = await checkIdentity()
        if (currentQuestionUrl !== url) throw Error()
        await guard()
      }
      return await runEssay(creation, url, {
        recovery: operation.kind === "reconcile" ? operation.restore ? "restore" : "read" : undefined,
        form, field, confirmation, pickPositions, guard: guardEssay, checkpoint, progress, jobs,
        picked: form.getByRole("status", { name: positions }),
        save: (target) => dispatch(target.getByRole("button", { name: save }), "saving"),
      })
    }
    if (!start) {
      await ready.waitFor()
      await weighted?.waitForStarter(field => { evidence = field })
      currentQuestionUrl = await checkIdentity()
      evidence = "Questions"
      if (await editor.numbers.count() !== 1) throw Error()
      if (!weighted) {
        for (const key of textFields) {
          evidence = key
          if (await field(key).inputValue()) throw Error()
        }
      }
      if (questions.length > 1 || operation.kind === "reconcile") await editor.active(0)
      if (questions.length > 1) question = 1
      const initial = await editor.starter(true)
      if (operation.kind === "reconcile") {
        stockMarkup = await editor.stockMarkup()
        if (!initial.defaultAnswer || await confirmation.count()) throw Error()
        await checkIdentity()
        await guard()
        checkpoint("restoring", url)
      }
      question = undefined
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
      await pickPositions()
      await checkIdentity()
    }
    for (let index = start; index < questions.length; index++) {
      const q = questions[index]
      question = questions.length > 1 ? index + 1 : undefined
      progress?.("writing", index + 1)
      if (index > start) await advance(index, true)
      await editor.enter(q, index === 0, index === start ? stockMarkup : undefined)
      const mismatch = await editor.compare(q)
      if (mismatch) return difference(mismatch.expected, mismatch.observed)
      await guard()
    }
    question = undefined

    async function advance(index: number, writing: boolean) {
      evidence = "Questions"
      if (writing) {
        if (await editor.numbers.count() !== index) throw Error()
        await dispatch(form.getByRole("button", { name: /^(Add question|Tambah Pertanyaan|Tambah Soal)$/i }))
        const named = page.getByRole("dialog", { name: /^(Pindah Pertanyaan|Switch Question|Change Question)\??$/i })
        const unnamed = page.getByRole("dialog", { name: "", exact: true })
          .filter({ has: page.getByText("Pindah Pertanyaan", { exact: true }) })
          .filter({ has: page.getByText("Pertanyaan Anda belum disimpan. Apakah Anda ingin menyimpan pertanyaan ini terlebih dahulu?", { exact: true }) })
        const pending = named.or(unnamed).filter({ has: page.getByRole("button", { name: /^(Ya|Yes)$/i }) })
        evidence = "confirmation"
        await pending.waitFor()
        await dispatch(pending.getByRole("button", { name: /^(Ya|Yes)$/i }), "question")
        await pending.waitFor({ state: "hidden" })
      } else {
        await dispatch(editor.numbers.nth(index))
      }
      evidence = "Questions"
      const previousId = new URL(currentQuestionUrl!).searchParams.get("questionId")
      await page.waitForURL(next => !!next.searchParams.get("questionId") && next.searchParams.get("questionId") !== previousId)
      currentQuestionUrl = await checkIdentity()
      await editor.active(index)
      if (writing) {
        if (await editor.numbers.count() !== index + 1) throw Error()
        await editor.starter(false)
        const questionId = new URL(currentQuestionUrl).searchParams.get("questionId")
        if (!questionId) throw Error()
        checkpoint("entered", url!, { number: index + 1, id: questionId })
      }
    }

    function difference(expected: string, observed: string): Difference {
      return { state: "difference", field: evidence, question, expected, observed, url }
    }

    async function compare() {
      await checkIdentity()
      for (const key of weighted ? ["Name", "Minutes", "Language", "Difficulty", "Category"] : textFields) {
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
      const count = await editor.numbers.count()
      if (!count) throw Error()
      if (count !== questions.length) return difference(String(questions.length), String(count))
    }

    const mismatch = await compare()
    if (mismatch) return mismatch
    evidence = "confirmation"
    if (await confirmation.count()) throw Error()
    await dispatch(form.getByRole("button", { name: save }), "saving")
    evidence = "confirmation"
    try {
      await confirmation.or(alerts).first().waitFor()
      if (await alerts.count()) {
        await checkIdentity()
        const notices = await alerts.allInnerTexts()
        if (notices.length === 1 && /^(Module rejected|Modul ditolak)[.!]?$/i.test(notices[0].trim()) &&
          !await confirmation.count()) return { state: "rejected", url }
        throw Error()
      }
      checkpoint("saved", url)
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

    async function openCaptured(captured: string) {
      evidence = "moduleId"
      await reopen(page, captured)
      await ready.waitFor()
      if (weighted) {
        evidence = "Questions"
        await weighted.waitForQuestion()
      }
      currentQuestionUrl = await checkIdentity()
    }

    async function reloadAndCompare(captured: string): Promise<CreationResult> {
      await openCaptured(captured)
      const result = await compareSaved(captured)
      if (result.state === "resume") throw Error()
      return result
    }

    async function compareSaved(captured: string, opened?: OpenQuestion): Promise<CreationResult | { state: "resume", questionIndex: number }> {
      const persisted = await compare()
      const count = await editor.numbers.count()
      if (!persisted && count !== questions.length) throw Error()
      const partial = opened?.number === count && count > 1 && count <= questions.length
      // A crash while restoring can also have happened during the final Save.
      const unconfirmed = weighted && operation.kind === "reconcile" &&
        (!operation.stage || operation.stage === "saving" || operation.stage === "restoring")
      if (persisted && !(partial && persisted.field === "Questions")) {
        if (operation.kind === "reconcile" && operation.stage && persisted.field === "Name" && !persisted.observed) {
          return { state: "pending", stage: operation.stage, url: captured }
        }
        return persisted
      }
      for (const [index, q] of questions.slice(0, count).entries()) {
        question = questions.length > 1 ? index + 1 : undefined
        progress?.("checking", index + 1)
        if (index) await advance(index, false)
        else if (questions.length > 1) await editor.active(0)
        const mismatch = await editor.compare(q)
        const issue = mismatch && difference(mismatch.expected, mismatch.observed)
        await checkIdentity()
        await guard()
        // Only the last, already-opened stock question can be unfinished.
        // Never click Add or confirm a previous question save on restart.
        if (issue && partial && !discrepancy && index === count - 1 && await editor.untouchedNext()) {
          if (new URL(currentQuestionUrl!).searchParams.get("questionId") !== opened.id) throw Error()
          stockMarkup = await editor.stockMarkup()
          if (await confirmation.count() || await editor.numbers.count() !== count) throw Error()
          await checkIdentity()
          await guard()
          checkpoint("restoring", captured)
          return { state: "resume", questionIndex: index }
        }
        if (issue) discrepancy ??= issue
        else if (!partial && !unconfirmed) progress?.("verified", index + 1)
      }
      if (discrepancy) return discrepancy
      if (persisted) return persisted
      if (await editor.numbers.count() !== questions.length) throw Error()
      if (unconfirmed) await confirmCompany(editorId(captured)!)
      if (partial || unconfirmed) questions.forEach((_, index) => progress?.("verified", index + 1))
      checkpoint("verified", captured)
      return { state: "verified", url: captured }
    }
  } catch {
    if (/^(Add|Workspace for) option [A-H]$/.test(evidence)) question ??= 1
    return { state: "missing", field: evidence, question, url, discrepancy }
  }
}
