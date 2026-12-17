import { isLevel, parsePreset, type Preset } from "./preset.js"
import { moduleNameKey, parseMinutes, validateWorkbook, type Finding } from "./workbook-validation"
import JSZip from "jszip"
import { SaxesParser } from "saxes"
import ExcelJS from "exceljs"
import { z } from "zod"

const columns = {
  Assessment: ["Title", "Deadline", "Webcam", "Screen", "Expected Minutes", "Passing Score"],
  Modules: ["Ref", "Name", "Source", "Type", "Role", "Paket", "Level", "Minutes", "Language", "Difficulty",
    "Category", "Positions", "Randomize Questions", "Randomize Options", "Description", "Instructions"],
  "Multiple Choice": ["Ref", "Question", "Scoring", "A", "B", "C", "D", "E", "F", "G", "H", "Answer",
    "Score A", "Score B", "Score C", "Score D", "Score E", "Score F", "Score G", "Score H"],
  Essay: ["Ref", "Question", "Format", "AI Scoring", "AI Guidance"],
}

// These are workbook contents, independent of the recruiter's display language.
const instructions = {
  Assessment: "One assessment per file. Leave this sheet blank to create modules only. Use YYYY-MM-DD for dates.",
  Modules: "Start here. Give each module a unique Ref. Use the same Ref on question sheets. Row order sets assessment order.",
  "Multiple Choice": "Single — enter the letter in Answer. Weighted — leave Answer blank and enter one score per option, including zero.",
  Essay: "One row per new Essay module. For Hints, enter one hint per line. For Custom Prompt, enter the full prompt.",
}

const literal = z.union([z.string(), z.number(), z.boolean(), z.date(), z.null()])
type Row = { number: number, values: z.infer<typeof literal>[] }
export type Sheet = { name: string, headers: string[], rows: Row[] }
export type Problem =
  | Finding
  | { code: "format" | "unreadable" }
  | { code: "missing" | "extra", sheet: string }
  | { code: "header", sheet: string, cell: string, expected: string }
  | { code: "formula" | "column" | "assessment" | "value" | "merged", sheet: string, cell: string }
export type Preview = { ok: true, modulesOnly: boolean, sheets: Sheet[], warnings: Finding[] }
  | { ok: false, errors: Problem[], warnings?: Finding[] }

// ExcelJS also converts clock times and durations to Dates anchored at the workbook epoch.
function hasCalendarDate(value: Date, format: string, date1904: boolean) {
  const pattern = format.replace(/"[^"]*"|\\./g, "")
  if (/[hs]/i.test(pattern) && !/[dy]/i.test(pattern)) return false
  const earliest = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)
  return value.getTime() >= earliest && value.getUTCFullYear() <= 9999
}

function readSheet(sheet: ExcelJS.Worksheet, headers: string[], errors: Problem[]): Sheet {
  const name = sheet.name
  const rows: Row[] = []
  headers.forEach((expected, index) => {
    const cell = sheet.getCell(3, index + 1)
    if (cell.value !== expected) errors.push({ code: "header", sheet: name, cell: cell.address, expected })
  })
  sheet.eachRow((row, number) => {
    const values: Row["values"] = Array(headers.length).fill(null)
    let first: string | undefined
    row.eachCell((cell, column) => {
      if (cell.value === null || cell.value === "") return
      const location = { sheet: name, cell: cell.address }
      if (number >= 4 && column <= headers.length) first ??= cell.address
      if (cell.type === ExcelJS.ValueType.Formula) {
        errors.push({ code: "formula", ...location })
      } else if (number >= 3 && column > headers.length) {
        errors.push({ code: "column", ...location })
      } else if (number >= 4) {
        if (cell.isMerged) {
          if (cell.master === cell) errors.push({ code: "merged", ...location })
          return
        }
        const value = literal.safeParse(cell.value)
        if (!value.success) {
          errors.push({ code: "value", ...location })
          return
        }
        values[column - 1] = value.data instanceof Date ? literalText(cell) : value.data
      }
    })
    if (!first) return
    if (name === "Assessment" && rows.length) errors.push({ code: "assessment", sheet: name, cell: first })
    rows.push({ number, values })
  })
  return { name, headers, rows }
}

