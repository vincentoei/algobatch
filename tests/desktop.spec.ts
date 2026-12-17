import { DatabaseSync } from "node:sqlite"
import { _electron, expect, test, type Page } from "@playwright/test"
import { mkdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"

const executable = {
  win32: "win-unpacked/Algobatch.exe",
  darwin: `mac${process.arch === "arm64" ? "-arm64" : ""}/Algobatch.app/Contents/MacOS/Algobatch`,
  linux: "linux-unpacked/algobatch",
}

const executablePath = process.env.ALGOBATCH_EXECUTABLE ?? resolve("release", executable[process.platform as keyof typeof executable])

async function withDesktop(profile: string, check: (page: Page) => Promise<void>, ...args: string[]) {
  const desktop = await _electron.launch({
    chromiumSandbox: true,
    executablePath,
    args: [`--user-data-dir=${profile}`, ...args],
  })
  try {
    expect(await desktop.evaluate(({ app }) => app.isPackaged)).toBe(true)
    await check(await desktop.firstWindow())
  } finally {
    await desktop.close()
  }
}

test("Settings switches the desktop and import instructions in both directions", async ({}, testInfo) => {
  await withDesktop(testInfo.outputPath("profile"), async page => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Settings").click()
    await expect(page.getByLabel("Display language")).toHaveValue("en")
    await page.getByLabel("Display language").selectOption("id")
    await expect(page.locator("html")).toHaveAttribute("lang", "id")
    await button("Kembali").click()
    await expect(page.getByRole("heading", { name: "Dasbor" })).toBeVisible()
    await button("Impor Baru").click()
    await expect(page.getByText("Di lembar Modules, isi kolom Language dengan English atau Indonesian untuk setiap modul baru.")).toBeVisible()
    await expect(button("Pilih buku kerja")).toBeDisabled()
    await expect(page.getByText("Belum tersedia dalam versi ini")).toBeVisible()
    await button("Kembali").click()
    await button("Pengaturan").click()
    await page.getByLabel("Bahasa tampilan").selectOption("en")
    await button("Back").click()
    await button("New Import").click()
    await expect(page.getByText("On the Modules sheet, enter English or Indonesian in the Language column for each new module.")).toBeVisible()
  })
})

test("packaged Dashboard navigates offline and marks unavailable actions", async ({}, testInfo) => {
  const networkLog = testInfo.outputPath("network.json")
  await withDesktop(testInfo.outputPath("profile"), async page => {
    const dashboard = page.getByRole("heading", { name: "Dashboard" })
    await expect(dashboard).toBeVisible()
    expect(await page.evaluate(() => ["require", "process", "ipcRenderer"].filter(key => key in window))).toEqual([])
    expect(await page.evaluate(() => window.open("about:blank") === null)).toBe(true)
    // A data URL never leaves the machine, even if the network policy regresses.
    const blocked = await page.evaluate(async () => {
      try {
        await fetch("data:text/plain,fixture")
        return false
      } catch {
        return true
      }
    })
    expect(blocked).toBe(true)
    for (const [destination, action] of [
      ["New Import", "Choose workbook"],
      ["Module Library", "Search modules"],
      ["Run History", "Open run"],
      ["Presets", "Create preset"],
    ]) {
      await page.getByRole("button", { name: destination, exact: true }).click()
      await expect(page.getByRole("heading", { name: destination })).toBeVisible()
      await expect(page.getByRole("button", { name: action })).toBeDisabled()
      await expect(page.getByText("Unavailable in this version")).toBeVisible()
      await page.getByRole("button", { name: "Back" }).click()
      await expect(dashboard).toBeVisible()
    }
  }, `--log-net-log=${networkLog}`)

  // Chromium starts logging before Playwright can attach to the first window.
  const { events } = JSON.parse(await readFile(networkLog, "utf8"))
  const urls: string[] = events.flatMap((event: { params?: { url?: string } }) =>
    event.params?.url ? [event.params.url] : [],
  )
  expect(events.length).toBeGreaterThan(0)
  expect(urls.filter(url => /^(https?|wss?):/i.test(url))).toEqual([])
})

test("each language survives restart without changing the browser locale", async ({}, testInfo) => {
  const profile = testInfo.outputPath("profile")
  let locale: string
  await withDesktop(profile, async page => {
    locale = await page.evaluate(() => navigator.language)
    await page.getByRole("button", { name: "Settings" }).click()
    await page.getByLabel("Display language").selectOption("id")
    await expect(page.getByRole("heading", { name: "Pengaturan" })).toBeVisible()
  })
  await withDesktop(profile, async page => {
    await page.getByRole("button", { name: "Pengaturan" }).click()
    await expect(page.getByLabel("Bahasa tampilan")).toHaveValue("id")
    expect(await page.evaluate(() => navigator.language)).toBe(locale)
    await page.getByLabel("Bahasa tampilan").selectOption("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  })
  await withDesktop(profile, async page => {
    await page.getByRole("button", { name: "Settings" }).click()
    await expect(page.getByLabel("Display language")).toHaveValue("en")
    expect(await page.evaluate(() => navigator.language)).toBe(locale)
  })
})

test("a failed save keeps the current language and explains how to retry", async ({}, testInfo) => {
  await withDesktop(testInfo.outputPath("profile"), async page => {
    await page.getByRole("button", { name: "Settings" }).click()
    const selector = page.getByRole("combobox")
    const alert = page.getByRole("alert")
    const db = new DatabaseSync(testInfo.outputPath("profile", "algobatch.sqlite"))
    try {
      for (const [current, next, message] of [
        ["en", "id", "Could not save the display language. Try again."],
        ["id", "en", "Bahasa tampilan gagal disimpan. Coba lagi."],
      ]) {
        db.exec("BEGIN IMMEDIATE")
        await selector.selectOption(next)
        await expect(alert).toHaveText(message)
        await expect(selector).toHaveValue(current)
        db.exec("ROLLBACK")
        await selector.selectOption(next)
        await expect(page.locator("html")).toHaveAttribute("lang", next)
        await expect(alert).toHaveCount(0)
      }
    } finally {
      db.close()
    }
  })
})

test("an invalid display preference falls back to English and switching preserves unrelated data", async ({}, testInfo) => {
  const profile = testInfo.outputPath("profile")
  await mkdir(profile, { recursive: true })
  const db = new DatabaseSync(resolve(profile, "algobatch.sqlite"))
  try {
    // Synthetic neighboring records stand in for the future workbook and dashboard integrations.
    db.exec(`
      CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO preferences VALUES
        ('displayLanguage', 'fr'),
        ('moduleLanguage', 'English'),
        ('question', 'What is 2 + 2?'),
        ('workbookHeader', 'Answer'),
        ('dashboardLocale', 'en-US');
    `)
    await withDesktop(profile, async page => {
      await page.getByRole("button", { name: "Settings" }).click()
      await expect(page.getByLabel("Display language")).toHaveValue("en")
      const locale = await page.evaluate(() => navigator.language)
      await page.getByLabel("Display language").selectOption("id")
      await expect(page.getByRole("heading", { name: "Pengaturan" })).toBeVisible()
      expect(await page.evaluate(() => navigator.language)).toBe(locale)
    })
    const rows = db.prepare("SELECT key, value FROM preferences").all()
    expect(Object.fromEntries(rows.map(row => [row.key, row.value]))).toEqual({
      displayLanguage: "id",
      moduleLanguage: "English",
      question: "What is 2 + 2?",
      workbookHeader: "Answer",
      dashboardLocale: "en-US",
    })
  } finally {
    db.close()
  }
})
