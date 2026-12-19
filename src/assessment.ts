import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import type { Workspace } from "./workspace.cjs"

export type AssessmentEvidence = Pick<Workspace, "library" | "limits" | "choices" | "defaults">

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
  return total(modules, /(?<![\w.,-])(\d+)\s*(?:min(?:ute)?s?|menit)\b/gi)
}

export function assessmentPlan(title: string, selected: ExistingModule[], live?: Pick<AssessmentEvidence, "library" | "limits">, threshold?: number) {
  const library = live && new Map(live.library.map(item => [moduleKey(item), item]))
  const modules = selected.map(item => library ? library.get(moduleKey(item)) : item)
  const capacity = live?.limits.Modules
  const ready = capacity !== undefined && modules.length <= capacity && !!title.trim() &&
    modules.length > 0 && modules.every(Boolean)
  const minutes = moduleMinutes(modules)
  const questions = total(modules, /(?<![\w.,-])(\d+)\s*(?:questions?|soal)\b/gi)
  return {
    title: title.trim(), modules, capacity, ready,
    minutes: minutes.value, partialMinutes: minutes.partial,
    questions: questions.value, partialQuestions: questions.partial,
    warning: threshold !== undefined && minutes.value > threshold,
  }
}