// ExcelJS also opens macro-enabled packages, even when renamed to .xlsx.
async function isStandardWorkbook(bytes: ArrayBuffer) {
  const archive = await JSZip.loadAsync(bytes)
  const manifest = await archive.file("[Content_Types].xml")?.async("string")
  if (!manifest) return false
  let workbookType: string | undefined
  const parser = new SaxesParser()
  parser.on("opentag", ({ name, attributes }) => {
    if (name === "Override" && attributes.PartName === "/xl/workbook.xml") {
      workbookType = attributes.ContentType
    }
  })
  parser.write(manifest).close()
  return workbookType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
}

export async function readWorkbook(name: string, bytes: ArrayBuffer): Promise<Preview> {
  return (await openWorkbook(name, bytes)).preview
}

export async function openWorkbook(name: string, bytes: ArrayBuffer) {
  if (!/\.xlsx$/i.test(name)) return new WorkbookDraft(undefined, "format")
  const book = new ExcelJS.Workbook()
  try {
    if (!await isStandardWorkbook(bytes)) return new WorkbookDraft(undefined, "format")
    // Template dropdowns span over a million rows. Only the cell values matter here.
    await book.xlsx.load(bytes, { ignoreNodes: ["dataValidations"] })
    // Resolve shared formulas while their masters still exist. Both remain blocking issues.
    book.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
      if (cell.formulaType === ExcelJS.FormulaType.Shared) cell.value = { formula: cell.formula }
    })))
  } catch {
    return new WorkbookDraft(undefined, "unreadable")
  }
  return new WorkbookDraft(book)
}

// The validator accepts plain decimals. String(number) may emit exponent notation.
const decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumSignificantDigits: 21 })

function literalText(cell: ExcelJS.Cell) {
  const value = cell.value
  if (value instanceof Date) {
    const iso = value.toISOString()
    if (cell.worksheet.name !== "Assessment" || Number(cell.col) !== 2 || Number(cell.row) < 4) return iso
    if (!hasCalendarDate(value, cell.numFmt, cell.worksheet.workbook.properties.date1904)) return iso.slice(11, -1)
    // Excel stores wall-clock values with no timezone. Keep the time if present.
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, -1)
  }
  if (typeof value === "number" && Number(cell.row) >= 4) {
    const sheet = cell.worksheet.name
    const column = Number(cell.col)
    if ((sheet === "Multiple Choice" && column >= 13) || (sheet === "Assessment" && column === 6)) {
      return decimal.format(value)
    }
  }
  return cell.text
}

// Only revisions chosen in Algobatch follow naming fields. A typed name can look identical.
const revisionNote = "Algobatch · Automatic version / Versi otomatis"

function revisionBase(name: string) {
  return name.trim().replace(/\s+v\d+$/i, "")
}

function mappedDifficulty(preset: Preset, level: string) {
  return isLevel(level) ? preset[level] : preset.difficulty
}

const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), preset: z.unknown().transform(parsePreset) }),
  z.object({ kind: z.literal("edit"), sheet: z.string(), address: z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/), value: z.string() }),
  z.object({ kind: z.literal("version"), row: z.number().int().positive(), base: z.string() }),
  z.object({ kind: z.literal("restore"), sheet: z.string(), from: z.string().optional() }),
  z.object({ kind: z.literal("exclude"), sheet: z.string() }),
])
export type WorkbookChange = z.infer<typeof change>

export class WorkbookDraft {
  private changes: WorkbookChange[] = []

  applyChange(action: WorkbookChange) {
    switch (action.kind) {
      case "preset": this.applyPreset(action.preset); break
      case "edit": this.edit(action.sheet, action.address, action.value); break
      case "version": this.applyVersion(action.row, action.base); break
      case "restore": this.restoreSheet(action.sheet, action.from); break
      case "exclude": this.excludeSheet(action.sheet); break
    }
    this.changes.push(action)
  }

