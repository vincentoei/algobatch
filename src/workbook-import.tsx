import { fixes } from "./workbook-validation"
import { useRef, useState } from "react"
import template from "../docs/algobatch-template.xlsx?url&inline"
import sample from "../docs/algobatch-sample.xlsx?url&inline"
import { Button } from "./components/ui/button"
import type { Language } from "./preload.cjs"
import type { Preview, Problem } from "./workbook"

const messages = {
  en: {
    row: "Row", title: "Workbook preview", assessment: "Assessment and modules",
    format: "Save your workbook as an Excel .xlsx file and choose it again.",
    unreadable: "Cannot read the file. Open it in Excel and save a new .xlsx copy.",
    missing: "Restore this sheet from the blank template.",
    extra: "Move this sheet’s data to the template and remove the extra sheet.",
    header: "Restore the header", column: "Move this value into a template column.",
    formula: "Replace the formula with its value using Paste Values.",
    assessmentError: "Keep only one populated Assessment row.",
    value: "Paste a plain value without links or formatting.",
    merged: "Unmerge the cell and paste a plain value.",
    template: "Blank template", sample: "Worked example", loading: "Reading workbook…",
    modulesOnly: "Modules only", empty: "No data. Add modules from row 4 before starting a run.",
  },
  id: {
    row: "Baris", title: "Pratinjau buku kerja", assessment: "Asesmen dan modul",
    format: "Simpan buku kerja sebagai berkas Excel .xlsx lalu pilih kembali.",
    unreadable: "Berkas tidak dapat dibaca. Buka di Excel dan simpan salinan baru dalam format .xlsx.",
    missing: "Pulihkan lembar ini dari templat kosong.",
    extra: "Pindahkan data ke templat lalu hapus lembar tambahan ini.",
    header: "Kembalikan judul kolom", column: "Pindahkan nilai ini ke kolom dalam templat.",
    formula: "Ganti rumus dengan hasilnya menggunakan Tempel Nilai.",
    assessmentError: "Isi hanya satu baris di lembar Assessment.",
    value: "Tempelkan nilai saja tanpa tautan atau pemformatan.",
    merged: "Pisahkan sel yang digabung dan tempelkan nilainya saja.",
    template: "Templat kosong", sample: "Contoh pengisian", loading: "Membaca buku kerja…",
    modulesOnly: "Hanya modul", empty: "Data kosong. Tambahkan modul mulai baris 4 sebelum memulai proses.",
  },
}

export function WorkbookImport({ language, action }: { language: Language, action: string }) {
  const t = messages[language]
  const picker = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<Preview>()

  function describe(problem: Problem, index: number) {
    if (problem.code === "validation") {
      return (
        <li key={index}>
          <strong>{problem.sheet} · {t.row} {problem.row} · {problem.field}</strong> — {fixes[problem.fix][language]}
        </li>
      )
    }
    return (
      <li key={index}>
        {"sheet" in problem && <strong>{problem.sheet}{"cell" in problem && ` · ${problem.cell}`} — </strong>}
        {problem.code === "header" ? `${t.header} “${problem.expected}”.`
          : problem.code === "assessment" ? t.assessmentError : t[problem.code]}
      </li>
    )
  }

  async function open(file: File) {
    setPreview(undefined)
    setLoading(true)
    try {
      const { readWorkbook } = await import("./workbook")
      setPreview(await readWorkbook(file.name, await file.arrayBuffer()))
    } catch {
      setPreview({ ok: false, errors: [{ code: "unreadable" }] })
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-5 text-sm">
        <input hidden ref={picker} type="file" accept=".xlsx" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void open(file)
        }} />
        <Button disabled={loading} onClick={() => picker.current?.click()}>{loading ? t.loading : action}</Button>
        <a className="text-teal-800 underline" download="algobatch-template.xlsx" href={template}>{t.template}</a>
        <a className="text-teal-800 underline" download="algobatch-sample.xlsx" href={sample}>{t.sample}</a>
      </div>
      {preview && !preview.ok && (
        <ul role="alert" className="mt-6 space-y-2 rounded-lg bg-red-50 p-4 text-red-900">
          {preview.errors.map(describe)}
        </ul>
      )}
      {!!preview?.warnings?.length && (
        <div role="status" className="mt-6 rounded-lg bg-amber-50 p-4 text-amber-900">
          <ul className="space-y-2">{preview.warnings.map(describe)}</ul>
        </div>
      )}
      {preview?.ok && (
        <section className="mt-8 border-t border-slate-200 pt-6">
          <h2 className="text-xl font-semibold">{t.title}</h2>
          <p className="text-teal-800">{preview.modulesOnly ? t.modulesOnly : t.assessment}</p>
          {preview.sheets.every(sheet => !sheet.rows.length) && <p className="mt-2">{t.empty}</p>}
          {preview.sheets.map(({ name, headers, rows }) => (
            <div className="mt-6" key={name}>
              <h3 className="mb-2 font-semibold">{name} ({rows.length})</h3>
              <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
                <table aria-label={name} className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr>
                      <th scope="col" className="p-3">{t.row}</th>
                      {headers.map(header => <th scope="col" className="whitespace-nowrap p-3" key={header}>{header}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ number, values }) => (
                      <tr key={number} className="border-t border-slate-200 align-top">
                        <th scope="row" className="sticky left-0 bg-slate-50 p-3">{number}</th>
                        {values.map((value, index) => (
                          <td key={headers[index]} className="p-3">
                            <div className="w-max max-w-96 whitespace-pre-wrap wrap-anywhere">
                              {value instanceof Date ? value.toISOString() : String(value ?? "")}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
