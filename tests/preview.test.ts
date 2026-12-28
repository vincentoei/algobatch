import { reconcilePublication } from "../src/publication"
import { assemblyPlan, assessmentPlan } from "../src/assessment"
import { expect, test } from "vitest"
import ExcelJS from "exceljs"
import { WorkbookDraft } from "../src/workbook"
import { workbookAssembly, moduleCreations, singleCreation, previewPlan, approvePlan, type Workspace } from "../src/preview"

async function workbook() {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["BA", "Logic", "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA | QA", "No", "Yes"]
  book.getWorksheet("Multiple Choice")!.getRow(4).values = [" ba ", "Test?", "Single", "Yes", "No", "", "", "", "", "", "", "A"]
  return new WorkbookDraft(book)
}

function workspace(): Workspace {
  return {
    identity: { account: "ada@example.test", organization: "Example" }, library: [],
    minimum: {}, step: {}, multiplePositions: true,
    limits: { Minutes: 30, Questions: 5, Options: 4, Modules: 2 },
    moduleRandomization: { "Randomize Questions": ["Yes", "No"], "Randomize Options": ["Yes", "No"] },
    choices: { Category: ["Logic"], Positions: ["BA", "QA"], Difficulty: ["Easy"], Language: ["English"],
      "Randomize Questions": ["Yes", "No"], "Randomize Options": ["Yes", "No"], Scoring: ["Single"] },
    operations: ["Multiple Choice", "Reuse", "Assessment"],
  }
}

test("creation depends on the current organization's limits, options and permissions", async () => {
  const draft = await workbook()
  const live = workspace()
  expect(previewPlan(draft, live).ready).toBe(true)
  live.limits.Minutes = 19
  live.limits.Options = 1
  live.choices.Category = []
  live.choices.Positions = ["QA"]
  live.operations = []
  const plan = previewPlan(draft, live)
  expect(plan.ready).toBe(false)
  expect(plan.modules[0].issues).toEqual(expect.arrayContaining(["Minutes", "Options", "Category", "Positions", "Multiple Choice"]))
})

test("collisions reserve versions, require confirmation and recheck the remaining assessment", async () => {
  const draft = await workbook()
  const live = workspace()
  live.library = ["logic", "Logic v2"].map((name, i) => ({ name, id: String(i), source: "company", type: "Multiple Choice", metadata: "Multiple Choice" }))
  const collision = previewPlan(draft, live)
  expect(collision.ready).toBe(false)
  expect(collision.modules[0].revision).toBe("Logic v3")
  expect(collision.modules[0].matches[0].recommended).toBe(false)
  expect(previewPlan(draft, live, { 4: { action: "revision", name: "Logic v3" } }).ready).toBe(true)
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Assessment", "C4", "Yes")
  draft.edit("Assessment", "D4", "No")
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  const reuse = { action: "reuse", key: "company:0", acknowledged: true } as const
  expect(previewPlan(draft, live, { 4: reuse }).ready).toBe(false)
  const plan = previewPlan(draft, live, { 4: { ...reuse, exclude: true } })
  expect(plan.ready).toBe(true)
  expect(plan.modules[0]).toMatchObject({ questions: [], selected: { id: "0" }, excluded: 1 })
  expect(previewPlan(draft, live, { 4: { action: "remove", exclude: true } }).issues).toContain("Modules")
  expect(draft.sheets[2].rows).toHaveLength(1)
})

test("approval freezes the reviewed input and refuses later edits or changed workspace evidence", async () => {
  const draft = await workbook()
  const live = workspace()
  const reviewed = previewPlan(draft, live)
  const approved = await approvePlan(reviewed, previewPlan(draft, live))
  expect(approved?.fingerprint).toMatch(/^[a-f0-9]{64}$/)
  live.limits.Questions = 10
  expect(await approvePlan(reviewed, previewPlan(draft, live))).toBeUndefined()
  draft.edit("Multiple Choice", "L4", "B")
  expect(await approvePlan(reviewed, previewPlan(draft, workspace()))).toBeUndefined()
  expect(JSON.parse(approved!.snapshot).modules[0].questions[0].Answer).toBe("A")
})

test("only complete matching content earns a recommendation and changed keys require acknowledgment", async () => {
  const draft = await workbook()
  const live = workspace()
  const question = { Question: "Test?", Scoring: "Single", A: "Yes", B: "No", C: "", D: "", E: "", F: "", G: "", H: "",
    Answer: "A", "Score A": "", "Score B": "", "Score C": "", "Score D": "", "Score E": "", "Score F": "", "Score G": "", "Score H": "" }
  live.library.push({ source: "company", id: "42", name: "Logic", metadata: "1 question",
    content: { type: "Multiple Choice", questions: [question] } })
  expect(previewPlan(draft, live).modules[0].matches[0].recommended).toBe(true)
  Object.assign(question, { I: "Another option" })
  expect(previewPlan(draft, live).modules[0].matches[0].recommended).toBe(false)
  Reflect.deleteProperty(question, "I")
  question.Answer = "B"
  expect(previewPlan(draft, live).modules[0].matches[0].recommended).toBe(false)
  question.Answer = "A"
  question["Score A"] = "0"
  expect(previewPlan(draft, live).modules[0].matches[0].recommended).toBe(false)
})

