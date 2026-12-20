import JSZip from "jszip"
import ExcelJS from "exceljs"
import { readFile } from "node:fs/promises"
import { expect, test } from "vitest"
import { openWorkbook, readWorkbook } from "../src/workbook"

test("the worked example keeps source rows, ordered references and both kinds of Answer Key", async () => {
  const sample = await readFile("docs/algobatch-sample.xlsx")
  const preview = await readWorkbook("sample.xlsx", new Uint8Array(sample).buffer)
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.sheets.map(sheet => [sheet.name, sheet.rows.length])).toEqual([
    ["Assessment", 1], ["Modules", 2], ["Multiple Choice", 2], ["Essay", 1],
  ])
  const [, modules, choice, essay] = preview.sheets
  expect(modules.rows.map(row => row.values[0])).toEqual(["BA1", "PM1"])
  const questions = choice.rows.map(row => Object.fromEntries(
    choice.headers.map((field, index) => [field, row.values[index]]),
  ))
  expect(questions[0].Answer).toBe("B")
  expect(choice.rows[1].number).toBe(5)
  expect(questions[1]).toMatchObject({ "Score A": 10, "Score B": 3, "Score C": 0, "Score D": null })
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

test("a renamed macro-enabled workbook is still an unsupported format", async () => {
  const archive = await JSZip.loadAsync(await readFile("docs/algobatch-template.xlsx"))
  const manifest = "[Content_Types].xml"
  const xml = await archive.file(manifest)!.async("string")
  archive.file(manifest, xml.replace("openxmlformats-officedocument.spreadsheetml.sheet.main", "ms-excel.sheet.macroEnabled.main"))
  const preview = await readWorkbook("renamed.xlsx", await archive.generateAsync({ type: "arraybuffer" }))
  expect(preview).toEqual({ ok: false, errors: [{ code: "format" }] })
})

test("only merged cells require unmerging", async () => {
  const preview = await fixture(book => {
    const sheet = book.getWorksheet("Essay")!
    sheet.getCell("B4").value = { text: "Link", hyperlink: "https://example.invalid" }
    sheet.getCell("B5").value = "Merged"
    sheet.mergeCells("B5:C5")
  })
  expect(preview).toEqual({ ok: false, errors: [
    { code: "value", sheet: "Essay", cell: "B4" },
    { code: "merged", sheet: "Essay", cell: "B5" },
    ...[4, 5].map(row => expect.objectContaining({ sheet: "Essay", row, field: "Ref" })),
    ...[4, 5].flatMap(row => ["Question", "Format"].map(field => expect.objectContaining({ sheet: "Essay", row, field }))),
  ] })
})

test("reports assessment, module and reference errors together, even alongside formulas", async () => {
  const preview = await fixture(book => {
    book.getWorksheet("Assessment")!.getRow(6).values = [" ", "2025-02-29", "Maybe", "No", 1.5, 101]
    const modules = book.getWorksheet("Modules")!
    modules.getRow(4).values = [" Ab ", "One", "New", "Multiple Choice", "", "", "", 0, "French"]
    modules.getRow(5).values = ["aB", "", "Company"]
    modules.getRow(6).values = ["lib", "Two", "Algobash"]
    modules.getRow(7).values = ["es", "Three", "New", "Essay"]
    modules.getRow(8).values = ["", "", "New", "SQL"]
    modules.getRow(9).values = ["X", "Four", "Other"]
    modules.getRow(10).values = ["empty", "Five", "New", "Multiple Choice"]
    const choice = book.getWorksheet("Multiple Choice")!
    for (const [i, ref] of ["missing", " lib ", "ES", "", "ab"].entries()) {
      choice.getRow(4 + i).values = [ref, "Prompt " + i, "Single", "x", "y"]
    }
    choice.getCell("L4").value = { formula: "1+1" }
    book.getWorksheet("Essay")!.getRow(9).values = ["lib", "Essay prompt"]
  })
  expect(preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    ...["Title", "Deadline", "Webcam", "Expected Minutes", "Passing Score"].map(field =>
      expect.objectContaining({ sheet: "Assessment", row: 6, field })),
    ...[[4, "Ref"], [5, "Ref"], [5, "Name"], [4, "Minutes"], [4, "Language"], [7, "Minutes"],
      [8, "Ref"], [8, "Type"], [8, "Name"], [9, "Source"], [10, "Ref"]].map(([row, field]) =>
      expect.objectContaining({ sheet: "Modules", row, field })),
    ...[4, 5, 6, 7, 8].map(row => expect.objectContaining({ sheet: "Multiple Choice", row, field: "Ref" })),
    expect.objectContaining({ sheet: "Essay", row: 9, field: "Ref" }),
    { code: "formula", sheet: "Multiple Choice", cell: "L4" },
  ]) })
})

