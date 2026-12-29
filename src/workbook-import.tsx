import type { ConnectionStep } from "./connection"
import { aiWarning } from "./essay-settings"
import { AutomationPreview } from "./automation-preview"
import { PresetPicker } from "./presets"
import { RolePicker } from "./roles"
import { fixes } from "./workbook-validation"
import { useEffect, useReducer, useRef, useState } from "react"
import template from "../docs/algobatch-template.xlsx?url&inline"
import sample from "../docs/algobatch-sample.xlsx?url&inline"
import { Button } from "./components/ui/button"
import type { Language } from "./preload.cjs"
import type { WorkbookChange, WorkbookDraft, Problem } from "./workbook"

const messages = {
  en: {
    essay: "For Essay, choose Paragraph, File Upload, Paragraph + File Upload or Whiteboard alone. Availability depends on Algobash.",
    ai: "Blank AI Scoring means None.",
    guidance: "For Hints, enter one hint per line. For Custom Prompt, enter grading instructions. Leave AI Guidance blank for None or Default.",
    retention: "With secure storage, confirmed edits are saved locally for 7 days. Reopen the unchanged original to resume.",
    paused: "Recovery data deleted. Autosave is off until you reopen the workbook. Export a copy to keep your edits.",
    resume: "Resume changes", found: "This workbook has saved changes on this device. Review them again before approval.",
    savingDraft: "Saving changes on this device…",
    savedDraft: "Changes saved on this device for 7 days. Reopen the unchanged original to resume.",
    deleteDraft: "Delete recovery data", confirm: "Confirm deletion",
    deleteHelp: "Delete the saved changes for this workbook? Export a copy first to keep your work.",
    saveError: "Could not save edits securely. Your edits are still open. Export a copy before closing.",
    readError: "Could not load saved changes. Reopen the original to retry or export a copy of any new edits.",
    deleteError: "Could not delete recovery data. Try again.",
    availability: "Offline preview. Check difficulty and randomization availability in Algobash before using these settings.",
    automatic: "Generated · blank in Excel", revision: "Automatic version",
    generate: "Use generated name", version: "Use next version",
    naming: "Leave Name blank to follow Role, Paket and Level. Change Paket for a different question set. For corrections, keep the same Paket and use a new version.",
    add: "Add row", blank: "Create blank sheet", exclude: "Exclude sheet and its data from the copy",
    rename: "Use this sheet", repair: "Repair sheet",
    help: "Select an issue or cell to edit its value.", apply: "Apply correction", cancel: "Cancel",
    next: "Continue", back: "Back to validation", approve: "Approve workbook", approved: "Workbook approved",
    steps: {
      activate: "Go to device activation", retry: "Review device access", update: "Open update settings",
      connect: "Go to Algobash connection", verify: "View verification instructions", review: "View assessment status", verified: "Go to Automation Preview",
    },
    check: "Select Check organization in Automation Preview. Approve the automation plan separately before starting a run.",
    confirmation: "Workbook approved on this device. No changes have started in Algobash. You can still review and export offline.",
    completed: "Run complete. Save your corrected workbook before clearing the open workbook and its saved edits.",
    exportClear: "Export and clear workbook", discard: "Clear without exporting",
    download: "Export copy", saved: "Copy saved.", failed: "Could not save. Choose a new .xlsx filename.",
    minutes: "Minutes", questions: "Questions", unknown: "Incomplete", review: "Review this workbook offline. Approval only applies to these values and makes no changes in Algobash.",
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
    essay: "Untuk Essay, pilih Paragraph, File Upload, Paragraph + File Upload, atau Whiteboard saja. Ketersediaan bergantung pada Algobash.",
    ai: "AI Scoring yang kosong berarti None.",
    guidance: "Untuk Hints, masukkan satu petunjuk per baris. Untuk Custom Prompt, masukkan instruksi penilaian. Kosongkan AI Guidance untuk None atau Default.",
    retention: "Jika penyimpanan aman tersedia, perubahan tersimpan secara lokal selama 7 hari. Buka kembali berkas asli yang belum diubah untuk melanjutkan.",
    paused: "Data pemulihan dihapus. Simpan otomatis nonaktif hingga buku kerja dibuka kembali. Ekspor salinan untuk menyimpan perubahan.",
    resume: "Pulihkan perubahan", found: "Perubahan buku kerja ini tersimpan di perangkat ini. Tinjau kembali sebelum menyetujui.",
    savingDraft: "Menyimpan perubahan di perangkat ini…",
    savedDraft: "Perubahan tersimpan di perangkat ini selama 7 hari. Buka kembali berkas asli yang belum diubah untuk melanjutkan.",
    deleteDraft: "Hapus data pemulihan", confirm: "Konfirmasi penghapusan",
    deleteHelp: "Hapus perubahan yang tersimpan untuk buku kerja ini? Ekspor salinan dahulu untuk menyimpan pekerjaan Anda.",
    saveError: "Perubahan gagal disimpan dengan aman. Perubahan masih terbuka. Ekspor salinan sebelum menutup aplikasi.",
    readError: "Perubahan tersimpan tidak dapat dimuat. Buka kembali berkas asli atau ekspor salinan perubahan baru.",
    deleteError: "Data pemulihan gagal dihapus. Coba lagi.",
    availability: "Pratinjau luring. Periksa ketersediaan tingkat kesulitan dan pengacakan di Algobash sebelum menggunakan pengaturan ini.",
    automatic: "Otomatis · kosong di Excel", revision: "Versi otomatis",
    generate: "Gunakan nama otomatis", version: "Gunakan versi berikutnya",
    naming: "Kosongkan Name agar mengikuti Role, Paket, dan Level. Ubah Paket untuk kumpulan soal yang berbeda. Untuk koreksi, pertahankan Paket dan gunakan versi baru.",
    add: "Tambah baris", blank: "Buat lembar kosong", exclude: "Keluarkan lembar beserta datanya dari salinan",
    rename: "Gunakan lembar ini", repair: "Perbaiki lembar",
    help: "Pilih masalah atau sel untuk mengedit nilainya.", apply: "Terapkan koreksi", cancel: "Batal",
    next: "Lanjutkan", back: "Kembali ke validasi", approve: "Setujui buku kerja", approved: "Buku kerja disetujui",
    steps: {
      activate: "Buka aktivasi perangkat", retry: "Tinjau akses perangkat", update: "Buka pengaturan pembaruan",
      connect: "Buka koneksi Algobash", verify: "Lihat petunjuk verifikasi", review: "Lihat status asesmen", verified: "Buka Pratinjau Otomatisasi",
    },
    check: "Pilih Periksa organisasi di Pratinjau Otomatisasi. Setujui rencana otomatisasi secara terpisah sebelum memulai proses.",
    confirmation: "Buku kerja disetujui di perangkat ini. Belum ada perubahan yang dimulai di Algobash. Anda tetap dapat meninjau dan mengekspor secara luring.",
    completed: "Proses selesai. Simpan hasil koreksi sebelum menghapus buku kerja yang terbuka dan perubahan tersimpan.",
    exportClear: "Ekspor dan hapus buku kerja", discard: "Hapus tanpa mengekspor",
    download: "Ekspor salinan", saved: "Salinan tersimpan.", failed: "Gagal menyimpan. Pilih nama berkas baru dengan ekstensi .xlsx.",
    minutes: "Menit", questions: "Soal", unknown: "Belum lengkap", review: "Tinjau buku kerja secara luring. Persetujuan hanya berlaku untuk nilai ini dan tidak mengubah apa pun di Algobash.",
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

export function WorkbookImport({ active, language, action, step, openConnection, recoveryVersion, running, setRunning }: {
  step: ConnectionStep, openConnection: () => void
  recoveryVersion: number, active: boolean, language: Language, action: string
  running: boolean, setRunning: (value: boolean) => void
}) {
  const t = messages[language]
  const verified = step === "verified"
  const check = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [draft, setDraft] = useState<WorkbookDraft>()
  const [, refreshDraft] = useReducer(n => n + 1, 0)
  const [fingerprint, setFingerprint] = useState("")
  const [pending, setPending] = useState<{ original: WorkbookDraft, bytes: ArrayBuffer }>()
  const [recovery, setRecovery] = useState<"paused" | "savingDraft" | "savedDraft" | "saveError" | "readError" | "deleteError">()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const latest = useRef(0)
  const [failed, setFailed] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [review, setReview] = useState(false)
  const [approval, setApproval] = useState<"pending" | "approved" | "started">("pending")
  const approved = approval === "approved"
  const [save, setSave] = useState<"saving" | "saved" | "failed">()
  const [editing, setEditing] = useState<{ sheet: string, address: string, row?: number, field?: string }>()
  const [repair, setRepair] = useState<{ sheet: string, code: "missing" | "extra" }>()
  const [value, setEditorValue] = useState("")
  const [versionBase, setVersionBase] = useState<string>()
  useEffect(() => {
    if (recoveryVersion) recoveryCleared()
  }, [recoveryVersion])

  function recoveryCleared() {
    latest.current++
    setConfirmDelete(false)
    if (pending) {
      setDraft(pending.original)
      setPending(undefined)
      setRecovery(undefined)
    } else if (draft) setRecovery("paused")
  }

  function setValue(next: string) {
    setVersionBase(undefined)
    setEditorValue(next)
  }

  const moduleRow = editing?.sheet === "Modules" ? editing.row : undefined
  const naming = moduleRow === undefined ? undefined : draft?.moduleNaming(moduleRow)
  const generated = naming?.generated
  const version = moduleRow && editing?.field === "Name" ? draft?.nextVersion(moduleRow, value) : undefined
  const preview = draft?.preview
  const errors = preview && !preview.ok ? preview.errors : []
  const missing = errors.flatMap(error => error.code === "missing" ? [error.sheet] : [])
  const extra = errors.flatMap(error => error.code === "extra" ? [error.sheet] : [])
  const matches = (name: string) => extra.find(sheet => sheet.toLowerCase() === name.toLowerCase())
  const sheets = draft?.sheets ?? []
  const modules = sheets.find(sheet => sheet.name === "Modules")
  const assessment = sheets.find(sheet => sheet.name === "Assessment")?.rows[0]
  const questions = sheets.filter(sheet => ["Multiple Choice", "Essay"].includes(sheet.name))
    .reduce((sum, sheet) => sum + sheet.rows.length, 0)

  function label(sheet: string, row: number, field: string) {
    return `${sheet} · ${t.row} ${row} · ${field}`
  }

  function finishEdit() {
    setEditing(undefined)
    setRepair(undefined)
    setApproval("pending")
    setSave(undefined)
  }

  function change(action: WorkbookChange) {
    draft!.applyChange(action)
    refreshDraft()
    finishEdit()
    setConfirmDelete(false)
    if (recovery === "paused") return
    if (!fingerprint) {
      setRecovery("saveError")
      return
    }
    const sequence = ++latest.current
    setRecovery("savingDraft")
    window.workbook.saveChanges(fingerprint, draft!.serializeChanges()).then(() => {
      if (sequence === latest.current) setRecovery("savedDraft")
    }).catch(() => {
      if (sequence === latest.current) setRecovery("saveError")
    })
  }

  async function resume() {
    if (!pending) return
    setLoading(true)
    try {
      const { openWorkbook } = await import("./workbook")
      const data = await window.workbook.readChanges(fingerprint)
      if (data) {
        // Replay into a fresh draft so a failed replay never changes the original.
        const recovered = await openWorkbook("recovery.xlsx", pending.bytes)
        recovered.resumeChanges(data)
        setDraft(recovered)
        setRecovery("savedDraft")
      } else {
        setDraft(pending.original)
        setRecovery(undefined)
      }
      setPending(undefined)
    } catch {
      setRecovery("readError")
    } finally {
      setLoading(false)
    }
  }

  async function deleteChanges() {
    const sequence = ++latest.current
    setConfirmDelete(false)
    setLoading(true)
    try {
      await window.workbook.deleteChanges(fingerprint)
      if (sequence !== latest.current) return
      recoveryCleared()
    } catch {
      if (sequence === latest.current) setRecovery("deleteError")
    } finally {
      setLoading(false)
    }
  }

  function select(sheet: string, row: number, field: string) {
    setRepair(undefined)
    const column = sheets.find(item => item.name === sheet)!.headers.indexOf(field)
    const address = String.fromCharCode(65 + column) + row
    setValue(draft!.text(sheet, address))
    setEditing({ sheet, row, field, address })
  }

  async function clearCompleted() {
    setLoading(true)
    try {
      if (!fingerprint) throw Error()
      await window.workbook.deleteChanges(fingerprint)
      latest.current++
      setRecovery(undefined)
      setConfirmDelete(false)
      setFingerprint("")
      setDraft(undefined)
      setValue("")
      finishEdit()
      setReview(false)
      setCompleted(false)
    } catch {
      setRecovery("deleteError")
    } finally {
      setLoading(false)
    }
  }

  async function download() {
    setSave("saving")
    try {
      const saved = await window.workbook.saveCopy(await draft!.exportCopy())
      setSave(saved ? "saved" : undefined)
      if (saved && completed) await clearCompleted()
    } catch {
      setSave("failed")
    }
  }

  function describe(problem: Problem, index: number) {
    if (problem.code === "validation") {
      return (
        <li key={index}>
          <button className="font-semibold underline" onClick={() => select(problem.sheet, problem.row, problem.field)}>
            {label(problem.sheet, problem.row, problem.field)}
          </button> — {fixes[problem.fix][language]}
        </li>
      )
    }
    return (
      <li key={index}>
        {"cell" in problem ? (
          <button className="font-semibold underline" onClick={() => {
            setRepair(undefined)
            setValue(draft!.text(problem.sheet, problem.cell))
            setEditing({ sheet: problem.sheet, address: problem.cell })
          }}>
            {problem.sheet} · {problem.cell}
          </button>
        ) : "sheet" in problem ? (
          <button className="font-semibold underline" onClick={() => {
            setEditing(undefined)
            setRepair(problem)
          }}>{problem.sheet}</button>
        ) : <button className="underline" onClick={() => picker.current?.click()}>{action}</button>} —
        {problem.code === "header" ? `${t.header} “${problem.expected}”.`
          : problem.code === "assessment" ? t.assessmentError : t[problem.code]}
      </li>
    )
  }

  async function open(file: File) {
    latest.current++
    setDraft(undefined)
    setPending(undefined)
    setConfirmDelete(false)
    setRecovery(undefined)
    setFingerprint("")
    setFailed(false)
    finishEdit()
    setLoading(true)
    try {
      const { openWorkbook } = await import("./workbook")
      const bytes = await file.arrayBuffer()
      const original = await openWorkbook(file.name, bytes)
      if (original.sheets.length) {
        try {
          const digest = await crypto.subtle.digest("SHA-256", bytes)
          const key = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("")
          setFingerprint(key)
          const data = await window.workbook.readChanges(key)
          if (data) {
            setPending({ original, bytes })
            return
          }
        } catch {
          setRecovery("readError")
        }
      }
      setDraft(original)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <div hidden={review} className="flex flex-wrap items-center gap-5 text-sm">
        <input hidden ref={picker} type="file" accept=".xlsx" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void open(file)
        }} />
        <Button disabled={loading} onClick={() => picker.current?.click()}>{loading ? t.loading : action}</Button>
        <a className="text-teal-800 underline" download="algobatch-template.xlsx" href={template}>{t.template}</a>
        <a className="text-teal-800 underline" download="algobatch-sample.xlsx" href={sample}>{t.sample}</a>
      </div>
      {!pending && !recovery && !review && <p className="mt-3 text-sm text-slate-600">{t.retention}</p>}
      {failed && <p role="alert">{t.unreadable}</p>}
      {!completed && (pending || recovery) && (
        <div className="mt-4 space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
          {pending && <p>{t.found}</p>}
          {recovery && <p role={recovery.endsWith("Error") ? "alert" : undefined}>{t[recovery]}</p>}
          {confirmDelete ? (
            <>
              <p>{t.deleteHelp}</p>
              <Button onClick={deleteChanges}>{t.confirm}</Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>{t.cancel}</Button>
            </>
          ) : (
            <>
              {pending && <Button disabled={loading} onClick={resume}>{t.resume}</Button>}
              {fingerprint && !loading && recovery !== "savingDraft" && recovery !== "paused" && (
                <Button variant="ghost" onClick={() => setConfirmDelete(true)}>{t.deleteDraft}</Button>
              )}
            </>
          )}
        </div>
      )}
      {modules && draft && (
        <div className="mt-6 space-y-3">
          {active && !review && draft.canApplyPreset && (
            <PresetPicker language={language} disabled={loading || !!editing || !!repair || save === "saving"} apply={preset => change({ kind: "preset", preset })} />
          )}
          <p>{review ? t.review : t.help}</p>
          {sheets.some(sheet => sheet.name === "Essay" && sheet.rows.length) && (
            <aside className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
              <p>{t.essay}</p>
              <p>{t.ai} {aiWarning[language]}</p>
              <p>{t.guidance}</p>
            </aside>
          )}
          {review && <AutomationPreview checkRef={check} onRunStarted={() => setApproval("started")} key={recoveryVersion} onComplete={() => { setCompleted(true); setConfirmDelete(false) }} onRunning={setRunning} verified={verified && active} draft={draft} language={language} />}
          {review && !verified && draft.canApplyPreset && <p className="text-sm text-amber-900">{t.availability}</p>}
          {assessment && (
            <p className="font-medium">
              {language === "en" ? "Proctoring" : "Pengawasan"} · Webcam · {String(assessment.values[2] ?? "—")}　Screen · {String(assessment.values[3] ?? "—")}
            </p>
          )}
          <p className="font-medium">{t.questions} · {questions}　{t.minutes} · {draft.minutes ?? t.unknown}</p>
          {completed ? <div className="space-y-3 rounded-lg bg-teal-50 p-4">
            <p>{t.completed}</p>
            <Button disabled={loading || save === "saving"} onClick={download}>{t.exportClear}</Button>
            {confirmDelete ? <>
              <Button disabled={loading || save === "saving"} onClick={clearCompleted}>{t.confirm}</Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>{t.cancel}</Button>
            </> : <Button variant="ghost" disabled={loading || save === "saving"} onClick={() => setConfirmDelete(true)}>{t.discard}</Button>}
            {save === "failed" && <p role="alert">{t.failed}</p>}
            {recovery === "deleteError" && <p role="alert">{t.deleteError}</p>}
          </div> : <div className="flex flex-wrap items-center gap-3">
            {review ? (
              <>
                <Button variant="ghost" disabled={running} onClick={() => setReview(false)}>{t.back}</Button>
                {approval !== "started" && <>
                  <Button disabled={approved} onClick={() => setApproval("approved")}>{approved ? t.approved : t.approve}</Button>
                  <div className={approved ? "w-full space-y-3 rounded-lg bg-teal-50 p-4" : "sr-only"}>
                    <p role="status" id="workbook-confirmation">{approved && <>{t.confirmation} {verified && t.check}</>}</p>
                    {approved && <Button autoFocus aria-describedby="workbook-confirmation"
                      onClick={() => verified ? check.current?.focus() : openConnection()}>{t.steps[step]}</Button>}
                  </div>
                </>}
              </>
            ) : (
              <Button disabled={!preview?.ok || !modules.rows.length || !!editing} onClick={() => setReview(true)}>{t.next}</Button>
            )}
            <Button disabled={!preview?.ok || !!editing || save === "saving"} onClick={download}>{t.download}</Button>
            {save === "saved" && <span role="status">{t.saved}</span>}
            {save === "failed" && <span role="alert">{t.failed}</span>}
          </div>}
        </div>
      )}
      {repair && draft && (
        <form key={repair.sheet} className="mt-5 rounded-lg bg-teal-50 p-4" onSubmit={event => {
          event.preventDefault()
          const choice = String(new FormData(event.currentTarget).get("sheet"))
          if (repair.code === "missing") change({ kind: "restore", sheet: repair.sheet, from: choice === ":blank" ? undefined : choice })
          else if (choice !== ":exclude") change({ kind: "restore", sheet: choice, from: repair.sheet })
          else change({ kind: "exclude", sheet: repair.sheet })
        }}>
          <label className="block font-medium">
            {t.repair} · {repair.sheet}
            <select autoFocus name="sheet" required defaultValue="" className="my-3 block max-w-full rounded border bg-white p-2">
              <option value="" disabled>—</option>
              {repair.code === "missing" ? (
                <>
                  {extra.filter(name => !matches(repair.sheet) || matches(repair.sheet) === name)
                    .map(name => <option key={name} value={name}>{name}</option>)}
                  {!matches(repair.sheet) && <option value=":blank">{t.blank}</option>}
                </>
              ) : (
                <>
                  {missing.filter(name => !matches(name) || matches(name) === repair.sheet)
                    .map(name => <option key={name} value={name}>{t.rename} · {name}</option>)}
                  <option value=":exclude">{t.exclude}</option>
                </>
              )}
            </select>
          </label>
          <Button disabled={loading}>{t.apply}</Button>
          <Button type="button" variant="ghost" onClick={() => setRepair(undefined)}>{t.cancel}</Button>
        </form>
      )}
      {editing && draft && (
        <form key={editing.sheet + editing.address} className="mt-5 rounded-lg bg-teal-50 p-4" onSubmit={event => {
          event.preventDefault()
          if (moduleRow && editing.field === "Name" && versionBase !== undefined) {
            change({ kind: "version", row: moduleRow, base: versionBase })
          } else {
            change({ kind: "edit", sheet: editing.sheet, address: editing.address, value })
          }
        }}>
          <label className="font-medium">
            {editing.row ? label(editing.sheet, editing.row, editing.field!) : `${editing.sheet} · ${editing.address}`}
            <textarea value={value} onChange={event => setValue(event.target.value)} placeholder={editing.field === "Name" ? generated : undefined} autoFocus className="my-3 block w-full rounded border bg-white p-2" />
          </label>
          {active && naming?.isNew && editing.field === "Role" && (
            <RolePicker language={language} choose={setValue} />
          )}
          {naming?.isNew && ["Name", "Role", "Level", "Paket"].includes(editing.field ?? "") && (
            <p className="mb-3 text-sm">{t.naming}</p>
          )}
          {editing.field === "Name" && (
            <div className="mb-3 flex flex-wrap gap-3 text-sm text-teal-900">
              {generated && <button type="button" aria-label={t.generate} className="underline"
                onClick={() => setValue("")}>{t.generate} · {generated}</button>}
              {version && <button type="button" aria-label={t.version} className="underline"
                onClick={() => {
                  setVersionBase(value)
                  setEditorValue(version)
                }}>{t.version} · {version}</button>}
            </div>
          )}
          <Button disabled={loading}>{t.apply}</Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>{t.cancel}</Button>
        </form>
      )}
      {preview && !preview.ok && (
        <ul role="alert" className="mt-6 space-y-2 rounded-lg bg-red-50 p-4 text-red-900">
          {preview.errors.map(describe)}
        </ul>
      )}
      {!review && !!preview?.warnings?.length && (
        <div role="status" className="mt-6 rounded-lg bg-amber-50 p-4 text-amber-900">
          <ul className="space-y-2">{preview.warnings.map(describe)}</ul>
        </div>
      )}
      {!!sheets.length && (
        <section className="mt-8 border-t border-slate-200 pt-6">
          <h2 className="text-xl font-semibold">{t.title}</h2>
          {preview?.ok && <p className="text-teal-800">{preview.modulesOnly ? t.modulesOnly : t.assessment}</p>}
          {sheets.every(sheet => !sheet.rows.length) && <p className="mt-2">{t.empty}</p>}
          {sheets.map(({ name, headers, rows }) => (
            <div className="mt-6" key={name}>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-semibold">{name} ({rows.length})</h3>
                {!review && (name !== "Assessment" || !rows.length) && (
                  <Button variant="ghost" onClick={() => select(name, (rows.at(-1)?.number ?? 3) + 1, headers[0])}>
                    {t.add}
                  </Button>
                )}
              </div>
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
                            <button disabled={review} aria-label={label(name, number, headers[index])}
                              onClick={() => select(name, number, headers[index])}
                              className="min-h-6 w-max min-w-8 max-w-96 rounded text-left whitespace-pre-wrap wrap-anywhere enabled:hover:bg-teal-100">
                              {name === "Modules" && headers[index] === "Name" && draft
                                ? draft.moduleNaming(number)?.name
                                : value instanceof Date ? value.toISOString() : String(value ?? "")}
                            </button>
                            {name === "Modules" && headers[index] === "Name" && draft?.moduleNaming(number)?.generated && (
                              <span className="block text-xs text-teal-800">
                                {!String(value ?? "").trim() ? t.automatic : draft.isAutomaticRevision(number) ? t.revision : null}
                              </span>
                            )}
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
