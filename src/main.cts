import { stageUpdate } from "./update.js"
import { RunLease } from "./coordination.js"
import { Device } from "./device.js"
import { retentionDays, type LocalCategory } from "./retention.js"
import { startCleanup, diagnostics, encryptLegacyEdits, protectEdits, readEdits } from "./local-data.js"
import { RunHistory, present, report, reusedModule, workbookSummary } from "./run-history.js"
import { RunJournal, retention, ensureCreationTable } from "./run-journal.js"
import { assessmentControls } from "./assessment-controls.js"
import { assemblyPlan, type Assembly, type AssessmentEvidence } from "./assessment.js"
import { approvedFields, editorId, moduleStage, type ModuleStage, type OpenQuestion } from "./editor.cjs"
import { createHash, createPublicKey } from "node:crypto"
import { canReadBack, assessmentNames, creationContentChanged, verifiedRevision, workbookAssembly, moduleCreations, singleCreation, previewPlan, samePlan } from "./preview.js"
import { moduleNameKey, validateWorkbook } from "./workbook-validation.js"
import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import { SessionStore } from "./session.js"
import { Recruiter, WorkspaceBlock } from "./recruiter.cjs"
import { chromium } from "playwright-core"
import { parsePreset } from "./preset.js"
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell } from "electron"
import { chmodSync, readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { BatchProgress, CreationResult, Language, Selection } from "./preload.cjs"

function withDatabase<T>(operation: (db: DatabaseSync) => T) {
  const path = join(app.getPath("userData"), "algobatch.sqlite")
  const db = new DatabaseSync(path)
  try {
    if (process.platform !== "win32") chmodSync(path, 0o600)
    db.exec("PRAGMA secure_delete = ON")
    db.exec("CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    db.exec(`CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, abbreviation TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL
    )`)
    db.exec("CREATE TABLE IF NOT EXISTS presets (name TEXT PRIMARY KEY, settings TEXT NOT NULL)")
    return operation(db)
  } finally {
    db.close()
  }
}

function withRecovery<T>(operation: (db: DatabaseSync, journal: RunJournal) => T) {
  return withDatabase(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS workbook_changes (
        fingerprint TEXT PRIMARY KEY, changes TEXT NOT NULL, expires INTEGER NOT NULL
      )`)
    const journal = new RunJournal(db)
    db.prepare("DELETE FROM workbook_changes WHERE expires <= ?").run(Date.now())
    return operation(db, journal)
  })
}

function localHistory(db: DatabaseSync) {
  return new RunHistory(db, Date.now(), () => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send("history-changed")
  })
}

function withHistory<T>(operation: (history: RunHistory) => T) {
  return withDatabase(db => operation(localHistory(db)))
}

function registerHistory() {
  ipcMain.handle("history", async (event, language: Language, id?: number, link?: string) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame || !["en", "id"].includes(language)) throw Error()
    if (id === undefined) return withHistory(history => history.list().map(run => present(run, language)))
    if (!Number.isSafeInteger(id)) throw Error()
    const [run] = withHistory(history => history.list(id))
    if (!run) throw Error()
    if (link !== undefined) {
      if (typeof link !== "string" || !/^https:\/\/team2\.algobash\.com\/(?:modules\?group=(company|algobash)&show=|assessments\?assessmentId=)[\w-]+$/.test(link) ||
        (run.assessmentUrl !== link && !run.modules.some(item => item.url === link))) throw Error()
      return shell.openExternal(link)
    }
    const { canceled, filePath } = await dialog.showSaveDialog(owner, {
      defaultPath: "algobatch-" + id + ".txt", filters: [{ name: language === "en" ? "Text" : "Teks", extensions: ["txt"] }],
    })
    if (canceled) return false
    if (!/\.txt$/i.test(filePath)) throw Error()
    try {
      await writeFile(filePath, report(run, language), { flag: "wx", mode: 0o600 })
    } catch { throw Error("Report unavailable") }
    return true
  })
}