function addModule(book: ExcelJS.Workbook) {
  book.getWorksheet("Modules")!.getRow(4).values = ["MC", "Practice", "New", "Multiple Choice", "", "", "", 10, "English"]
  return book.getWorksheet("Multiple Choice")!
}

test("locates missing prompts, option gaps, duplicates and invalid Single keys", async () => {
  const preview = await fixture(book => {
    const sheet = addModule(book)
    sheet.getRow(4).values = [" mc ", " ", "Single", "", "x", "", "x ", "", "", "", "", "C", 0]
    sheet.getRow(6).values = ["MC", "Pick one", "Single", "x", "", "", "", "", "", "", "", "AB"]
    sheet.getRow(7).values = ["MC", "Missing answer", "Single", "x", "y"]
    sheet.getRow(8).values = ["MC", "Bad mode", "Other", "x", "y"]
  })
  expect(preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    ...["Question", "A", "C", "D", "Answer", "Score A"].map(field => expect.objectContaining({ row: 4, field })),
    expect.objectContaining({ row: 6, field: "B" }),
    expect.objectContaining({ row: 6, field: "Answer" }),
    expect.objectContaining({ row: 7, field: "Answer" }),
    expect.objectContaining({ row: 8, field: "Scoring" }),
  ]) })
})

test("Weighted distinguishes blank, negative, nonnumeric, zero and unused scores", async () => {
  const preview = await fixture(book => {
    const sheet = addModule(book)
    sheet.getRow(4).values = ["MC", "Rate", "Weighted", "a", "b", "c", "d", "", "", "", "", "A", 0, "", -1, "no", 0]
    sheet.getRow(5).values = ["MC", "No points", "Weighted", "a", "b", "", "", "", "", "", "", "", 0, 0]
  })
  if (preview.ok) throw new Error("Accepted invalid scores")
  expect(preview.errors).toEqual(expect.arrayContaining([
    ...["Answer", "Score B", "Score C", "Score D", "Score E"].map(field => expect.objectContaining({ row: 4, field })),
    expect.objectContaining({ row: 5, fix: "positive" }),
  ]))
  expect(preview.errors).not.toContainEqual(expect.objectContaining({ field: "Score A" }))
})

test("repeated prompts are review warnings and preserve the original question text", async () => {
  const preview = await fixture(book => {
    const sheet = addModule(book)
    for (const row of [4, 9]) {
      sheet.getRow(row).values = [" mc ", row === 4 ? "Pick" : " Pick ", "Single", 0, 1, "", "", "", "", "", "", "B"]
    }
  })
  expect(preview).toMatchObject({ ok: true, warnings: [
    { sheet: "Multiple Choice", row: 9, field: "Question", fix: "repeated" },
  ] })
  if (preview.ok) expect(preview.sheets[2].rows[1].values[1]).toBe(" Pick ")
})

test("imports four Modules and 127 questions with Excel and ISO leap dates", async () => {
  for (const deadline of [new Date("2028-02-29T00:00:00Z"), "2028-02-29"]) {
    const preview = await fixture(book => {
      book.getWorksheet("Assessment")!.getRow(4).values = ["Pilot", deadline, "Yes", "No", 40, 0]
      for (let i = 0; i < 4; i++) {
        book.getWorksheet("Modules")!.getRow(4 + i).values = [
          " M" + i, "", "New", "Multiple Choice", "BA", "ABCD"[i], "Intermediate", 10, "Indonesian", "", "Business", "Analyst",
        ]
      }
      for (let i = 0; i < 127; i++) {
        book.getWorksheet("Multiple Choice")!.getRow(4 + i).values = [
          "m" + i % 4, "Question " + i, i % 2 ? "Single" : "Weighted", "a", "b", "c", "d", "e", "f", "g", "h",
          ...(i % 2 ? ["H"] : ["", 0, 0, 0, 0, 0, 0, 0, 0.5]),
        ]
      }
    })
    if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
    expect(preview.warnings).toEqual([])
    expect(preview.sheets.map(sheet => sheet.rows.length)).toEqual([1, 4, 127, 0])
  }
})

