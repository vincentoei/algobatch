export type Preset = {
  name: string
  language: "English" | "Indonesian"
  minutes: number
  category: string
  instructions: string
  difficulty: string
  Beginner: string
  Intermediate: string
  Advanced: string
  questions: "" | "Yes" | "No"
  options: "" | "Yes" | "No"
}

export function parsePreset(value: unknown): Preset {
  const p = value as Preset
  if (!p || typeof p.name !== "string" || !p.name.trim()
    || !["English", "Indonesian"].includes(p.language)
    || !Number.isSafeInteger(p.minutes) || p.minutes < 1
    || typeof p.category !== "string" || !p.category.trim() || typeof p.instructions !== "string"
    || ![p.difficulty, p.Beginner, p.Intermediate, p.Advanced].every(d => ["Easy", "Medium", "Complex"].includes(d))
    || ![p.questions, p.options].every(flag => ["", "Yes", "No"].includes(flag))) {
    throw new Error("Invalid preset")
  }
  return p
}
