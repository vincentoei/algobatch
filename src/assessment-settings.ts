import { assessmentControls, selectionControls, proctoring } from "./assessment-controls.js"
import { validDeadline, parseMinutes, validScore } from "./workbook-validation.js"
import { Temporal } from "@js-temporal/polyfill"
import type { Workspace } from "./workspace.cjs"

export type Fields = Record<string, string>
export type Controls = Pick<Workspace, "choices" | "defaults">
export function uniqueChoice(live: Controls, key: string, value: string) {
  return !!value.trim() && live.choices[key]?.filter(label => label === value.trim()).length === 1
}

export function toggleChoice(live: Controls, key: string, requested?: string) {
  const options = ["Yes", "No"].filter(option => uniqueChoice(live, key, option))
  const initial = live.defaults?.[key]
  const explicit = proctoring.some(name => name === key)
  const current = requested?.trim() || (explicit ? undefined : initial)
  const supported = current && options.includes(current) ? current : undefined
  return { options, initial, explicit, current, supported }
}

function resolveDeadline(value: string, defaults: Fields = {}) {
  const zone = defaults["Deadline timezone"]
  const cutoff = defaults["Deadline cutoff"]
  // Short labels such as EST can denote a fixed offset or a regional clock.
  if (!zone || !(zone === "UTC" || zone.includes("/") || /^[+-]\d{2}:\d{2}$/.test(zone))) return
  if (!validDeadline(value) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff)) return
  try {
    const date = Temporal.PlainDate.from(value)
    const local = date.toPlainDateTime(cutoff)
    if (value.includes("T") && !local.equals(Temporal.PlainDateTime.from(value))) return
    return local.toZonedDateTime(zone, { disambiguation: "reject" }).toInstant().toString()
  } catch {
    return
  }
}

export function assessmentSettings(input: Fields, live: Controls) {
  const issues: string[] = []
  const settings: Fields = { Title: input.Title }
  for (const key of assessmentControls) {
    const { explicit, current, supported } = toggleChoice(live, key, input[key])
    if (!explicit && !current && !live.choices[key]) continue
    if (supported) settings[key] = supported
    else issues.push(key)
  }
  if (input["Expected Minutes"]?.trim() && !parseMinutes(input["Expected Minutes"])) issues.push("Expected Minutes")
  if (input["Passing Score"]?.trim() && !validScore(input["Passing Score"])) issues.push("Passing Score")
  if (input.Deadline?.trim()) {
    const instant = resolveDeadline(input.Deadline.trim(), live.defaults)
    if (instant) settings.Deadline = instant
    else issues.push("Deadline")
  }
  return { settings, issues }
}

export function assessmentReport(input: Fields, minutes: number, partial: boolean) {
  const expected = input["Expected Minutes"]?.trim()
  const comparison: "match" | "different" | "unknown" | undefined =
    !expected ? undefined : partial ? "unknown" : Number(expected) === minutes ? "match" : "different"
  return { minutes, comparison, score: input["Passing Score"]?.trim() }
}

export type Review = Partial<Record<typeof assessmentControls[number], string>> & {
  selections?: Record<string, Fields>
}

export function multipleChoice(type?: string) {
  return type === "Multiple Choice" || type === "Pilihan Ganda"
}

export function selectionSettings(type: string | undefined, fields: Fields, live: Controls, overrides?: Fields) {
  const settings: Fields = {}
  const issues: string[] = []
  for (const key of selectionControls) {
    const requested = overrides?.[key] || fields[key]?.trim()
    if (key === "Allow blank answers" && !requested && !live.choices[key]) continue
    if (!multipleChoice(type) && !requested) continue
    const { supported } = toggleChoice(live, key, requested)
    if (multipleChoice(type) && supported) settings[key] = supported
    else issues.push(key)
  }
  return { settings, issues }
}