test("a formula-only question row still reports its missing Ref and options", async () => {
  const preview = await fixture(book => {
    addModule(book).getCell("B12").value = { formula: "1+1" }
  })
  expect(preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    expect.objectContaining({ code: "formula", sheet: "Multiple Choice", cell: "B12" }),
    ...["Ref", "A", "B", "Scoring"].map(field => expect.objectContaining({ row: 12, field })),
  ]) })
})

test("locates invalid pasted Module dropdown values even with an explicit name", async () => {
  const preview = await fixture(book => {
    addModule(book)
    const modules = book.getWorksheet("Modules")!
    for (const [cell, value] of Object.entries({ F4: "123", G4: "Expert", M4: "Y", N4: "Maybe" })) {
      modules.getCell(cell).value = value
    }
  })
  expect(preview).toMatchObject({ ok: false, errors: expect.arrayContaining(
    ["Paket", "Level", "Randomize Questions", "Randomize Options"].map(field =>
      expect.objectContaining({ sheet: "Modules", row: 4, field })),
  ) })
})

test.each([false, true])("a time without a date is not a Deadline (date1904=%s)", async date1904 => {
  const preview = await fixture(book => {
    book.properties.date1904 = date1904
    const sheet = book.getWorksheet("Assessment")!
    sheet.getRow(4).values = ["Pilot", 0.5]
    sheet.getCell("B4").numFmt = "hh:mm"
  })
  expect(preview).toMatchObject({ ok: false, errors: [
    { sheet: "Assessment", row: 4, field: "Deadline", fix: "date" },
  ] })
})

test("locates duplicate new Module names, including generated names, without conflating library identities", async () => {
  const preview = await fixture(book => {
    const modules = book.getWorksheet("Modules")!
    const questions = book.getWorksheet("Multiple Choice")!
    for (const [i, name] of ["Practice", " practice ", "", "BA - Paket A - Intermediate"].entries()) {
      modules.getRow(4 + i).values = ["M" + i, name, "New", "Multiple Choice", "BA", "A", "Intermediate", 15, "English"]
      questions.getRow(4 + i).values = ["M" + i, "Pick " + i, "Single", "a", "b", "", "", "", "", "", "", "A"]
    }
    modules.getRow(8).values = ["A", "Practice", "Company"]
    modules.getRow(9).values = ["B", "Practice", "Algobash"]
  })
  expect(preview).toMatchObject({ ok: false, errors: [4, 5, 6, 7].map(row =>
    ({ sheet: "Modules", row, field: "Name", fix: "duplicateName" })),
  })
})

test("code options can differ by leading indentation and retain the original whitespace", async () => {
  const preview = await fixture(book => {
    addModule(book).getRow(4).values = ["MC", "Which line belongs inside the loop?", "Single",
      "return x", "    return x", "", "", "", "", "", "", "B"]
  })
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.warnings).toMatchObject([{ row: 4, field: "B", fix: "indentation" }])
  expect(preview.sheets[2].rows[0].values.slice(3, 5)).toEqual(["return x", "    return x"])
})

test("correcting a module rechecks dependent questions and the duration total", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const modules = book.getWorksheet("Modules")!
  modules.getCell("A4").value = "wrong"
  modules.getCell("H4").value = 0
  modules.getCell("H5").value = 15
  const draft = await openWorkbook("draft.xlsx", await book.xlsx.writeBuffer())
  if (!draft) throw new Error("Missing draft")
  expect(draft.preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    expect.objectContaining({ sheet: "Multiple Choice", row: 5, fix: "reference" }),
  ]) })
  draft.edit("Modules", "A4", "BA1")
  expect(draft.preview).toMatchObject({ ok: false, errors: [{ field: "Minutes" }] })
  expect(draft.minutes).toBeNull()
  draft.edit("Modules", "H4", "0x10")
  expect(draft.minutes).toBeNull()
  draft.edit("Modules", "H4", "20")
  expect(draft.preview.ok).toBe(true)
  expect(draft.minutes).toBe(35)
})