test("assisted review specifies evidence and blocks unknown capacity and unresolved settings", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Assessment", "B4", "2027-01-01")
  const live = workspace()
  delete live.limits.Modules
  const plan = previewPlan(draft, live)
  expect(plan.issues).toEqual(expect.arrayContaining(["Deadline", "Webcam", "Screen", "Modules"]))
  expect(plan.manual).toEqual(["review"])
  expect(await approvePlan(plan, plan)).toBeUndefined()
})

test("unsupported Essay responses and randomization cannot bypass approval", async () => {
  const draft = await workbook()
  draft.edit("Modules", "D4", "Essay")
  for (const letter of ["A", "B", "C", "D", "E", "L"]) draft.edit("Multiple Choice", letter + "4", "")
  draft.edit("Essay", "A4", "BA")
  draft.edit("Essay", "B4", "Explain")
  draft.edit("Essay", "C4", "Whiteboard")
  const live = workspace()
  live.operations.push("Essay")
  live.choices.Format = ["Paragraph"]
  live.choices["AI Scoring"] = ["None"]
  expect(previewPlan(draft, live).modules[0].issues).toContain("Format")
  draft.edit("Essay", "C4", "Paragraph")
  draft.edit("Modules", "M4", "")
  draft.edit("Modules", "N4", "")
  expect(previewPlan(draft, live).ready).toBe(true)
  expect(previewPlan(draft, live).modules[0].questions[0]["AI Scoring"]).toBe("None")
  expect(singleCreation(previewPlan(draft, live))?.questions[0].Question).toBe("Explain")
  live.choices.Format.push("Whiteboard")
  draft.edit("Essay", "C4", "Whiteboard")
  expect(singleCreation(previewPlan(draft, live))?.questions[0].Format).toBe("Whiteboard")
  live.choices.Format.push("File Upload")
  draft.edit("Essay", "C4", "Paragraph + File Upload")
  const blocked = previewPlan(draft, live)
  expect(await approvePlan(blocked, blocked)).toBeUndefined()
  live.choices.Format.push("Paragraph + File Upload")
  expect(singleCreation(previewPlan(draft, live))?.questions[0].Format).toBe("Paragraph + File Upload")
  draft.edit("Essay", "C4", "Paragraph")
  draft.edit("Essay", "D4", "Hints")
  draft.edit("Essay", "E4", "Check reasoning")
  expect(previewPlan(draft, live).modules[0].issues).toContain("AI Scoring")
  live.choices["AI Scoring"].push("Hints")
  expect(previewPlan(draft, live).modules[0].issues).toContain("AI Guidance")
  live.essayAI = { format: "Paragraph", guidanceMaxLength: 14 }
  expect(previewPlan(draft, live).modules[0].issues).toContain("AI Guidance")
  live.essayAI.guidanceMaxLength = 15
  const approved = previewPlan(draft, live)
  expect(singleCreation(approved)?.questions[0]["AI Guidance"]).toBe("Check reasoning")
  draft.edit("Essay", "E4", "Check examples")
  expect(await approvePlan(approved, previewPlan(draft, live))).toBeUndefined()
  draft.edit("Essay", "C4", "Paragraph + File Upload")
  expect(previewPlan(draft, live).modules[0].issues).toContain("AI Scoring")
  live.essayAI.format = "Paragraph + File Upload"
  expect(singleCreation(previewPlan(draft, live))).toBeDefined()
  delete live.essayAI
  expect(singleCreation(previewPlan(draft, live))).toBeUndefined()
})

test("mixed approval binds the exact source, identity and imported content excluded by reuse", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Assessment", "C4", "Yes")
  draft.edit("Assessment", "D4", "No")
  draft.edit("Modules", "A5", "B")
  draft.edit("Modules", "B5", "SQL")
  draft.edit("Modules", "C5", "Company")
  const live = workspace()
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  live.library.push({ name: "SQL", id: "42", source: "company", metadata: "20 min" },
    { name: "SQL", id: "42", source: "algobash", metadata: "40 min" })
  const choices = { 5: { action: "reuse", key: "company:42", acknowledged: true } } as const
  const mixed = previewPlan(draft, live, choices)
  expect(mixed.ready).toBe(true)
  expect(mixed.modules.map(item => item.action)).toEqual(["create", "reuse"])
  const company = live.library.shift()!
  expect(previewPlan(draft, live, choices).ready).toBe(false)
  live.library.push(company, { name: "Logic", id: "1", source: "company", type: "Multiple Choice", metadata: "10 min" })
  const reuse = { 4: { action: "reuse", key: "company:1", acknowledged: true, exclude: true },
    ...choices } as const
  const reviewed = previewPlan(draft, live, reuse)
  expect(reviewed.ready).toBe(true)
  draft.edit("Multiple Choice", "L4", "B")
  expect(await approvePlan(reviewed, previewPlan(draft, live, reuse))).toBeUndefined()
})

test("live minimum, step and single-select constraints block invalid settings", async () => {
  const draft = await workbook()
  const live = workspace()
  live.minimum = { Minutes: 21 }
  live.multiplePositions = false
  live.choices.Category.push("Logic")
  expect(previewPlan(draft, live).modules[0].issues).toEqual(expect.arrayContaining(["Minutes", "Positions", "Category"]))
  live.minimum.Minutes = 10
  live.step = { Minutes: 3 }
  expect(previewPlan(draft, live).modules[0].issues).toContain("Minutes")
})

