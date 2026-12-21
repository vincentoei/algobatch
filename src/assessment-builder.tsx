import { AssessmentSettingsForm, SelectionReview } from "./assessment-settings-form"
import { assessmentReport, type Fields, type Review } from "./assessment-settings"
import { useEffect, useState } from "react"
import { planFingerprint } from "./preview"
import { pickerReview, assemblyPlan, assessmentPlan, type AssessmentEvidence } from "./assessment"
import { moduleKey } from "./module-key"
import { Button } from "./components/ui/button"
import type { Language, Selection } from "./preload.cjs"

export const coordinationCopy = {
  en: {
    conflict: "Another Run has this account, module name or assessment title. Wait for the other Run to finish, then check Algobash again.",
    stale: "An earlier Run may have made changes. Ask the maintainer to check Algobash and clear the reservation before retrying.",
    disconnected: "Coordination stopped. Reconnect and check the last attempt in Algobash before resuming.",
  },
  id: {
    conflict: "Proses lain menggunakan akun, nama modul, atau judul asesmen ini. Tunggu hingga proses selesai, lalu periksa kembali Algobash.",
    stale: "Proses sebelumnya mungkin sudah membuat perubahan. Minta pengelola memeriksa Algobash dan melepas reservasi sebelum mencoba lagi.",
    disconnected: "Koordinasi terhenti. Sambungkan kembali dan periksa percobaan terakhir di Algobash sebelum melanjutkan.",
  },
}

export const assessmentCopy = {
  en: {
    ...coordinationCopy.en,
    pause: "Pause Run", cancel: "Cancel Run", resume: "Resume Run",
    paused: "Run paused before opening the assessment.", cancelled: "Run cancelled. Your selection is unchanged.",
    published: "Assessment published. Identity and module order verified.",
    unpublished: "Confirmed unpublished. Inspect the existing assessment in Algobash.",
    unconfirmed: "Publication unconfirmed. Inspect the existing assessment in Algobash.",
    picker: "Count available slots after approval, before editing. These are requested settings. Assembly stops if the form differs or has a scheduled start or deadline.",
    failedCreation: "This module did not pass verification. Choose a verified revision.",
    approve: "Approve and assemble",
    blocked: "Assembly stopped. Recheck the workspace, permissions and selection.",
    form: "Assembly stopped. Could not verify the form or capacity.",
    wrongTitle: "Assembly stopped. The assessment title differs.",
    selection: "Assembly stopped. Check the selected modules, order, question counts and minutes.",
    settings: "Assembly stopped. The settings differ from your approval.",
    recorded: "This attempt was recorded. Inspect Algobash and leave any inconsistent form unsaved. Automatic retry is blocked.",
    duplicate: "Check the existing assessment in Algobash or choose a different title.",
    operator: "Only the designated operator can assemble assessments.", previous: "Already attempted. Check Algobash for the existing assessment before continuing.",
    incomplete: "Confirm question counts and minutes for every module before assembly.",
    title: "Assessment title", threshold: "Warn above (minutes)", check: "Check assessment",
    preview: "Assessment preview", checking: "Checking…", selected: "Selected", company: "Company", algobash: "Algobash",
    up: "Move up", down: "Move down", remove: "Remove", partial: "partial", questions: "questions", min: "min",
    reused: "reused", fresh: "new", warning: "Duration exceeds", missing: "Missing from library",
    unknown: "Workspace capacity unknown", exceeded: "Workspace limit exceeded", error: "Could not check the workspace. Try again.",
    preferenceError: "Could not access the saved warning. Enter a positive whole number to retry.",
    unverified: "Content unverified", retry: "Keep your selection and check again, or remove unavailable or excess modules.",
    drag: "Drag to reorder", local: "Local preview only. No changes made in Algobash.",
  },
  id: {
    ...coordinationCopy.id,
    pause: "Jeda proses", cancel: "Batalkan proses", resume: "Lanjutkan proses",
    paused: "Proses dijeda sebelum membuka asesmen.", cancelled: "Proses dibatalkan. Pilihan Anda tidak berubah.",
    published: "Asesmen diterbitkan. Identitas dan urutan modul terverifikasi.",
    unpublished: "Dikonfirmasi belum diterbitkan. Periksa asesmen di Algobash.",
    unconfirmed: "Publikasi belum terkonfirmasi. Periksa asesmen di Algobash.",
    picker: "Hitung slot yang tersedia setelah persetujuan, sebelum mengisi formulir. Penyusunan berhenti jika pengaturan berbeda, waktu mulai dijadwalkan, atau ada tenggat.",
    failedCreation: "Modul ini belum lolos verifikasi. Pilih revisi yang sudah terverifikasi.",
    approve: "Setujui dan susun",
    blocked: "Penyusunan dihentikan. Periksa kembali ruang kerja, izin, dan pilihan modul.",
    form: "Penyusunan dihentikan. Formulir atau kapasitas tidak dapat diverifikasi.",
    wrongTitle: "Penyusunan dihentikan. Judul asesmen berbeda.",
    selection: "Penyusunan dihentikan. Periksa pilihan modul, urutan, jumlah soal, dan durasi.",
    settings: "Penyusunan dihentikan. Pengaturan berbeda dari yang Anda setujui.",
    recorded: "Percobaan tercatat. Periksa Algobash dan jangan simpan formulir yang tidak sesuai. Percobaan ulang otomatis diblokir.",
    duplicate: "Periksa asesmen yang sudah ada di Algobash atau pilih judul lain.",
    operator: "Hanya operator yang ditunjuk dapat menyusun asesmen.", previous: "Sudah pernah dicoba. Periksa asesmen di Algobash sebelum melanjutkan.",
    incomplete: "Pastikan jumlah soal dan durasi setiap modul sebelum penyusunan.",
    title: "Judul asesmen", threshold: "Peringatkan jika melebihi (menit)", check: "Periksa asesmen",
    preview: "Pratinjau asesmen", checking: "Memeriksa…", selected: "Dipilih", company: "Perusahaan", algobash: "Algobash",
    up: "Naikkan", down: "Turunkan", remove: "Hapus", partial: "sebagian", questions: "soal", min: "menit",
    reused: "digunakan kembali", fresh: "baru", warning: "Durasi melebihi", missing: "Tidak ditemukan di pustaka",
    unknown: "Kapasitas ruang kerja tidak diketahui", exceeded: "Melebihi batas ruang kerja", error: "Ruang kerja tidak dapat diperiksa. Coba lagi.",
    preferenceError: "Pengaturan peringatan tidak dapat diakses. Masukkan bilangan bulat positif untuk mencoba lagi.",
    unverified: "Isi belum diperiksa", retry: "Periksa lagi dengan pilihan ini atau hapus modul yang tidak tersedia atau melebihi batas.",
    drag: "Seret untuk mengurutkan", local: "Hanya pratinjau lokal. Tidak ada perubahan di Algobash.",
  },
}

