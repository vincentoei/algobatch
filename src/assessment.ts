import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import type { Workspace } from "./workspace.cjs"

type Evidence = Pick<Workspace, "library" | "limits">

function metric(metadata: string, pattern: RegExp) {
  const matches = [...metadata.matchAll(pattern)]
  if (matches.length === 1 && Number.isSafeInteger(Number(matches[0][1]))) return Number(matches[0][1])
}

export function assessmentPlan(title: string, selected: ExistingModule[], live?: Evidence, threshold?: number) {
  const modules = selected.map(item => live ? live.library.find(card => moduleKey(card) === moduleKey(item)) : item)
  const capacity = live?.limits.Modules
  const ready = capacity !== undefined && modules.length <= capacity && !!title.trim() &&
    modules.length > 0 && modules.every(Boolean)
  const details = modules.map(item => ({
    minutes: metric(item?.metadata ?? "", /(?<![\w.,-])(\d+)\s*(?:min(?:ute)?s?|menit)\b/gi),
    questions: metric(item?.metadata ?? "", /(?<![\w.,-])(\d+)\s*(?:questions?|soal)\b/gi),
  }))
  const minutes = details.reduce((total, item) => total + (item.minutes ?? 0), 0)
  const questions = details.reduce((total, item) => total + (item.questions ?? 0), 0)
  return {
    title: title.trim(), modules, capacity, ready, minutes, questions, details,
    partialMinutes: details.some(item => item.minutes === undefined),
    partialQuestions: details.some(item => item.questions === undefined),
    warning: threshold !== undefined && minutes > threshold,
  }
}
