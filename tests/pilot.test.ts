import { pilotWorkbook } from "../scripts/pilot-workbook"
import { openWorkbook, readWorkbook } from "../src/workbook"
import { expect, test } from "vitest"
import { report } from "../scripts/pilot"

test("no trials leave every measure open, including the safety audit", () => {
  expect(report({})).toMatchObject({
    status: "open", savings: null, accuracy: null, coverage: null, unattended: null, incidents: null,
  })
})

const pilot = {
  pairs: [10, 20, 30, 40, 100].map((manual, i) => ({ job: String(i), manual, automated: 16, unattended: 2 })),
  recruiters: ["A", "B", "C"], confirmed: ["one", "two", "three"], auditedFields: 10,
  fields: { expected: 250, compared: 200, matching: 199 },
  runs: { started: 10, unattended: 9 },
  incidents: { retryDuplicates: 0, unintendedPublications: 0, criticalHandoffs: 0 },
}

test("pilot thresholds use matched totals, first reads and all started creation Runs", () => {
  expect(report(pilot)).toMatchObject({
    status: "targets met", pairs: 5, manual: 200, automated: 80, unattendedMinutes: 10,
    savings: 0.6, coverage: 0.8, missing: 50, accuracy: 0.995, unattended: 0.9,
  })
})

test.each(Object.keys(pilot.incidents))("stop immediately on %s even before sampling finishes", key => {
  const incidents = { [key]: 1 }
  expect(report({ incidents }).status).toBe("stop")
  expect(report({ ...pilot, incidents: { ...pilot.incidents, ...incidents } }).status).toBe("stop")
})

test("apply higher targets to a completed month", () => {
  const month = { ...pilot, month: "2024-11" }
  expect(report(month).status).toBe("below target")
  expect(report({
    ...month, pairs: pilot.pairs.map(pair => ({ ...pair, automated: 8 })),
    fields: { expected: 1000, compared: 1000, matching: 999 }, runs: { started: 20, unattended: 19 },
  }).status).toBe("targets met")
})

test("insufficient samples and missing audits stay open", () => {
  for (const partial of [
    { pairs: pilot.pairs.slice(1) }, { recruiters: ["A", "B"] }, { confirmed: [] },
    { auditedFields: 0 }, { incidents: { retryDuplicates: 0 } },
    { fields: { expected: 10, compared: 0, matching: 0 }, auditedFields: 0 },
    { runs: { started: 0, unattended: 0 } },
  ]) expect(report({ ...pilot, ...partial }).status).toBe("open")
})

test("reject duplicate samples and impossible counts", () => {
  for (const invalid of [
    { pairs: [...pilot.pairs, pilot.pairs[0]] }, { recruiters: ["A", " A "] }, { confirmed: ["X", "X"] },
    { fields: { expected: 2, compared: 1, matching: 2 } }, { runs: { started: 1, unattended: 2 } },
    { auditedFields: 201 }, { incidents: { retryDuplicates: -1 } },
  ]) expect(() => report({ ...pilot, ...invalid })).toThrow()
})

test("the private pilot workbook requires two corrections before reviewing four Modules and 127 questions", async () => {
  const draft = await openWorkbook("pilot.xlsx", await pilotWorkbook("Trial01"))
  expect(draft.preview).toMatchObject({ ok: false, errors: [
    { sheet: "Essay", row: 4, field: "Question" }, { sheet: "Multiple Choice", row: 4, field: "Answer" },
  ] })
  draft.edit("Multiple Choice", "L4", "B")
  draft.edit("Essay", "B4", "Explain 1 + 1.")
  const copy = await readWorkbook("corrected.xlsx", await draft.exportCopy())
  if (!copy.ok) throw Error(JSON.stringify(copy.errors))
  expect(copy.sheets.map(sheet => sheet.rows.length)).toEqual([1, 4, 126, 1])
  expect(copy.sheets[1].rows.map(row => row.values[1])).toEqual(["Trial01 A", "Trial01 B", "Trial01 C", "Trial01 D"])
  expect(copy.sheets[2].rows[0].values[11]).toBe("B")
  expect(copy.sheets[3].rows[0].values[1]).toBe("Explain 1 + 1.")
})

test("fractional minutes at exactly 60% savings meet the pilot threshold", () => {
  const pairs = pilot.pairs.map(pair => ({ ...pair, manual: 0.7, automated: 0.28 }))
  expect(report({ ...pilot, pairs }).status).toBe("targets met")
})

test("a miss on any one measure blocks the pilot independently", () => {
  for (const miss of [
    { pairs: pilot.pairs.map(pair => ({ ...pair, automated: 16.01 })) },
    { fields: { expected: 200, compared: 200, matching: 198 } },
    { runs: { started: 10, unattended: 8 } },
  ]) expect(report({ ...pilot, ...miss }).status).toBe("below target")
})
