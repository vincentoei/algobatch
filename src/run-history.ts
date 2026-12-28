import { lifetime } from "./retention.js"
import { label as fieldLabel, recoveryAdvice } from "./field-label.js"
import type { DatabaseSync } from "node:sqlite"
import type { AssemblyOutcome, BatchProgress, CreationResult, Language } from "./preload.cjs"
import { planDuration, type previewPlan } from "./preview.js"
import type { ExistingModule } from "./library.cjs"

type Entry = {
  name: string, reused: boolean, url?: string, gap?: "unavailable" | "mismatch",
  recovery?: CreationResult["recovery"], state?: CreationResult["state"] | "started", locations?: { question?: number, field: string }[]
}
type Summary = { title?: string, minutes?: number, modules: Entry[], assessmentUrl?: string }
type Run = Summary & {
  source: "workbook" | "library", id: number, started: number, updated: number, status: AssemblyOutcome | "partial" | "complete"
}

const origin = "https://team2.algobash.com"
function moduleUrl(id: string, group: ExistingModule["source"]) {
  if (/^[\w-]+$/.test(id)) return origin + "/modules?group=" + group + "&show=" + id
}

export function reusedModule(item: ExistingModule): Entry {
  return { name: item.name, reused: true, url: moduleUrl(item.id, item.source), gap: item.content ? undefined : "unavailable" }
}

export function workbookSummary(plan: ReturnType<typeof previewPlan>): Summary {
  const rows = plan.modules.filter(row => row.action !== "remove")
  const { minutes, partial } = planDuration(rows)
  return {
    title: plan.input?.Title,
    minutes: partial ? undefined : minutes,
    modules: rows.map(row => {
      if (!row.selected) return { name: row.settings!.Name, reused: false }
      const entry = reusedModule(row.selected)
      if (!entry.gap && row.imported && !row.selected.recommended) entry.gap = "mismatch"
      return entry
    }),
  }
}

// Project evidence before it reaches SQLite, IPC or the report.
function capture(entry: Entry, outcome: CreationResult) {
  entry.state = outcome.state
  entry.recovery = outcome.recovery
  if ("url" in outcome && outcome.url) {
    const id = new URL(outcome.url).searchParams.get("moduleId")
    if (id) entry.url = moduleUrl(id, "company")
  }
  const locations = []
  if ("discrepancy" in outcome && outcome.discrepancy) locations.push(outcome.discrepancy)
  if ("field" in outcome) locations.push(outcome)
  entry.locations = locations.filter(({ field }) =>
    /^(Answer|Questions?|Options|Scoring|(?:Score |Add option |Workspace for option )?[A-H]|Name|Minutes|Positions|Language|Category|Difficulty|Format|AI Guidance|AI Scoring|Randomize Questions|Randomize Options|Description|Instructions|Type|confirmation|moduleId)$/.test(field)
  ).map(({ question, field }) => ({ question, field }))
}

function ensureHistory(db: DatabaseSync, now: number) {
  db.exec(`CREATE TABLE IF NOT EXISTS run_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_key TEXT UNIQUE, started INTEGER, updated INTEGER, summary TEXT
  )`)
  db.prepare("DELETE FROM run_history WHERE updated <= ?").run(now - lifetime("history"))
}

type RunKey = `workbook:${number}` | `library:${string}`

function createdModules(run: Run) {
  return run.modules.filter(item => !item.reused)
}

export class RunHistory {
  constructor(private db: DatabaseSync, private now = Date.now(), private changed?: () => void) {
    ensureHistory(db, now)
  }

  start(key: RunKey, summary: Summary) {
    const row = this.db.prepare(`INSERT INTO run_history (run_key, started, updated, summary) VALUES (?, ?, ?, ?)
      ON CONFLICT(run_key) DO UPDATE SET updated = excluded.updated RETURNING id`)
      .get(key, this.now, this.now, JSON.stringify({ ...summary, source: key.split(":")[0], status: "partial" }))
    this.changed?.()
    return Number(row!.id)
  }

  list(id?: number): Run[] {
    const rows = id === undefined ? this.db.prepare("SELECT * FROM run_history ORDER BY updated DESC, id DESC").all()
      : this.db.prepare("SELECT * FROM run_history WHERE id = ?").all(id)
    return rows.map(row => ({ ...JSON.parse(String(row.summary)), id: row.id, started: row.started, updated: row.updated }))
  }

  creations(id: number) {
    return createdModules(this.list(id)[0])
  }

  find(key: RunKey) {
    const row = this.db.prepare("SELECT id FROM run_history WHERE run_key = ?").get(key)
    return row && Number(row.id)
  }

  record(id: number, progress: BatchProgress, { assessmentId, moduleId }: { assessmentId?: string, moduleId?: string } = {}) {
    const [run] = this.list(id)
    if (!run) return
    const created = createdModules(run)
    if (progress.current) {
      const item = created[progress.current.index]
      item.state ??= "started"
      if (moduleId) item.url = moduleUrl(moduleId, "company")
    }
    progress.modules.forEach(({ outcome }, index) => {
      if (outcome) capture(created[index], outcome)
    })
    if (assessmentId && /^[\w-]+$/.test(assessmentId)) run.assessmentUrl = origin + "/assessments?assessmentId=" + assessmentId
    run.status = progress.interrupted ?? progress.assembly ?? (progress.complete ? "complete" : "partial")
    const { started, updated, id: runId, ...summary } = run
    this.db.prepare(`UPDATE run_history SET summary = ?, updated = ?,
      run_key = CASE WHEN ? = 'cancelled' THEN NULL ELSE run_key END WHERE id = ?`)
      .run(JSON.stringify(summary), this.now, run.status, runId)
    this.changed?.()
  }
}