test("a corrected copy uses literal cells and retains row gaps, whitespace, dates and zero scores", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getCell("B4").value = new Date("2028-02-29")
  book.getWorksheet("Modules")!.getRow(9).values = [" Lib ", "Library", "Company"]
  const choices = book.getWorksheet("Multiple Choice")!
  choices.getCell("B4").value = { formula: "1+2" }
  choices.getCell("B5").value = "  α\n    β"
  const draft = await openWorkbook("input.xlsx", await book.xlsx.writeBuffer())
  await expect(draft.exportCopy()).rejects.toThrow()
  draft.edit("Multiple Choice", "B4", "=1+2")
  const bytes = await draft.exportCopy()
  const copy = new ExcelJS.Workbook()
  await copy.xlsx.load(bytes)
  expect(copy.getWorksheet("Multiple Choice")!.getCell("B4").type).toBe(ExcelJS.ValueType.String)
  expect(copy.getWorksheet("Multiple Choice")!.getCell("O5").value).toBe("0")
  const preview = await readWorkbook("copy.xlsx", bytes)
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  const [assessment, modules, questions] = preview.sheets
  expect(assessment.rows[0].values[1]).toBe("2028-02-29")
  expect(modules.rows.map(row => [row.number, row.values[0]])).toEqual([[4, "BA1"], [5, "PM1"], [9, " Lib "]])
  expect(questions.rows.map(row => row.values[1])).toEqual(["=1+2", "  α\n    β"])
  expect(questions.rows[1].values.slice(12, 16)).toEqual(["10", "3", "0", null])
})

test("repairing sheet names, merged cells and missing questions keeps other cells intact", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Essay")!.name = "Essays"
  addModule(book)
  const modules = book.getWorksheet("Modules")!
  modules.mergeCells("O4:P4")
  modules.getCell("O4").value = "Keep this"
  const draft = await openWorkbook("input.xlsx", await book.xlsx.writeBuffer())
  draft.restoreSheet("Essay", "Essays")
  draft.edit("Modules", "O4", "Keep this")
  expect(draft.preview).toMatchObject({ ok: false, errors: [{ fix: "questions" }] })
  draft.edit("Multiple Choice", "A4", "MC")
  expect(draft.preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    expect.objectContaining({ row: 4, field: "Question" }),
  ]) })
  expect(draft.text("Modules", "O4")).toBe("Keep this")
  expect(draft.text("Modules", "P4")).toBe("")
})

test("small positive numeric scores remain valid decimal text in the copy", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  const sheet = addModule(book)
  sheet.getRow(4).values = ["MC", "Pick", "Weighted", "A", "B"]
  sheet.getCell("M4").value = 0.0000001
  sheet.getCell("N4").value = 0
  const draft = await openWorkbook("input.xlsx", await book.xlsx.writeBuffer())
  const preview = await readWorkbook("copy.xlsx", await draft.exportCopy())
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.sheets[2].rows[0].values.slice(12, 14)).toEqual(["0.0000001", "0"])
})

test("a shared formula remains editable after its master is replaced", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Multiple Choice")!.fillFormula("B4:B5", "D4", [[1], [2]])
  const draft = await openWorkbook("input.xlsx", await book.xlsx.writeBuffer())
  draft.edit("Multiple Choice", "B4", "X")
  expect(draft.text("Multiple Choice", "B5")).toBe("=D5")
  draft.edit("Multiple Choice", "B5", "Y")
  expect(draft.preview.ok).toBe(true)
})

test("an Excel deadline with a time round-trips as local text without inventing a timezone", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getCell("B4").value = new Date("2028-02-29T12:30:00Z")
  const draft = await openWorkbook("input.xlsx", await book.xlsx.writeBuffer())
  expect(draft.text("Assessment", "B4")).toBe("2028-02-29T12:30:00.000")
  const preview = await readWorkbook("copy.xlsx", await draft.exportCopy())
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.sheets[0].rows[0].values[1]).toBe("2028-02-29T12:30:00.000")
})

test("date options are compared as exported text before approval and after correction", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const sheet = book.getWorksheet("Multiple Choice")!
  sheet.getCell("D4").value = new Date("2028-02-29")
  sheet.getCell("D4").style = { numFmt: "yyyy-mm-dd" }
  sheet.getCell("E4").value = "2028-02-29T00:00:00.000Z"
  const draft = await openWorkbook("dates.xlsx", await book.xlsx.writeBuffer())
  expect(draft.preview).toMatchObject({ ok: false, errors: [{ field: "B", fix: "distinct" }] })
  draft.edit("Multiple Choice", "E4", "March")
  const preview = await readWorkbook("corrected.xlsx", await draft.exportCopy())
  if (!preview.ok) throw new Error(JSON.stringify(preview.errors))
  expect(preview.sheets[2].rows[0].values.slice(3, 5)).toEqual(["2028-02-29T00:00:00.000Z", "March"])
})

