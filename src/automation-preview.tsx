import { aiWarning } from "./essay-settings"
import { assessmentCopy } from "./assessment-builder"
import { indonesianControls } from "./assessment-controls"
import { AssessmentSettingsForm, SelectionReview } from "./assessment-settings-form"
import type { Review } from "./assessment-settings"
import { useEffect, useState } from "react"
import { Button } from "./components/ui/button"
import { moduleKey } from "./module-key"
import { canReadBack, assessmentNames, moduleCreations, singleCreation, approvePlan, previewPlan, samePlan, type Decision, type Decisions, type Workspace } from "./preview"
import type { BatchProgress, RunInput, CreationResult, Language } from "./preload.cjs"
import type { WorkbookDraft } from "./workbook"
import { fixes } from "./workbook-validation"

const copy = {
  en: {
    pause: "Pause Run", cancel: "Cancel Run", resume: "Resume Run",
    paused: "Run paused. Reconnect if needed, then resume to check saved modules.",
    cancelled: "Run cancelled. Saved modules remain in Algobash.",
    boundary: "Stopping after the current module…",
    expired: "Saved choices expired. Use the original workbook with the same corrections and repeat your approved choices.",
    recover: "An interrupted Run matches this workbook. Resume to check saved records before continuing.",
    orphan: "Possible unfinished module. Inspect it in Algobash before proceeding.",
    aiFormat: "Check the organization again with the requested response format selected in Algobash to verify AI availability.",
    rejected: "Module rejected. Check the record and correct the workbook before creating a revision.",
    quota: "Quota reached. Ask your administrator to check available capacity.",
    subscription: "Subscription expired or unavailable. Contact your administrator.",
    throttled: "Rate limited. Wait before checking the saved record. Do not repeat the save.",
    assemble: "Assemble assessment", mixed: "Create modules and assemble assessment",
    batch: "Create and verify modules", progress: "Module progress", elapsed: "Elapsed", count: "Verified modules",
    writing: "Entering", checking: "Checking", skipped: "Not started", expected: "Expected", observed: "Observed",
    revise: "Review the saved module. Create a revision with the corrected values before using it.",
    stopped: "Run stopped. Check the last attempt in Algobash before starting any remaining modules.",

    contentChanged: "Module content changed. Review the saved record and create a corrected revision.",
    verified: "Verified module", pending: "Creation already attempted. Check the existing record before proceeding.",
    difference: "Value differs from the approved plan", missing: "Could not verify. Check the module in Algobash.",
    execute: "Create and verify module", operator: "Creation is restricted to the designated operator.",
    title: "Automation Preview", check: "Check organization", busy: "Checking…",
    offline: "Connect to Algobash on the Dashboard to check this workbook against your organization.",
    error: "Could not verify the workspace. Check your session and try again.",
    changed: "Workspace changed. Review the new plan and confirm your choices again.",
    approve: "Approve automation plan", approved: "Approved locally", safe: "No changes will be made in Algobash.",
    create: "Create", remove: "Remove", revision: "Create revision", reuse: "Reuse", reset: "Undo choice",
    supported: "Supported", unsupported: "Unsupported or unresolved", assisted: "Assisted",
    review: "Review the live form yourself. Confirm publication only after the saved assessment ID, status, title and module order match.",
    existing: "Existing module", recommended: "Recommended · identical questions and keys",
    acknowledge: "I understand that matching content could not be verified.",
    exclude: "I confirm exclusion of imported questions", identity: "Choose an exact identity",
    collision: "Name already in use", empty: "No new modules or assessment remain",
    reference: "Read-only reference. Only the observed choices and option count are supported. Description and instructions keep their defaults.",
    local: "Expected Minutes and Passing Score are local only.", limits: "Organization limits", unknown: "Unknown",
    help: "Resolve missing or unsupported values in the workbook. Unverified controls block approval.",
  },
  id: {
    pause: "Jeda proses", cancel: "Batalkan proses", resume: "Lanjutkan proses",
    paused: "Proses dijeda. Hubungkan kembali bila perlu, lalu lanjutkan untuk memeriksa modul tersimpan.",
    cancelled: "Proses dibatalkan. Modul tersimpan tetap ada di Algobash.",
    boundary: "Berhenti setelah modul ini…",
    expired: "Pilihan tersimpan kedaluwarsa. Gunakan buku kerja asli dengan koreksi yang sama dan ulangi pilihan yang disetujui.",
    recover: "Proses yang terputus cocok dengan buku kerja ini. Lanjutkan untuk memeriksa data tersimpan sebelum meneruskan.",
    orphan: "Modul mungkin belum selesai. Periksa di Algobash sebelum melanjutkan.",
    aiFormat: "Periksa kembali organisasi dengan format jawaban yang diminta dipilih di Algobash untuk memastikan ketersediaan AI.",
    rejected: "Modul ditolak. Periksa modul dan perbaiki buku kerja sebelum membuat revisi.",
    quota: "Kuota habis. Minta administrator memeriksa kapasitas yang tersedia.",
    subscription: "Langganan berakhir atau tidak tersedia. Hubungi administrator.",
    throttled: "Terlalu banyak permintaan. Tunggu sebelum memeriksa modul tersimpan. Jangan ulangi penyimpanan.",
    assemble: "Susun asesmen", mixed: "Buat modul dan susun asesmen",
    batch: "Buat dan verifikasi semua modul", progress: "Progres modul", elapsed: "Waktu berjalan", count: "Modul terverifikasi",
    writing: "Mengisi", checking: "Memeriksa", skipped: "Belum dimulai", expected: "Diharapkan", observed: "Teramati",
    revise: "Periksa modul tersimpan. Buat revisi dengan nilai yang benar sebelum menggunakannya.",
    stopped: "Proses dihentikan. Periksa upaya terakhir di Algobash sebelum memulai modul yang tersisa.",

    contentChanged: "Isi modul berubah. Periksa modul tersimpan dan buat revisi dengan nilai yang benar.",
    verified: "Modul terverifikasi", pending: "Pembuatan sudah dicoba. Periksa modul yang ada sebelum melanjutkan.",
    difference: "Nilai berbeda dari rencana yang disetujui", missing: "Tidak dapat memverifikasi. Periksa modul di Algobash.",
    execute: "Buat dan verifikasi modul", operator: "Hanya operator yang ditunjuk yang dapat membuat modul.",
    title: "Pratinjau Otomatisasi", check: "Periksa organisasi", busy: "Memeriksa…",
    offline: "Hubungkan ke Algobash di Dasbor untuk memeriksa buku kerja ini dengan data organisasi Anda.",
    error: "Ruang kerja tidak dapat diverifikasi. Periksa sesi Anda dan coba lagi.",
    changed: "Ruang kerja berubah. Tinjau rencana baru dan konfirmasi ulang pilihan Anda.",
    approve: "Setujui rencana otomatisasi", approved: "Disetujui secara lokal", safe: "Tidak ada perubahan di Algobash.",
    create: "Buat", remove: "Hapus dari rencana", revision: "Buat revisi", reuse: "Gunakan kembali", reset: "Batalkan pilihan",
    supported: "Didukung", unsupported: "Tidak didukung atau belum diselesaikan", assisted: "Dengan bantuan",
    review: "Tinjau formulir langsung. Konfirmasi publikasi hanya setelah ID, status, judul, dan urutan modul asesmen tersimpan sesuai.",
    existing: "Modul yang tersedia", recommended: "Disarankan · soal dan kunci jawaban identik",
    acknowledge: "Saya memahami bahwa kesamaan isi tidak dapat diverifikasi.",
    exclude: "Saya menyetujui pengecualian soal impor", identity: "Pilih identitas yang tepat",
    collision: "Nama sudah digunakan", empty: "Tidak ada modul baru atau asesmen yang tersisa",
    reference: "Referensi hanya baca. Hanya pilihan dan jumlah opsi yang terlihat yang didukung. Deskripsi dan instruksi tetap menggunakan nilai bawaan.",
    local: "Expected Minutes dan Passing Score hanya berlaku secara lokal.", limits: "Batas organisasi", unknown: "Tidak diketahui",
    help: "Perbaiki nilai yang kosong atau tidak didukung di buku kerja. Kontrol yang belum diverifikasi menghalangi persetujuan.",
  },
}