export function DurationThreshold({ language, onChange }: { language: Language, onChange?: (value?: number) => void }) {
  const [value, setValue] = useState("")
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void window.preferences.durationThreshold().then(saved => {
      if (!active) return
      setValue(saved?.toString() ?? "")
      onChange?.(saved ?? undefined)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [onChange])
  return <label className="grid w-fit gap-1 font-medium">{assessmentCopy[language].threshold}
    <input className="rounded-lg border border-slate-400 bg-white p-2" type="number" min="1" value={value}
      onChange={event => {
        const input = event.currentTarget
        if (!input.validity.valid || (input.value && !Number.isSafeInteger(input.valueAsNumber))) return
        const minutes = input.value ? input.valueAsNumber : undefined
        setValue(input.value)
        onChange?.(minutes)
        void window.preferences.durationThreshold(minutes ?? null).then(() => setFailed(false)).catch(() => setFailed(true))
      }} />
    {failed && <span role="alert">{assessmentCopy[language].preferenceError}</span>}
  </label>
}

export function AssessmentBuilder({ language, selected, busy, arrange }: {
  language: Language, selected: Selection[], busy: boolean, arrange: (keys: string[]) => void
}) {
  const t = assessmentCopy[language]
  const [requested, setReview] = useState<Review>({})
  const [fields, setFields] = useState<Fields>({})
  const [title, setTitle] = useState("")
  const [threshold, setThreshold] = useState<number>()
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const [check, setCheck] = useState<{
    selection?: Selection[], evidence: AssessmentEvidence
  }>()
  const live = check?.evidence
  const current = check?.selection === selected
  const keys = selected.map(moduleKey)
  const plan = assessmentPlan(title, selected, live, threshold)
  const review = live?.picker ? pickerReview(live, requested) : requested
  const { selections, ...toggles } = review
  const input = { ...fields, Title: title, ...toggles }
  const request = { fields: input, selections }
  const ready = live && assemblyPlan(request, selected, live)
  const [outcome, setOutcome] = useState<Awaited<ReturnType<typeof window.recruiter.assemble>>>()
  const [preparing, setPreparing] = useState<string>()
  async function assemble() {
    if (!current || !ready) return
    setChecking(true)
    try {
      const fingerprint = await planFingerprint(JSON.stringify(ready))
      setPreparing(fingerprint)
      setOutcome(await window.recruiter.assemble(request, fingerprint, () => setPreparing(undefined)))
    } catch {
      setOutcome("blocked")
    } finally {
      setPreparing(undefined)
      setChecking(false)
    }
  }
  function change(value: Review) {
    invalidate()
    setReview(value)
  }
  const partial = (value: boolean) => value ? ' (' + t.partial + ')' : ''
  const company = selected.filter(item => item.source === "company").length
  function invalidate() {
    setOutcome(undefined)
    // Keep refreshed metadata and missing identities when edits invalidate a preview.
    setCheck(previous => previous && { evidence: previous.evidence })
  }
  function move(from: number, to: number) {
    if (busy || checking || from < 0 || from === to) return
    const order = [...keys]
    order.splice(to, 0, ...order.splice(from, 1))
    arrange(order)
  }
  return <><fieldset disabled={busy || checking} className="mb-5 min-w-0 rounded-xl bg-teal-50 p-4 text-sm text-teal-950">
    <div className="flex flex-wrap gap-3 font-medium">
      <label className="grid flex-1 gap-1">{t.title}
        <input className="rounded-lg border border-slate-400 bg-white p-2" value={title}
          onChange={event => { setTitle(event.target.value); invalidate() }} />
      </label>
      <DurationThreshold language={language} onChange={setThreshold} />
    </div>
    {current && plan.ready && <h2 className="mt-4 text-base font-semibold break-words">{t.preview} · {plan.title}</h2>}
    <ol className="my-3 divide-y divide-teal-200">
      {selected.map((item, i) => <li key={keys[i]} draggable={!busy && !checking} title={t.drag}
        onDragStart={event => event.dataTransfer.setData("application/x-module", keys[i])}
        onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); move(keys.indexOf(event.dataTransfer.getData("application/x-module")), i) }}
        className="flex cursor-grab flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 break-words">
          <p>{t.selected} · {t[item.source]} · {item.id}</p>
          <strong>{i + 1}. {plan.modules[i]?.name ?? item.name}</strong>
          <p>{plan.modules[i]?.metadata || "—"} · {t.unverified}</p>
          {plan.modules[i]?.creationStage === "unverified" && <p role="alert">{t.failedCreation}</p>}
          {!plan.modules[i] && <p role="alert">{t.missing}</p>}
        </div>
        {live && plan.modules[i] && <SelectionReview {...{ language, live, review, change }}
          id={keys[i]} type={plan.modules[i].type} />}
        <div>
          <Button variant="ghost" disabled={!i} onClick={() => move(i, i - 1)}>{t.up}</Button>
          <Button variant="ghost" disabled={i === keys.length - 1} onClick={() => move(i, i + 1)}>{t.down}</Button>
          <Button variant="ghost" onClick={() => arrange(keys.toSpliced(i, 1))}>{t.remove}</Button>
        </div>
      </li>)}
    </ol>
    {live?.picker && <p className="font-medium">{t.picker}</p>}
    {live && <AssessmentSettingsForm {...{ language, live, review, change, input }}
      edit={(key, value) => { setFields({ ...fields, [key]: value }); invalidate() }}
      report={assessmentReport(input, plan.minutes, plan.partialMinutes)} />}
    <div aria-live="polite">
      <p>0 {t.fresh} · {keys.length} {t.reused} ({company} {t.company}, {keys.length - company} {t.algobash})</p>
      <strong>{plan.questions} {t.questions}{partial(plan.partialQuestions)} · {plan.minutes} {t.min}{partial(plan.partialMinutes)}</strong>
      {plan.warning && <p className="text-amber-900">{t.warning} {threshold} {t.min}</p>}
      {failed && <p role="alert">{t.error}</p>}
      {live && !live.picker && plan.capacity === undefined && <p role="alert">{t.unknown}</p>}
      {plan.capacity !== undefined && keys.length > plan.capacity && <p role="alert">{t.exceeded} ({plan.capacity})</p>}
      {live && !plan.ready && keys.length > 0 && (plan.modules.includes(undefined) || !plan.capacity || keys.length > plan.capacity) &&
        <p>{t.retry}</p>}
      {current && plan.ready && (plan.partialMinutes || plan.partialQuestions) && <p>{t.incomplete}</p>}
      {current && ready && !checking && !outcome && <p>{t.local}</p>}
      {current && outcome && outcome !== "ready" && <p role="alert">{t[outcome]}
        {["form", "wrongTitle", "selection", "settings"].includes(outcome) && " " + t.recorded}</p>}
    </div>
    <Button className="mt-3" disabled={!plan.title || !keys.length} onClick={async () => {
      setChecking(true)
      invalidate()
      setFailed(false)
      const evidence = await window.recruiter.assessment().catch(() => null)
      if (evidence) {
        if (live && (JSON.stringify(live.defaults) !== JSON.stringify(evidence.defaults) ||
          JSON.stringify(live.choices) !== JSON.stringify(evidence.choices))) setReview({})
        setCheck({ selection: selected, evidence })
      }
      else setFailed(true)
      setChecking(false)
    }}>{checking ? t.checking : t.check}</Button>
    {current && ready && !outcome && <Button className="mt-3 ml-2" onClick={assemble}>{t.approve}</Button>}
    {current && ready && outcome === "paused" && <>
      <Button onClick={assemble}>{t.resume}</Button>
      <Button onClick={() => setOutcome("cancelled")}>{t.cancel}</Button>
    </>}
  </fieldset>
  {preparing && <div className="flex gap-2">
    <Button onClick={() => window.recruiter.interrupt(preparing, "paused")}>{t.pause}</Button>
    <Button onClick={() => window.recruiter.interrupt(preparing, "cancelled")}>{t.cancel}</Button>
  </div>}</>
}
