import { isLevel } from "./preset.js"
import { z } from "zod"
import type { Sheet } from "./workbook.js"

export const fixes = {
  repeated: { en: "Review this repeated question and check that it is intentional.", id: "Tinjau soal yang berulang ini dan pastikan pengulangan disengaja." },
  score: { en: "Enter a number of zero or more.", id: "Masukkan angka nol atau lebih." },
  positive: { en: "Give at least one filled option a positive score.", id: "Beri nilai positif pada setidaknya satu opsi yang terisi." },
  gap: { en: "Fill options from A without gaps. Include at least A and B.", id: "Isi opsi mulai dari A tanpa jeda. Isi setidaknya A dan B." },
  indentation: {
    en: "Check that the difference in indentation between these options is intentional.",
    id: "Pastikan perbedaan indentasi antaropsi ini disengaja.",
  },
  distinct: { en: "Use a different option here.", id: "Gunakan opsi yang berbeda." },
  mode: { en: "Choose Single or Weighted.", id: "Pilih Single atau Weighted." },
  answer: { en: "Enter one letter (A–H) for a filled option.", id: "Masukkan satu huruf (A–H) untuk opsi yang terisi." },
  clear: { en: "Leave this field blank.", id: "Kosongkan kolom ini." },
  required: { en: "Enter a value.", id: "Masukkan nilai." },
  date: { en: "Enter a valid Excel date or use YYYY-MM-DD.", id: "Masukkan tanggal Excel yang valid atau gunakan YYYY-MM-DD." },
  minutes: { en: "Enter a whole number of minutes above zero.", id: "Masukkan jumlah menit berupa bilangan bulat positif." },
  range: { en: "Enter a number from 0 to 100.", id: "Masukkan angka dari 0 hingga 100." },
  toggle: { en: "Choose Yes or No, or leave blank.", id: "Pilih Yes atau No, atau kosongkan." },
  duplicateName: {
    en: "Enter a different name for each new module with this name.",
    id: "Gunakan nama yang berbeda untuk setiap modul baru dengan nama ini.",
  },
  unique: { en: "Use a unique Ref and update its questions.", id: "Gunakan Ref unik dan perbarui Ref pada soal terkait." },
  source: { en: "Choose New, Company or Algobash.", id: "Pilih New, Company, atau Algobash." },
  type: { en: "Choose Multiple Choice or Essay.", id: "Pilih Multiple Choice atau Essay." },
  language: { en: "Choose English or Indonesian.", id: "Pilih English atau Indonesian." },
  paket: { en: "Enter one letter for Paket.", id: "Masukkan satu huruf untuk Paket." },
  level: { en: "Choose Beginner, Intermediate or Advanced.", id: "Pilih Beginner, Intermediate, atau Advanced." },
  name: { en: "Enter a name or fill in Role, Paket and Level.", id: "Masukkan nama atau lengkapi Role, Paket, dan Level." },
  reference: {
    en: "Use the unique Ref of a new module of this question type. Remove questions for reused modules.",
    id: "Gunakan Ref unik modul baru dengan jenis soal ini. Hapus soal untuk modul yang digunakan kembali.",
  },
  aiMode: {
    en: "Choose None, Default, Hints or Custom Prompt. A blank cell means None.",
    id: "Pilih None, Default, Hints, atau Custom Prompt. Sel kosong berarti None.",
  },
  aiParagraph: {
    en: "Choose None or change Format to Paragraph or Paragraph + File Upload for AI scoring.",
    id: "Pilih None atau ubah Format menjadi Paragraph atau Paragraph + File Upload untuk penilaian AI.",
  },
  hints: {
    en: "Enter one hint per line and remove blank lines.",
    id: "Masukkan satu petunjuk per baris dan hapus baris kosong.",
  },
  customPrompt: {
    en: "Enter a grading prompt for Custom Prompt.",
    id: "Masukkan instruksi penilaian untuk Custom Prompt.",
  },
  essayFormat: {
    en: "Choose Paragraph, File Upload, Paragraph + File Upload or Whiteboard alone.",
    id: "Pilih Paragraph, File Upload, Paragraph + File Upload, atau Whiteboard saja.",
  },
  missingEssay: {
    en: "Add one question with this Ref on the Essay sheet.",
    id: "Tambahkan satu soal dengan Ref ini di lembar Essay.",
  },
  duplicateEssay: {
    en: "Keep only one Essay row for this Ref.",
    id: "Sisakan satu baris Essay untuk Ref ini.",
  },
  questions: {
    en: "Add a question with this Ref on the Multiple Choice sheet.",
    id: "Tambahkan soal dengan Ref ini di lembar Multiple Choice.",
  },
}