test("a removed collision releases its suggested revision", async () => {
  const draft = await workbook()
  for (const [column, value] of Object.entries({ A: "BA2", B: "Logic v2", C: "New", D: "Multiple Choice", H: "20", I: "English" })) {
    draft.edit("Modules", column + "5", value)
  }
  for (const [column, value] of Object.entries({ A: "BA2", B: "Next?", C: "Single", D: "Yes", E: "No", L: "A" })) {
    draft.edit("Multiple Choice", column + "5", value)
  }
  const live = workspace()
  live.library = ["Logic", "Logic v2"].map((name, i) => ({ name, id: String(i), source: "company", metadata: "" }))
  const plan = previewPlan(draft, live, { 4: { action: "remove", exclude: true } })
  expect(plan.modules[1].revision).toBe("Logic v3")
})

test("reuse blocks unsupported randomization and freezes only verified assessment overrides", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "", "Yes", "No"]
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", "Logic", "Company", "Multiple Choice", "", "", "", 20, "", "", "", "", "Yes", "No"]
  const draft = new WorkbookDraft(book)
  const live = workspace()
  live.library.push({ source: "company", id: "1", name: "Logic", metadata: "Multiple Choice", type: "Multiple Choice" })
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  live.choices["Randomize Questions"] = ["No"]
  const check = () => previewPlan(draft, live, { 4: { action: "reuse", key: "company:1", acknowledged: true } })
  const blocked = check()
  expect(blocked.ready).toBe(false)
  expect(blocked.modules[0].issues).toContain("Randomize Questions")
  expect(await approvePlan(blocked, check())).toBeUndefined()
  live.choices["Randomize Questions"].push("Yes")
  const supported = check()
  expect(supported.ready).toBe(true)
  const approval = await approvePlan(supported, check())
  expect(JSON.parse(approval!.snapshot).modules[0].settings).toEqual({ "Randomize Questions": "Yes", "Randomize Options": "No" })
  delete live.choices["Randomize Options"]
  expect(check().modules[0].issues).toContain("Randomize Options")
  expect(await approvePlan(supported, check())).toBeUndefined()
  live.choices["Randomize Options"] = ["No"]
  live.library[0].type = "SQL"
  expect(check().ready).toBe(false)
})

test("a reference supports only the observed option count and durations with standalone settings", async () => {
  const draft = await workbook()
  const live = workspace()
  live.limits = {}
  live.reference = { id: "m1", name: "Synthetic", minutes: [15, 30], options: 2 }
  expect(previewPlan(draft, live).modules[0].issues).toEqual(["Minutes", "Randomize Questions", "Randomize Options"])
  draft.edit("Modules", "H4", "15")
  draft.edit("Modules", "M4", "")
  draft.edit("Modules", "N4", "")
  expect(previewPlan(draft, live).ready).toBe(true)
  live.reference.options = 3
  expect(previewPlan(draft, live).modules[0].issues).toEqual(["Options"])
})

test("one Module keeps mixed questions and zero in order within observed limits", async () => {
  const draft = await workbook()
  for (const [column, value] of Object.entries({ A: "BA", B: "Nilai?", C: "Weighted", D: "Ya", E: "Tidak", M: "0", N: "2" })) {
    draft.edit("Multiple Choice", column + "5", value)
  }
  const live = workspace()
  const check = () => singleCreation(previewPlan(draft, live))
  expect(check()).toBeUndefined()
  live.choices.Scoring.push("Weighted")
  expect(check()?.questions).toMatchObject([
    { Question: "Test?", Answer: "A" },
    { Question: "Nilai?", "Score A": "0", "Score B": "2" },
  ])
  live.limits.Questions = 1
  expect(check()).toBeUndefined()
})

test("Modules-only execution preserves workbook order and excludes assessment plans", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  for (const [index, name] of ["Logic Z", "Logic A"].entries()) {
    book.getWorksheet("Modules")!.getRow(4 + index).values =
      [name, name, "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "No", "Yes"]
    book.getWorksheet("Multiple Choice")!.getRow(4 + index).values =
      [name, name + "?", "Single", "Yes", "No", "", "", "", "", "", "", "A"]
  }
  const plan = previewPlan(new WorkbookDraft(book), workspace())
  expect(moduleCreations(plan)?.map(item => item.settings.Name)).toEqual(["Logic Z", "Logic A"])
  expect(moduleCreations({ ...plan, assessment: { Title: "Campaign" } })).toBeUndefined()
})


const first = { source: "company", id: "1", name: "SQL", metadata: "3 questions · 20 min" } as const
const second = { ...first, source: "algobash", metadata: "5 soal · 15 menit" } as const

test("assembly needs a title and resolves every selected identity in recruiter order", () => {
  const live = { library: [first, second], limits: { Modules: 2 } }
  expect(assessmentPlan("   ", [first], live).ready).toBe(false)
  expect(assessmentPlan("Hiring", [], live).ready).toBe(false)
  const plan = assessmentPlan("  Hiring / April  ", [second, first], live)
  expect(plan).toMatchObject({ title: "Hiring / April", ready: true, modules: [second, first] })
  expect(assessmentPlan("Hiring", [second, first], { ...live, library: [first] }))
    .toMatchObject({ ready: false, modules: [undefined, first] })
})

