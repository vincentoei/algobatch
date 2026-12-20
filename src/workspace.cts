import { assemblyButtons, assessmentControls, selectionControls, randomization, indonesianControls } from "./assessment-controls.js"
import type { Page } from "playwright-core"
import type { ExistingModule } from "./library.cjs"
import type { Identity } from "./recruiter.cjs"

type Limits = Partial<Record<"Minutes" | "Questions" | "Options" | "Modules", number>>

export type Workspace = {
  identity: Identity
  library: ExistingModule[]
  picker?: boolean
  reference?: { id: string, name: string, minutes: number[], options: number, questions?: number }
  limits: Limits
  minimum: Limits
  step: Limits
  multiplePositions: boolean
  essayAI?: { format: string, guidanceMaxLength?: number }
  defaults?: Record<string, string>
  moduleRandomization?: Record<string, string[]>
  choices: Record<string, string[]>
  operations: string[]
}

// Options can inherit restrictions from an optgroup or the select itself.
export const unavailableOption = ":disabled,[hidden],[inert],[aria-hidden=true i],[aria-disabled=true i]"

// Only use visible evidence. Opening an editor to discover its controls can
// allocate an identity, so missing or ambiguous limits must stay unknown.
export async function readControls(page: Page): Promise<Omit<Workspace, "library" | "identity">> {
  return page.evaluate(({ assemblyButtons, toggles, localized, randomization, unavailableOption }) => {
    const visible = (node: HTMLElement) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && !node.closest('[hidden],[aria-hidden=true],[inert],[data-demo],[aria-busy=true]')
    if (Array.from(document.querySelectorAll<HTMLElement>("[data-tutorial],[data-onboarding]")).some(visible)) {
      throw Error("Tutorial")
    }
    const controls = Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select"))
      .filter(node => visible(node) && !node.matches(':disabled,[aria-disabled=true]'))
    function controlLabel(node: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
      return (node.getAttribute("aria-label") ?? node.labels?.[0]?.firstChild?.textContent)?.trim()
    }
    function control(key: string) {
      const matches = controls.filter(node => {
        const label = controlLabel(node)
        return label === key || (localized[key] && label === localized[key])
      })
      return matches.length === 1 ? matches[0] : undefined
    }
    const limits: Limits = {}
    const minimum: Limits = {}
    const step: Limits = {}
    for (const key of ["Minutes", "Questions", "Options", "Modules"] as const) {
      const input = control(key)
      if (input instanceof HTMLInputElement && input.type === "number" && Number.isSafeInteger(+input.max) && +input.max > 0) {
        if (input.min && !Number.isSafeInteger(+input.min)) continue
        if (input.step && input.step !== "any" && (!Number.isSafeInteger(+input.step) || +input.step < 1)) continue
        limits[key] = +input.max
        minimum[key] = Number(input.min)
        step[key] = input.step === "any" ? 1 : Number(input.step || 1)
      }
    }
    const defaults: Record<string, string> = {}
    for (const key of ["Start", "Deadline", "Deadline timezone", "Deadline cutoff"]) {
      const input = control(key)
      const timing = key === "Start" || key === "Deadline"
      if (input instanceof HTMLInputElement && ["text", "time", "date", "datetime-local"].includes(input.type)) {
        defaults[key] = input.value.trim()
      }
      if (input instanceof HTMLSelectElement && !input.multiple && input.selectedOptions[0]?.matches("option:enabled:not([hidden])")) {
        defaults[key] = (timing ? input.selectedOptions[0].label : input.value).trim()
      }
    }
    const moduleRandomization: Record<string, string[]> = {}
    const choices: Workspace["choices"] = {}
    for (const key of ["Category", "Positions", "Language", "Difficulty", ...toggles,
      "Scoring", "Format", "AI Scoring"]) {
      const select = control(key)
      const toggle = toggles.includes(key)
      if (select instanceof HTMLSelectElement && (!toggle || !select.multiple)) {
        const options = Array.from(select.options).filter(option => option.value && !option.closest(unavailableOption))
        // The Module editor selects and verifies exact labels. Assessment
        // checkboxes and translated options are only evidence for selection settings.
        if (randomization.includes(key) && controlLabel(select) === key) {
          moduleRandomization[key] = options.map(option => option.label).sort()
        }
        const label = (option: HTMLOptionElement) => {
          const text = option.label.trim()
          return toggle && text === "Ya" ? "Yes" : toggle && text === "Tidak" ? "No" : text
        }
        choices[key] = options.map(label).sort()
        const selected = options.find(option => option.selected)
        if (toggle && selected) defaults[key] = label(selected)
      } else if (toggle && select instanceof HTMLInputElement && select.type === "checkbox" && !select.indeterminate) {
        choices[key] = ["No", "Yes"]
        defaults[key] = select.checked ? "Yes" : "No"
      }
    }
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('button:enabled,[role=button]'))
      .filter(node => visible(node) && !node.matches(':disabled,[aria-disabled=true]'))
      .map(node => node.innerText.trim())
    const labels = {
      "Multiple Choice": ["Multiple Choice", "Pilihan Ganda"], Essay: ["Essay", "Esai dan Papan Tulis"],
      ...assemblyButtons,
    }
    const operations = Object.entries(labels).filter(([, names]) => names.some(name => buttons.includes(name))).map(([key]) => key)
    const positions = control("Positions")
    const multiplePositions = positions instanceof HTMLSelectElement && positions.multiple
    const guidance = Array.from(document.querySelectorAll("textarea"))
      .filter(node => visible(node) && controlLabel(node) === "AI Guidance")
    // AI options may depend on the active response format. Never change a
    // dashboard control during inspection to infer another combination.
    const format = control("Format")
    const selected = format instanceof HTMLSelectElement && !format.multiple ? format.selectedOptions[0] : undefined
    const essayAI: Workspace["essayAI"] = selected && selected.value && !selected.closest(unavailableOption)
      && choices["AI Scoring"] ? { format: selected.label.trim() } : undefined
    if (essayAI && guidance.length === 1 && !guidance[0].matches(':disabled,[readonly],[aria-disabled=true],[aria-readonly=true]')) {
      essayAI.guidanceMaxLength = guidance[0].maxLength
    }
    return { limits, minimum, step, multiplePositions, choices, defaults, moduleRandomization, operations, essayAI }
  }, { assemblyButtons, randomization, unavailableOption, toggles: [...assessmentControls, ...selectionControls], localized: { Modules: "Modul", ...indonesianControls } as Record<string, string> })
}