function registerRecovery() {
  startCleanup(app.getPath("userData"), () => withRecovery(db => {
    localHistory(db)
    encryptLegacyEdits(db, safeStorage)
  }))
  ipcMain.handle("local-data", (event, clear?: LocalCategory) => {
    if (event.senderFrame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender) ||
        (clear !== undefined && (typeof clear !== "string" || !Object.hasOwn(retentionDays, clear)))) throw Error()
    try {
      const files = diagnostics(app.getPath("userData"), Date.now(), clear)
      return withRecovery(db => {
        localHistory(db)
        if (clear === "recovery") {
          db.exec(`BEGIN IMMEDIATE;
            DELETE FROM workbook_changes;
            UPDATE workbook_runs SET choices = NULL WHERE choices IS NOT NULL;
            COMMIT`)
        }
        if (clear === "history") db.exec("DELETE FROM run_history")
        const counts = db.prepare(`SELECT
          (SELECT count(*) FROM workbook_changes) + (SELECT count(*) FROM workbook_runs WHERE choices IS NOT NULL) AS recovery,
          (SELECT count(*) FROM run_history) AS history`).get()!
        return { ...files, recovery: Number(counts.recovery), history: Number(counts.history) }
      })
    } catch { throw Error("Local data unavailable") }
  })
  ipcMain.handle("workbook:changes", (event, key: unknown, changes: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) {
      throw new Error("Invalid workbook fingerprint")
    }
    try {
      return withRecovery(db => {
        if (changes === null) {
          db.prepare("DELETE FROM workbook_changes WHERE fingerprint = ?").run(key)
          return
        }
        const saved = db.prepare("SELECT changes FROM workbook_changes WHERE fingerprint = ?").get(key)?.changes
        const previous = typeof saved === "string" ? readEdits(safeStorage, saved) : null
        if (changes === undefined) return previous
        if (typeof changes !== "string" || !Array.isArray(JSON.parse(changes))) throw Error()
        db.prepare("INSERT OR REPLACE INTO workbook_changes VALUES (?, ?, ?)")
          .run(key, protectEdits(safeStorage, changes), Date.now() + retention)
      })
    } catch {
      // JSON and filesystem errors can include cell values or local paths.
      throw Error("Workbook recovery unavailable")
    }
  })
}