test("workspace capacity can be smaller than six or larger than fifteen and can be unknown", () => {
  const library = Array.from({ length: 16 }, (_, i) => ({ ...first, id: String(i) }))
  const plan = (Modules?: number) => assessmentPlan("Hiring", library, { library, limits: { Modules } })
  expect(plan(4).ready).toBe(false)
  expect(plan(16).ready).toBe(true)
  expect(plan()).toMatchObject({ ready: false, capacity: undefined })
})

test("warn only above the configured duration and mark each incomplete total separately", () => {
  const plan = (library: Workspace["library"], threshold: number) =>
    assessmentPlan("Hiring", library, { library, limits: { Modules: 4 } }, threshold)
  expect(plan([first, second], 35)).toMatchObject({
    minutes: 35, questions: 8, partialMinutes: false, partialQuestions: false, warning: false,
  })
  expect(plan([first, { ...second, metadata: "5 soal" }], 19)).toMatchObject({
    minutes: 20, questions: 8, partialMinutes: true, partialQuestions: false, warning: true,
  })
  expect(plan([{ ...first, metadata: "10 minutes" }], 19)).toMatchObject({
    minutes: 10, questions: 0, partialMinutes: false, partialQuestions: true, warning: false,
  })
})

test("deadline approval needs an unambiguous workspace cutoff and explicit proctoring", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Assessment", "B4", "2028-02-29")
  const live = workspace()
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  live.defaults = { Webcam: "Yes", Screen: "No", "Sequential completion": "No",
    "Deadline timezone": "Asia/Jakarta", "Deadline cutoff": "17:30" }
  live.choices["Sequential completion"] = ["Yes", "No"]
  expect(previewPlan(draft, live).issues).toEqual(["Webcam", "Screen"])
  const review = { Webcam: "No", Screen: "No" }
  const check = () => previewPlan(draft, live, {}, review)
  const plan = check()
  expect(plan.ready).toBe(true)
  expect(plan.assessment).toMatchObject({ Deadline: "2028-02-29T10:30:00Z", "Sequential completion": "No" })
  live.defaults["Sequential completion"] = "Yes"
  expect(await approvePlan(plan, check())).toBeUndefined()
  live.defaults["Deadline timezone"] = "America/New_York"
  live.defaults["Deadline cutoff"] = "01:30"
  draft.edit("Assessment", "B4", "2028-11-05")
  expect(check().issues).toContain("Deadline")
  draft.edit("Assessment", "B4", "2027-02-29")
  expect(draft.preview.ok).toBe(false)
})

test("reused duration comes from the selected card and score stays in the local report", async () => {
  const draft = await workbook()
  for (const [cell, value] of Object.entries({ A4: "Exam", C4: "Yes", D4: "No", E4: "20", F4: "0" })) {
    draft.edit("Assessment", cell, value)
  }
  const live = workspace()
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  expect(previewPlan(draft, live).report).toEqual({ minutes: 20, comparison: "match", score: "0" })
  live.library.push({ ...first, name: "Logic", type: "Multiple Choice", metadata: "15 menit" })
  const check = () => previewPlan(draft, live, {
    4: { action: "reuse", key: "company:1", acknowledged: true, exclude: true },
  })
  expect(check().assessment).toEqual({ Title: "Exam", Webcam: "Yes", Screen: "No" })
  expect(check().report).toEqual({ minutes: 15, comparison: "different", score: "0" })
  live.library[0].metadata = "3 questions"
  draft.edit("Assessment", "F4", "100")
  expect(check().report).toMatchObject({ comparison: "unknown", score: "100" })
  draft.edit("Assessment", "F4", "101")
  expect(draft.preview.ok).toBe(false)
})

test("selection overrides use observed defaults and cannot change existing content", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Modules", "M4", "")
  const live = workspace()
  live.library.push({ ...first, name: "Logic", type: "Multiple Choice" })
  live.defaults = { "Randomize Questions": "Yes" }
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  const choice = { 4: { action: "reuse", key: "company:1", acknowledged: true, exclude: true } } as const
  const check = (settings = {}) => previewPlan(draft, live, choice, {
    Webcam: "Yes", Screen: "No", selections: { "4:company:1": settings },
  })
  expect(check().modules[0].settings).toEqual({ "Randomize Questions": "Yes", "Randomize Options": "Yes" })
  expect(check({ "Randomize Questions": "No", Minutes: "90" }).modules[0].settings)
    .toEqual({ "Randomize Questions": "No", "Randomize Options": "Yes" })
  delete live.choices["Randomize Questions"]
  expect(check().ready).toBe(false)
})

test("workspace controls retain only verified values and unavailable overrides block approval", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  const live = workspace()
  live.defaults = { Fullscreen: "Yes", "Allow blank answers": "No" }
  live.choices.Webcam = live.choices.Screen = live.choices.Fullscreen = live.choices["Allow blank answers"] = ["Yes", "No"]
  const review = { Webcam: "Yes", Screen: "No" }
  const plan = previewPlan(draft, live, {}, review)
  expect(plan.assessment?.Fullscreen).toBe("Yes")
  expect(plan.modules[0].settings?.["Allow blank answers"]).toBe("No")
  delete live.choices.Fullscreen
  expect(previewPlan(draft, live, {}, { ...review, Fullscreen: "No" }).issues).toContain("Fullscreen")
})