const indonesian = new Map(Object.entries({
  Answer: "Kunci jawaban", confirmation: "Konfirmasi penyimpanan", moduleId: "ID modul",
  picked: "Posisi dipilih", question: "Penyimpanan soal", entered: "Soal tersimpan", saved: "Modul tersimpan",
  changed: "Isi berubah", restoring: "Pemulihan esai", intent: "Pembuatan dimulai", created: "Modul dibuat", picker: "Pemilihan posisi", saving: "Penyimpanan", verified: "Terverifikasi",
  Minutes: "Menit", Questions: "Soal", Options: "Pilihan", Modules: "Modul", Assessment: "Asesmen",
  ...indonesianControls, Title: "Judul", "Expected Minutes": "Perkiraan menit",
  "Passing Score": "Nilai kelulusan", Category: "Kategori", Positions: "Posisi", Language: "Bahasa",
  Difficulty: "Kesulitan", Name: "Nama", Type: "Jenis", Source: "Sumber", Role: "Peran", Level: "Tingkat",
  Scoring: "Penilaian",
  "Multiple Choice": "Pilihan Ganda", Essay: "Esai", Question: "Soal", "AI Scoring": "Penilaian AI",
  Description: "Deskripsi", Instructions: "Petunjuk", "AI Guidance": "Panduan AI", Format: "Format",
}))

