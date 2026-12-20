import { guidanceText, requiresGuidance } from "./essay-settings.js"
import { randomization, selectionControls } from "./assessment-controls.js"
import { orderedAssembly, pickerReview, moduleMinutes, moduleTotals } from "./assessment.js"
import { multipleChoice, assessmentSettings, assessmentReport, selectionSettings, type Review, uniqueChoice } from "./assessment-settings.js"
import { moduleKey } from "./module-key.js"
import type { Workspace } from "./workspace.cjs"
import type { ExistingModule } from "./library.cjs"
import type { WorkbookDraft } from "./workbook.js"
import { availableRevision, moduleNameKey, revisionBase } from "./workbook-validation.js"

export type { Workspace } from "./workspace.cjs"

type Draft = Pick<WorkbookDraft, "sheets" | "moduleNaming"> & {
  preview: Pick<WorkbookDraft["preview"], "ok" | "warnings">
}
type Fields = Record<string, string>
function rows(draft: Draft, name: string) {
  const sheet = draft.sheets.find(sheet => sheet.name === name)!
  return sheet.rows.map(({ number, values }) => {
    const fields: Fields = Object.fromEntries(sheet.headers.map((key, i) => [key, String(values[i] ?? "")]))
    return { number, fields, ref: moduleNameKey(fields.Ref ?? "") }
  })
}

function withinLimits(live: Workspace, field: keyof Workspace["limits"], value: number) {
  if (live.reference) {
    if (field === "Minutes") return live.reference.minutes.includes(value)
    if (field === "Options") return value === live.reference.options
    return field === "Questions" && value <= (live.reference.questions ?? 1)
  }
  const min = live.minimum[field] ?? 0
  return value >= min && value <= (live.limits[field] ?? 0) && (value - min) % (live.step[field] ?? 1) === 0
}