test("two selections of the same Existing Module keep separate assessment settings", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "", "Yes", "No"]
  for (const row of [4, 5]) book.getWorksheet("Modules")!.getRow(row).values = ["M" + row, "SQL", "Company"]
  const live = workspace()
  live.library.push({ ...first, type: "Multiple Choice" })
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  live.defaults = { "Randomize Questions": "No", "Randomize Options": "No" }
  const reuse = { action: "reuse", key: "company:1", acknowledged: true } as const
  const plan = previewPlan(new WorkbookDraft(book), live, { 4: reuse, 5: reuse }, {
    selections: { "4:company:1": { "Randomize Questions": "Yes" } },
  })
  expect(plan.ready).toBe(true)
  expect(plan.modules.map(item => item.settings?.["Randomize Questions"])).toEqual(["Yes", "No"])
})

test("ambiguous timezone abbreviations, missing cutoffs and conflicting clock times stay unresolved", async () => {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Exam")
  draft.edit("Assessment", "B4", "2028-02-29T12:30:00.000")
  const live = workspace()
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  const check = (zone: string, cutoff: string) => {
    live.defaults = { "Deadline timezone": zone, "Deadline cutoff": cutoff }
    return previewPlan(draft, live, {}, { Webcam: "No", Screen: "Yes" })
  }
  expect(check("EST", "12:30").issues).toContain("Deadline")
  expect(check("Asia/Jakarta", "").issues).toContain("Deadline")
  expect(check("Asia/Jakarta", "12:31").issues).toContain("Deadline")
  expect(check("Asia/Jakarta", "12:30").assessment?.Deadline).toBe("2028-02-29T05:30:00Z")
  draft.edit("Assessment", "B4", "2028-03-12")
  expect(check("America/New_York", "02:30").issues).toContain("Deadline")
})

test("library-only assembly requires both creation and reuse permission", () => {
  const live = workspace()
  live.library = [first, second]
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  const request = { fields: { Title: "Hiring", Webcam: "No", Screen: "No" } }
  expect(assemblyPlan(request, live.library, live)).toMatchObject({ questions: 8, minutes: 35 })
  for (const operations of [["Assessment"], ["Reuse"]]) {
    expect(assemblyPlan(request, live.library, { ...live, operations })).toBeUndefined()
  }
})

test("compact Company card minutes are known even when questions are missing", () => {
  const card = { ...first, metadata: "Pilihan Ganda · Dimiliki · 15m · Business Analyst" }
  expect(assessmentPlan("Hiring", [card])).toMatchObject({ minutes: 15, partialMinutes: false, partialQuestions: true })
  for (const metadata of ["1h15m", "1.5m", "15ms", "15m · 20m"]) {
    expect(assessmentPlan("Hiring", [{ ...card, metadata }]).partialMinutes).toBe(true)
  }
})

test("Indonesian card hours contribute to the whole duration, including a trailing minute component", () => {
  const items = ["1j 15m", "2j", "1h 5m"].map(metadata => ({ ...first, metadata }))
  expect(assessmentPlan("Hiring", items)).toMatchObject({ minutes: 260, partialMinutes: false })
  for (const metadata of ["1j 90m", "-1j 20m", "1j 15m · 20m", "1.5j 15m"]) {
    expect(assessmentPlan("Hiring", [{ ...first, metadata }]).partialMinutes).toBe(true)
  }
})

async function mixedPlan(existing: Workspace["library"][number]) {
  const draft = await workbook()
  draft.edit("Assessment", "A4", "Campaign")
  draft.edit("Modules", "A5", "existing")
  draft.edit("Modules", "B5", "SQL")
  draft.edit("Modules", "C5", existing.source === "company" ? "Company" : "Algobash")
  const live = workspace()
  live.library = [existing]
  live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
  const choices = { 5: { action: "reuse", key: existing.source + ":1", acknowledged: true } } as const
  const review = { Webcam: "No", Screen: "Yes" }
  return { draft, live, choices, review, plan: previewPlan(draft, live, choices, review) }
}

test("mixed assembly binds the verified Company ID in workbook order and rejects a same-name replacement", async () => {
  const { live, plan } = await mixedPlan(second)
  expect(moduleCreations(plan)?.map(item => item.settings.Name)).toEqual(["Logic"])
  live.library.push({ source: "company", id: "42", name: "Logic", type: "Multiple Choice", metadata: "1 question · 20 min" })
  const verified = new Map([[4, "42"]])
  expect(workbookAssembly(plan, verified, live)).toMatchObject({
    modules: [{ item: { id: "42" }, settings: { "Randomize Options": "Yes" } }, { item: second }],
    settings: { Screen: "Yes" }, minutes: 35, questions: 6,
  })
  expect(workbookAssembly(plan, new Map(), live)).toBeUndefined()
  live.library[1].id = "43"
  expect(workbookAssembly(plan, verified, live)).toBeUndefined()
})

test("a failed Company verification cannot be waived as inaccessible content on reapproval", async () => {
  const { plan, live } = await mixedPlan({ ...first, creationStage: "unverified" })
  expect(plan.ready).toBe(false)
  expect(plan.modules[1].issues).toContain("revise")
  const request = { fields: { Title: "Campaign", Webcam: "No", Screen: "Yes" } }
  expect(assemblyPlan(request, live.library, live)).toBeUndefined()
})

