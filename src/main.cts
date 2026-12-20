import { RunJournal, retention } from "./run-journal.js"
import { assessmentControls } from "./assessment-controls.js"
import { assemblyPlan, type Assembly, type AssessmentEvidence } from "./assessment.js"
import { approvedFields, editorId } from "./editor.cjs"
import { createHash } from "node:crypto"
import { assessmentNames, creationContentChanged, verifiedRevision, workbookAssembly, moduleCreations, singleCreation, previewPlan, samePlan } from "./preview.js"
import { moduleNameKey, validateWorkbook } from "./workbook-validation.js"
import { moduleKey } from "./module-key.js"
import type { ExistingModule } from "./library.cjs"
import { SessionStore } from "./session.js"
import { Recruiter, WorkspaceBlock } from "./recruiter.cjs"
import { chromium } from "playwright-core"
import { parsePreset } from "./preset.js"
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session } from "electron"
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
    db.exec(`PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS workbook_changes (
        fingerprint TEXT PRIMARY KEY, changes TEXT NOT NULL, expires INTEGER NOT NULL
      )`)
    const journal = new RunJournal(db)
    db.prepare("DELETE FROM workbook_changes WHERE expires <= ?").run(Date.now())
    return operation(db, journal)
  })
}

function registerRecovery() {
  function cleanup() {
    try {
      withRecovery(() => {})
    } catch {
      // Keep import available. The next operation reports storage failures in the UI.
    }
  }
  cleanup()
  setInterval(cleanup, 60 * 60 * 1000).unref()
  ipcMain.handle("workbook:changes", (event, key: unknown, changes: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) {
      throw new Error("Invalid workbook fingerprint")
    }
    return withRecovery(db => {
      if (changes === undefined) {
        return db.prepare("SELECT changes FROM workbook_changes WHERE fingerprint = ?").get(key)?.changes ?? null
      }
      if (changes === null) {
        db.prepare("DELETE FROM workbook_changes WHERE fingerprint = ?").run(key)
      } else if (typeof changes === "string" && Array.isArray(JSON.parse(changes))) {
        db.prepare("INSERT OR REPLACE INTO workbook_changes VALUES (?, ?, ?)").run(key, changes, Date.now() + retention)
      } else {
        throw new Error("Invalid workbook changes")
      }
    })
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
    await writeFile(filePath, new Uint8Array(bytes), { flag: "wx" })
    return true
  })
  registerRecruiter()
  registerRecovery()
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

function ensureCreationTable(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS module_creation (
    target TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, stage TEXT NOT NULL, url TEXT
  )`)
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

function previousAttempt(key: string, fingerprint?: string): Extract<CreationResult, { state: "pending" }> | undefined {
  return withDatabase(db => {
    ensureCreationTable(db)
    if (fingerprint && db.prepare("INSERT OR IGNORE INTO module_creation VALUES (?, ?, 'intent', NULL)")
      .run(key, fingerprint).changes) return
    const row = db.prepare("SELECT stage, url FROM module_creation WHERE target = ?").get(key)
    if (row) return { state: "pending", stage: String(row.stage), url: typeof row.url === "string" ? row.url : undefined }
  })
}

async function assemble(recruiter: Recruiter, plan: Assembly, fingerprint: string) {
  const { organization } = plan.workspace.identity
  const key = JSON.stringify([organization, moduleNameKey(plan.settings.Title)])
  const intent = () => withDatabase(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS assessment_attempts (
      key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, remote_id TEXT, stage TEXT NOT NULL
    )`)
    return db.prepare("INSERT OR IGNORE INTO assessment_attempts (key, fingerprint, stage) VALUES (?, ?, 'intent')")
      .run(key, fingerprint).changes
  })
  const checkpoint = (stage: string, id?: string) => withDatabase(db => {
    if (db.prepare(`UPDATE assessment_attempts SET stage = ?, remote_id = COALESCE(?, remote_id)
      WHERE key = ? AND fingerprint = ?`).run(stage, id ?? null, key, fingerprint).changes !== 1) throw Error()
  })
  const result = await recruiter.assemble(plan, intent, checkpoint)
  if (result !== "ready") return result
  checkpoint("verified")
  return "ready"
}