  serializeChanges() {
    return JSON.stringify(this.changes)
  }

  resumeChanges(data: string) {
    for (const action of z.array(change).parse(JSON.parse(data))) this.applyChange(action)
  }

  preview: Preview
  sheets: Sheet[] = []

  constructor(private book?: ExcelJS.Workbook, failure: "format" | "unreadable" = "unreadable") {
    this.preview = book ? this.check(book) : { ok: false, errors: [{ code: failure }] }
  }

  private naming: ReturnType<typeof validateWorkbook>["naming"] = new Map()

  moduleNaming(row: number) {
    return this.naming.get(row)
  }

  nextVersion(row: number, pending?: string) {
    const module = this.naming.get(row)
    if (!module?.isNew) return
    const name = pending === undefined ? module.name : pending.trim() || module.generated
    const base = revisionBase(name)
    if (!base) return
    const known = new Set([...this.naming.values()].map(item => moduleNameKey(item.name)))
    let version = 2
    while (known.has(moduleNameKey(base + " v" + version))) version++
    return base + " v" + version
  }

  applyVersion(row: number, pending: string) {
    const version = this.nextVersion(row, pending)
    if (!version) return
    this.edit("Modules", "B" + row, version)
    const generated = this.naming.get(row)?.generated
    if (generated && revisionBase(version) === generated) {
      this.book!.getWorksheet("Modules")!.getCell("B" + row).note = revisionNote
    }
  }

  isAutomaticRevision(row: number) {
    const module = this.naming.get(row)
    return !!module?.generated && module.name !== module.generated
      && revisionBase(module.name) === module.generated
      && this.book!.getWorksheet("Modules")!.getCell("B" + row).note === revisionNote
  }

  private presetCells = new WeakMap<ExcelJS.Cell, Preset>()
  private overrides = new WeakSet<ExcelJS.Cell>()

  get canApplyPreset() {
    return [...this.naming.values()].some(module => module.isNew)
      && (this.preview.ok || !this.preview.errors.some(error => error.code === "header" && error.sheet === "Modules"))
  }

  applyPreset(preset: Preset) {
    const sheet = this.book?.getWorksheet("Modules")
    if (!sheet || !this.canApplyPreset) return
    for (const [row, module] of this.naming) {
      if (!module.isNew) continue
      const cell = (field: string) => sheet.getCell(row, columns.Modules.indexOf(field) + 1)
      const fill = (field: string, value: string | number) => {
        const target = cell(field)
        if (target.isMerged || this.overrides.has(target)) return
        if (!this.presetCells.has(target) && target.value !== null && target.value !== "") return
        target.value = value || null
        this.presetCells.set(target, preset)
      }
      const level = cell("Level").text.trim()
      fill("Difficulty", mappedDifficulty(preset, level))
      fill("Minutes", preset.minutes)
      fill("Language", preset.language)
      fill("Category", preset.category)
      fill("Instructions", preset.instructions)
      if (cell("Type").text.trim() === "Multiple Choice") {
        fill("Randomize Questions", preset.questions)
        fill("Randomize Options", preset.options)
      }
    }
    this.preview = this.check(this.book!)
  }

  get minutes() {
    const modules = this.sheets.find(sheet => sheet.name === "Modules")
    if (!modules) return null
    let total = 0
    for (const row of modules.rows) {
      const minutes = parseMinutes(row.values[modules.headers.indexOf("Minutes")])
      if (String(row.values[modules.headers.indexOf("Source")]).trim() !== "New"
        || minutes === null) return null
      total += minutes
    }
    return total
  }

  text(sheet: string, address: string) {
    const cell = this.book!.getWorksheet(sheet)!.getCell(address)
    return cell.formula ? "=" + cell.formula : literalText(cell)
  }

