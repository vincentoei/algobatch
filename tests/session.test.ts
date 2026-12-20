import { expect, test, vi } from "vitest"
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

test("local cleanup expires only managed failure screenshots and logs at seven and fourteen days", async () => {
  const { diagnostics } = await import("../src/local-data")
  const { mkdirSync, writeFileSync, utimesSync } = await import("node:fs")
  const profile = mkdtempSync(join(tmpdir(), "algobatch-"))
  const directory = join(profile, "diagnostics")
  mkdirSync(directory)
  const day = 86400000
  try {
    for (const file of ["failure-1.png", "technical-1.log", "download.xlsx", "original.png"]) {
      const path = join(directory, file)
      writeFileSync(path, "synthetic")
      utimesSync(path, 0, 0)
    }
    expect(diagnostics(profile, 7 * day - 1)).toEqual({ screenshots: 1, logs: 1 })
    expect(diagnostics(profile, 7 * day)).toEqual({ screenshots: 0, logs: 1 })
    expect(existsSync(join(directory, "failure-1.png"))).toBe(false)
    expect(diagnostics(profile, 14 * day)).toEqual({ screenshots: 0, logs: 0 })
    expect(existsSync(join(directory, "technical-1.log"))).toBe(false)
    for (const file of ["download.xlsx", "original.png"]) expect(readFileSync(join(directory, file), "utf8")).toBe("synthetic")
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})

test("protected recovery round trips edits, reads legacy edits and fails closed on a locked keychain", async () => {
  const { protectEdits, readEdits } = await import("../src/local-data")
  const edits = '["private answer"]'
  const storage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (bytes: Buffer) => bytes.reverse().toString(),
  }
  const saved = protectEdits(storage, edits)
  expect(saved).not.toContain("private answer")
  expect(readEdits(storage, saved)).toBe(edits)
  expect(readEdits(storage, edits)).toBe(edits)
  expect(() => readEdits({ ...storage, isEncryptionAvailable: () => false }, saved)).toThrow()
})

test("background cleanup expires a screenshot without opening Settings and retries after a database outage", async () => {
  const { startCleanup } = await import("../src/local-data")
  const { mkdirSync, writeFileSync, utimesSync } = await import("node:fs")
  const { RunHistory } = await import("../src/run-history")
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(":memory:")
  const profile = mkdtempSync(join(tmpdir(), "algobatch-"))
  const screenshot = join(profile, "diagnostics", "failure-2.png")
  vi.useFakeTimers()
  try {
    const hour = 3600000
    vi.setSystemTime(7 * 86400000 - hour)
    mkdirSync(join(profile, "diagnostics"))
    writeFileSync(screenshot, "synthetic")
    utimesSync(screenshot, 0, 0)
    const history = new RunHistory(db, -83 * 86400000)
    history.start("workbook:1", { title: "synthetic", modules: [] })
    let locked = true
    const timer = startCleanup(profile, () => {
      if (locked) throw Error("locked")
      new RunHistory(db)
    })
    expect(existsSync(screenshot)).toBe(true)
    locked = false
    vi.advanceTimersByTime(hour)
    expect(existsSync(screenshot)).toBe(false)
    expect(history.list()).toEqual([])
    clearInterval(timer)
  } finally {
    vi.useRealTimers()
    db.close()
    rmSync(profile, { recursive: true, force: true })
  }
})