function registerRecruiter() {
  const executable = app.isPackaged
    ? join(process.resourcesPath, "chromium", readFileSync(join(process.resourcesPath, "chromium-path"), "utf8"))
    : chromium.executablePath()
  const recruiter = new Recruiter(executable, new SessionStore(join(app.getPath("userData"), "recruiter.bin"), safeStorage))
  let pending: Promise<unknown> = Promise.resolve()
  let results: ExistingModule[] = []
  const selectionCommands = ["selection", "select", "arrange"]
  ipcMain.handle("recruiter", (event, command, input) => {
    if (event.senderFrame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender)) {
      throw new Error("Invalid recruiter request")
    }
    // A stop request must reach the worker while the serialized command is still running.
    if (command === "interrupt") {
      if (!["paused", "cancelled"].includes(input.action)) return false
      return withRecovery((_, journal) => journal.interrupt(input.fingerprint, input.action))
    }
    pending = pending.then(async () => {
      if (command === "recovery") {
        const status = await recruiter.check()
        if (status.state !== "verified" || status.identity.account !== process.env.ALGOBATCH_OPERATOR) return null
        return withRecovery((_, journal) => journal.find(status.identity, input))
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
          "SELECT url FROM module_creation WHERE target = ? AND fingerprint = ? AND stage IN ('saving','saved','verified')"
        ).get(key, fingerprint))
        if (typeof row?.url !== "string" || !editorId(row.url)) return null
        // Only an exact replay of the locally approved plan can verify the checkpoint.
        const plan: ReturnType<typeof previewPlan> = JSON.parse(input.snapshot)
        const creation = singleCreation(plan)
        if (!creation || !plan.workspace.reference || creation.settings.Name !== input.name ||
          plan.workspace.identity.account !== status.identity.account ||
          plan.workspace.identity.organization !== status.identity.organization) return null
        return recruiter.run(creation, { kind: "reconcile", url: row.url, weighted: true }, (stage, url) => {
          if (stage !== "verified" || url !== row.url) throw Error()
          withDatabase(db => {
            if (db.prepare("UPDATE module_creation SET stage = 'verified' WHERE target = ? AND fingerprint = ? AND url = ?")
              .run(key, fingerprint, url).changes !== 1) throw Error()
          })
        })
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
        const attempts = new Map<string, { stage: string, url?: string }>()
        if (input.resume) {
          withRecovery((db, journal) => {
            if (journal.find(live.identity, sheets)?.fingerprint !== fingerprint) throw Error()
            for (const row of db.prepare("SELECT * FROM module_creation WHERE fingerprint = ?").all(fingerprint)) {
              const url = typeof row.url === "string" ? row.url : undefined
              attempts.set(String(row.target), { url, stage: String(row.stage) })
              if (url) allocated.set(editorId(url)!, JSON.parse(String(row.target))[2])
            }
          })
        }
        const withoutAllocations = (fresh: typeof live) => fresh.library.filter(card =>
          card.source !== "company" || allocated.get(card.id) !== moduleNameKey(card.name))
        const plan = previewPlan(draft, { ...live, library: withoutAllocations(live) }, decisions, review)
        const creations = moduleCreations(plan)
        if (!creations || createHash("sha256").update(JSON.stringify(plan)).digest("hex") !== fingerprint) {
          return { state: "changed" }
        }
        creations.forEach(approvedFields)
        const existing = new Set(live.library.map(item => item.id))
        // Unfinished Essays may never appear in the Company library.
        for (const id of creationStages(live.identity.organization).keys()) if (id) existing.add(id)
        withRecovery((_, journal) => {
          if (input.resume) journal.resume(live.identity, sheets, fingerprint)
          else journal.begin(live.identity, sheets, input)
        })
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
          progress.interrupted = withRecovery((_, journal) => journal.boundary(fingerprint))
          return !!progress.interrupted
        }
        for (const [index, creation] of creations.entries()) {
          if (interrupted()) break
          const item = progress.modules[index]
          progress.current = { index, phase: "writing", question: 1 }
          publish()
          try {
            if (index) {
              const fresh = await workbookWorkspace(recruiter, names)
              for (const card of fresh.library) existing.add(card.id)
              if (!recheckPlan(fresh)) {
                item.outcome = { state: "changed" }
                progress.stopped = true
                break
              }
            }
            const key = creationKey(live.identity.organization, item.name)
            if (interrupted()) break
            const prior = attempts.get(key)
            const operation = prior?.url && (["verified", "saving", "saved"].includes(prior.stage) || creation.settings.Type.trim() === "Essay")
              ? { kind: "reconcile" as const, url: prior.url, weighted: !!live.reference, restore: ["created", "picker", "picked", "saving"].includes(prior.stage) }
              : undefined
            const pendingAttempt = operation ? undefined : previousAttempt(key, fingerprint)
            let restoring = false
            item.outcome = pendingAttempt ?? await recruiter.run(creation, operation ?? {
              kind: "create", existing, weighted: !!live.reference,
              blockedBeforeClick: () => withDatabase(db => {
                // Only a confirmed non-click can release this intent. An
                // uncertain dispatch must still prevent duplicate creation.
                db.prepare("DELETE FROM module_creation WHERE target = ? AND fingerprint = ? AND stage = 'intent' AND url IS NULL")
                  .run(key, fingerprint)
              }),
            }, (stage, url) => {
              if (stage === "restoring") restoring = true
              if (stage === "verified") verified.set(creation.number, editorId(url)!)
              if (stage === "created") {
                const id = editorId(url)!
                allocated.set(id, moduleNameKey(item.name))
                existing.add(id)
              }
              withDatabase(db => {
                if (db.prepare("UPDATE module_creation SET stage = ?, url = ? WHERE target = ? AND fingerprint = ?")
                  .run(restoring && !["saved", "verified"].includes(stage) ? "restoring" : stage, url, key, fingerprint).changes !== 1) throw Error()
              })
            }, (phase, question) => {
              if (phase === "verified") progress.verified++
              else progress.current = { index, phase, question }
              publish()
            })
          } catch (error) {
            item.outcome = { state: error instanceof WorkspaceBlock ? error.state : "error" }
          }
          if (!item.outcome || (attempts.has(creationKey(live.identity.organization, item.name)) && item.outcome.state !== "verified") ||
            !["verified", "difference", "rejected"].includes(item.outcome.state)) {
            progress.stopped = true
            break
          }
        }
        progress.current = undefined
        if (!interrupted() && plan.assessment) {
          progress.assembly = "blocked"
          if (progress.modules.every(item => item.outcome?.state === "verified")) {
            try {
              const fresh = await workbookWorkspace(recruiter, names)
              const assembly = recheckPlan(fresh) && workbookAssembly(plan, verified, fresh)
              if (assembly && !interrupted()) progress.assembly = await assemble(recruiter, assembly, fingerprint)
            } catch (error) {
              if (error instanceof WorkspaceBlock) progress.block = error.state
            }
          }
        }
        if (!progress.interrupted && progress.modules.every(item => item.outcome?.state === "verified") &&
          (!plan.assessment || progress.assembly === "ready")) {
          withRecovery((_, journal) => journal.complete(fingerprint))
        }
        return !progress.interrupted && !plan.assessment && plan.modules.length === 1 ? progress.modules[0].outcome : { state: "batch", progress }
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
        const plan = assemblyPlan(input, selected, withCreationStages(await recruiter.assessment(selected)))
        if (!plan || createHash("sha256").update(JSON.stringify(plan)).digest("hex") !== input.fingerprint) return "blocked"
        return assemble(recruiter, plan, input.fingerprint)
      }
      if (command === "workspace") return workbookWorkspace(recruiter, input)
      if (command === "search") {
        results = []
        results = await recruiter.search(input)
        return results
      }
      if (command === "recheckPublication") return recruiter.recheck()
      if (command === "connect") await recruiter.connect(input)
      else if (command === "signOut") await recruiter.signOut()
      else if (command !== "check" && !selectionCommands.includes(command)) throw Error()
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
    })
    return pending
  })
  app.on("before-quit", () => { void recruiter.close() })
}
