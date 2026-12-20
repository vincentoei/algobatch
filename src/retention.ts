export const retentionDays = { recovery: 7, screenshots: 7, logs: 14, history: 90 }
export type LocalCategory = keyof typeof retentionDays
export type LocalCounts = Record<LocalCategory, number | null>

export function lifetime(category: LocalCategory) {
  return retentionDays[category] * 86400000
}
