import { additional, selectionControls, sequence } from "./assessment-controls.js"
import { multipleChoice, assessmentSettings, selectionSettings, type Fields, type Review } from "./assessment-settings.js"
import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import type { Workspace } from "./workspace.cjs"

export type AssessmentEvidence = Pick<Workspace, "library" | "limits" | "choices" | "defaults" | "identity" | "operations"> & { picker?: boolean }

function total(modules: (ExistingModule | undefined)[], pattern: RegExp, parse = (match: RegExpMatchArray) => Number(match[1])) {
  let value = 0
  let partial = false
  for (const item of modules) {
    const matches = [...(item?.metadata ?? "").matchAll(pattern)]
    const amount = matches.length === 1 ? parse(matches[0]) : NaN
    if (Number.isSafeInteger(amount)) value += amount
    else partial = true
  }
  return { value, partial }
}

// Indonesian cards use j (jam) for hours. Never read just the minute
// suffix from a malformed compound duration.
const hourUnit = /(?:[jh]|hours?|jam)/i.source
const minuteUnit = /(?:min(?:ute)?s?|menit|m)/i.source
const hoursPattern = String.raw`(\d+)\s*${hourUnit}\b`
const minutesPattern = String.raw`(\d+)\s*${minuteUnit}\b`
const durationStart = String.raw`(?<![\w.,-])(?<!\d\s*${hourUnit}\s*)`
const duration = new RegExp(String.raw`${durationStart}(?:${hoursPattern}(?:\s+${minutesPattern})?|${minutesPattern})`, "gi")

export function moduleMinutes(modules: (ExistingModule | undefined)[]) {
  return total(modules, duration, ([, hours, remainder, minutes]) => {
    if (minutes !== undefined) return Number(minutes)
    const extra = Number(remainder ?? 0)
    return extra < 60 ? Number(hours) * 60 + extra : NaN
  })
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
  if (new Set(selected.map(moduleKey)).size !== selected.length) return
  return orderedAssembly(fields, selected.map(item => ({ item, settings: selections?.[moduleKey(item)] })), live)
}

export function orderedAssembly(fields: Fields, rows: { item: ExistingModule, settings?: Fields }[], live: AssessmentEvidence) {
  const plan = assessmentPlan(fields.Title, rows.map(row => row.item), live)
  const checked = assessmentSettings(fields, live)
  if (!plan.ready || plan.partialMinutes || plan.partialQuestions || checked.issues.length ||
    !live.operations.includes("Assessment") || (!live.picker && !live.operations.includes("Reuse"))) return
  const modules = []
  for (const [index, item] of plan.modules.entries()) {
    if (!item || item.creationStage === "unverified") return
    const choice = selectionSettings(item.type, {}, live, rows[index].settings)
    if (choice.issues.length) return
    const { questions, minutes } = moduleTotals([item])
    modules.push({ item, questions, minutes, settings: choice.settings })
  }
  const { library, ...workspace } = live
  return { workspace, modules, fields, settings: { ...checked.settings, Title: plan.title } as Fields,
    minutes: plan.minutes, questions: plan.questions }
}

export type Assembly = NonNullable<ReturnType<typeof assemblyPlan>>