test("a corrected assessment can finish without recreating any verified Company Modules", async () => {
  const { draft, live, choices, review } = await mixedPlan(second)
  live.library.push({ ...first, id: "42", name: "Logic", type: "Multiple Choice", creationStage: "verified" })
  const plan = previewPlan(draft, live, {
    ...choices, 4: { action: "reuse", key: "company:42", acknowledged: true, exclude: true },
  }, review)
  expect(moduleCreations(plan)).toEqual([])
  expect(workbookAssembly(plan, new Map(), live)?.modules.map(row => row.item.id)).toEqual(["42", "1"])
})

test("an interleaved repeat keeps the selection settings of each approved row", async () => {
  const { draft, live, choices, review } = await mixedPlan({ ...first, type: "Multiple Choice" })
  live.limits.Modules = 3
  live.defaults = { "Randomize Questions": "No", "Randomize Options": "No" }
  draft.edit("Modules", "A6", "repeat")
  draft.edit("Modules", "B6", "SQL")
  draft.edit("Modules", "C6", "Company")
  const plan = previewPlan(draft, live, { ...choices, 6: choices[5] }, {
    ...review, selections: { "5:company:1": { "Randomize Questions": "Yes" } },
  })
  live.library.push({ ...first, id: "42", name: "Logic", type: "Multiple Choice", metadata: "1 question · 20 min" })
  const assembled = workbookAssembly(plan, new Map([[4, "42"]]), live)
  expect(assembled?.modules.map(row => row.settings["Randomize Questions"])).toEqual(["No", "Yes", "No"])
})

test("a reference editor and compact picker keep requested selection toggles separate from editor defaults", async () => {
  const { draft, live, choices, review } = await mixedPlan(second)
  draft.edit("Modules", "M4", "")
  draft.edit("Modules", "N4", "")
  live.reference = { id: "ref", name: "Reference", minutes: [20], options: 2 }
  live.picker = true
  live.limits = {}
  for (const key of ["Allow blank answers", "Sequential completion", "Fullscreen", "Unique links",
    "Desktop restriction", "Score visibility", "AI summarization"]) live.choices[key] = ["Yes", "No"]
  const plan = previewPlan(draft, live, choices, review)
  expect(plan.ready).toBe(true)
  expect(moduleCreations(plan)?.[0].settings["Randomize Questions"]).toBe("")
  live.library.push({ ...first, id: "42", name: "Logic", type: "Pilihan Ganda", metadata: "1 soal · 20m" })
  expect(workbookAssembly(plan, new Map([[4, "42"]]), live)).toMatchObject({
    workspace: { picker: true }, settings: { "Sequential completion": "Yes" },
    modules: [{ settings: { "Randomize Questions": "No", "Allow blank answers": "No" } }, { item: second }],
  })
})

test("a changed Answer Key after editor verification blocks assembly and cannot be acknowledged away", async () => {
  const { draft, live, plan, choices, review } = await mixedPlan(second)
  const question = { Question: "Test?", Scoring: "Single", A: "Yes", B: "No", C: "", D: "", E: "", F: "", G: "", H: "",
    Answer: "A", "Score A": "", "Score B": "", "Score C": "", "Score D": "", "Score E": "", "Score F": "", "Score G": "", "Score H": "" }
  live.library.push({ source: "company", id: "42", name: "Logic", type: "Multiple Choice", metadata: "1 question · 20 min",
    creationStage: "verified", content: { type: "Multiple Choice", questions: [question] } })
  const verified = new Map([[4, "42"]])
  expect(workbookAssembly(plan, verified, live)).toBeDefined()
  question.Answer = "B"
  expect(workbookAssembly(plan, verified, live)).toBeUndefined()
  const retry = previewPlan(draft, live, {
    ...choices, 4: { action: "reuse", key: "company:42", acknowledged: true, exclude: true },
  }, review)
  expect(retry.ready).toBe(false)
  expect(retry.modules[0].issues).toContain("revise")
})

test("reapproval offers the verified revision by Company ID without recreating it", async () => {
  const { draft, live, choices, review } = await mixedPlan(second)
  const original = { ...first, name: "Logic", id: "failed", type: "Multiple Choice", metadata: "1 question · 20 min",
    creationStage: "unverified" } as const
  live.library.push(original)
  const revision = { ...choices, 4: { action: "revision", name: "Logic v2" } } as const
  expect(moduleCreations(previewPlan(draft, live, revision, review))?.[0].settings.Name).toBe("Logic v2")
  live.library.push(
    { ...original, id: "42", name: "Logic v2", creationStage: "verified" },
    { ...original, id: "other", name: "Logic v2", creationStage: undefined },
    { ...original, id: "43", name: "Logic v3" },
    { ...original, id: "44", name: "Other v2", creationStage: "verified" },
  )
  const retry = previewPlan(draft, live, revision, review)
  expect(retry.ready).toBe(false)
  expect(retry.modules[0].matches.map(match => match.id)).toEqual(["failed", "42"])
  const reuse = { ...choices, 4: { action: "reuse", key: "company:42", acknowledged: true, exclude: true } } as const
  const corrected = previewPlan(draft, live, reuse, review)
  expect(await approvePlan(corrected, previewPlan(draft, live, reuse, review))).toBeDefined()
  expect(moduleCreations(corrected)).toEqual([])
  expect(workbookAssembly(corrected, new Map(), live)?.modules.map(row => row.item.id)).toEqual(["42", "1"])
  live.library.splice(2, 1)
  expect(previewPlan(draft, live, reuse, review).ready).toBe(false)
})


