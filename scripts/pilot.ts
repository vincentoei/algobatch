import { readFileSync } from "node:fs"
import { z } from "zod"

// Sum integer milliseconds so fractional minutes cannot move an exact threshold.
const minutes = z.number().transform(value => Math.round(value * 60_000)).pipe(z.int())
const active = minutes.pipe(z.int().positive())
const count = z.int().nonnegative()
const id = z.string().trim().min(1)
const identifiers = z.array(id).refine(values => new Set(values).size === values.length).default([])
const evidence = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  pairs: z.array(z.strictObject({
    job: id, manual: active, automated: active, unattended: z.number().nonnegative().pipe(minutes),
  })).refine(rows => new Set(rows.map(row => row.job)).size === rows.length).default([]),
  recruiters: identifiers, confirmed: identifiers, auditedFields: count.default(0),
  fields: z.strictObject({ expected: count, compared: count, matching: count })
    .refine(f => f.expected >= f.compared && f.compared >= f.matching).optional(),
  runs: z.strictObject({ started: count, unattended: count })
    .refine(r => r.started >= r.unattended).optional(),
  incidents: z.strictObject({ retryDuplicates: count, unintendedPublications: count, criticalHandoffs: count }).partial().nullable().default(null),
}).refine(data => data.auditedFields <= (data.fields?.compared ?? 0))

export function report(input: unknown) {
  const { month, pairs, recruiters, confirmed, auditedFields, fields, runs, incidents } = evidence.parse(input)
  const manual = pairs.reduce((total, pair) => total + pair.manual, 0)
  const automated = pairs.reduce((total, pair) => total + pair.automated, 0)
  const unattendedMinutes = pairs.reduce((total, pair) => total + pair.unattended, 0) / 60_000
  const savings = manual ? (manual - automated) / manual : null
  const accuracy = fields?.compared ? fields.matching / fields.compared : null
  const unattended = runs?.started ? runs.unattended / runs.started : null
  const targets = month ? { savings: 0.80, accuracy: 0.999, unattended: 0.95 }
    : { savings: 0.60, accuracy: 0.995, unattended: 0.90 }
  const stopped = incidents && Object.values(incidents).some(value => value > 0)
  const sampled = month ? month < new Date().toISOString().slice(0, 7)
    : pairs.length >= 5 && recruiters.length >= 3 && confirmed.length >= 3
  const audited = incidents?.retryDuplicates === 0 && incidents.unintendedPublications === 0 && incidents.criticalHandoffs === 0
  const complete = sampled && auditedFields > 0 && audited &&
    savings !== null && accuracy !== null && unattended !== null
  const met = complete && savings >= targets.savings && accuracy >= targets.accuracy && unattended >= targets.unattended
  const status = stopped ? "stop" : !complete ? "open" : met ? "targets met" : "below target"
  return {
    month, targets,
    status, pairs: pairs.length, manual: manual / 60_000, automated: automated / 60_000, unattendedMinutes, savings,
    recruiters: recruiters.length, confirmed: confirmed.length, auditedFields, incidents,
    fields, accuracy, missing: fields ? fields.expected - fields.compared : null,
    coverage: fields?.expected ? fields.compared / fields.expected : null,
    runs, unattended,
  }
}

if (import.meta.main) {
  const input = process.argv[2]
  const result = report(input ? JSON.parse(readFileSync(input, "utf8")) : {})
  console.log(JSON.stringify(result, null, 2))
  if (result.status !== "targets met") process.exitCode = 1
}