test("blank replacement sheets restore the template identifier, instructions and headers", async () => {
  const template = new ExcelJS.Workbook()
  await template.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  const book = new ExcelJS.Workbook()
  book.addWorksheet("Other")
  const draft = await openWorkbook("empty.xlsx", await book.xlsx.writeBuffer())
  for (const sheet of template.worksheets) draft.restoreSheet(sheet.name)
  draft.excludeSheet("Other")
  const copy = new ExcelJS.Workbook()
  await copy.xlsx.load(await draft.exportCopy())
  for (const sheet of template.worksheets) {
    const restored = copy.getWorksheet(sheet.name)!
    expect(restored.getCell("A1").value).toBe(sheet.getCell("A1").value)
    expect(restored.getCell("A2").value).toBe(sheet.getCell("A2").value)
    expect(restored.getRow(3).values).toEqual(sheet.getRow(3).values)
  }
})

test("generated names follow Paket and Level while overrides and local references survive export", async () => {
  const draft = await openWorkbook("sample.xlsx", new Uint8Array(await readFile("docs/algobatch-sample.xlsx")).buffer)
  draft.edit("Modules", "B4", "")
  draft.edit("Modules", "B5", "")
  expect(draft.moduleNaming(4)?.name).toBe("BA - Paket A - Intermediate")
  expect(draft.moduleNaming(5)?.name).toBe("PjM - Paket B - Advanced")
  draft.edit("Modules", "F4", "C")
  expect(draft.moduleNaming(4)?.name).toBe("BA - Paket C - Intermediate")
  draft.edit("Modules", "G4", "Beginner")
  draft.edit("Modules", "B5", "  Custom exercise")
  draft.edit("Modules", "F5", "D")
  const copy = await openWorkbook("copy.xlsx", await draft.exportCopy())
  expect(copy.moduleNaming(4)?.name).toBe("BA - Paket C - Beginner")
  copy.edit("Modules", "F4", "D")
  expect(copy.moduleNaming(4)?.name).toBe("BA - Paket D - Beginner")
  expect(copy.moduleNaming(5)?.name).toBe("  Custom exercise")
  expect(copy.text("Modules", "B5")).toBe("  Custom exercise")
  expect(copy.text("Modules", "A4")).toBe("BA1")
  expect(copy.text("Multiple Choice", "A4")).toBe("BA1")
  expect(copy.text("Essay", "A4")).toBe("PM1")
})

test("a revision retains Paket and fills the first free version among known workbook names", async () => {
  const draft = await openWorkbook("sample.xlsx", new Uint8Array(await readFile("docs/algobatch-sample.xlsx")).buffer)
  expect(draft.nextVersion(4)).toBe("BA - Paket A - Intermediate v2")
  draft.edit("Modules", "C6", "Company")
  draft.edit("Modules", "B6", " ba - Paket A - Intermediate V2 ")
  draft.edit("Modules", "B4", "BA - Paket A - Intermediate v4")
  expect(draft.nextVersion(4)).toBe("BA - Paket A - Intermediate v3")
  expect(draft.nextVersion(6)).toBeUndefined()
  expect(draft.text("Modules", "B6")).toBe(" ba - Paket A - Intermediate V2 ")
  expect(draft.text("Modules", "F4")).toBe("A")
})

test("a new Paket starts fresh after a suggested revision, even after export, without changing custom names", async () => {
  const draft = await openWorkbook("sample.xlsx", new Uint8Array(await readFile("docs/algobatch-sample.xlsx")).buffer)
  draft.edit("Modules", "B4", "")
  draft.edit("Modules", "B5", "PjM - Paket B - Advanced v2")
  for (const version of [2, 4]) {
    const row = 5 + version
    draft.edit("Modules", "A" + row, "old" + version)
    draft.edit("Modules", "B" + row, " ba - Paket A - Intermediate V" + version + " ")
    draft.edit("Modules", "C" + row, "Company")
  }
  draft.applyVersion(4, "")
  expect(draft.moduleNaming(4)?.name).toBe("BA - Paket A - Intermediate v3")
  const copy = await openWorkbook("copy.xlsx", await draft.exportCopy())
  expect(copy.moduleNaming(4)?.name).toBe("BA - Paket A - Intermediate v3")
  copy.edit("Modules", "F4", "B")
  copy.edit("Modules", "F5", "C")
  expect(copy.moduleNaming(4)?.name).toBe("BA - Paket B - Intermediate")
  expect(copy.nextVersion(4)).toBe("BA - Paket B - Intermediate v2")
  expect(copy.moduleNaming(5)?.name).toBe("PjM - Paket B - Advanced v2")
  expect(copy.text("Multiple Choice", "A4")).toBe("BA1")
  expect(copy.preview.ok).toBe(true)
})

