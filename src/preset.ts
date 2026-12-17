export const difficulties = ["Easy", "Medium", "Complex"] as const
export const levels = ["Beginner", "Intermediate", "Advanced"] as const
type Difficulty = typeof difficulties[number]

export function isLevel(value: string): value is typeof levels[number] {
  return levels.some(level => level === value)
}

export type Preset = Record<typeof levels[number], Difficulty> & {
  name: string
  language: "English" | "Indonesian"
  minutes: number
  category: string
  instructions: string
  difficulty: Difficulty
  questions: "" | "Yes" | "No"
  options: "" | "Yes" | "No"
}

export function parsePreset(value: unknown): Preset {
  const p = value as Preset
  if (!p || typeof p.name !== "string" || !p.name.trim()
    || !["English", "Indonesian"].includes(p.language)
    || !Number.isSafeInteger(p.minutes) || p.minutes < 1
    || typeof p.category !== "string" || !p.category.trim() || typeof p.instructions !== "string"
    || !difficulties.includes(p.difficulty) || !levels.every(level => difficulties.includes(p[level]))
    || ![p.questions, p.options].every(flag => ["", "Yes", "No"].includes(flag))) {
    throw new Error("Invalid preset")
  }
  return p
}