export function present(run: Run, language: Language) {
  const t = (en: string, id: string) => language === "id" ? id : en
  const check = t("Check publication in Algobash before trying again.", "Periksa penerbitan di Algobash sebelum mencoba lagi.")
  const inspect = t("Inspect the existing module in Algobash before retrying.", "Periksa modul yang ada di Algobash sebelum mencoba lagi.")
  const resume = run.source === "library"
    ? t("Recheck your selection in Module Library.", "Periksa kembali pilihan di Pustaka Modul.")
    : t("Reopen the matching workbook to resume.", "Buka kembali buku kerja yang sama untuk melanjutkan.")
  const [status, next] = {
    complete: [t("Completed", "Selesai"), ""],
    partial: [t("Partial", "Sebagian"), resume],
    paused: [t("Paused", "Dijeda"), resume],
    cancelled: [t("Cancelled", "Dibatalkan"), t("Reuse verified modules in a new run.", "Gunakan kembali modul terverifikasi dalam proses baru.")],
    published: [t("Assessment published", "Asesmen diterbitkan"), ""],
    unpublished: [t("Confirmed unpublished", "Dipastikan belum diterbitkan"), check],
    unconfirmed: [t("Publication unconfirmed", "Penerbitan belum terkonfirmasi"), check],
    ready: [t("Ready for review · Publication unconfirmed", "Siap ditinjau · Penerbitan belum terkonfirmasi"), check],
    duplicate: [t("Assessment title already in use", "Judul asesmen sudah digunakan"), check],
    previous: [t("Previous attempt", "Percobaan sebelumnya"), check],
    blocked: [t("Assembly blocked", "Penyusunan terhambat"), resume],
    form: [t("Form unverified", "Formulir belum terverifikasi"), check],
    wrongTitle: [t("Title mismatch", "Judul berbeda"), check],
    selection: [t("Selection mismatch", "Pilihan berbeda"), check],
    settings: [t("Settings mismatch", "Pengaturan berbeda"), check],
  }[run.status]
  const modules = run.modules.map(item => {
    const label = item.reused ? t("Reused", "Digunakan kembali") : {
      verified: t("Verified", "Terverifikasi"),
      difference: t("Mismatch", "Berbeda"),
      rejected: t("Module rejected", "Modul ditolak"),
      quota: t("Quota reached", "Kuota habis"),
      subscription: t("Subscription expired", "Langganan berakhir"),
      throttled: t("Rate limited", "Permintaan dibatasi"),
      changed: t("Workspace changed", "Ruang kerja berubah"),
      contentChanged: t("Content changed", "Konten berubah"),
      conflict: t("Another Run is active", "Proses lain sedang berjalan"),
      disconnected: t("Coordination stopped", "Koordinasi terhenti"),
      stale: t("Check the earlier Run", "Periksa proses sebelumnya"),
      operator: t("Check operator", "Periksa operator"),
      pending: t("Pending", "Tertunda"),
      missing: t("Could not verify", "Tidak dapat memverifikasi"),
      error: t("Could not verify", "Tidak dapat memverifikasi"),
      started: t("Started · Result unknown", "Dimulai · Hasil belum diketahui"),
      unknown: run.status === "cancelled" ? t("Cancelled before start", "Dibatalkan sebelum dimulai") : t("Not started", "Belum dimulai"),
    }[item.state ?? "unknown"]
    const action = item.recovery ? recoveryAdvice(language, item.recovery)
      : item.gap === "mismatch" ? t("Workbook differs. Review in Algobash.", "Buku kerja berbeda. Tinjau di Algobash.")
      : item.gap ? t("Content unavailable. Review in Algobash.", "Konten tidak tersedia. Tinjau di Algobash.")
      : item.state === "difference" || item.state === "contentChanged"
        ? t("Create a revision and verify it.", "Buat revisi dan verifikasi.")
        : item.state && item.state !== "verified" ? inspect : ""
    return { name: item.name, url: item.url, detail: [
      ...item.locations?.flatMap(({ question, field }) => [
        question && t("Question", "Soal") + " " + question, fieldLabel(field, language),
      ]) ?? [], label, action,
    ].filter(Boolean).join(" · ") }
  })
  const created = createdModules(run)
  const verified = created.filter(item => item.state === "verified").length
  const duration = run.minutes === undefined ? "?" : run.minutes + t(" min", " menit")
  const counts = [
    t("Plan · New ", "Rencana · Baru ") + created.length, t("Reused ", "Digunakan kembali ") + (modules.length - created.length),
    t("Duration ", "Durasi ") + duration, created.length ? t("Verified ", "Terverifikasi ") + verified + "/" + created.length : "",
  ].filter(Boolean).join(" · ")
  const started = new Date(run.started).toISOString()
  const timing = [
    t("Started ", "Mulai ") + started, t("Updated ", "Diperbarui ") + new Date(run.updated).toISOString(),
    t("Elapsed ", "Waktu berlalu ") + (Math.max(0, run.updated - run.started) / 1000).toLocaleString(language, { useGrouping: false }) + t(" s", " detik"),
  ].join(" · ")
  const title = run.title || modules[0].name
  return { id: run.id, title, status, next, started, timing, counts, modules, url: run.assessmentUrl }
}

export type HistoryItem = ReturnType<typeof present>

export function report(run: Run, language: Language) {
  const view = present(run, language)
  return [
    "Algobatch #" + view.id + " · " + view.title, view.url, view.status, view.next, view.timing, view.counts,
    ...view.modules.flatMap(item => [item.name + " · " + item.detail, item.url]),
  ].filter(Boolean).join("\n")
}
