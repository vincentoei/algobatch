import { useState } from "react"
import { Button } from "./components/ui/button"
import { moduleKey } from "./module-key"
import { singleCreation, approvePlan, previewPlan, samePlan, type Decision, type Decisions, type Workspace } from "./preview"
import type { Language } from "./preload.cjs"
import type { WorkbookDraft } from "./workbook"
import { fixes } from "./workbook-validation"

const copy = {
  en: {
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
  intent: "Pembuatan dimulai", created: "Modul dibuat", picker: "Pemilihan posisi", saving: "Penyimpanan", verified: "Terverifikasi",
  Minutes: "Menit", Questions: "Soal", Options: "Pilihan", Modules: "Modul", Assessment: "Asesmen",
  Title: "Judul", Deadline: "Tenggat", Webcam: "Kamera", Screen: "Layar", "Expected Minutes": "Perkiraan menit",
  "Passing Score": "Nilai kelulusan", Category: "Kategori", Positions: "Posisi", Language: "Bahasa",
  Difficulty: "Kesulitan", Name: "Nama", Type: "Jenis", Source: "Sumber", Role: "Peran", Level: "Tingkat",
  "Randomize Questions": "Acak soal", "Randomize Options": "Acak pilihan", Scoring: "Penilaian",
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

export function AutomationPreview({ draft, language, verified }: { draft: WorkbookDraft, language: Language, verified: boolean }) {
  const t = copy[language]
  const [live, setLive] = useState<Workspace>()
  const [choices, setChoices] = useState<Decisions>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<"error" | "changed">()
  const [approval, setApproval] = useState<Awaited<ReturnType<typeof approvePlan>>>()
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.recruiter.createModule>>>()
  const plan = live && previewPlan(draft, live, choices)

  async function check(approve: boolean) {
    setResult(undefined)
    setBusy(true)
    setApproval(undefined)
    setNotice(undefined)
    try {
      const fresh = await window.recruiter.workspace()
      if (!fresh) throw Error()
      setLive(fresh)
      const next = previewPlan(draft, fresh, choices)
      // An allocated but unsaved Module can still have its default title.
      const target = singleCreation(next)?.settings.Name ??
        (next.modules.length === 1 && next.modules[0].issues.includes("collision") ? next.modules[0].name : undefined)
      const previous = target ? await window.recruiter.attempt(target) : null
      if (target && previous?.state === "pending" && previous.url && fresh.reference &&
        ["saving", "verified"].includes(previous.stage)) {
        // Rebuild the pre-creation plan without only the captured Company record.
        const id = new URL(previous.url).searchParams.get("moduleId")
        const library = fresh.library.filter(item => item.source !== "company" || item.id !== id)
        const original = previewPlan(draft, { ...fresh, library }, choices)
        const recovered = await window.recruiter.reconcile(target, JSON.stringify(original))
        setResult(recovered ?? previous)
        return
      }
      if (previous) setResult(previous)
      if (plan) {
        if (!samePlan(plan, next)) {
          setChoices({})
          setNotice("changed")
        } else if (approve && !previous) setApproval(await approvePlan(plan, next))
      }
    } catch {
      setLive(undefined)
      setChoices({})
      setNotice("error")
    } finally { setBusy(false) }
  }

  function status(issues: string[]) {
    if (!issues.length) return <p className="text-teal-800">{t.supported}</p>
    const labels = issues.map(key => Object.hasOwn(t, key) ? t[key as keyof typeof t] : label(key, language))
    return <p className="text-red-800">{t.unsupported} · {labels.join(", ")}</p>
  }

  return <section className="space-y-3 rounded-xl border border-teal-700 p-4 text-sm wrap-anywhere">
    <h2 className="text-lg font-semibold">{t.title}</h2>
    <p>{verified ? !approval && t.safe : t.offline}</p>
    {verified && <Button disabled={busy} onClick={() => check(false)}>{busy ? t.busy : t.check}</Button>}
    {notice && <p role="alert">{t[notice]}</p>}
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
          {item.settings?.Type?.trim() === "Essay" && item.questions.map((question, i) =>
            <Settings key={i} language={language} fields={{ Format: question.Format, "AI Scoring": question["AI Scoring"] }} />)}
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
        <Settings language={language} fields={plan.assessment} />
        <p>{t.local}</p>
        <p className="text-amber-900">{t.assisted} · {t.review}</p>
      </>}
      {plan.warnings.map((warning, i) => <p key={i}>{warning.sheet} · {warning.row} · {fixes[warning.fix][language]}</p>)}
      {!!plan.issues.length && status(plan.issues)}
      {!plan.ready && result?.state !== "verified" && <p>{t.help}</p>}
      <Button disabled={!plan.ready || busy || !!approval || !!result} onClick={() => check(true)}>{t.approve}</Button>
      {approval && <p role="status" className="break-all text-teal-800">{t.approved} · {approval.fingerprint}</p>}
      {approval && singleCreation(plan) && !result && <Button disabled={busy} onClick={async () => {
        setBusy(true)
        try {
          if (JSON.stringify(plan) !== approval.snapshot) {
            setApproval(undefined)
            return setNotice("changed")
          }
          const outcome = await window.recruiter.createModule({
            sheets: draft.sheets, decisions: choices, fingerprint: approval.fingerprint,
          })
          if (outcome.state === "changed") {
            setApproval(undefined)
            setChoices({})
            setLive(undefined)
            setNotice("changed")
          } else setResult(outcome)
        } catch { setNotice("error") }
        finally { setBusy(false) }
      }}>{t.execute}</Button>}
      {result && <p role={result.state === "verified" ? "status" : "alert"}>
        {"url" in result && result.url ? <a href={result.url} className="underline" onClick={async event => {
          event.preventDefault()
          const name = plan.modules[0].settings?.Name ?? plan.modules[0].name
          if (!await window.recruiter.openModule(name, event.currentTarget.href).catch(() => false)) setNotice("error")
        }}>{t[result.state]}</a> : t[result.state]}
        {result.state === "pending" && " · " + label(result.stage, language)}
        {"question" in result && result.question && " · " + label("Question", language) + " " + result.question}
        {"field" in result && " · " + label(result.field, language)}
        {result.state === "difference" && <span className="whitespace-pre-wrap"> · {result.expected || "∅"} → {result.observed || "∅"}</span>}
      </p>}
    </fieldset>}
  </section>
}