function creationIssues(live: Workspace, settings: Fields, questions: Fields[]) {
  const issues = new Set<string>()
  function check(field: string, value: string) {
    if (!uniqueChoice(live, field, value)) issues.add(field)
  }
  const type = settings.Type.trim()
  if (!live.operations.includes(type)) issues.add(type)
  if (!withinLimits(live, "Minutes", Number(settings.Minutes))) issues.add("Minutes")
  if (!questions.length || !withinLimits(live, "Questions", questions.length)) issues.add("Questions")
  for (const key of ["Language", "Category", "Difficulty"]) check(key, settings[key])
  const positions = settings.Positions.split("|")
  if (positions.length > 1 && !live.multiplePositions) issues.add("Positions")
  for (const position of positions) check("Positions", position)
  if (type === "Multiple Choice") {
    if (live.reference) {
      for (const key of [...randomization, "Description", "Instructions"]) {
        if (settings[key].trim()) issues.add(key)
      }
    } else for (const key of randomization) {
      check(key, settings[key])
      if (live.moduleRandomization?.[key]?.filter(label => label === settings[key].trim()).length !== 1) issues.add(key)
    }
    for (const question of questions) {
      check("Scoring", question.Scoring)
      const count = [..."ABCDEFGH"].filter(letter => question[letter].trim()).length
      if (!withinLimits(live, "Options", count)) issues.add("Options")
    }
  } else {
    if (questions.length !== 1 || !questions[0]?.Question.trim()) issues.add("Question")
    for (const key of randomization) {
      if (settings[key].trim()) issues.add(key)
    }
    for (const question of questions) {
      check("Format", question.Format)
      const mode = question["AI Scoring"].trim() || "None"
      check("AI Scoring", mode)
      if (mode !== "None" && live.essayAI?.format !== question.Format.trim()) issues.add("AI Scoring")
      if (requiresGuidance(mode)) {
        const limit = live.essayAI?.guidanceMaxLength
        if (limit === undefined || (limit >= 0 && guidanceText(question["AI Guidance"]).length > limit)) issues.add("AI Guidance")
      }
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
  return !!content && (content.type === type || multipleChoice(type) && multipleChoice(content.type)) &&
    questions.length > 0 && content.questions.length === questions.length &&
    questions.every((question, index) => {
      const actual = content.questions[index]
      return Object.keys(actual).every(key => Object.hasOwn(question, key)) &&
        Object.entries(question).every(([key, value]) => key === "Ref" || actual[key] === value)
    })
}

export function creationContentChanged(item: ExistingModule, creation: { settings: Fields, questions: Fields[] }) {
  // Compact cards have no question table. A visible table must agree with editor verification.
  return !!item.content && !identical(item, creation.settings.Type.trim(), creation.questions)
}

// Only a checkpointed Company identity can be offered as a recovered revision.
// The recruiter must still select its ID and approve excluding the imported questions.
export function verifiedRevision(item: ExistingModule, name: string) {
  const base = revisionBase(item.name)
  return item.source === "company" && item.creationStage === "verified" && multipleChoice(item.type) &&
    base !== item.name.trim() && moduleNameKey(base) === moduleNameKey(revisionBase(name))
}

export function assessmentNames(draft: Pick<Draft, "sheets" | "moduleNaming">, decisions: Decisions) {
  if (!draft.sheets.find(sheet => sheet.name === "Assessment")?.rows.length) return
  const names = draft.sheets.find(sheet => sheet.name === "Modules")!.rows.map(({ number }) => draft.moduleNaming(number)!.name)
  for (const decision of Object.values(decisions)) {
    if (decision.action === "revision" && decision.name) names.push(decision.name)
  }
  return names
}

export function planDuration(active: { action: string, selected?: ExistingModule, settings?: Fields }[]) {
  const reused = moduleMinutes(active.filter(item => item.action === "reuse").map(item => item.selected))
  const minutes = active.reduce((sum, item) => sum + Number(item.settings?.Minutes ?? 0), reused.value)
  return { minutes, partial: reused.partial }
}

export function previewPlan(draft: Draft, live: Workspace, decisions: Decisions = {}, review: Review = {}) {
  if (!draft.preview.ok) throw Error("Invalid workbook")
  const row = rows(draft, "Assessment")[0]?.fields
  const { selections, ...toggles } = review
  const { selections: _, ...requested } = live.picker ? pickerReview(live, {}) : {}
  const input: Fields | undefined = row && { ...requested, ...row, ...toggles }
  const checked = input && assessmentSettings(input, live)
  const assessment = checked?.settings
  const entries = rows(draft, "Modules")
  const imported = [...rows(draft, "Multiple Choice"), ...rows(draft, "Essay")]
  const taken = new Set([...live.library.map(item => item.name), ...entries.map(row => draft.moduleNaming(row.number)!.name)]
    .map(moduleNameKey))
  const modules = entries.map(({ number, fields, ref }) => {
    const { name, isNew } = draft.moduleNaming(number)!
    const questions = imported.filter(row => row.ref === ref).map(row => row.fields)
    if (fields.Type.trim() === "Essay") {
      for (const question of questions) {
        if (!question["AI Scoring"].trim()) question["AI Scoring"] = "None"
      }
    }
    const candidates = live.library.filter(item => moduleNameKey(item.name) === moduleNameKey(name)
      && (isNew || item.source === moduleNameKey(fields.Source)))
    const collision = isNew && candidates.length > 0
    if (assessment && isNew && multipleChoice(fields.Type.trim())) {
      candidates.push(...live.library.filter(item => moduleNameKey(item.name) !== moduleNameKey(name) && verifiedRevision(item, name)))
    }
    const matches = candidates.map(item => ({ ...item, recommended: identical(item, fields.Type.trim(), questions) }))
    const revision = collision ? availableRevision(name, taken) : undefined
    const decision = Object.hasOwn(decisions, number) ? decisions[number] : undefined
    const action: Decision["action"] | "create" = decision?.action ?? (isNew ? "create" : "reuse")
    const settings: Fields = action === "reuse" ? {} : { ...fields, Name: name }
    const issues: string[] = []
    const selected = action === "reuse" ? matches.find(item => moduleKey(item) === decision?.key) : undefined
    const exclude = action === "reuse" || action === "remove"
    // A repeated library identity can have different settings in each workbook row.
    const selection = assessment && (selected || !exclude) ? {
      id: number + ":" + (selected ? moduleKey(selected) : "new"),
      type: selected ? selected.type : fields.Type.trim(),
      fields: Object.fromEntries(selectionControls.map(key => [key, fields[key] ?? ""])),
    } : undefined
    if (revision && !exclude) taken.add(moduleNameKey(revision))
    if (exclude && questions.length && !decision?.exclude) issues.push("exclude")
    if (action === "reuse") {
      if (!live.operations.includes("Reuse")) issues.push("reuse")
      if (!selected) issues.push("identity")
      else if (assessment && (selected.creationStage === "unverified" ||
        selected.creationStage === "verified" && questions.length && selected.content && !selected.recommended)) issues.push("revise")
      else if (!selected.recommended && !decision?.acknowledged) issues.push("acknowledge")
    } else if (action !== "remove") {
      if (action === "revision" && revision && revision === decision?.name) settings.Name = revision
      else if (collision || action === "revision") issues.push("collision")
    }
    if (selection && live.picker && multipleChoice(selection.type)) {
      for (const key of selectionControls) if (!selection.fields[key].trim()) selection.fields[key] = "No"
    }
    if (selection) {
      const result = selectionSettings(selection.type, selection.fields, live, selections?.[selection.id])
      issues.push(...result.issues)
      Object.assign(settings, result.settings)
    }
    if (!exclude) {
      for (const issue of creationIssues(live, live.picker && live.reference ? fields : settings, questions)) {
        if (!issues.includes(issue)) issues.push(issue)
      }
    }
    return { number, name, ref, action, selection, matches, revision, selected, issues,
      exclusion: exclude ? { fields, questions } : undefined,
      settings: action === "remove" ? undefined : settings, questions: exclude ? [] : questions,
      excluded: exclude && decision?.exclude ? questions.length : 0, imported: questions.length }
  })
  const issues: string[] = []
  const active = modules.filter(module => module.action !== "remove")
  if (!active.length || (assessment && !live.picker && !withinLimits(live, "Modules", active.length))) issues.push("Modules")
  if (assessment) {
    if (!live.operations.includes("Assessment")) issues.push("Assessment")
    issues.push(...checked!.issues)
  } else if (!active.some(module => module.action !== "reuse")) issues.push("empty")
  const { minutes, partial } = planDuration(active)
  const report = input && assessmentReport(input, minutes, partial)
  const { library, ...workspace } = live
  return structuredClone({
    workspace, manual: assessment ? ["review"] : [], decisions, warnings: draft.preview.warnings ?? [],
    modules, input, assessment, report, issues, ready: !issues.length && modules.every(module => !module.issues.length),
  })
}

type Plan = ReturnType<typeof previewPlan>
export function samePlan(reviewed: Plan, fresh: Plan) {
  return JSON.stringify(reviewed) === JSON.stringify(fresh)
}

export async function approvePlan(reviewed: Plan, fresh: Plan) {
  if (!reviewed.ready || !samePlan(reviewed, fresh)) return
  const snapshot = JSON.stringify(reviewed)
  return Object.freeze({ snapshot, fingerprint: await planFingerprint(snapshot) })
}

export async function planFingerprint(snapshot: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshot))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
}

