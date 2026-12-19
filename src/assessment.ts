import { additional, selectionControls, sequence } from "./assessment-controls.js"
import { multipleChoice, assessmentSettings, selectionSettings, type Fields, type Review } from "./assessment-settings.js"
import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import type { Workspace } from "./workspace.cjs"

export type AssessmentEvidence = Pick<Workspace, "library" | "limits" | "choices" | "defaults" | "identity" | "operations"> & { picker?: boolean }

function total(modules: (ExistingModule | undefined)[], pattern: RegExp) {
  let value = 0
  let partial = false
  for (const item of modules) {
    const matches = [...(item?.metadata ?? "").matchAll(pattern)]
    if (matches.length === 1 && Number.isSafeInteger(Number(matches[0][1]))) value += Number(matches[0][1])
    else partial = true
  }
  return { value, partial }
}

export function moduleMinutes(modules: (ExistingModule | undefined)[]) {
  return total(modules, /(?<![\w.,-])(?<!\d\s*(?:h|hours?|jam)\s*)(\d+)\s*(?:min(?:ute)?s?|menit|m)\b/gi)
}

export function assessmentPlan(title: string, selected: ExistingModule[], live?: Pick<AssessmentEvidence, "library" | "limits" | "picker">, threshold?: number) {
  const library = live && new Map(live.library.map(item => [moduleKey(item), item]))
  const modules = selected.map(item => library ? library.get(moduleKey(item)) : item)
  const capacity = live?.limits.Modules
  const ready = (capacity === undefined ? !!live?.picker : modules.length <= capacity) && !!title.trim() &&
    modules.length > 0 && modules.every(Boolean)
  const totals = moduleTotals(modules)
  return {
    title: title.trim(), modules, capacity, ready, ...totals,
    warning: threshold !== undefined && totals.minutes > threshold,
  }
}

export function moduleTotals(modules: (ExistingModule | undefined)[]) {
  const minutes = moduleMinutes(modules)
  const questions = total(modules, /(?<![\w.,-])(\d+)\s*(?:questions?|soal)\b/gi)
  return {
    minutes: minutes.value, partialMinutes: minutes.partial,
    questions: questions.value, partialQuestions: questions.partial,
  }
}

// These are requested conditions, never evidence of the workspace defaults.
export function pickerReview(live: AssessmentEvidence, review: Review): Review {
  const selections: Record<string, Fields> = {}
  for (const item of live.library.filter(item => multipleChoice(item.type))) {
    const key = moduleKey(item)
    selections[key] = { ...Object.fromEntries(selectionControls.map(name => [name, "No"])), ...review.selections?.[key] }
  }
  return { [sequence]: "Yes", ...Object.fromEntries(additional.map(name => [name, "No"])), ...review, selections }
}

export type AssemblyInput = { fields: Fields, selections?: Review["selections"] }

export function assemblyPlan({ fields, selections }: AssemblyInput, selected: ExistingModule[], live: AssessmentEvidence) {
  const plan = assessmentPlan(fields.Title, selected, live)
  const checked = assessmentSettings(fields, live)
  if (!plan.ready || plan.partialMinutes || plan.partialQuestions || checked.issues.length ||
    !live.operations.includes("Assessment") || (!live.picker && !live.operations.includes("Reuse")) ||
    new Set(selected.map(moduleKey)).size !== selected.length) return
  const modules = []
  for (const item of plan.modules) {
    if (!item) return
    const choice = selectionSettings(item.type, {}, live, selections?.[moduleKey(item)])
    if (choice.issues.length) return
    const { questions, minutes } = moduleTotals([item])
    modules.push({ item, questions, minutes, settings: choice.settings })
  }
  const { library, ...workspace } = live
  return { workspace, modules, fields, settings: { ...checked.settings, Title: plan.title } as Fields,
    minutes: plan.minutes, questions: plan.questions }
}

export type Assembly = NonNullable<ReturnType<typeof assemblyPlan>>
