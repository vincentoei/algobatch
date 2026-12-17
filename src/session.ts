import { readFileSync, rmSync, writeFileSync } from "node:fs"
import type { Cookie } from "playwright-core"
import type { Identity } from "./recruiter.cjs"

type SecureStorage = {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend(): string
  encryptString(value: string): Buffer
  decryptString(data: Buffer): string
}

export class SessionStore {
  constructor(private file: string, private storage: SecureStorage) {}

  private available() {
    return this.storage.isEncryptionAvailable() && (process.platform !== "linux"
      || !["basic_text", "unknown"].includes(this.storage.getSelectedStorageBackend()))
  }

  read(expected: Identity): Cookie[] {
    try {
      if (this.available()) {
        const saved = JSON.parse(this.storage.decryptString(readFileSync(this.file)))
        if (saved.account === expected.account && saved.organization === expected.organization) return saved.cookies
      }
    } catch {
      // Missing, unreadable or locked keychain. Require personal sign-in.
    }
    return []
  }

  save(identity: Identity, cookies: Cookie[]) {
    this.clear()
    try {
      if (cookies.length && this.available()) {
        const encrypted = this.storage.encryptString(JSON.stringify({ ...identity, cookies }))
        writeFileSync(this.file, encrypted, { mode: 0o600, flag: "wx" })
      }
    } catch {
      // Persistence is optional. Never fall back to writing plaintext.
      this.clear()
    }
  }

  clear() {
    rmSync(this.file, { force: true })
  }
}
