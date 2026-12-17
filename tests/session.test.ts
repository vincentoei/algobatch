import { expect, test } from "vitest"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SessionStore } from "../src/session.js"

test("only protected session cookies survive restart, and sign-out removes them", () => {
  const directory = mkdtempSync(join(tmpdir(), "algobatch-"))
  const file = join(directory, "session")
  const storage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (value: string) => Buffer.from(Buffer.from(value).toString("base64")),
    decryptString: (data: Buffer) => Buffer.from(data.toString(), "base64").toString(),
  }
  const store = new SessionStore(file, storage)
  const identity = { account: "ada@example.test", organization: "Example Labs" }
  const cookies = [{ name: "sid", value: "synthetic-session", domain: "team2.algobash.com",
    path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" as const }]
  try {
    store.save(identity, cookies)
    expect(readFileSync(file, "utf8")).not.toContain("synthetic-session")
    expect(new SessionStore(file, storage).read(identity)).toEqual(cookies)
    expect(store.read({ ...identity, organization: "Other" })).toEqual([])
    store.clear()
    expect(existsSync(file)).toBe(false)
    expect(store.read(identity)).toEqual([])
    const unavailable = [{ isEncryptionAvailable: () => false }]
    const basic = [{ getSelectedStorageBackend: () => "basic_text" }]
    for (const weak of (process.platform === "linux" ? [...unavailable, ...basic] : unavailable)) {
      new SessionStore(file, { ...storage, ...weak }).save(identity, cookies)
      expect(existsSync(file)).toBe(false)
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