function label(key: string, language: Language) {
  if (language === "id" && /^Score [A-H]$/.test(key)) return "Skor " + key.slice(-1)
  return language === "id" ? indonesian.get(key) ?? key : key === "confirmation" ? "Save confirmation" : key
}

function Settings({ fields, language }: { fields: Record<string, string>, language: Language }) {
  return <dl className="grid gap-1 sm:grid-cols-2">
    {Object.entries(fields).filter(([, value]) => value.trim()).map(([key, value]) =>
      <div key={key}><dt className="inline text-slate-600">{label(key, language)} · </dt><dd className="inline whitespace-pre-wrap">{value}</dd></div>)}
  </dl>
}

function RunProgress({ progress, language, open, elapsed }: {
  progress: BatchProgress, language: Language, open: (name: string, url: string) => void, elapsed: number
}) {
  const t = copy[language]
  const { current, modules, verified } = progress
  const count = modules.filter(item => item.outcome?.state === "verified").length
  const total = modules.reduce((n, item) => n + item.total, 0)
  return <section aria-label={t.progress} className="space-y-2 rounded-lg bg-slate-50 p-4">
    <h3 className="font-semibold">{t.progress} · {t.elapsed} {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</h3>
    {total > 0 && <>
      <progress className="w-full accent-teal-700" aria-label={label("Questions", language)} value={verified} max={total} />
      <p>{t.count} {count}/{modules.length} · {label("Questions", language)} {verified}/{total}</p>
    </>}
    {current && <p role="status">{t[current.phase]} · {modules[current.index].name} · {label("Question", language)} {current.question}/{modules[current.index].total}</p>}
    {modules.map(({ name, outcome }, index) => {
      if (!outcome) return current ? null : <p key={index}>{name} · {t.skipped}</p>
      const url = "url" in outcome && outcome.url
      const difference = outcome.state === "difference" ? outcome : "discrepancy" in outcome ? outcome.discrepancy : undefined
      return <div key={index} role={outcome.state === "verified" ? "status" : "alert"} className="border-t pt-2">
        {name}
        {difference && <span className="whitespace-pre-wrap">
          {difference.question && " · " + label("Question", language) + " " + difference.question}
          {" · " + label(difference.field, language)} · {t.expected} {difference.expected || "∅"} · {t.observed} {difference.observed || "∅"}
        </span>}
        {outcome.state === "missing" && <>
          {outcome.question && " · " + label("Question", language) + " " + outcome.question}
          {" · " + label(outcome.field, language)}
        </>}
        {" · "}{url && !current ? <a className="underline" href={url} onClick={event => {
          event.preventDefault()
          open(name, url)
        }}>{t[outcome.state]}</a> : t[outcome.state]}
        {(outcome.state === "pending" || outcome.state === "missing") && <p>{t.orphan}</p>}
        {difference && <p>{t.revise}</p>}
      </div>
    })}
    {progress.assembly && progress.assembly !== "ready" && <p role="alert">
      {assessmentCopy[language][progress.assembly]} {progress.block && t[progress.block]}
    </p>}
    {progress.stopped && <p>{t.stopped}</p>}
  </section>
}

export function AutomationPreview({ draft, language, verified, onRunning }: {
  draft: WorkbookDraft, language: Language, verified: boolean, onRunning: (running: boolean) => void
}) {
  const t = copy[language]
  const [live, setLive] = useState<Workspace>()
  const [review, setReview] = useState<Review>({})
  const [choices, setChoices] = useState<Decisions>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<"error" | "changed">()
  const [approval, setApproval] = useState<Awaited<ReturnType<typeof approvePlan>>>()
  const [result, setResult] = useState<CreationResult>()
  const [progress, setProgress] = useState<BatchProgress>()
  const [run, setRun] = useState<RunInput>()
  const [stopping, setStopping] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [started, setStarted] = useState<number>()
  useEffect(() => {
    if (started === undefined) return
    const timer = setInterval(() => setElapsed(Math.floor((performance.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [started])
  useEffect(() => {
    // Keep local outcomes visible if session polling loses the workspace.
    if (!verified && !busy) {
      setLive(undefined)
      setChoices({})
      setReview({})
      setApproval(undefined)
      setResult(undefined)
    }
  }, [verified, busy])
  const plan = progress || !live ? undefined : previewPlan(draft, live, choices, review)

  const creations = plan && moduleCreations(plan)

  function change(value: Review) {
    setApproval(undefined)
    setNotice(undefined)
    setReview(value)
  }

  async function check(approve: boolean) {
    setResult(undefined)
    setProgress(undefined)
    setRun(undefined)
    setBusy(true)
    setApproval(undefined)
    setNotice(undefined)
    try {
      const fresh = await window.recruiter.workspace(assessmentNames(draft, choices))
      if (!fresh) throw Error()
      const interrupted = await window.recruiter.recovery(draft.sheets)
      // Expired decisions must be reconstructed against the pre-creation choices.
      if (interrupted?.expired) fresh.library = fresh.library.filter(item =>
        item.source !== "company" || !interrupted.ids?.includes(item.id))
      setLive(fresh)
      if (interrupted) setRun(interrupted)
      const next = previewPlan(draft, fresh, choices, review)
      // An allocated but unsaved Module can still have its default title.
      const target = singleCreation(next)?.settings.Name ??
        (next.modules.length === 1 && next.modules[0].issues.includes("collision") ? next.modules[0].name : undefined)
      const previous = target ? await window.recruiter.attempt(target) : null
      if (target && previous?.state === "pending" && previous.url && fresh.reference &&
        canReadBack(previous.stage)) {
        // Rebuild the pre-creation plan without only the captured Company record.
        const id = new URL(previous.url).searchParams.get("moduleId")
        const library = fresh.library.filter(item => item.source !== "company" || item.id !== id)
        const original = previewPlan(draft, { ...fresh, library }, choices, review)
        const recovered = await window.recruiter.reconcile(target, JSON.stringify(original))
        if (recovered?.state === "verified") setRun(undefined)
        setResult(recovered ?? previous)
        return
      }
      if (previous) setResult(previous)
      if (plan) {
        if (!samePlan(plan, next)) {
          setChoices({})
          setReview({})
          setNotice("changed")
        } else if (approve && !previous) setApproval(await approvePlan(plan, next))
      }
    } catch {
      setLive(undefined)
      setChoices({})
      setReview({})
      setNotice("error")
    } finally { setBusy(false) }
  }

  async function interrupt(action: "paused" | "cancelled") {
    if (!run) return
    if (!await window.recruiter.interrupt(run.fingerprint, action).catch(() => false)) return setNotice("error")
    if (busy) setStopping(true)
    else {
      setRun(undefined)
      setProgress(previous => ({ modules: [], verified: 0, ...previous, interrupted: action }))
    }
  }

  async function execute(input: RunInput, resume: boolean) {
    setBusy(true)
    try {
      if (!resume && JSON.stringify(plan) !== approval?.snapshot) {
        setApproval(undefined)
        return setNotice("changed")
      }
      setNotice(undefined)
      setResult(undefined)
      setStopping(false)
      setApproval(undefined)
      if (resume) setRun(input)
      onRunning(true)
      setElapsed(0)
      setStarted(performance.now())
      const outcome = await window.recruiter.createModule({
        ...input, sheets: draft.sheets, decisions: input.decisions ?? choices, review: input.review ?? review, resume,
      }, progress => {
        setRun(input)
        setProgress(progress)
      })
      if (outcome.state === "batch") {
        if (outcome.progress.complete || outcome.progress.interrupted === "cancelled") setRun(undefined)
        return setProgress(outcome.progress)
      }
      if (outcome.state === "verified" || outcome.state === "operator") setRun(undefined)
      setProgress(undefined)
      if (outcome.state === "changed") {
        setApproval(undefined)
        setChoices({})
        setReview({})
        setLive(undefined)
        setNotice("changed")
      } else setResult(outcome)
    } catch { setNotice("error") }
    finally {
      onRunning(false)
      setBusy(false)
      setStarted(undefined)
    }
  }

  function status(issues: string[]) {
    if (!issues.length) return <p className="text-teal-800">{t.supported}</p>
    const labels = issues.map(key => Object.hasOwn(t, key) ? t[key as keyof typeof t] : label(key, language))
    return <p className="text-red-800">{t.unsupported} · {labels.join(", ")}</p>
  }

  return <section className="space-y-3 rounded-xl border border-teal-700 p-4 text-sm wrap-anywhere">
    <h2 className="text-lg font-semibold">{t.title}</h2>
    {!progress && !run && <p>{verified ? !approval && t.safe : t.offline}</p>}
    {verified && <Button disabled={busy} onClick={() => check(false)}>{busy ? t.busy : t.check}</Button>}
    {notice && <p role="alert">{t[notice]}</p>}
    {progress?.interrupted && !busy && <p role="status">{t[progress.interrupted]}</p>}
    {run && busy && progress?.current && (stopping ? <p role="status">{t.boundary}</p> : <div className="flex gap-2">
      <Button onClick={() => interrupt("paused")}>{t.pause}</Button>
      <Button onClick={() => interrupt("cancelled")}>{t.cancel}</Button>
    </div>)}
    {run && !busy && <div className="space-y-2">
      {!verified && <p>{t.offline}</p>}
      {!progress?.interrupted && <p>{run.expired ? t.expired : t.recover}</p>}
      <Button disabled={!verified} onClick={() => execute(run, true)}>{t.resume}</Button>
      <Button onClick={() => interrupt("cancelled")}>{t.cancel}</Button>
    </div>}
    {progress && <RunProgress progress={progress} language={language} elapsed={elapsed} open={async (name, url) => {
      if (!await window.recruiter.openModule(name, url).catch(() => false)) setNotice("error")
    }} />}
    {plan && <fieldset disabled={busy} className="min-w-0 space-y-3">
      <strong>{plan.workspace.identity.organization} · {plan.workspace.identity.account}</strong>
      {plan.workspace.reference && <p>{t.reference} {plan.workspace.reference.name} · {label("Minutes", language)} {plan.workspace.reference.minutes.join(", ")} · {label("Options", language)} {plan.workspace.reference.options} · {label("Questions", language)} {plan.workspace.reference.questions ?? 1}</p>}
      <p>{t.limits} · {(["Minutes", "Questions", "Options", "Modules"] as const)
        .map(key => {
          const { limits, minimum, step } = plan.workspace
          const range = limits[key] ? [minimum[key] || 1, limits[key]].join("–") : t.unknown
          const increment = (step[key] ?? 1) > 1 ? " (+" + step[key] + ")" : ""
          return label(key, language) + " " + range + increment
        }).join(" · ")}</p>
      {result?.state !== "verified" && plan.modules.map((item, index) => {
        const choice = choices[item.number]
        function choose(next?: Decision) {
          setApproval(undefined)
          setResult(undefined)
          setNotice(undefined)
          const updated = { ...choices }
          if (next) updated[item.number] = next
          else delete updated[item.number]
          setChoices(updated)
        }
        return <article key={item.number} className="space-y-2 border-t border-slate-200 pt-3">
          <h3 className="font-semibold">{index + 1}. {t[item.action]} · {item.settings?.Name ?? item.name}</h3>
          {status(item.issues)}
          {item.settings && <Settings language={language} fields={item.settings} />}
          {item.selection && <SelectionReview {...{ language, review, change }} live={plan.workspace} {...item.selection} />}
          {item.settings?.Type?.trim() === "Essay" && item.questions.map((question, i) =>
            <div key={i}>
              <Settings language={language} fields={{ Format: question.Format, "AI Scoring": question["AI Scoring"],
                "AI Guidance": question["AI Guidance"] }} />
              {question["AI Scoring"].trim() !== "None" && <>
                <p>{aiWarning[language]}</p>
                {plan.workspace.essayAI?.format !== question.Format.trim() && <p>{t.aiFormat}</p>}
              </>}
            </div>)}
          {!!item.matches.length && <label className="block">{t.existing}
            <select className="ml-2 max-w-full rounded border p-2" value={choice?.key ?? ""}
              onChange={event => choose(event.target.value ? { action: "reuse", key: event.target.value } : undefined)}>
              <option value="">—</option>
              {item.matches.map(match => <option key={moduleKey(match)} value={moduleKey(match)}>
                {match.source} · {match.id} · {match.name} · {match.metadata} {match.recommended && t.recommended}
              </option>)}
            </select>
          </label>}
          {item.selected && <p>{item.selected.source} · {item.selected.id} · {item.selected.metadata}</p>}
          {choice?.action === "reuse" && item.selected && !item.selected.recommended && <label className="block">
            <input type="checkbox" checked={!!choice.acknowledged}
              onChange={event => choose({ ...choice, acknowledged: event.target.checked })} /> {t.acknowledge}
          </label>}
          {choice && choice.action !== "revision" && !!item.imported && <label className="block">
            <input type="checkbox" checked={!!choice.exclude}
              onChange={event => choose({ ...choice, exclude: event.target.checked })} /> {t.exclude} ({item.imported})
          </label>}
          {item.revision && <>
            <Button variant="ghost" onClick={() => choose({ action: "revision", name: item.revision })}>{t.revision} · {item.revision}</Button>
            <Button variant="ghost" onClick={() => choose({ action: "remove" })}>{t.remove}</Button>
          </>}
          {choice && <Button variant="ghost" onClick={() => choose()}>{t.reset}</Button>}
        </article>
      })}
      {plan.assessment && <>
        <h3 className="border-t border-slate-200 pt-3 font-semibold">{label("Assessment", language)}</h3>
        <Settings language={language} fields={{ Title: plan.assessment.Title }} />
        <AssessmentSettingsForm {...{ language, review, change }} live={plan.workspace} input={plan.input!} report={plan.report!} />
        {plan.workspace.picker && <p>{assessmentCopy[language].picker}</p>}
        <p>{t.local}</p>
        <p className="text-amber-900">{t.assisted} · {t.review}</p>
      </>}
      {plan.warnings.map((warning, i) => <p key={i}>{warning.sheet} · {warning.row} · {fixes[warning.fix][language]}</p>)}
      {!!plan.issues.length && status(plan.issues)}
      {!plan.ready && result?.state !== "verified" && <p>{t.help}</p>}
      <Button disabled={!plan.ready || busy || !!approval || !!result || run?.expired} onClick={() => check(true)}>{t.approve}</Button>
      {approval && <p role="status" className="break-all text-teal-800">{t.approved} · {approval.fingerprint}</p>}
      {approval && creations && !result && <Button disabled={busy} onClick={async () => {
        await execute({ decisions: choices, review, fingerprint: approval.fingerprint }, false)
      }}>{!creations.length ? t.assemble : plan.assessment ? t.mixed : plan.modules.length > 1 ? t.batch : t.execute}</Button>}
      {result && <p role={result.state === "verified" ? "status" : "alert"}>
        {"url" in result && result.url ? <a href={result.url} className="underline" onClick={async event => {
          event.preventDefault()
          const name = plan.modules[0].settings?.Name ?? plan.modules[0].name
          if (!await window.recruiter.openModule(name, event.currentTarget.href).catch(() => false)) setNotice("error")
        }}>{t[result.state]}</a> : t[result.state]}
        {result.state === "pending" && " · " + label(result.stage, language) + " · " + t.orphan}
        {"question" in result && result.question && " · " + label("Question", language) + " " + result.question}
        {"field" in result && " · " + label(result.field, language)}
        {result.state === "difference" && <span className="whitespace-pre-wrap"> · {result.expected || "∅"} → {result.observed || "∅"}</span>}
      </p>}
    </fieldset>}
  </section>
}
