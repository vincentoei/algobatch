import { createHash } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import type { RunInput } from "./preload.cjs"
import type { Identity } from "./recruiter.cjs"
import type { Sheet } from "./workbook.js"

export const retention = 7 * 86400000

// Keep the workbook and Answer Keys out of the journal. Even before expiry the
// recruiter must supply the matching source. The plan is checked separately.
function source({ account, organization }: Identity, sheets: Sheet[]) {
  return createHash("sha256").update(JSON.stringify([account, organization, sheets])).digest("hex")
}

export class RunJournal {
  constructor(private db: DatabaseSync, private now = Date.now()) {
    db.exec(`CREATE TABLE IF NOT EXISTS workbook_runs (
      id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL, source TEXT NOT NULL, state TEXT NOT NULL, choices TEXT, expires INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS current_approval ON workbook_runs(fingerprint)
      WHERE state IN ('active','paused')`)
    db.prepare("UPDATE workbook_runs SET choices = NULL WHERE choices IS NOT NULL AND expires <= ?").run(now)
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

  interrupt(fingerprint: string, action: "paused" | "cancelled") {
    return this.db.prepare(`UPDATE workbook_runs SET state = ?, choices = CASE WHEN ? = 'cancelled' THEN NULL ELSE choices END
      WHERE fingerprint = ? AND state IN ('active','paused')`).run(action, action, fingerprint).changes === 1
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