export function moduleCreations(plan: Plan) {
  if (!plan.ready) return
  if (plan.assessment && (!plan.input || !plan.modules.some(item => item.selected))) return
  const creations = []
  for (const { number, action, settings, questions, selection } of plan.modules) {
    if (action === "remove" || action === "reuse") continue
    if (!["create", "revision"].includes(action) || !settings) return
    if (settings.Type.trim() === "Essay") {
      if (plan.modules.length !== 1 || plan.assessment || questions.length !== 1) return
    } else if (settings.Type.trim() !== "Multiple Choice" ||
      !questions.length || questions.some(q => !["Single", "Weighted"].includes(q.Scoring.trim()))) return
    const editor = plan.workspace.picker && plan.workspace.reference && selection
      ? { ...settings, ...Object.fromEntries(selectionControls.map(key => [key, ""])) } : settings
    creations.push({ number, settings: editor, questions })
  }
  // A corrected mixed plan can reuse every creation from the previous attempt.
  if (creations.length || plan.assessment && plan.modules.some(row =>
    row.imported && row.selected?.creationStage === "verified")) return creations
}

export function canReadBack(stage: string) {
  return ["saving", "saved", "verified"].includes(stage)
}

export function singleCreation(plan: Plan) {
  if (plan.modules.length === 1) return moduleCreations(plan)?.[0]
}

// Row numbers survive revision names and keep interleaved selections in the approved order.
export function workbookAssembly(plan: Plan, verified: Map<number, string>, live: Workspace) {
  if (!plan.ready || !plan.input || !plan.assessment) return
  const selected = []
  for (const row of plan.modules) {
    if (row.action === "remove") continue
    const settings = row.settings!
    const id = verified.get(row.number)
    if (!row.selected && !id) return
    const key = moduleKey(row.selected ?? { source: "company", id: id! })
    const matches = live.library.filter(item => moduleKey(item) === key)
    if (matches.length !== 1) return
    const item = matches[0]
    if (row.selected) {
      if (item.name !== row.selected.name || item.metadata !== row.selected.metadata || item.type !== row.selected.type) return
    } else {
      const totals = moduleTotals([item])
      if (creationContentChanged(item, { settings, questions: row.questions })) return
      if (item.name !== settings.Name || !multipleChoice(item.type) ||
        totals.questions !== row.questions.length || totals.minutes !== Number(settings.Minutes)) return
    }
    selected.push({ item, settings })
  }
  return orderedAssembly(plan.input, selected, live)
}
