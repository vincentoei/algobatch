import { moduleKey } from "./module-key"
import type { Workspace } from "./workspace.cjs"
import type { ExistingModule } from "./library.cjs"
import type { WorkbookDraft } from "./workbook"
import { moduleNameKey } from "./workbook-validation"

export type { Workspace } from "./workspace.cjs"

type Fields = Record<string, string>
function rows(draft: WorkbookDraft, name: string) {
  const sheet = draft.sheets.find(sheet => sheet.name === name)!
  return sheet.rows.map(({ number, values }) => {
    const fields: Fields = Object.fromEntries(sheet.headers.map((key, i) => [key, String(values[i] ?? "")]))
    return { number, fields, ref: moduleNameKey(fields.Ref ?? "") }
  })
}

function creationIssues(live: Workspace, settings: Fields, questions: Fields[]) {
  const issues = new Set<string>()
  function check(field: string, value: string) {
    if (!value.trim() || !live.choices[field]?.includes(value.trim())) issues.add(field)
  }
  const type = settings.Type.trim()
  if (!live.operations.includes(type)) issues.add(type)
  if (Number(settings.Minutes) > (live.limits.Minutes ?? 0)) issues.add("Minutes")
  if (!questions.length || questions.length > (live.limits.Questions ?? 0)) issues.add("Questions")
  for (const key of ["Language", "Category", "Difficulty"]) check(key, settings[key])
  for (const position of settings.Positions.split("|")) check("Positions", position)
  if (type === "Multiple Choice") {
    for (const key of ["Randomize Questions", "Randomize Options"]) check(key, settings[key])
    for (const question of questions) {
      check("Scoring", question.Scoring)
      const count = [..."ABCDEFGH"].filter(letter => question[letter].trim()).length
      if (count > (live.limits.Options ?? 0)) issues.add("Options")
    }
  } else {
    if (questions.length !== 1 || !questions[0]?.Question.trim()) issues.add("Question")
    for (const key of ["Randomize Questions", "Randomize Options"]) {
      if (settings[key].trim()) issues.add(key)
    }
    for (const question of questions) {
      check("Format", question.Format)
      const mode = question["AI Scoring"].trim() || "None"
      check("AI Scoring", mode)
      // AI credit and language prerequisites cannot yet be verified read-only.
      if (mode !== "None" || question["AI Guidance"].trim()) issues.add("AI Scoring")
    }
  }
  return [...issues]
}

export type Decision = {
  action: "reuse" | "remove" | "revision"
  key?: string
  name?: string
  exclude?: boolean
  acknowledged?: boolean
}
export type Decisions = Record<number, Decision>

function identical(item: ExistingModule, type: string, questions: Fields[]) {
  const content = item.content
  return !!content && content.type === type && questions.length > 0 && content.questions.length === questions.length &&
    questions.every((question, index) => Object.entries(question).every(([key, value]) =>
      key === "Ref" || content.questions[index][key] === value))
}

export function previewPlan(draft: WorkbookDraft, live: Workspace, decisions: Decisions = {}) {
  if (!draft.preview.ok) throw Error("Invalid workbook")
  const assessment = rows(draft, "Assessment")[0]?.fields
  const entries = rows(draft, "Modules")
  const imported = [...rows(draft, "Multiple Choice"), ...rows(draft, "Essay")]
  const taken = new Set([...live.library.map(item => item.name), ...entries.map(row => draft.moduleNaming(row.number)!.name)]
    .map(moduleNameKey))
  const modules = entries.map(({ number, fields, ref }) => {
    const { name, isNew } = draft.moduleNaming(number)!
    const questions = imported.filter(row => row.ref === ref).map(row => row.fields)
    const matches = live.library.filter(item => moduleNameKey(item.name) === moduleNameKey(name)
      && (isNew || item.source === moduleNameKey(fields.Source)))
      .map(item => ({ ...item, recommended: identical(item, fields.Type.trim(), questions) }))
    const collision = isNew && matches.length > 0
    let revision: string | undefined
    if (collision) {
      const base = name.trim().replace(/\s+v\d+$/i, "")
      let version = 2
      do { revision = base + " v" + version++ } while (taken.has(moduleNameKey(revision)))
      taken.add(moduleNameKey(revision))
    }
    const decision = decisions[number]
    const action = decision?.action ?? (isNew ? "create" : "reuse")
    const settings: Fields = { ...fields, Name: name }
    const issues: string[] = []
    const selected = action === "reuse" ? matches.find(item => moduleKey(item) === decision?.key) : undefined
    const exclude = action === "reuse" || action === "remove"
    if (exclude && questions.length && !decision?.exclude) issues.push("exclude")
    if (action === "reuse") {
      if (!live.operations.includes("Reuse")) issues.push("reuse")
      if (!selected) issues.push("identity")
      else if (!selected.recommended && !decision?.acknowledged) issues.push("acknowledge")
    } else if (action !== "remove") {
      if (action === "revision" && revision && revision === decision?.name) settings.Name = revision
      else if (collision || action === "revision") issues.push("collision")
      issues.push(...creationIssues(live, settings, questions))
    }
    return { number, name, ref, action, matches, revision, selected, issues,
      settings: exclude ? undefined : settings, questions: exclude ? [] : questions,
      excluded: exclude && decision?.exclude ? questions.length : 0, imported: questions.length }
  })
  const issues: string[] = []
  const active = modules.filter(module => module.action !== "remove")
  if (!active.length || (assessment && active.length > (live.limits.Modules ?? 0))) issues.push("Modules")
  if (assessment) {
    if (!live.operations.includes("Assessment")) issues.push("Assessment")
    for (const key of ["Webcam", "Screen"]) {
      if (!live.choices[key]?.includes(assessment[key].trim())) issues.push(key)
    }
    if (assessment.Deadline.trim()) issues.push("Deadline")
  } else if (!active.some(module => module.settings)) issues.push("empty")
  const { library, ...workspace } = live
  return structuredClone({ workspace, manual: assessment ? ["review"] : [], decisions, warnings: draft.preview.warnings, modules, assessment, issues, ready: !issues.length && modules.every(module => !module.issues.length) })
}

type Plan = ReturnType<typeof previewPlan>
export async function approvePlan(reviewed: Plan, fresh: Plan) {
  const snapshot = JSON.stringify(reviewed)
  if (!reviewed.ready || snapshot !== JSON.stringify(fresh)) return
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot))
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
  return Object.freeze({ snapshot, fingerprint })
}