test("presets fill new Modules, respecting overrides, Assessment choices and Existing Modules", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const modules = book.getWorksheet("Modules")!
  for (const row of [4, 5]) {
    for (const column of "HIJKMN") modules.getCell(column + row).value = null
  }
  modules.getCell("K4").value = "Custom"
  modules.getRow(6).values = ["old", "Shared", "Company", "Multiple Choice"]
  modules.getRow(7).values = ["other", "Library", "Algobash", "Essay"]
  book.getWorksheet("Assessment")!.getCell("C4").value = "No"
  const draft = await openWorkbook("sample.xlsx", await book.xlsx.writeBuffer())
  const preset = {
    name: "Screening", language: "Indonesian", minutes: 12, category: "General", instructions: "Read first",
    difficulty: "Easy", Beginner: "Easy", Intermediate: "Complex", Advanced: "Medium",
    questions: "No", options: "Yes",
  } as const
  draft.applyPreset(preset)
  expect(draft.preview.ok).toBe(true)
  expect(draft.text("Modules", "I5")).toBe("Indonesian")
  draft.edit("Modules", "I5", "English")
  draft.applyPreset(preset)
  const copy = await openWorkbook("copy.xlsx", await draft.exportCopy())
  const settings = (row: number) => [..."HIJKMNP"].map(column => copy.text("Modules", column + row))
  expect(settings(4)).toEqual(["12", "Indonesian", "Complex", "Custom", "No", "Yes", "Read first"])
  expect(settings(5)).toEqual(["12", "English", "Medium", "General", "", "", "Read first"])
  for (const row of [6, 7]) expect(settings(row)).toEqual(Array(7).fill(""))
  expect(copy.text("Assessment", "C4")).toBe("No")
  expect(copy.text("Assessment", "D4")).toBe("")
})

test("a preset respects cleared optional settings and uses the fallback only without a Level", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const modules = book.getWorksheet("Modules")!
  modules.getCell("J4").value = null
  modules.getCell("J5").value = null
  modules.getCell("P4").value = "Imported"
  const draft = await openWorkbook("sample.xlsx", await book.xlsx.writeBuffer())
  draft.edit("Modules", "G4", "Beginner")
  draft.edit("Modules", "G5", "")
  const preset = {
    name: "Default", language: "English", minutes: 30, category: "General", instructions: "Read first",
    difficulty: "Medium", Beginner: "Complex", Intermediate: "Medium", Advanced: "Easy",
    questions: "No", options: "Yes",
  } as const
  draft.applyPreset(preset)
  expect(draft.text("Modules", "J4")).toBe("Complex")
  expect(draft.text("Modules", "J5")).toBe("Medium")
  expect(draft.text("Modules", "P4")).toBe("Imported")
  draft.edit("Modules", "P4", "")
  draft.applyPreset({ ...preset, instructions: "Updated" })
  expect(draft.text("Modules", "P4")).toBe("")
  expect(draft.text("Modules", "P5")).toBe("Updated")
})

test("Level changes remap only preset-derived Difficulty, including the fallback", async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getCell("J4").value = null
  const draft = await openWorkbook("levels.xlsx", await book.xlsx.writeBuffer())
  draft.applyPreset({
    name: "Mapping", language: "English", minutes: 15, category: "General", instructions: "",
    difficulty: "Medium", Beginner: "Medium", Intermediate: "Easy", Advanced: "Complex",
    questions: "", options: "",
  })
  expect(draft.text("Modules", "J4")).toBe("Easy")
  draft.edit("Modules", "G4", "Advanced")
  expect(draft.text("Modules", "J4")).toBe("Complex")
  draft.edit("Modules", "G4", "")
  expect(draft.text("Modules", "J4")).toBe("Medium")
  draft.edit("Modules", "J4", "Easy")
  draft.edit("Modules", "G4", "Advanced")
  expect(draft.text("Modules", "J4")).toBe("Easy")
  draft.edit("Modules", "G5", "Intermediate")
  expect(draft.text("Modules", "J5")).toBe("Complex")
})

