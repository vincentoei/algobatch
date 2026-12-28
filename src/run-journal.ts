import { lifetime } from "./retention.js"
import { createHash } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import type { RunInput } from "./preload.cjs"
import type { Checkpoint } from "./editor.cjs"
import type { Identity } from "./recruiter.cjs"
import type { Sheet } from "./workbook.js"

export const retention = lifetime("recovery")

// Keep the workbook and Answer Keys out of the journal. Even before expiry the
// recruiter must supply the matching source. The plan is checked separately.
function source({ account, organization }: Identity, sheets: Sheet[]) {
  return createHash("sha256").update(JSON.stringify([account, organization, sheets])).digest("hex")
}

// Earlier desktops use a positional four-value INSERT. Keep that table stable.
export function ensureCreationTable(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS module_creation (
    target TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, stage TEXT NOT NULL, url TEXT
  )`)
}

function transaction(db: DatabaseSync, write: () => void) {
  db.exec("BEGIN IMMEDIATE")
  try {
    write()
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export class RunJournal {
  constructor(private db: DatabaseSync, private now = Date.now()) {
    ensureCreationTable(db)
    db.exec(`CREATE TABLE IF NOT EXISTS run_modules (
      target TEXT PRIMARY KEY REFERENCES module_creation(target) ON DELETE CASCADE, run_id INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS open_questions (
      target TEXT PRIMARY KEY REFERENCES run_modules(target) ON DELETE CASCADE,
      number INTEGER NOT NULL, question_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workbook_runs (
      id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, source TEXT NOT NULL, state TEXT NOT NULL, choices TEXT, expires INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS current_approval ON workbook_runs(fingerprint)
      WHERE state IN ('active','paused')`)
    // Preserve checkpoints from the initial five-column recovery build.
    if (db.prepare("PRAGMA table_info(module_creation)").all().some(row => row.name === "run_id")) {
      transaction(db, () => db.exec(`INSERT INTO run_modules (target, run_id)
        SELECT target, run_id FROM module_creation WHERE run_id IS NOT NULL;
        ALTER TABLE module_creation DROP COLUMN run_id`))
    }
    db.prepare("UPDATE workbook_runs SET choices = NULL WHERE choices IS NOT NULL AND expires <= ?").run(now)
  }

  attempts(id: number) {
    if (this.db.prepare(`SELECT 1 FROM module_creation m JOIN run_modules r USING (target)
      JOIN workbook_runs w ON w.id = r.run_id WHERE w.id = ? AND m.fingerprint <> w.fingerprint`).get(id)) throw Error()
    return this.db.prepare(`SELECT target, stage, url, number, question_id FROM module_creation
      JOIN run_modules USING (target) LEFT JOIN open_questions USING (target) WHERE run_id = ?`).all(id)
      .map(({ target, stage, url, number, question_id }) => ({
        target, stage, url, opened: typeof question_id === "string" ? { number: Number(number), id: question_id } : undefined,
      }))
  }

  recordIntent(id: number, target: string, fingerprint: string) {
    transaction(this.db, () => {
      if (!this.db.prepare("SELECT 1 FROM workbook_runs WHERE id = ? AND fingerprint = ?").get(id, fingerprint)) throw Error()
      this.db.prepare("INSERT INTO module_creation (target, fingerprint, stage) VALUES (?, ?, 'intent')")
        .run(target, fingerprint)
      this.db.prepare("INSERT INTO run_modules (target, run_id) VALUES (?, ?)").run(target, id)
    })
  }

  checkpoint(id: number, target: string, fingerprint: string, ...[stage, url, opened]: Parameters<Checkpoint>) {
    transaction(this.db, () => {
      const updated = this.db.prepare(`UPDATE module_creation SET stage = ?, url = ?
        WHERE target = ? AND fingerprint = ? AND target IN (SELECT target FROM run_modules WHERE run_id = ?)
          AND (url = ? OR (url IS NULL AND stage = 'intent' AND ? = 'created'))`)
        .run(stage, url, target, fingerprint, id, url, stage)
      if (updated.changes !== 1) throw Error()
      if (stage === "entered" && opened) {
        this.db.prepare("INSERT OR REPLACE INTO open_questions VALUES (?, ?, ?)")
          .run(target, opened.number, opened.id)
      } else {
        this.db.prepare("DELETE FROM open_questions WHERE target = ?").run(target)
      }
    })
  }

  find(identity: Identity, sheets: Sheet[]) {
    const row = this.db.prepare(`SELECT id, fingerprint, choices FROM workbook_runs
      WHERE source = ? AND state IN ('active','paused') ORDER BY rowid DESC LIMIT 1`)
      .get(source(identity, sheets))
    if (!row) return null
    return { id: Number(row.id), fingerprint: String(row.fingerprint), ...(row.choices ? JSON.parse(String(row.choices)) : { expired: true }) }
  }

  begin(identity: Identity, sheets: Sheet[], { fingerprint, decisions, review }: RunInput) {
    return Number(this.db.prepare("INSERT INTO workbook_runs VALUES (NULL, ?, ?, 'active', ?, ?)")
      .run(fingerprint, source(identity, sheets), JSON.stringify({ decisions, review }), this.now + retention).lastInsertRowid)
  }

  resume(identity: Identity, sheets: Sheet[], fingerprint: string) {
    const row = this.db.prepare(`UPDATE workbook_runs SET state = 'active' WHERE fingerprint = ?
      AND source = ? AND state IN ('active','paused') RETURNING id`).get(fingerprint, source(identity, sheets))
    if (!row) throw Error()
    return Number(row.id)
  }

  owner(target: string) {
    const row = this.db.prepare("SELECT run_id FROM run_modules WHERE target = ?").get(target)
    return row && Number(row.run_id)
  }

  interrupt(fingerprint: string, action: "paused" | "cancelled") {
    const row = this.db.prepare(`UPDATE workbook_runs SET state = ?, choices = CASE WHEN ? = 'cancelled' THEN NULL ELSE choices END
      WHERE fingerprint = ? AND state IN ('active','paused') RETURNING id`).get(action, action, fingerprint)
    return row && Number(row.id)
  }

  boundary(id: number) {
    const state = this.db.prepare("SELECT state FROM workbook_runs WHERE id = ?").get(id)?.state
    if (state === "active") return
    if (state === "paused" || state === "cancelled") return state
    throw Error()
  }

  complete(fingerprint: string) {
    this.db.prepare("UPDATE workbook_runs SET state = 'complete', choices = NULL WHERE fingerprint = ? AND state = 'active'").run(fingerprint)
  }
}