export type Finding = { code: "validation", sheet: string, row: number, field: string, fix: keyof typeof fixes }
type Value = Sheet["rows"][number]["values"][number]
type Report = (field: string, fix: Finding["fix"]) => void

function text(value: Value) {
  return String(value ?? "").trim()
}

function numeric(value: Value) {
  if (typeof value === "number") return value
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(text(value)) ? Number(text(value)) : NaN
}

export function parseMinutes(value: Value) {
  const minutes = numeric(value)
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null
}

function checkMinutes(value: Value, field: string, report: Report) {
  if (parseMinutes(value) === null) report(field, "minutes")
}

function checkToggles(fields: Record<string, Value>, names: string[], report: Report) {
  for (const field of names) {
    if (!["", "Yes", "No"].includes(text(fields[field]))) report(field, "toggle")
  }
}

function entries(sheets: Sheet[], name: string, errors: Finding[]) {
  const sheet = sheets.find(sheet => sheet.name === name)
  if (!sheet) return []
  return sheet.rows.map(({ number, values }) => {
    const fields = Object.fromEntries(sheet.headers.map((key, i) => [key, values[i]]))
    const report: Report = (field, fix) => errors.push({ code: "validation", sheet: name, row: number, field, fix })
    return { number, fields, ref: text(fields.Ref).toLowerCase(), report }
  })
}

export function moduleNameKey(name: string) {
  return name.trim().toLowerCase()
}

export function revisionBase(name: string) {
  return name.trim().replace(/\s+v\d+$/i, "")
}

export function availableRevision(name: string, taken: Set<string>) {
  const base = revisionBase(name)
  if (!base) return
  let version = 2
  while (taken.has(moduleNameKey(base + " v" + version))) version++
  return base + " v" + version
}

function moduleNaming(fields: Record<string, Value>) {
  const isNew = text(fields.Source) === "New"
  const role = text(fields.Role)
  const paket = text(fields.Paket)
  const level = text(fields.Level)
  const generated = isNew && role && paket && level ? `${role} - Paket ${paket} - ${level}` : ""
  const name = text(fields.Name) ? String(fields.Name) : generated
  return { isNew, generated, name }
}

function groupModules<T>(modules: T[], keyFor: (module: T) => string) {
  const groups = new Map<string, T[]>()
  for (const module of modules) {
    const key = keyFor(module)
    const matches = groups.get(key) ?? []
    matches.push(module)
    groups.set(key, matches)
  }
  return groups
}

const deadline = z.union([z.iso.date(), z.iso.datetime({ local: true }).refine(value => !value.endsWith("Z"))])

export function validDeadline(value: string) {
  return deadline.safeParse(value).success
}

export function validScore(value: Value) {
  const score = numeric(value)
  return score >= 0 && score <= 100
}

