import { lifetime, type LocalCategory } from "./retention.js"
import { secureStorageAvailable, type SecureStorage } from "./session.js"
import { lstatSync, readdirSync, unlinkSync } from "node:fs"
import { join } from "node:path"

export function startCleanup(profile: string, expireDatabase: () => void) {
  function cleanup() {
    diagnostics(profile, Date.now())
    try {
      expireDatabase()
    } catch {
      // Keep import available. Retry at the next sweep.
    }
  }
  cleanup()
  return setInterval(cleanup, 60 * 60 * 1000).unref()
}

// No routine capture. Only manage named artifacts inside the private profile.
export function diagnostics(profile: string, now: number, clear?: LocalCategory) {
  const directory = join(profile, "diagnostics")
  const counts: { screenshots: number | null, logs: number | null } = { screenshots: 0, logs: 0 }
  let names: string[]
  try {
    if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return counts
    names = readdirSync(directory)
  } catch {
    return { screenshots: null, logs: null }
  }
  for (const name of names) {
    const kind = /^failure-\d+\.png$/.test(name) ? "screenshots"
      : /^technical-\d+\.log$/.test(name) ? "logs" : undefined
    if (!kind) continue
    const path = join(directory, name)
    try {
      const file = lstatSync(path, { throwIfNoEntry: false })
      if (!file?.isFile()) continue
      if (clear === kind || file.mtimeMs <= now - lifetime(kind)) unlinkSync(path)
      else if (counts[kind] !== null) counts[kind]++
    } catch {
      // Continue expiring other files even when one is locked.
      counts[kind] = null
    }
  }
  return counts
}

// On Linux without a keyring, retain the existing owner-only SQLite protection.
// Never reinterpret encrypted edits as plaintext if the keyring becomes locked.
export function protectEdits(storage: SecureStorage, edits: string) {
  if (!secureStorageAvailable(storage)) {
    if (process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text") return edits
    throw Error("Secure storage unavailable")
  }
  return "os:" + storage.encryptString(edits).toString("base64")
}

export function readEdits(storage: SecureStorage, saved: string) {
  if (!saved.startsWith("os:")) return saved
  if (!secureStorageAvailable(storage)) throw Error("Secure storage unavailable")
  return storage.decryptString(Buffer.from(saved.slice(3), "base64"))
}
