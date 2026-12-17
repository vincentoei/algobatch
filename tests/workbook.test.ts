import ExcelJS from "exceljs"
import { readFile } from "node:fs/promises"
import { expect, test } from "vitest"
import { readWorkbook } from "../src/workbook"

test("the worked example keeps source rows, ordered references and both kinds of Answer Key", async () => {
  const sample = await readFile("docs/algobatch-sample.xlsx")
  const preview = await readWorkbook("sample.xlsx", new Uint8Array(sample).buffer)
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.sheets.map(sheet => [sheet.name, sheet.rows.length])).toEqual([
    ["Assessment", 1], ["Modules", 2], ["Multiple Choice", 2], ["Essay", 1],
  ])
  const [, modules, choice, essay] = preview.sheets
  expect(modules.rows.map(row => row.values[0])).toEqual(["BA1", "PM1"])
  expect(choice.rows[0].values[11]).toBe("B")
  expect(choice.rows[1].number).toBe(5)
  expect(choice.rows[1].values.slice(12, 16)).toEqual([10, 3, 0, null])
  expect(essay.rows[0].values[1]).toContain("minggu.\nBagaimana")
})

async function fixture(edit: (book: ExcelJS.Workbook) => void) {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  edit(book)
  return readWorkbook("fixture.xlsx", await book.xlsx.writeBuffer())
}

test("the blank template defaults to Modules only and ignores styled rows", async () => {
  const preview = await fixture(book => {
    book.getWorksheet("Modules")!.getCell("Z300").font = { bold: true }
  })
  expect(preview).toMatchObject({ ok: true, modulesOnly: true, sheets: Array(4).fill({ rows: [] }) })
})

test("reports broken structure together with exact sheet and cell locations", async () => {
  const preview = await fixture(book => {
    book.removeWorksheet("Essay")
    book.getWorksheet("Modules")!.getCell("I3").value = "Bahasa"
    book.getWorksheet("Modules")!.getCell("Q6").value = "stray"
    book.getWorksheet("Assessment")!.getCell("A4").value = "First"
    book.getWorksheet("Assessment")!.getCell("F9").value = 0
    book.getWorksheet("Multiple Choice")!.getCell("M5").value = { formula: "1-1", result: 0 }
    book.addWorksheet("Other")
  })
  expect(preview).toEqual({ ok: false, errors: expect.arrayContaining([
    { code: "missing", sheet: "Essay" },
    { code: "extra", sheet: "Other" },
    { code: "header", sheet: "Modules", cell: "I3", expected: "Language" },
    { code: "column", sheet: "Modules", cell: "Q6" },
    { code: "assessment", sheet: "Assessment", cell: "F9" },
    { code: "formula", sheet: "Multiple Choice", cell: "M5" },
  ]) })
})

test("rejects unsupported extensions and unreadable .xlsx content", async () => {
  const valid = await readFile("docs/algobatch-template.xlsx")
  for (const name of ["old.xls", "macro.xlsm", "data.csv"]) {
    expect(await readWorkbook(name, new Uint8Array(valid).buffer)).toEqual({ ok: false, errors: [{ code: "format" }] })
  }
  expect(await readWorkbook("bad.xlsx", new ArrayBuffer(0))).toEqual({ ok: false, errors: [{ code: "unreadable" }] })
})