  edit(sheet: string, address: string, value: string) {
    const book = this.book!
    const target = book.getWorksheet(sheet)!
    const cell = target.getCell(address)
    const row = Number(cell.row)
    if (sheet === "Modules" && row >= 4 && ["Role", "Paket", "Level"].includes(columns.Modules[Number(cell.col) - 1])
      && this.text(sheet, address).trim() !== value.trim() && this.isAutomaticRevision(row)) {
      const name = target.getCell("B" + row)
      name.value = null
      name.note = ""
    }
    if (sheet === "Modules") this.overrides.add(cell)
    if (cell.isMerged) target.unMergeCells(address)
    if (cell.note === revisionNote && cell.value !== value) cell.note = ""
    cell.value = value || null
    if (sheet === "Modules" && row >= 4 && ["Level", "Source"].includes(columns.Modules[Number(cell.col) - 1])) {
      const field = (name: string) => target.getCell(row, columns.Modules.indexOf(name) + 1)
      const difficulty = field("Difficulty")
      const preset = this.presetCells.get(difficulty)
      if (preset && !this.overrides.has(difficulty) && field("Source").text.trim() === "New") {
        difficulty.value = mappedDifficulty(preset, field("Level").text.trim())
      }
    }
    this.preview = this.check(book)
  }

  restoreSheet(name: string, from?: string) {
    const book = this.book!
    if (from) {
      const sheet = book.getWorksheet(from)!
      // ExcelJS checks case-insensitive uniqueness against the renamed sheet itself.
      if (from.toLowerCase() === name.toLowerCase()) sheet.name = crypto.randomUUID().slice(0, 30)
      sheet.name = name
    } else {
      const key = name as keyof typeof columns
      const sheet = book.addWorksheet(name)
      const number = Object.keys(columns).indexOf(key) + 1
      sheet.getCell("A1").value = `ALGOBATCH    /    0${number}    ${name}    •    v1`
      sheet.getCell("A2").value = instructions[key]
      sheet.getRow(3).values = columns[key]
    }
    this.preview = this.check(book)
  }

  excludeSheet(name: string) {
    const book = this.book!
    book.removeWorksheet(name)
    this.preview = this.check(book)
  }

  async exportCopy(): Promise<ArrayBuffer> {
    if (!this.preview.ok) throw new Error("Workbook has blocking errors")
    // Build a values-only file so formula metadata, links and embedded content cannot follow edits.
    const copy = new ExcelJS.Workbook()
    for (const source of this.book!.worksheets) {
      const sheet = copy.addWorksheet(source.name)
      source.eachRow(row => row.eachCell(cell => {
        if (cell.master !== cell) return
        sheet.getCell(cell.address).value = literalText(cell)
      }))
    }
    // Recreate only our fixed marker, never copy user-supplied annotations.
    for (const row of this.naming.keys()) {
      if (this.isAutomaticRevision(row)) copy.getWorksheet("Modules")!.getCell("B" + row).note = revisionNote
    }
    return new Uint8Array(await copy.xlsx.writeBuffer()).buffer
  }

  private check(book: ExcelJS.Workbook): Preview {
    const errors: Problem[] = []
    const sheets: Sheet[] = []
    for (const sheet of book.worksheets) {
      if (!Object.hasOwn(columns, sheet.name)) errors.push({ code: "extra", sheet: sheet.name })
    }
    for (const [name, headers] of Object.entries(columns)) {
      const sheet = book.getWorksheet(name)
      if (!sheet) errors.push({ code: "missing", sheet: name })
      else sheets.push(readSheet(sheet, headers, errors))
    }
    this.sheets = sheets
    const { errors: findings, warnings, naming } = validateWorkbook(sheets)
    this.naming = naming
    errors.push(...findings)
    if (errors.length) return { ok: false, errors, ...(warnings.length ? { warnings } : {}) }
    return { ok: true, warnings, modulesOnly: !sheets.find(sheet => sheet.name === "Assessment")?.rows.length, sheets }
  }
}