test("only matching list and detail evidence confirms publication or non-publication", () => {
  const expected = { id: "17", title: "April", minutes: 30, modules: ["company:a", "algobash:b"] }
  const row = { id: "17", title: "April", minutes: 30, status: "Active" }
  const detail = { ...row, modules: expected.modules }
  expect(reconcilePublication(expected, [row], detail)).toBe("published")
  for (const change of [{ id: "18" }, { title: "May" }, { minutes: 31 }, { status: "Draft" }]) {
    expect(reconcilePublication(expected, [{ ...row, ...change }], detail)).toBe("unconfirmed")
    expect(reconcilePublication(expected, [row], { ...detail, ...change })).toBe("unconfirmed")
  }
  for (const modules of [[], ["company:a"], ["company:a", "company:b"], [...expected.modules].reverse()]) {
    expect(reconcilePublication(expected, [row], { ...detail, modules })).toBe("unconfirmed")
  }
  for (const rows of [[], [row, row], [row, { ...row, id: "18" }]]) {
    expect(reconcilePublication(expected, rows, detail)).toBe("unconfirmed")
  }
  for (const [status, outcome] of [["Aktif", "published"], ["Draf", "unpublished"], ["Inactive", "unconfirmed"]]) {
    expect(reconcilePublication(expected, [{ ...row, status }], { ...detail, status })).toBe(outcome)
  }
})

test("Run recovery needs the same operator, organization and fresh workbook after seven days", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunJournal } = await import("../src/run-journal")
  const db = new DatabaseSync(":memory:")
  const { identity } = workspace()
  const { sheets } = await workbook()
  const input = { fingerprint: "approved", decisions: {}, review: {} }
  const start = new RunJournal(db, 0)
  const original = start.begin(identity, sheets, input)
  expect(start.find(identity, sheets)).toMatchObject(input)
  expect(start.find({ ...identity, account: "other" }, sheets)).toBeNull()
  expect(start.find({ ...identity, organization: "other" }, sheets)).toBeNull()
  const restart = new RunJournal(db, 7 * 86400000)
  expect(restart.find(identity, sheets)).toEqual({ id: original, fingerprint: "approved", expired: true })
  const changed = structuredClone(sheets)
  changed.find(sheet => sheet.name === "Multiple Choice")!.rows[0].values[11] = "B"
  expect(restart.find(identity, changed)).toBeNull()
  expect(restart.find(identity, [])).toBeNull()
  expect(() => restart.resume(identity, [], "approved")).toThrow()
  expect(() => restart.resume(identity, sheets, "different")).toThrow()
  restart.resume(identity, sheets, "approved")
  expect(restart.interrupt("approved", "cancelled")).toBe(original)
  expect(restart.find(identity, sheets)).toBeNull()
  expect(() => restart.resume(identity, sheets, "approved")).toThrow()
  expect(restart.begin(identity, sheets, input)).not.toBe(original)
  db.close()
})

test("a Module intent must belong to the approved Run and plan", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunJournal } = await import("../src/run-journal")
  const db = new DatabaseSync(":memory:")
  try {
    const journal = new RunJournal(db)
    const id = journal.begin(workspace().identity, [], { fingerprint: "approved" })
    expect(() => journal.recordIntent(id, "Logic", "other plan")).toThrow()
    expect(() => journal.recordIntent(id + 1, "Logic", "approved")).toThrow()
    expect(journal.owner("Logic")).toBeUndefined()
    journal.recordIntent(id, "Logic", "approved")
    expect(new RunJournal(db).owner("Logic")).toBe(id)
  } finally { db.close() }
})

test("a question checkpoint stays bound to the original Run and Module after restart", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunJournal } = await import("../src/run-journal")
  const db = new DatabaseSync(":memory:")
  try {
    const journal = new RunJournal(db)
    const id = journal.begin(workspace().identity, [], { fingerprint: "approved" })
    const url = "https://team2.algobash.com/modules/edit/weighted?moduleId=original"
    const opened = { number: 2, id: "q2" }
    journal.recordIntent(id, "Logic", "approved")
    journal.checkpoint(id, "Logic", "approved", "created", url)
    journal.checkpoint(id, "Logic", "approved", "entered", url, opened)
    expect(() => journal.checkpoint(id, "Logic", "approved", "restoring", url + "2")).toThrow()
    expect(() => journal.checkpoint(id + 1, "Logic", "approved", "restoring", url)).toThrow()
    expect(new RunJournal(db).attempts(id)).toEqual([{ target: "Logic", stage: "entered", url, opened }])
  } finally { db.close() }
})

