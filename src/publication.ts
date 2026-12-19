export type AssessmentRecord = { id: string, title: string, minutes: number, status: string }
export type PublicationTarget = Omit<AssessmentRecord, "status"> & { modules: string[] }

export function reconcilePublication(expected: PublicationTarget, list: AssessmentRecord[],
  detail: AssessmentRecord & { modules: string[] }) {
  const matches = list.filter(row => row.title === expected.title || row.id === expected.id)
  if (!expected.id || matches.length !== 1 || [matches[0], detail].some(record =>
    record.id !== expected.id || record.title !== expected.title || record.minutes !== expected.minutes ||
    record.status !== detail.status) || detail.modules.length !== expected.modules.length ||
    detail.modules.some((key, index) => key !== expected.modules[index])) return "unconfirmed"
  if (["Active", "Aktif"].includes(detail.status)) return "published"
  if (["Draft", "Draf", "Unpublished", "Belum diterbitkan"].includes(detail.status)) return "unpublished"
  return "unconfirmed"
}

export type Comparison = { field: string, expected: string, actual: string, position?: number }
export type Publication = {
  outcome: "ready" | ReturnType<typeof reconcilePublication>
  comparisons: Comparison[]
  id?: string
}