function addEssay(book: ExcelJS.Workbook, row: number, ref: string) {
  book.getWorksheet("Modules")!.getRow(row).values = [ref, ref, "New", "Essay", "", "", "", 10, "English"]
  return book.getWorksheet("Essay")!
}

test("each new Essay needs one row with a prompt, matching trimmed references regardless of case", async () => {
  const preview = await fixture(book => {
    addEssay(book, 4, "missing")
    const sheet = addEssay(book, 6, "two")
    sheet.getRow(5).values = [" TWO ", "Explain", "Paragraph"]
    sheet.getRow(9).values = ["two", "  ", "Paragraph"]
  })
  expect(preview).toMatchObject({ ok: false, errors: expect.arrayContaining([
    expect.objectContaining({ sheet: "Modules", row: 4, field: "Ref", fix: "missingEssay" }),
    ...[5, 9].map(row => expect.objectContaining({ sheet: "Essay", row, field: "Ref", fix: "duplicateEssay" })),
    expect.objectContaining({ sheet: "Essay", row: 9, field: "Question", fix: "required" }),
  ]) })
})

function addEssayRows(book: ExcelJS.Workbook, rows: string[][]) {
  rows.forEach((values, index) => {
    const ref = "E" + index
    const row = index + 4
    addEssay(book, row, ref).getRow(row).values = [ref, "Explain", ...values]
  })
}

test("Essay accepts the four response formats and preserves multilingual AI guidance", async () => {
  const preview = await fixture(book => {
    addEssayRows(book, [
      ["Paragraph"], ["File Upload", "None"], ["Whiteboard"],
      ["Paragraph + File Upload", "Hints", "α\n  Jelaskan"],
      ["Paragraph", "Default"], ["Paragraph", "Custom Prompt", "  First\n    Next"],
    ])
  })
  if (!preview.ok) throw Error(JSON.stringify(preview.errors))
  const essay = preview.sheets.find(sheet => sheet.name === "Essay")!
  expect(essay.rows[3].values[4]).toBe("α\n  Jelaskan")
  expect(essay.rows[5].values[4]).toBe("  First\n    Next")
})

test("Essay rejects missing formats and unsupported combinations at Format", async () => {
  const preview = await fixture(book => {
    addEssayRows(book, [[""], ["Video"], ["Paragraph + Whiteboard"], ["Whiteboard + File Upload"]])
  })
  expect(preview).toMatchObject({ ok: false, errors: [4, 5, 6, 7].map(row =>
    ({ sheet: "Essay", row, field: "Format" })) })
})

test("Essay locates invalid AI modes, non-paragraph responses and missing or irrelevant guidance", async () => {
  const cases = [
    ["Paragraph", "Other", "", "AI Scoring"],
    ["File Upload", "Default", "", "AI Scoring"],
    ["Whiteboard", "Hints", "Look", "AI Scoring"],
    ["File Upload", "Custom Prompt", "Grade", "AI Scoring"],
    ["Paragraph", "Hints", "", "AI Guidance"],
    ["Paragraph", "Hints", "One\r\n  \r\nTwo", "AI Guidance"],
    ["Paragraph", "Custom Prompt", "  ", "AI Guidance"],
    ["Paragraph", "Default", "Extra", "AI Guidance"],
    ["Paragraph", "None", "Extra", "AI Guidance"],
    ["Paragraph", "", "Extra", "AI Guidance"],
  ]
  const preview = await fixture(book => {
    addEssayRows(book, cases.map(([format, mode, guidance]) => [format, mode, guidance]))
  })
  expect(preview).toMatchObject({ ok: false, errors: cases.map(([, , , field], i) =>
    ({ sheet: "Essay", row: i + 4, field })) })
})

test("Essay reports response and guidance problems alongside a missing Ref", async () => {
  const preview = await fixture(book => {
    book.getWorksheet("Essay")!.getRow(7).values = ["", "Explain", "File Upload", "Hints"]
  })
  expect(preview).toMatchObject({ ok: false, errors: ["Ref", "AI Scoring", "AI Guidance"].map(field =>
    ({ sheet: "Essay", row: 7, field })) })
})
