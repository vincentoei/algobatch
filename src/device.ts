import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { secureStorageAvailable, type SecureStorage } from "./session.js"

export type DeviceStatus = { state: "active", organization: string } |
  { state: "incompatible" | "required" | "invalid" | "revoked" | "storage" | "unavailable" }

type Credential = { project: string, organization: string, token: string }

// On a fresh Windows profile, safeStorage can already encrypt while Chromium
// still has its DPAPI-wrapped key queued for a delayed Local State write.
// Don't spend a single-use code until the key can survive a forced restart.
async function windowsKeyPersisted(sessionData: string) {
  const file = join(sessionData, "Local State")
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const state = JSON.parse(await readFile(file, "utf8"))
      if (state.os_crypt?.encrypted_key) return true
    } catch {
      // The initial write may not have happened yet.
    }
    await delay(250)
  }
  return false
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function request(project: string, operation: "redeem_coordinated_device" | "coordinated_device_allowed" | "coordinate", body: object) {
  const key = process.env.ALGOBATCH_PUBLISHABLE_KEY
  if (!/^[a-z0-9]+$/.test(project) || !key?.startsWith("sb_publishable_")) throw Error()
  const response = await fetch(`https://${project}.supabase.co/rest/v1/rpc/${operation}`, {
    method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw Error()
  return response.json() as Promise<unknown>
}

export class Device {
  private credential?: Credential

  constructor(private file: string, private storage: SecureStorage, private sessionData: string, private build: string) {}

  async activate(org: string, code: string): Promise<DeviceStatus> {
    if (this.credential || existsSync(this.file)) return { state: "invalid" }
    if (typeof org !== "string" || !org.trim() || org.length > 200 ||
        typeof code !== "string" || !uuid.test(code)) return { state: "invalid" }
    const project = process.env.ALGOBATCH_SUPABASE_PROJECT ?? ""
    try {
      if (!secureStorageAvailable(this.storage)) return { state: "storage" }
      this.storage.encryptString("probe")
      if (process.platform === "win32" && !await windowsKeyPersisted(this.sessionData)) return { state: "storage" }
    } catch { return { state: "storage" } }
    const token = await request(project, "redeem_coordinated_device", { org, code }).catch(() => undefined)
    if (token === null) return { state: "invalid" }
    if (typeof token !== "string" || !uuid.test(token.slice(0, 36)) || !uuid.test(token.slice(36))) {
      return { state: "unavailable" }
    }
    const credential = { organization: org, project, token }
    try {
      const encrypted = this.storage.encryptString(JSON.stringify(credential))
      writeFileSync(this.file, encrypted, { mode: 0o600, flag: "wx" })
      this.credential = credential
      return { state: "active", organization: org }
    } catch { return { state: "storage" } }
  }

  async coordinate(org: string, operation: {
    run: string, actor: string | null, action: import("./coordination.js").Action, targets: string[]
  }) {
    const saved = this.credential
    if (!saved || saved.organization !== org || saved.project !== process.env.ALGOBATCH_SUPABASE_PROJECT) throw Error()
    return request(saved.project, "coordinate", { org, token: saved.token, ...operation })
  }

  async check(): Promise<DeviceStatus> {
    if (!this.credential) {
      if (!existsSync(this.file)) return { state: "required" }
      try {
        if (!secureStorageAvailable(this.storage)) return { state: "storage" }
        this.credential = JSON.parse(this.storage.decryptString(readFileSync(this.file)))
      } catch { return { state: "storage" } }
    }
    const saved = this.credential
    if (!saved || saved.project !== process.env.ALGOBATCH_SUPABASE_PROJECT) return { state: "unavailable" }
    const { organization, token } = saved
    const allowed = await request(saved.project, "coordinated_device_allowed", { org: organization, token, build: this.build }).catch(() => undefined)
    if (allowed === "incompatible") return { state: "incompatible" }
    if (allowed === true) return { state: "active", organization }
    if (allowed !== false) return { state: "unavailable" }
    this.credential = undefined
    try { rmSync(this.file, { force: true }) } catch { return { state: "storage" } }
    return { state: "revoked" }
  }
}