test("the previous desktop can write after a Run upgrade without losing checkpoint ownership", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunJournal } = await import("../src/run-journal")
  const db = new DatabaseSync(":memory:")
  try {
    // The first recovery build stored ownership directly on the shared table.
    db.exec(`CREATE TABLE module_creation (
      target TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, stage TEXT NOT NULL, url TEXT, run_id INTEGER
    );
    INSERT INTO module_creation VALUES ('saved', 'approved', 'verified', 'editor', 1),
      ('legacy', 'prior', 'intent', NULL, NULL)`)
    const journal = new RunJournal(db)
    const oldInsert = db.prepare("INSERT OR IGNORE INTO module_creation VALUES (?, ?, 'intent', NULL)")
    expect(oldInsert.run("saved", "prior").changes).toBe(0)
    expect(oldInsert.run("legacy", "prior").changes).toBe(0)
    expect(oldInsert.run("other", "prior").changes).toBe(1)
    expect(journal.attempts(1)).toEqual([{ target: "saved", stage: "verified", url: "editor" }])
    expect(new RunJournal(db).attempts(1)).toEqual(journal.attempts(1))
  } finally { db.close() }
})

test("a rollback preserves duplicate protection and keeps older desktop writes separate from this Run", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunJournal } = await import("../src/run-journal")
  const db = new DatabaseSync(":memory:")
  try {
    const journal = new RunJournal(db)
    const id = journal.begin(workspace().identity, [], { fingerprint: "approved" })
    journal.recordIntent(id, "original", "approved")
    const oldInsert = db.prepare("INSERT OR IGNORE INTO module_creation VALUES (?, ?, 'intent', NULL)")
    expect(oldInsert.run("original", "different").changes).toBe(0)
    expect(oldInsert.run("other", "approved").changes).toBe(1)
    const upgraded = new RunJournal(db)
    expect(() => upgraded.recordIntent(id, "other", "approved")).toThrow()
    expect(upgraded.attempts(id)).toEqual([{ target: "original", stage: "intent", url: null }])
  } finally { db.close() }
})

test("Run reports preserve issue locations without exporting private evidence", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunHistory, workbookSummary, report } = await import("../src/run-history")
  const db = new DatabaseSync(":memory:")
  try {
    const plan = previewPlan(await workbook(), workspace())
    const history = new RunHistory(db, 1000)
    const run = history.start("workbook:7", workbookSummary(plan))
    const evidence = { state: "difference" as const, question: 1, field: "Answer",
      expected: "private key", observed: "private answer", cookie: "private cookie", screenshot: "private image" }
    new RunHistory(db, 4000).record(run, { modules: [{ name: "Logic", total: 1, outcome: evidence }], verified: 0 })
    const [saved] = new RunHistory(db, 9000).list()
    expect(saved).toMatchObject({ started: 1000, updated: 4000, status: "partial" })
    expect(JSON.stringify(saved)).not.toMatch(/private|Test\?|ada@example/)
    expect(report(saved, "en")).toContain("Logic · Question 1 · Answer")
    expect(report(saved, "en")).toContain("Create a revision")
    expect(report(saved, "id")).toContain("Logic · Soal 1 · Kunci jawaban")
    expect(new RunHistory(db, 4000 + 90 * 86400000).list()).toEqual([])
  } finally { db.close() }
})

test("history distinguishes an interrupted module from untouched work and reports settings gaps", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunHistory, report } = await import("../src/run-history")
  const db = new DatabaseSync(":memory:")
  try {
    const history = new RunHistory(db)
    const id = history.start("workbook:1", { modules: ["First", "Last"].map(name => ({ name, reused: false })) })
    history.record(id, { modules: [], verified: 0, current: { index: 0, phase: "writing", question: 1 } }, { moduleId: "new-42" })
    const interrupted = report(new RunHistory(db).list()[0], "en")
    expect(interrupted).toContain("First · Started")
    expect(interrupted).toContain("https://team2.algobash.com/modules?group=company&show=new-42")
    expect(interrupted).toContain("Last · Not started")
    history.record(id, { verified: 0, interrupted: "cancelled", modules: [{ name: "First", total: 1,
      outcome: { state: "difference", field: "Randomize Options", expected: "Yes", observed: "No" } }] })
    expect(report(history.list()[0], "id")).toContain("Acak pilihan")
    expect(report(history.list()[0], "en")).toContain("Last · Cancelled")
  } finally { db.close() }
})

test("a paused workbook with only reused modules retains its recovery path and acknowledged mismatch", async () => {
  const { DatabaseSync } = await import("node:sqlite")
  const { RunHistory, workbookSummary, report } = await import("../src/run-history")
  const db = new DatabaseSync(":memory:")
  try {
    const draft = await workbook()
    draft.edit("Assessment", "A4", "Exam")
    draft.edit("Assessment", "C4", "Yes")
    draft.edit("Assessment", "D4", "No")
    const live = workspace()
    live.choices.Webcam = live.choices.Screen = ["Yes", "No"]
    live.library.push({ source: "company", name: "Logic", id: "42", metadata: "10 min", type: "Multiple Choice",
      content: { type: "Multiple Choice", questions: [{ Question: "private prompt" }] } })
    const plan = previewPlan(draft, live, { 4: { action: "reuse", acknowledged: true, exclude: true, key: "company:42" } })
    expect(plan.ready).toBe(true)
    const history = new RunHistory(db)
    const id = history.start("workbook:42", workbookSummary(plan))
    history.record(id, { modules: [], verified: 0, interrupted: "paused" })
    const summary = report(history.list()[0], "en")
    expect(summary).toContain("Reopen the matching workbook")
    expect(summary).toContain("Workbook differs")
    expect(summary).toContain("Reused 1 · Duration 10 min")
    expect(summary).not.toContain("private prompt")
  } finally { db.close() }
})
