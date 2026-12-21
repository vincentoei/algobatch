import ExcelJS from "exceljs"
import { mkdir, writeFile } from "node:fs/promises"

export async function pilotWorkbook(trial: string) {
  if (!/^[A-Za-z0-9]{1,20}$/.test(trial)) throw Error("Supply a short alphanumeric trial ID")
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getRow(4).values = [trial, "", "", "No"]
  for (const [index, ref] of ["A", "B", "C", "D"].entries()) {
    const essay = ref === "D"
    book.getWorksheet("Modules")!.getRow(4 + index).values = [
      ref, trial + " " + ref, "New", essay ? "Essay" : "Multiple Choice", "", "", "",
      20, "English", "Easy", "Logic", "BA", ...(essay ? [] : ["No", "Yes"]),
    ]
    if (essay) {
      book.getWorksheet("Essay")!.getRow(4).values = [ref, "", "Paragraph"]
      continue
    }
    for (let n = 1; n <= 42; n++) {
      const i = index * 42 + n
      book.getWorksheet("Multiple Choice")!.getRow(i + 3).values = [
        ref, `${i} + 1 = ?`, "Single", String(i), String(i + 1), String(i + 2), "", "", "", "", "", i === 1 ? "Z" : "B",
      ]
    }
  }
  return book.xlsx.writeBuffer()
}

if (import.meta.main) {
  const trial = process.argv[2] ?? ""
  const bytes = await pilotWorkbook(trial)
  await mkdir("inputs", { recursive: true })
  await writeFile(`inputs/pilot-${trial}.xlsx`, new Uint8Array(bytes), { flag: "wx" })
}