function registerPreferences() {
  ipcMain.handle("duration:threshold", (event, minutes?: number | null) => {
    if (event.senderFrame !== event.sender.mainFrame) throw Error("Invalid threshold request")
    return withDatabase(db => {
      if (minutes === undefined) {
        const saved = db.prepare("SELECT value FROM preferences WHERE key = 'durationThreshold'").get()
        return saved ? Number(saved.value) : null
      }
      if (minutes === null) db.exec("DELETE FROM preferences WHERE key = 'durationThreshold'")
      else {
        if (!Number.isSafeInteger(minutes) || minutes < 1) throw Error("Invalid threshold")
        db.prepare("INSERT OR REPLACE INTO preferences VALUES ('durationThreshold', ?)").run(String(minutes))
      }
      return minutes
    })
  })
  ipcMain.handle("language:read", (): Language => withDatabase(db => {
    const row = db.prepare("SELECT value FROM preferences WHERE key = 'displayLanguage'").get()
    return row?.value === "id" ? "id" : "en"
  }))
  ipcMain.handle("language:save", (event, language: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || (language !== "en" && language !== "id")) {
      throw new Error("Invalid language request")
    }
    withDatabase(db => {
      db.prepare(`INSERT INTO preferences (key, value) VALUES ('displayLanguage', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(language)
    })
  })
}

function registerPresets() {
  ipcMain.handle("presets:list", event => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid preset request")
    return withDatabase(db => db.prepare("SELECT settings FROM presets ORDER BY name COLLATE NOCASE").all()
      .map(row => parsePreset(JSON.parse(String(row.settings)))))
  })
  ipcMain.handle("presets:save", (event, data: unknown, updating: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || typeof updating !== "boolean") throw new Error("Invalid preset request")
    const preset = parsePreset(data)
    return withDatabase(db => {
      const sql = updating ? "UPDATE presets SET settings = ? WHERE name = ?"
        : "INSERT OR IGNORE INTO presets (settings, name) VALUES (?, ?)"
      return db.prepare(sql).run(JSON.stringify(preset), preset.name).changes === 1
    })
  })
}

function registerRoles() {
  ipcMain.handle("roles:list", event => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid role request")
    return withDatabase(db => db.prepare("SELECT id, name, abbreviation FROM roles ORDER BY normalized").all())
  })
  ipcMain.handle("roles:save", (event, name: unknown, abbreviation: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || typeof name !== "string" || !name.trim()
      || typeof abbreviation !== "string" || !abbreviation.trim()
      || (id !== undefined && (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1))) {
      throw new Error("Invalid role request")
    }
    const values = [name.trim(), abbreviation.trim(), abbreviation.trim().toLowerCase()]
    return withDatabase(db => {
      const result = id === undefined
        ? db.prepare("INSERT OR IGNORE INTO roles (name, abbreviation, normalized) VALUES (?, ?, ?)").run(...values)
        : db.prepare("UPDATE OR IGNORE roles SET name = ?, abbreviation = ?, normalized = ? WHERE id = ?").run(...values, id)
      return result.changes === 1
    })
  })
}

function openDashboard() {
  const window = new BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 640,
    minHeight: 500,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  window.webContents.on("will-navigate", event => event.preventDefault())
  void window.loadFile(join(__dirname, "index.html"))
}

app.whenReady().then(() => {
  // Disabling spellcheck on the window alone still downloads a dictionary at startup.
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_, respond) => respond({ cancel: true }),
  )
  session.defaultSession.setPermissionRequestHandler((_, __, respond) => respond(false))
  Menu.setApplicationMenu(process.platform === "darwin"
    ? Menu.buildFromTemplate([{ role: "appMenu" }])
    : null)
  ipcMain.handle("verify-update", async event => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame) throw Error()
    const selection = await dialog.showOpenDialog(owner, {
      properties: ["openFile"], filters: [{ name: "Algobatch", extensions: ["algobatch"] }],
    })
    if (selection.canceled) return
    let key
    try { key = createPublicKey(readFileSync(join(process.resourcesPath, "update.pem"))) }
    catch { return "unavailable" }
    try {
      const installer = await stageUpdate(selection.filePaths[0], app.getPath("downloads"), app.getVersion(), key)
      shell.showItemInFolder(installer)
      return "ready"
    } catch (error) {
      return ["ENOSPC", "EPERM", "EACCES", "EROFS"].includes((error as NodeJS.ErrnoException)?.code ?? "")
        ? "storage" : "invalid"
    }
  })
  ipcMain.handle("workbook:save-copy", async (event, bytes: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame || !(bytes instanceof ArrayBuffer)) {
      throw new Error("Invalid workbook request")
    }
    const { canceled, filePath } = await dialog.showSaveDialog(owner, {
      defaultPath: "algobatch-copy.xlsx", filters: [{ name: "Excel", extensions: ["xlsx"] }],
    })
    if (canceled) return false
    if (!/\.xlsx$/i.test(filePath)) throw new Error("Invalid workbook extension")
    // Exclusive creation also protects originals reached through aliases or symlinks.
    try {
      await writeFile(filePath, new Uint8Array(bytes), { flag: "wx", mode: 0o600 })
    } catch { throw Error("Workbook export unavailable") }
    return true
  })
  registerRecruiter()
  registerRecovery()
  registerHistory()
  registerPreferences()
  registerRoles()
  registerPresets()
  openDashboard()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openDashboard()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})

function creationKey(organization: string, name: string) {
  return JSON.stringify([organization, "Multiple Choice", moduleNameKey(name)])
}

async function workbookWorkspace(recruiter: Recruiter, names?: string[]) {
  if (names !== undefined && (!Array.isArray(names) || names.some(name => typeof name !== "string"))) throw Error()
  const live = withCreationStages(await recruiter.creationWorkspace())
  if (!names || !live.reference) return live
  const revisions = live.library.filter(item => names.some(name => verifiedRevision(item, name)))
  return recruiter.pickerWorkspace(live, [...names, ...revisions.map(item => item.name)])
}

function creationStages(organization: string) {
  return withDatabase(db => {
    ensureCreationTable(db)
    const rows = db.prepare(`SELECT url, stage FROM module_creation
      WHERE json_extract(target, '$[0]') = ? AND url IS NOT NULL`)
      .all(organization)
    return new Map(rows.map(row => [editorId(String(row.url)), row.stage]))
  })
}

function withCreationStages<T extends AssessmentEvidence>(live: T) {
  // An acknowledgement of unavailable library content cannot clear a failed read-back.
  const stages = creationStages(live.identity.organization)
  for (const item of live.library) {
    if (item.source === "company" && stages.has(item.id)) {
      item.creationStage = stages.get(item.id) === "verified" ? "verified" : "unverified"
    }
  }
  return live
}

function previousAttempt(key: string): Extract<CreationResult, { state: "pending" }> | undefined {
  return withDatabase(db => {
    ensureCreationTable(db)
    const row = db.prepare("SELECT stage, url FROM module_creation WHERE target = ?").get(key)
    if (row) return { state: "pending", stage: String(row.stage), url: typeof row.url === "string" ? row.url : undefined }
  })
}

type Stop = "paused" | "cancelled"

async function assemble(recruiter: Recruiter, lease: RunLease, plan: Assembly, fingerprint: string, historyId: number, boundary: () => Stop | undefined) {
  const { organization } = plan.workspace.identity
  const key = JSON.stringify([organization, moduleNameKey(plan.settings.Title)])
  const prior = withDatabase(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS assessment_attempts (
      key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, remote_id TEXT, stage TEXT NOT NULL
    )`)
    return db.prepare("SELECT remote_id, fingerprint FROM assessment_attempts WHERE key = ?").get(key)
  })
  let stopped: Stop | undefined
  const intent = () => withDatabase(db => {
    stopped = boundary()
    if (stopped) return 0
    lease.intent("assessment", plan.settings.Title)
    return db.prepare("INSERT OR IGNORE INTO assessment_attempts (key, fingerprint, stage) VALUES (?, ?, 'intent')")
      .run(key, fingerprint).changes
  })
  const checkpoint = (stage: string, id?: string) => withDatabase(db => {
    if (db.prepare(`UPDATE assessment_attempts SET stage = ?, remote_id = COALESCE(?, remote_id)
      WHERE key = ? AND fingerprint = ?`).run(stage, id ?? null, key, fingerprint).changes !== 1) throw Error()
    const assembly = stage === "opened" ? "unconfirmed" : stage === "verified" ? "ready" : stage
    if (assembly === "ready" || assembly === "unconfirmed" || assembly === "published" || assembly === "unpublished") {
      localHistory(db).record(historyId, { modules: [], verified: 0, assembly }, { assessmentId: id })
    }
  })
  if (prior) {
    const stop = boundary()
    if (stop) return stop
    if (prior.fingerprint !== fingerprint || typeof prior.remote_id !== "string") return "previous"
    const outcome = await recruiter.recoverAssessment(plan, prior.remote_id)
    checkpoint(outcome, prior.remote_id)
    return outcome
  }
  const result = await recruiter.assemble(plan, intent, checkpoint, lease.renew)
  if (stopped) return stopped
  if (result !== "ready") return result
  checkpoint("verified")
  return "ready"
}

function registerRecruiter() {
  const executable = app.isPackaged
    ? join(process.resourcesPath, "chromium", readFileSync(join(process.resourcesPath, "chromium-path"), "utf8"))
    : chromium.executablePath()
  const recruiter = new Recruiter(executable, new SessionStore(join(app.getPath("userData"), "recruiter.bin"), safeStorage))
  const device = new Device(join(app.getPath("userData"), "device.bin"), safeStorage, app.getPath("sessionData"), app.getVersion())
  let reviewLease: RunLease | undefined
  let nextCheck = 0
  let pending: Promise<unknown> = Promise.resolve()
  let results: ExistingModule[] = []
  // Library-only assembly has one safe stopping point, just before opening the form.
  const preparing = new Map<string, Stop | undefined>()
  const selectionCommands = ["selection", "select", "arrange"]
  ipcMain.handle("recruiter", (event, command, input) => {
    if (event.senderFrame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender)) {
      throw new Error("Invalid recruiter request")
    }
    // A stop request must reach the worker while the serialized command is still running.
    if (command === "interrupt") {
      if (!["paused", "cancelled"].includes(input.action)) return false
      if (preparing.has(input.fingerprint)) {
        preparing.set(input.fingerprint, input.action)
        return true
      }
      return withRecovery((db, journal) => {
        const runId = journal.interrupt(input.fingerprint, input.action)
        if (!runId) return false
        const history = localHistory(db)
        const id = history.find(`workbook:${runId}`)
        if (id) history.record(id, { modules: [], verified: 0, interrupted: input.action })
        return true
      })
    }
    if (command === "assemble") {
      if (preparing.has(input.fingerprint)) return "blocked"
      preparing.set(input.fingerprint, undefined)
    }
    let lease: RunLease | undefined
    pending = pending.then(async () => {
      async function checkDevice() {
        const status = await device.check()
        if (status.state === "active") {
          nextCheck = Date.now() + 30000
          await reviewLease?.maintainReview()
        } else {
          nextCheck = 0
          results = []
          // Preserve a live review during a service outage. Explicit revocation
          // also clears the local session, including cookies saved on disk.
          if (status.state === "revoked") {
            reviewLease = undefined
            await recruiter.signOut().catch(() => {})
          }
          if (!event.sender.isDestroyed()) event.sender.send("device-denied", status)
        }
        return status
      }
      async function authorized(organization: string) {
        const status = await checkDevice()
        return status.state === "active" && status.organization === organization
      }
      if (command === "checkDevice") return checkDevice()
      if (command === "activateDevice") return device.activate(input.organization, input.code)
      if (command === "connect") {
        if (!await authorized(input?.organization)) return { state: "offline" }
      } else if (command !== "signOut" && (command !== "check" || recruiter.organization && Date.now() >= nextCheck)) {
        if (!recruiter.organization || !await authorized(recruiter.organization)) throw Error()
      }
      if (command === "recovery") {
        const status = await recruiter.check()
        if (status.state !== "verified" || status.identity.account !== process.env.ALGOBATCH_OPERATOR) return null
        return withRecovery((_, journal) => {
          const run = journal.find(status.identity, input)
          if (!run?.expired) return run
          const ids = journal.attempts(run.id).filter(row => row.url).map(row => editorId(String(row.url)))
          return { ...run, ids }
        })
      }
      if (command === "openModule") {
        const status = await recruiter.check()
        if (status.state !== "verified" || status.identity.account !== process.env.ALGOBATCH_OPERATOR ||
          typeof input.name !== "string" || typeof input.url !== "string" || !editorId(input.url)) return false
        const attempt = previousAttempt(creationKey(status.identity.organization, input.name))
        return attempt?.url === input.url && recruiter.openModule(input.url)
      }
      if (command === "attempt") {
        const status = await recruiter.check()
        if (status.state !== "verified" || status.identity.account !== process.env.ALGOBATCH_OPERATOR ||
          typeof input !== "string") return null
        return previousAttempt(creationKey(status.identity.organization, input)) ?? null
      }
      if (command === "reconcile") {
        const status = await recruiter.check()
        if (status.state !== "verified" || status.identity.account !== process.env.ALGOBATCH_OPERATOR ||
          typeof input.snapshot !== "string" || typeof input.name !== "string") return null
        const key = creationKey(status.identity.organization, input.name)
        const fingerprint = createHash("sha256").update(input.snapshot).digest("hex")
        const row = withDatabase(db => db.prepare(
          "SELECT url, stage FROM module_creation WHERE target = ? AND fingerprint = ?"
        ).get(key, fingerprint))
        if (typeof row?.url !== "string" || !editorId(row.url) || !canReadBack(String(row.stage))) return null
        // Only an exact replay of the locally approved plan can verify the checkpoint.
        const plan: ReturnType<typeof previewPlan> = JSON.parse(input.snapshot)
        const creation = singleCreation(plan)
        if (!creation || !plan.workspace.reference || creation.settings.Name !== input.name ||
          plan.workspace.identity.account !== status.identity.account ||
          plan.workspace.identity.organization !== status.identity.organization) return null
        const result = await recruiter.run(creation, { kind: "reconcile", url: row.url, weighted: true }, (stage, url) => {
          if (stage !== "verified" || url !== row.url) throw Error()
          withDatabase(db => {
            if (db.prepare("UPDATE module_creation SET stage = 'verified' WHERE target = ? AND fingerprint = ? AND url = ?")
              .run(key, fingerprint, url).changes !== 1) throw Error()
          })
        })
        if (result.state === "difference") {
          withDatabase(db => db.prepare("UPDATE module_creation SET stage = 'changed' WHERE target = ? AND fingerprint = ?")
            .run(key, fingerprint))
        }
        withRecovery((db, journal) => {
          const run = journal.owner(key)
          const history = localHistory(db)
          const id = run && history.find(`workbook:${run}`)
          const complete = result.state === "verified"
          if (id) history.record(id, { modules: [{ name: input.name, total: creation.questions.length, outcome: result }],
            verified: complete ? creation.questions.length : 0, complete })
          if (complete) journal.complete(fingerprint)
        })
        return result
      }
      if (command === "createModule") {
        const { sheets, decisions, fingerprint, review } = input
        const { errors, warnings, naming } = validateWorkbook(sheets)
        if (errors.length || typeof fingerprint !== "string") throw Error()
        if (review && Object.keys(review).some(key => key !== "selections" && !assessmentControls.some(name => name === key))) throw Error()
        for (const [row, decision] of Object.entries(decisions) as [string, Record<string, unknown>][]) {
          if (!naming.has(Number(row)) || String(Number(row)) !== row ||
            !["revision", "remove", "reuse"].includes(String(decision.action))) throw Error()
        }
        const draft = {
          sheets, moduleNaming: (row: number) => naming.get(row),
          preview: { ok: true, warnings },
        }
        const names = assessmentNames(draft, decisions)
        const live = await workbookWorkspace(recruiter, names)
        if (live.identity.account !== process.env.ALGOBATCH_OPERATOR) return { state: "operator" }
        const allocated = new Map<string, string>()
        const attempts = new Map<string, { stage: ModuleStage, url?: string, opened?: OpenQuestion }>()
        const resumedId = input.resume ? withRecovery((_, journal) => {
          const run = journal.find(live.identity, sheets)
          if (run?.fingerprint !== fingerprint) throw Error()
          for (const row of journal.attempts(run.id)) {
            const url = typeof row.url === "string" ? row.url : undefined
            attempts.set(String(row.target), { url, stage: moduleStage(row.stage), opened: row.opened })
            if (url) {
              const id = editorId(url)
              if (!id || allocated.has(id)) throw Error()
              allocated.set(id, JSON.parse(String(row.target))[2])
            }
          }
          return run.id
        }) : undefined
        const withoutAllocations = (fresh: typeof live) => fresh.library.filter(card =>
          card.source !== "company" || allocated.get(card.id) !== moduleNameKey(card.name))
        const plan = previewPlan(draft, { ...live, library: withoutAllocations(live) }, decisions, review)
        const creations = moduleCreations(plan)
        if (!creations || createHash("sha256").update(JSON.stringify(plan)).digest("hex") !== fingerprint) {
          if (resumedId && attempts.size) {
            // Use the original history order, never a changed plan's indices.
            const blocked = withHistory(history => {
              const id = history.find(`workbook:${resumedId}`)
              if (!id) return
              const modules = history.creations(id).map(({ name }) => {
                const prior = attempts.get(creationKey(live.identity.organization, name))
                const conflict = prior?.url && live.library.some(card => card.source === "company" &&
                  moduleNameKey(card.name) === moduleNameKey(name) && card.id !== editorId(prior.url!))
                return { name, total: 0, outcome: conflict ? { state: "changed" as const, recovery: "identity" as const } : undefined }
              })
              if (!modules.some(item => item.outcome)) return
              const progress = { modules, verified: 0, stopped: true }
              history.record(id, progress)
              return progress
            })
            if (blocked) return { state: "batch", progress: blocked }
          }
          return { state: "changed" }
        }
        creations.forEach(approvedFields)
        const run = lease = new RunLease(device, live.identity.organization, live.identity.account)
        await run.reserve(creations.map(item => item.settings.Name), plan.assessment?.Title)
        const existing = new Set(live.library.map(item => item.id))
        // Unfinished Essays may never appear in the Company library.
        for (const id of creationStages(live.identity.organization).keys()) if (id) existing.add(id)
        const runId = withRecovery((_, journal) => input.resume
          ? journal.resume(live.identity, sheets, fingerprint)
          : journal.begin(live.identity, sheets, input))
        const historyId = withHistory(history => history.start(`workbook:${runId}`, workbookSummary(plan)))
        const verified = new Map<number, string>()
        const progress: BatchProgress = {
          modules: creations.map(item => ({ name: item.settings.Name, total: item.questions.length })),
          verified: 0,
        }
        const recheckPlan = (fresh: typeof live) => {
          if (plan.assessment) {
            for (const [index, creation] of creations.entries()) {
              const id = verified.get(creation.number)
              const item = progress.modules[index]
              if (!id || item.outcome?.state !== "verified") continue
              const card = fresh.library.find(card => card.source === "company" && card.id === id)
              if (!card || !creationContentChanged(card, creation)) continue
              const { url } = item.outcome
              verified.delete(creation.number)
              progress.verified -= item.total
              item.outcome = { state: "contentChanged", url }
              withDatabase(db => {
                const key = creationKey(live.identity.organization, item.name)
                if (db.prepare(`UPDATE module_creation SET stage = 'changed'
                  WHERE target = ? AND fingerprint = ? AND url = ? AND stage = 'verified'`)
                  .run(key, fingerprint, url).changes !== 1) throw Error()
              })
            }
          }
          // Ignore only this Run's allocations when checking for new collisions.
          const library = withoutAllocations(fresh)
          return samePlan(plan, previewPlan(draft, { ...fresh, library }, decisions, review))
        }
        const publish = () => event.sender.send("module-progress", progress)
        function interrupted() {
          progress.interrupted = withRecovery((_, journal) => journal.boundary(runId))
          return !!progress.interrupted
        }
        for (const [index, creation] of creations.entries()) {
          if (interrupted()) break
          const item = progress.modules[index]
          const key = creationKey(live.identity.organization, item.name)
          const prior = attempts.get(key)
          progress.current = undefined
          try {
            if (!await authorized(live.identity.organization)) {
              progress.stopped = true
              break
            }
            const fresh = await workbookWorkspace(recruiter, names)
            for (const card of fresh.library) existing.add(card.id)
            if (!recheckPlan(fresh)) {
              item.outcome = { state: "changed" }
              progress.stopped = true
              break
            }
            if (interrupted()) break
            // Publish the writing phase only after preflight. Once it starts,
            // pause and cancel take effect at the next Module boundary.
            progress.current = { index, phase: prior ? "checking" : "writing", question: 1 }
            withHistory(history => history.record(historyId, progress))
            publish()
            const operation = prior?.url
              ? { kind: "reconcile" as const, ...prior, url: prior.url, weighted: !!live.reference,
                restore: ["created", "picker", "picked", "saving"].includes(prior.stage) }
              : undefined
            const pendingAttempt = operation ? undefined : previousAttempt(key)
            let restoring = false
            item.outcome = pendingAttempt ?? await recruiter.run(creation, operation ?? {
              kind: "create", existing, weighted: !!live.reference,
              intent: () => {
                withRecovery((_, journal) => journal.recordIntent(runId, key, fingerprint))
                run.intent("module", item.name)
              },
              blockedBeforeClick: () => withDatabase(db => {
                run.notDispatched(item.name)
                // Only a confirmed non-click can release this intent. An
                // uncertain dispatch must still prevent duplicate creation.
                db.prepare(`DELETE FROM module_creation WHERE target = ? AND fingerprint = ? AND stage = 'intent'
                  AND url IS NULL AND target IN (SELECT target FROM run_modules WHERE run_id = ?)`)
                  .run(key, fingerprint, runId)
              }),
            }, (stage, url, opened) => {
              if (stage === "restoring") {
                run.intent("module", item.name)
                restoring = true
              }
              if (stage === "verified") verified.set(creation.number, editorId(url)!)
              if (stage === "created") {
                const id = editorId(url)!
                allocated.set(id, moduleNameKey(item.name))
                existing.add(id)
              }
              withRecovery((db, journal) => {
                const recorded = restoring && stage !== "saved" && stage !== "verified" ? "restoring" : stage
                journal.checkpoint(runId, key, fingerprint, recorded, url, opened)
                if (stage === "created") localHistory(db).record(historyId, progress, { moduleId: editorId(url) })
              })
            }, (phase, question) => {
              if (phase === "verified") progress.verified++
              else progress.current = { index, phase, question }
              publish()
            }, run.renew)
          } catch (error) {
            item.outcome = { state: error instanceof WorkspaceBlock ? error.state : "error" }
          }
          if (item.outcome && prior?.url && creation.settings.Type.trim() === "Multiple Choice" && item.outcome.state !== "verified") {
            item.outcome.recovery = "content"
          }
          withHistory(history => history.record(historyId, progress))
          if (item.outcome?.state === "verified") {
            await run.verified(item.name).catch(() => {})
            if (run.failure) {
              progress.stopped = true
              break
            }
          }
          if (prior?.stage === "verified" && item.outcome?.state === "difference") {
            withDatabase(db => db.prepare(`UPDATE module_creation SET stage = 'changed' WHERE target = ?
              AND target IN (SELECT target FROM run_modules WHERE run_id = ?)`)
              .run(key, runId))
          }
          if (!item.outcome || (prior && item.outcome.state !== "verified") ||
            !["verified", "difference", "rejected"].includes(item.outcome.state)) {
            progress.stopped = true
            break
          }
        }
        progress.current = undefined
        if (!interrupted() && !run.failure && plan.assessment) {
          publish()
          progress.assembly = "blocked"
          if (progress.modules.every(item => item.outcome?.state === "verified")) {
            try {
              const fresh = await workbookWorkspace(recruiter, names)
              const assembly = recheckPlan(fresh) && workbookAssembly(plan, verified, fresh)
              if (assembly && await authorized(live.identity.organization) && !interrupted()) progress.assembly = await assemble(recruiter, run, assembly, fingerprint, historyId, () => {
                interrupted()
                return progress.interrupted
              })
            } catch (error) {
              if (error instanceof WorkspaceBlock) progress.block = error.state
            }
          }
        }
        if (progress.assembly === "ready") reviewLease = run
        if (!progress.interrupted && progress.modules.every(item => item.outcome?.state === "verified") &&
          (!plan.assessment || ["ready", "published", "unpublished"].includes(progress.assembly ?? ""))) {
          progress.complete = true
          // A handoff can still require a read-only publication check after restart.
          if (progress.assembly !== "ready") withRecovery((_, journal) => journal.complete(fingerprint))
        }
        withHistory(history => history.record(historyId, progress))
        const single = !progress.modules[0]?.outcome?.recovery && !progress.interrupted && !plan.assessment && plan.modules.length === 1 && progress.modules[0].outcome
        return single || { state: "batch", progress }
      }
      if (command === "assessment" || command === "assemble") {
        const status = await recruiter.check()
        if (status.state !== "verified") throw Error()
        const { account, organization } = status.identity
        const selected: Selection[] = withDatabase(db => {
          const row = db.prepare("SELECT value FROM preferences WHERE key = ?")
            .get(JSON.stringify(["assessment", account, organization]))
          return JSON.parse(String(row?.value))
        })
        if (command === "assessment") return withCreationStages(await recruiter.assessment(selected))
        if (account !== process.env.ALGOBATCH_OPERATOR) return "operator"
        lease = new RunLease(device, organization, account)
        await lease.reserve([], input.fields.Title)
        const plan = assemblyPlan(input, selected, withCreationStages(await recruiter.assessment(selected)))
        if (!plan || createHash("sha256").update(JSON.stringify(plan)).digest("hex") !== input.fingerprint) return "blocked"
        if (!await authorized(organization)) return "blocked"
        const historyId = withHistory(history => history.start(`library:${input.fingerprint}`, {
          title: plan.settings.Title, minutes: plan.minutes, modules: plan.modules.map(row => reusedModule(row.item)),
        }))
        const assembly = await assemble(recruiter, lease, plan, input.fingerprint, historyId, () => {
          const stop = preparing.get(input.fingerprint)
          event.sender.send("assessment-opening")
          preparing.delete(input.fingerprint)
          return stop
        })
        if (assembly === "ready") reviewLease = lease
        withHistory(history => history.record(historyId, { modules: [], verified: 0, assembly }))
        return assembly
      }
      if (command === "workspace") return workbookWorkspace(recruiter, input)
      if (command === "search") {
        results = []
        results = await recruiter.search(input)
        return results
      }
      if (command === "recheckPublication" || command === "check") {
        const status = await (command === "check" ? recruiter.check() : recruiter.recheck())
        if (status.state !== "verified") results = []
        if (reviewLease && ["published", "unpublished"].includes(status.publication?.outcome ?? "")) {
          await reviewLease.finish(true)
          if (!reviewLease.failure) reviewLease = undefined
        }
        if (reviewLease?.failure) status.reservationLost = true
        return status
      }
      if (command === "connect") await recruiter.connect(input)
      else if (command === "signOut") {
        await recruiter.signOut()
        await reviewLease?.finish()
        reviewLease = undefined
      } else if (!selectionCommands.includes(command)) throw Error()
      const status = await recruiter.check()
      if (status.state !== "verified") results = []
      if (!selectionCommands.includes(command)) return status
      if (status.state !== "verified") throw Error()
      const { account, organization } = status.identity
      return withDatabase(db => {
        db.exec(`CREATE TABLE IF NOT EXISTS module_selection (
          account TEXT, organization TEXT, source TEXT, id TEXT, name TEXT,
          PRIMARY KEY (account, organization)
        )`)
        const key = JSON.stringify(["assessment", account, organization])
        const saved = db.prepare("SELECT value FROM preferences WHERE key = ?").get(key)
        const legacy = db.prepare("SELECT source, id, name FROM module_selection WHERE account = ? AND organization = ?")
          .get(account, organization) as Omit<Selection, "metadata"> | undefined
        let selected: Selection[] = saved ? JSON.parse(String(saved.value)) : []
        // An older desktop can change its single selection between upgrades.
        // Promote that identity without losing metadata or duplicating an existing entry.
        if (legacy) {
          const index = selected.findIndex(item => moduleKey(item) === moduleKey(legacy))
          const metadata = index < 0 ? "" : selected.splice(index, 1)[0].metadata
          selected.unshift({ ...legacy, metadata })
        }
        const saveFirst = (first: Selection) => {
          db.prepare("INSERT OR REPLACE INTO module_selection (account, organization, source, id, name) VALUES (?, ?, ?, ?, ?)")
            .run(account, organization, first.source, first.id, first.name)
        }
        if (command === "selection") {
          // Repair profiles saved by the first ordered-selection build.
          if (!legacy && selected.length) saveFirst(selected[0])
          return selected.length ? selected : undefined
        }
        const byKey = new Map(selected.map(item => [moduleKey(item), item]))
        if (command === "select") {
          const match = results.find(item => moduleKey(item) === moduleKey(input))
          if (!match || input.acknowledged !== true || byKey.has(moduleKey(match))) throw Error()
          const { source, id, name, metadata } = match
          selected.push({ source, id, name, metadata })
        } else {
          if (!Array.isArray(input) || new Set(input).size !== input.length) throw Error()
          selected = input.map(key => {
            const item = byKey.get(key)
            if (!item) throw Error()
            return item
          })
        }
        db.exec("BEGIN")
        db.prepare("INSERT OR REPLACE INTO preferences VALUES (?, ?)").run(key, JSON.stringify(selected))
        // Older desktops read only the first Module. Commit both representations together.
        if (selected.length) saveFirst(selected[0])
        else db.prepare("DELETE FROM module_selection WHERE account = ? AND organization = ?").run(account, organization)
        db.exec("COMMIT")
        return selected
      })
    }).catch(error => {
      results = []
      if (command === "assemble") return "blocked"
      if (command === "openModule") return false
      if (command === "recovery" || command === "attempt" || command === "reconcile") return null
      if (command === "createModule") return { state: error instanceof WorkspaceBlock ? error.state : "error" }
      return ["workspace", "assessment", "search", ...selectionCommands].includes(command) ? null : { state: "failed" }
    }).then(async result => {
      if (lease && lease !== reviewLease) await lease.finish()
      if (lease?.failure) {
        if (command === "assemble") return lease.failure
        if (result && typeof result === "object" && "progress" in result) {
          return { state: "batch", progress: { ...result.progress, coordination: lease.failure } }
        }
        return { state: lease.failure }
      }
      return result
    })
    if (command === "assemble") pending = pending.finally(() => preparing.delete(input.fingerprint))
    return pending
  })
  app.on("before-quit", () => { void recruiter.close() })
}