export function validateWorkbook(sheets: Sheet[]) {
  const errors: Finding[] = []
  for (const { fields, report } of entries(sheets, "Assessment", errors)) {
    if (!text(fields.Title)) report("Title", "required")
    const date = text(fields.Deadline)
    if (date && !validDeadline(date)) report("Deadline", "date")
    checkToggles(fields, ["Webcam", "Screen"], report)
    if (text(fields["Expected Minutes"])) checkMinutes(fields["Expected Minutes"], "Expected Minutes", report)
    if (text(fields["Passing Score"]) && !validScore(fields["Passing Score"])) report("Passing Score", "range")
  }

  const modules = entries(sheets, "Modules", errors)
  const byRef = groupModules(modules, module => module.ref)
  const naming = new Map(modules.map(({ number, fields }) => [number, moduleNaming(fields)]))
  const byName = groupModules(modules, ({ number }) => {
    const { isNew, name } = naming.get(number)!
    return isNew ? moduleNameKey(name) : ""
  })
  const choices = entries(sheets, "Multiple Choice", errors)
  const essays = entries(sheets, "Essay", errors)
  const essaysByRef = groupModules(essays, row => row.ref)
  const refsWithQuestions = new Set(choices.filter(({ fields }) => text(fields.Question)).map(row => row.ref))
  for (const { number, fields, ref, report } of modules) {
    if (!ref) report("Ref", "required")
    else if (byRef.get(ref)!.length > 1) report("Ref", "unique")
    checkToggles(fields, ["Randomize Questions", "Randomize Options"], report)
    const source = text(fields.Source)
    const { isNew, name } = naming.get(number)!
    if (!isNew) {
      if (!["Company", "Algobash"].includes(source)) report("Source", "source")
      else if (!text(fields.Name)) report("Name", "required")
      continue
    }
    const paket = text(fields.Paket)
    const level = text(fields.Level)
    if (!name) report("Name", "name")
    else if (byName.get(moduleNameKey(name))!.length > 1) report("Name", "duplicateName")
    if (paket && !/^[a-z]$/i.test(paket)) report("Paket", "paket")
    if (level && !isLevel(level)) report("Level", "level")
    const type = text(fields.Type)
    if (!["Multiple Choice", "Essay"].includes(type)) report("Type", "type")
    if (type === "Multiple Choice" && ref && !refsWithQuestions.has(ref)) report("Ref", "questions")
    if (type === "Essay" && ref && !essaysByRef.has(ref)) report("Ref", "missingEssay")
    checkMinutes(fields.Minutes, "Minutes", report)
    if (!["English", "Indonesian"].includes(text(fields.Language))) report("Language", "language")
  }

  for (const sheet of ["Multiple Choice", "Essay"]) {
    const rows = sheet === "Multiple Choice" ? choices : essays
    for (const { ref, report } of rows) {
      const matches = byRef.get(ref)
      if (!ref || matches?.length !== 1 || text(matches[0].fields.Source) !== "New"
        || text(matches[0].fields.Type) !== sheet) report("Ref", "reference")
    }
  }
  for (const { ref, fields, report } of essays) {
    if (!ref) continue
    if (essaysByRef.get(ref)!.length > 1) report("Ref", "duplicateEssay")
    checkEssay(fields, report)
  }
  const warnings: Finding[] = []
  const seen = new Set<string>()
  for (const { fields, number, report } of choices) {
    const warn: Report = (field, fix) => warnings.push({ code: "validation", sheet: "Multiple Choice", row: number, field, fix })
    checkChoice(fields, report, warn)
    const prompt = text(fields.Question)
    if (prompt && seen.has(prompt)) {
      warn("Question", "repeated")
    }
    seen.add(prompt)
  }
  return { errors, warnings, naming }
}

function checkEssay(fields: Record<string, Value>, report: Report) {
  if (!text(fields.Question)) report("Question", "required")
  const format = text(fields.Format)
  const paragraph = format === "Paragraph" || format === "Paragraph + File Upload"
  if (!paragraph && format !== "File Upload" && format !== "Whiteboard") report("Format", "essayFormat")

  const mode = text(fields["AI Scoring"]) || "None"
  if (!["None", "Default", "Hints", "Custom Prompt"].includes(mode)) return report("AI Scoring", "aiMode")
  if (mode !== "None" && !paragraph) report("AI Scoring", "aiParagraph")
  const guidance = String(fields["AI Guidance"] ?? "")
  if (mode === "Hints") {
    if (guidance.split(/\r\n?|\n/).some(line => !line.trim())) report("AI Guidance", "hints")
  } else if (mode === "Custom Prompt") {
    if (!guidance.trim()) report("AI Guidance", "customPrompt")
  } else if (guidance.trim()) report("AI Guidance", "clear")
}

export const letters = [..."ABCDEFGH"]

function checkChoice(fields: Record<string, Value>, report: Report, warn: Report) {
  if (!text(fields.Question)) report("Question", "required")
  const options = letters.map(letter => String(fields[letter] ?? "").trimEnd())
  const last = Math.max(1, options.findLastIndex(Boolean))
  const seen = new Set<string>()
  const unindented = new Set<string>()
  options.forEach((option, i) => {
    if (!option) {
      if (i <= last) report(letters[i], "gap")
      return
    }
    if (seen.has(option)) report(letters[i], "distinct")
    else if (unindented.has(option.trimStart())) warn(letters[i], "indentation")
    unindented.add(option.trimStart())
    seen.add(option)
  })

  const answer = text(fields.Answer).toUpperCase()
  const mode = text(fields.Scoring)
  if (mode === "Single") {
    if (!options[letters.indexOf(answer)]) report("Answer", "answer")
    for (const letter of letters) {
      if (text(fields[`Score ${letter}`])) report(`Score ${letter}`, "clear")
    }
  } else if (mode === "Weighted") {
    if (answer) report("Answer", "clear")
    let positive = false
    letters.forEach((letter, i) => {
      const field = `Score ${letter}`
      if (!options[i]) {
        if (text(fields[field])) report(field, "clear")
        return
      }
      const score = numeric(fields[field])
      if (!Number.isFinite(score) || score < 0) report(field, "score")
      else if (score > 0) positive = true
    })
    if (!positive) report("Scoring", "positive")
  } else report("Scoring", "mode")
}
