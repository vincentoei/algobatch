import type { Status } from "../src/recruiter.cjs"
import ExcelJS from "exceljs"
import { DatabaseSync } from "node:sqlite"
import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test"
import { chmod, mkdir, readdir, readFile, rmdir, stat, utimes, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"

const executable = {
  win32: "win-unpacked/Algobatch.exe",
  darwin: `mac${process.arch === "arm64" ? "-arm64" : ""}/Algobatch.app/Contents/MacOS/Algobatch`,
  linux: "linux-unpacked/algobatch",
}

const executablePath = process.env.ALGOBATCH_EXECUTABLE ?? resolve("release", executable[process.platform as keyof typeof executable])
const activationCode = "11111111-1111-4111-8111-111111111111"

async function activationFixture(desktop: ElectronApplication, revoked = false, code = activationCode) {
  await desktop.evaluate(({ safeStorage, app }, { code, revoked }) => {
    process.env.ALGOBATCH_SUPABASE_PROJECT = "synthetic"
    process.env.ALGOBATCH_PUBLISHABLE_KEY = "sb_publishable_fixture"
    const token = code.replaceAll("1", "2").repeat(2)
    let used = revoked
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(String(options?.body))
      if (body.org !== "Example Labs") throw Error()
      if (url === "https://synthetic.supabase.co/rest/v1/rpc/redeem_coordinated_device" &&
          Object.keys(body).sort().join() === "code,org") {
        if (used || body.code !== code) return Response.json(null)
        used = true
        return Response.json(token)
      }
      if (url === "https://synthetic.supabase.co/rest/v1/rpc/coordinated_device_allowed" &&
          Object.keys(body).sort().join() === "build,org,token" && body.build === app.getVersion()) {
        return Response.json(process.env.BLOCK_BUILD ? "incompatible" : !revoked && body.token === token)
      }
      if (url === "https://synthetic.supabase.co/rest/v1/rpc/coordinate" && body.token === token &&
          Object.keys(body).sort().join() === "action,actor,org,run,targets,token" &&
          /^[a-f0-9]{64}$/.test(body.actor) && body.targets.every((key: string) => /^(module|assessment):[a-f0-9]{64}$/.test(key))) {
        if (revoked) return Response.json("revoked")
        if (process.env.CONFLICT && body.action === "reserve") {
          const digest = async (value: string) => Buffer.from(await crypto.subtle.digest("SHA-256",
            new TextEncoder().encode(JSON.stringify(["Example Labs", value])))).toString("hex")
          if (body.actor !== await digest("ada@example.test") ||
              body.targets.join() !== "module:" + await digest("logic 12")) throw Error()
          return Response.json(process.env.CONFLICT)
        }
        if (process.env.FAIL_COORDINATION === body.action) throw Error()
        if (process.env.OUTAGE && body.action === "renew") {
          const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
          if (await recruiterPage.evaluate(() => sessionStorage.creates)) throw Error()
        }
        return Response.json("ok")
      }
      throw Error()
    }
    if (process.platform === "linux" && (!safeStorage.isEncryptionAvailable() ||
        ["unknown", "basic_text"].includes(safeStorage.getSelectedStorageBackend()))) {
      const original = { isEncryptionAvailable: safeStorage.isEncryptionAvailable,
        getSelectedStorageBackend: safeStorage.getSelectedStorageBackend,
        encryptString: safeStorage.encryptString, decryptString: safeStorage.decryptString }
      Object.assign(globalThis, { restoreStorage: () => Object.assign(safeStorage, original) })
      safeStorage.isEncryptionAvailable = () => true
      safeStorage.getSelectedStorageBackend = () => "gnome_libsecret"
      safeStorage.encryptString = text => Buffer.from(text).reverse()
      safeStorage.decryptString = bytes => bytes.reverse().toString()
    }
  }, { code, revoked })
}

async function activate(page: Page, code = activationCode) {
  await page.getByLabel("Organization").fill("Example Labs")
  await page.getByLabel("Activation code").fill(code)
  await page.getByRole("button", { name: "Activate device" }).click()
}

test("unavailable secure storage leaves the code usable and explains recovery in Bahasa Indonesia", async ({}, info) => {
  await withDesktop(info.outputPath("locked"), async (page, desktop) => {
    await activationFixture(desktop)
    await desktop.evaluate(({ safeStorage }) => { safeStorage.isEncryptionAvailable = () => false })
    await activate(page)
    await expect(page.getByText(/Unlock your operating system/)).toBeVisible()
    await page.getByRole("button", { name: "Settings" }).click()
    await page.getByLabel("Display language").selectOption("id")
    await page.getByRole("button", { name: "Kembali" }).click()
    await expect(page.getByText(/Buka kunci penyimpanan/)).toBeVisible()
    await desktop.evaluate(({ safeStorage }) => { safeStorage.isEncryptionAvailable = () => true })
    await page.getByRole("button", { name: "Coba lagi" }).click()
    await page.getByLabel("Organisasi").fill("Example Labs")
    await page.getByLabel("Kode aktivasi").fill(activationCode)
    await page.getByRole("button", { name: "Aktifkan perangkat" }).click()
    await expect(page.getByLabel("Email perekrut")).toBeVisible({ timeout: 20000 })
  })
})

test("device activation persists across restart and revocation requires a fresh code", async ({}, info) => {
  const profile = info.outputPath("device")
  await withDesktop(profile, async (page, desktop) => {
    await activationFixture(desktop)
    await activate(page)
    await expect(page.getByLabel("Recruiter email")).toBeVisible({ timeout: 20000 })
    expect(await page.evaluate(code => window.recruiter.activateDevice("Example Labs", code), activationCode))
      .toEqual({ state: "invalid" })
    expect((await readFile(join(profile, "device.bin"))).includes(activationCode.replaceAll("1", "2"))).toBe(false)
    await crashDesktop(desktop)
  })
  await withDesktop(profile, async (page, desktop) => {
    await activationFixture(desktop)
    await page.reload()
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
    expect(await page.evaluate(() => window.recruiter.connect({ account: "ada@example.test", organization: "Other" }))).toMatchObject({ state: "offline" })
    await desktop.evaluate(() => { globalThis.fetch = async () => new Response(null, { status: 503 }) })
    await page.getByLabel("Recruiter email").fill("ada@example.test")
    await page.getByRole("button", { name: "Connect to Algobash" }).click()
    await expect(page.getByText(/Could not check device access/)).toBeVisible()
    await page.getByRole("button", { name: "New Import" }).click()
    await chooseWorkbook(page, "Choose workbook", "docs/algobatch-sample.xlsx")
    await page.getByRole("button", { name: "Continue" }).click()
    await page.getByRole("button", { name: "Approve workbook" }).click()
    await page.getByRole("button", { name: "Review device access" }).press("Enter")
    await expect(page.getByRole("button", { name: "Retry" })).toBeFocused()
    await activationFixture(desktop)
    await page.getByRole("button", { name: "Retry" }).click()
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
    await activationFixture(desktop, true)
    await page.getByLabel("Recruiter email").fill("ada@example.test")
    await page.getByRole("button", { name: "Connect to Algobash" }).click()
    await expect(page.getByText(/revoked/)).toBeVisible()
    await activate(page)
    await expect(page.getByText(/invalid or already used/)).toBeVisible()
    await expect(page.getByLabel("Recruiter email")).toHaveCount(0)
    const fresh = activationCode.replaceAll("1", "3")
    await activationFixture(desktop, false, fresh)
    await activate(page, fresh)
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
  })
})


async function withDesktop(profile: string, check: (page: Page, desktop: ElectronApplication) => Promise<void>, ...args: string[]) {
  const desktop = await _electron.launch({
    chromiumSandbox: true,
    env: { ...process.env, ALGOBATCH_SUPABASE_PROJECT: "", ALGOBATCH_PUBLISHABLE_KEY: "" },
    executablePath,
    args: [`--user-data-dir=${profile}`, ...args],
  })
  let closed = false
  desktop.once("close", () => { closed = true })
  try {
    expect(await desktop.evaluate(({ app }) => app.isPackaged)).toBe(true)
    await check(await desktop.firstWindow(), desktop)
  } finally {
    if (!closed) await desktop.close()
  }
}

// Headless Linux runners may lack a keyring. Supply a reversible test double
// only for scenarios that need successful autosave across desktop restarts.
async function withRecoveryDesktop(profile: string, check: (page: Page, desktop: ElectronApplication) => Promise<void>) {
  await withDesktop(profile, async (page, desktop) => {
    await desktop.evaluate(({ safeStorage }) => {
      if (process.platform !== "linux" || (safeStorage.isEncryptionAvailable() &&
          !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()))) return
      safeStorage.isEncryptionAvailable = () => true
      safeStorage.getSelectedStorageBackend = () => "gnome_libsecret"
      safeStorage.encryptString = text => Buffer.from(text).reverse()
      safeStorage.decryptString = bytes => bytes.reverse().toString()
    })
    await check(page, desktop)
  })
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
    await expect(button("Pilih buku kerja")).toBeEnabled()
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
    await page.getByRole("button", { name: "New Import" }).click()
    await chooseWorkbook(page, "Choose workbook", resolve("docs/algobatch-sample.xlsx"))
    await expect(page.getByRole("heading", { name: "Multiple Choice (2)" })).toBeVisible()
    await page.getByRole("button", { name: "Back" }).click()
    await page.getByRole("button", { name: "Module Library", exact: true }).click()
    await expect(page.getByRole("button", { name: "Search modules" })).toBeDisabled()
    await expect(page.getByText("Connect to Algobash to search.")).toBeVisible()
    await page.getByRole("button", { name: "Back" }).click()
    await page.getByRole("button", { name: "Run History" }).click()
    await expect(page.getByText("No runs on this device yet.")).toBeVisible()
    await page.getByRole("button", { name: "Back" }).click()
    await expect(dashboard).toBeVisible()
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

test("New Import downloads the supplied files and previews the blank template offline", async ({}, testInfo) => {
  await withDesktop(testInfo.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "New Import" }).click()
    for (const [label, filename] of [
      ["Blank template", "algobatch-template.xlsx"],
      ["Worked example", "algobatch-sample.xlsx"],
    ]) {
      const path = testInfo.outputPath(filename)
      await desktop.evaluate(({ session }, path) => {
        session.defaultSession.once("will-download", (_, item) => item.setSavePath(path))
      }, path)
      await page.getByRole("link", { name: label }).click()
      const original = await readFile(resolve("docs", filename))
      await expect.poll(async () => (await readFile(path).catch(() => Buffer.alloc(0))).equals(original)).toBe(true)
    }
    await chooseWorkbook(page, "Choose workbook", testInfo.outputPath("algobatch-template.xlsx"))
    await expect(page.getByText("Modules only")).toBeVisible()
    await expect(page.getByText("No data. Add modules from row 4 before starting a run.")).toBeVisible()
    await expect(page.getByRole("button", { name: "Start run" })).toHaveCount(0)
  })
})

async function chooseWorkbook(page: Page, button: string, path: string) {
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: button }).click()
  await (await chooser).setFiles(path)
}

test("New Import preserves workbook content and translates validation feedback in both languages", async ({}, testInfo) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const valid = testInfo.outputPath("synthetic.xlsx")
  const invalid = testInfo.outputPath("invalid.xlsx")
  const prompt = "  Jika α ≤ 2…\n    return '✓'"
  const choice = book.getWorksheet("Multiple Choice")!
  choice.getCell("B4").value = prompt
  choice.getCell("D4").value = "return x"
  choice.getCell("E4").value = "    return x"
  book.getWorksheet("Modules")!.getRow(8).values = [" pJm-零 ", "Library", "Company"]
  const essay = book.getWorksheet("Essay")!
  essay.getCell("D4").value = "Hints"
  essay.getCell("E4").value = "Dampak\nJadwal"
  await book.xlsx.writeFile(valid)
  const headers = new Map(book.worksheets.map(sheet => [sheet.name, Object.values(sheet.getRow(3).values).map(String)]))
  book.getWorksheet("Modules")!.getCell("I3").value = "Wrong"
  const deadline = book.getWorksheet("Assessment")!.getCell("B4")
  deadline.value = 0.5
  deadline.numFmt = "hh:mm"
  const modules = book.getWorksheet("Modules")!
  modules.getCell("B5").value = modules.getCell("B4").value
  choice.getCell("B5").value = prompt
  choice.getCell("L4").value = "D"
  choice.getCell("O5").value = null
  essay.getCell("E4").value = "Dampak\n\nJadwal"
  await book.xlsx.writeFile(invalid)

  await withDesktop(testInfo.outputPath("profile"), async page => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    for (const [destination, choose, row, fix] of [
      ["New Import", "Choose workbook", "Row", "Restore the header"],
      ["Impor Baru", "Pilih buku kerja", "Baris", "Kembalikan judul kolom"],
    ]) {
      const english = row === "Row"
      if (destination === "Impor Baru") {
        await button("Back").click()
        await button("Settings").click()
        await page.getByLabel("Display language").selectOption("id")
        await button("Kembali").click()
      }
      await button(destination).click()
      await chooseWorkbook(page, choose, valid)
      for (const [name, count] of Object.entries({ Assessment: 1, Modules: 3, "Multiple Choice": 2, Essay: 1 })) {
        const fields = headers.get(name)!
        await expect(page.getByRole("heading", { name: `${name} (${count})` })).toBeVisible()
        const table = page.getByRole("table", { name, exact: true })
        await expect(table.getByRole("columnheader")).toHaveText([row, ...fields])
        const cell = (sourceRow: number, field: string) => table.getByRole("row")
          .filter({ has: page.getByRole("rowheader", { name: String(sourceRow), exact: true }) })
          .getByRole("cell").nth(fields.indexOf(field))
        if (name === "Modules") {
          await expect(cell(4, "Language")).toHaveText("English")
          await expect(cell(5, "Language")).toHaveText("Indonesian")
          expect(await cell(8, "Ref").textContent()).toBe(" pJm-零 ")
          await expect(table.getByRole("rowheader")).toHaveText(["4", "5", "8"])
        }
        if (name === "Multiple Choice") {
          expect(await cell(4, "B").textContent()).toBe("    return x")
          await expect(page.getByRole("status")).toContainText(english ? "difference in indentation" : "perbedaan indentasi")
          expect(await cell(4, "Question").textContent()).toBe(prompt)
          await expect(cell(4, "Answer")).toHaveText("B")
          for (const [field, score] of Object.entries({ "Score A": "10", "Score B": "3", "Score C": "0", "Score D": "" })) {
            await expect(cell(5, field)).toHaveText(score)
          }
        }
      }
      await expect(page.getByText(english ? "may use credits" : "dapat menggunakan kredit")).toBeVisible()
      await expect(page.getByText(english ? "same language" : "bahasa yang sama")).toBeVisible()
      await chooseWorkbook(page, choose, invalid)
      await expect(page.getByRole("alert")).toContainText("Modules · I3")
      await expect(page.getByRole("alert")).toContainText(fix + " “Language”")
      const alert = page.getByRole("alert")
      await expect(alert).toContainText(`Essay · ${row} 4 · AI Guidance`)
      await expect(alert).toContainText(english ? "one hint per line" : "satu petunjuk per baris")
      await expect(alert).toContainText(`Assessment · ${row} 4 · Deadline`)
      await expect(alert).toContainText(english ? "Enter a valid Excel date" : "Masukkan tanggal Excel yang valid")
      await expect(alert).toContainText(`Modules · ${row} 5 · Name`)
      await expect(alert).toContainText(english ? "Enter a different name" : "Gunakan nama yang berbeda")
      await expect(alert).toContainText(`Multiple Choice · ${row} 4 · Answer`)
      await expect(alert).toContainText(english ? "Enter one letter" : "Masukkan satu huruf")
      await expect(alert).toContainText(`Multiple Choice · ${row} 5 · Score C`)
      await expect(alert).toContainText(english ? "Enter a number of zero or more" : "Masukkan angka nol atau lebih")
      await expect(page.getByRole("status")).toContainText(english ? "Review this repeated question" : "Tinjau soal yang berulang")
      await expect(page.getByRole("table")).toHaveCount(4)
    }
  })
})

test("inline corrections survive language changes and Back, and only a new file can be saved", async ({}, info) => {
  const source = info.outputPath("source.xlsx")
  const copy = info.outputPath("corrected.xlsx")
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  const choice = book.getWorksheet("Multiple Choice")!
  choice.getCell("B4").value = "  α\n    return β"
  choice.getCell("L4").value = "Z"
  choice.getCell("O5").value = null
  await book.xlsx.writeFile(source)
  const original = await readFile(source)
  await withRecoveryDesktop(info.outputPath("profile"), async (page, desktop) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    const field = page.getByRole("textbox")
    await button("New Import").click()
    await chooseWorkbook(page, "Choose workbook", source)
    await expect(page.getByText("Select an issue or cell to edit its value.")).toBeVisible()
    await expect(button("Continue")).toBeDisabled()
    await expect(button("Export copy")).toBeDisabled()
    await page.getByRole("alert").getByText("Multiple Choice · Row 4 · Answer").click()
    await expect(field).toBeFocused()
    await field.fill("A")
    await button("Apply correction").click()
    await expect(button("Continue")).toBeDisabled()
    await expect(page.getByRole("alert")).toHaveText(/Multiple Choice · Row 5 · Score C.*Enter a number/)
    await button("Back").click()
    await button("Settings").click()
    await page.getByLabel("Display language").selectOption("id")
    await button("Kembali").click()
    await button("Impor Baru").click()
    await expect(page.getByText("Pilih masalah atau sel untuk mengedit nilainya.")).toBeVisible()
    await expect(page.getByRole("alert")).toHaveText(/Multiple Choice · Baris 5 · Score C.*Masukkan angka/)
    await expect(button("Multiple Choice · Baris 4 · Answer")).toHaveText("A")
    await page.getByRole("alert").getByText("Multiple Choice · Baris 5 · Score C").click()
    await field.fill("0")
    await button("Terapkan koreksi").click()
    await button("Lanjutkan").click()
    await button("Setujui buku kerja").click()
    await expect(button("Buku kerja disetujui")).toBeDisabled()
    await button("Kembali ke validasi").click()
    await button("Multiple Choice · Baris 4 · Answer").click()
    await expect(field).toHaveValue("A")
    await field.fill("B")
    await button("Terapkan koreksi").click()
    await button("Lanjutkan").click()
    await expect(button("Setujui buku kerja")).toBeEnabled()
    for (const path of [source, copy]) {
      await desktop.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      }, path)
      await button("Ekspor salinan").click()
      if (path === source) await expect(page.getByRole("alert")).toContainText("nama berkas baru")
      else await expect(page.getByText("Salinan tersimpan.")).toBeVisible()
    }
    await button("Kembali ke validasi").click()
    await chooseWorkbook(page, "Pilih buku kerja", copy)
    await expect(button("Lanjutkan")).toBeEnabled()
    await expect(button("Multiple Choice · Baris 4 · Answer")).toHaveText("B")
    await expect(button("Multiple Choice · Baris 5 · Score C")).toHaveText("0")
  })
  expect((await readFile(source)).equals(original)).toBe(true)
  const saved = new ExcelJS.Workbook()
  await saved.xlsx.readFile(copy)
  expect(saved.worksheets.map(sheet => sheet.name)).toEqual(book.worksheets.map(sheet => sheet.name))
  choice.getCell("L4").value = "B"
  choice.getCell("O5").value = "0"
  for (const sheet of book.worksheets) {
    const result = saved.getWorksheet(sheet.name)!
    expect(result.getRow(3).values).toEqual(sheet.getRow(3).values)
    sheet.eachRow((row, number) => {
      if (number >= 4) row.eachCell(cell => {
        expect(result.getCell(cell.address).value).toBe(cell.text)
      })
    })
  }
})

test("repairing a missing sheet preserves the exact source name including trailing spaces", async ({}, info) => {
  const source = info.outputPath("spaces.xlsx")
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.name = "Modules "
  await book.xlsx.writeFile(source)
  await withDesktop(info.outputPath("profile"), async page => {
    await page.getByRole("button", { name: "New Import" }).click()
    await chooseWorkbook(page, "Choose workbook", source)
    await page.getByRole("listitem").filter({ hasText: "Restore this sheet" }).getByRole("button").click()
    await page.getByRole("combobox").selectOption({ index: 1 })
    await page.getByRole("button", { name: "Apply correction" }).click()
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled()
    await expect(page.getByRole("table", { name: "Modules" }).getByRole("rowheader")).toHaveText(["4", "5"])
  })
})

test("role directory preserves casing, rejects duplicate edits and searches across restarts", async ({}, info) => {
  const profile = info.outputPath("profile")
  await withDesktop(profile, async page => {
    await page.getByRole("button", { name: "Presets" }).click()
    const save = async (name: string, abbreviation: string) => {
      await page.getByLabel("Role name").fill(name)
      await page.getByLabel("Abbreviation").fill(abbreviation)
      await page.getByRole("button", { name: "Save role" }).click()
    }
    await save("Business Analyst", "BA")
    await expect(page.getByText("BA · Business Analyst")).toBeVisible()
    await save("Project Manager", "PM")
    await page.getByRole("button", { name: "Edit PM" }).click()
    await save("Project Manager", " ba ")
    await expect(page.getByRole("alert")).toContainText("already in use")
    await save("Project Manager", "PjM")
    await expect(page.getByText("PjM · Project Manager")).toBeVisible()
  })
  await withDesktop(profile, async page => {
    await page.getByRole("button", { name: "Settings" }).click()
    await page.getByLabel("Display language").selectOption("id")
    await page.getByRole("button", { name: "Kembali" }).click()
    await page.getByRole("button", { name: "Prasetel" }).click()
    await page.getByLabel("Cari peran").fill("project")
    await expect(page.getByText("PjM · Project Manager")).toBeVisible()
    await expect(page.getByText("BA · Business Analyst")).toHaveCount(0)
  })
})

test("naming controls use directory casing, distinguish variants and suggest revisions in Bahasa Indonesia", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async page => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Presets").click()
    await page.getByLabel("Role name").fill("Project Manager")
    await page.getByLabel("Abbreviation").fill("PjM")
    await button("Save role").click()
    await expect(page.getByText("PjM · Project Manager")).toBeVisible()
    await button("Back").click()
    await button("New Import").click()
    await chooseWorkbook(page, "Choose workbook", resolve("docs/algobatch-sample.xlsx"))
    await button("Modules · Row 4 · Role").click()
    await page.getByLabel("Choose role").selectOption({ label: "PjM · Project Manager" })
    await button("Apply correction").click()
    const name = button("Modules · Row 4 · Name")
    await expect(name).toHaveText("BA - Paket A - Intermediate")
    await name.click()
    await button("Use generated name").click()
    await expect(button("Use next version")).toContainText("PjM - Paket A - Intermediate v2")
    await button("Use next version").click()
    await expect(page.getByRole("textbox")).toHaveValue("PjM - Paket A - Intermediate v2")
    await button("Use generated name").click()
    await button("Apply correction").click()
    await expect(name).toHaveText("PjM - Paket A - Intermediate")
    await expect(page.getByText("Generated · blank in Excel", { exact: true })).toBeVisible()
    await button("Modules · Row 4 · Paket").click()
    await page.getByRole("textbox").fill("C")
    await button("Apply correction").click()
    await expect(name).toHaveText("PjM - Paket C - Intermediate")
    await button("Back").click()
    await button("Settings").click()
    await page.getByLabel("Display language").selectOption("id")
    await button("Kembali").click()
    await button("Impor Baru").click()
    const renamed = button("Modules · Baris 4 · Name")
    await renamed.click()
    await button("Gunakan versi berikutnya").click()
    await button("Terapkan koreksi").click()
    await expect(renamed).toHaveText("PjM - Paket C - Intermediate v2")
    await expect(page.getByText("Versi otomatis", { exact: true })).toBeVisible()
    await expect(button("Modules · Baris 4 · Paket")).toHaveText("C")
    await button("Modules · Baris 4 · Paket").click()
    await page.getByRole("textbox").fill("D")
    await button("Terapkan koreksi").click()
    await expect(renamed).toHaveText("PjM - Paket D - Intermediate")
    await expect(page.getByText("Otomatis · kosong di Excel", { exact: true })).toBeVisible()
    await renamed.click()
    await expect(button("Gunakan versi berikutnya")).toContainText("PjM - Paket D - Intermediate v2")
    await expect(button("Modules · Baris 4 · Ref")).toHaveText("BA1")
  })
})

async function savePreset(page: Page) {
  await page.getByRole("button", { name: "Presets" }).click()
  await expect(page.getByLabel("Preset name")).toBeVisible()
  await page.getByLabel("Preset name").fill("Team  Screening")
  await page.getByLabel("Module language").selectOption("Indonesian")
  await page.getByLabel("Minutes").fill("12")
  await page.getByLabel("Category").fill("General")
  await page.getByLabel("Instructions").fill("Read first")
  await page.getByLabel("Randomize questions").selectOption("No")
  await page.getByLabel("Randomize options").selectOption("Yes")
  await expect(page.getByLabel("Beginner")).toHaveValue("Easy")
  await expect(page.getByLabel("Intermediate")).toHaveValue("Medium")
  await expect(page.getByLabel("Advanced")).toHaveValue("Complex")
  await page.getByLabel("Intermediate").selectOption("Complex")
  await page.getByRole("button", { name: "Save preset" }).click()
  await expect(page.getByLabel("Saved presets")).toHaveValue("Team  Screening")
}

test("reopens all preset settings after restart", async ({}, info) => {
  const profile = info.outputPath("profile")
  await withDesktop(profile, savePreset)
  await withDesktop(profile, async page => {
    await page.getByRole("button", { name: "Presets" }).click()
    await page.getByLabel("Saved presets").selectOption("Team  Screening")
    await expect(page.getByLabel("Module language")).toHaveValue("Indonesian")
    await expect(page.getByLabel("Minutes")).toHaveValue("12")
    await expect(page.getByLabel("Category")).toHaveValue("General")
    await expect(page.getByLabel("Instructions")).toHaveValue("Read first")
    await expect(page.getByLabel("Randomize questions")).toHaveValue("No")
    await expect(page.getByLabel("Randomize options")).toHaveValue("Yes")
    await expect(page.getByLabel("Intermediate")).toHaveValue("Complex")
  })
})

test("preset and effective Module languages survive both display switches and restarts", async ({}, info) => {
  const profile = info.outputPath("profile")
  const source = info.outputPath("source.xlsx")
  const copy = info.outputPath("reviewed.xlsx")
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  for (const address of ["I4", "I5", "J4", "H4", "H5"]) book.getWorksheet("Modules")!.getCell(address).value = null
  book.getWorksheet("Assessment")!.getCell("C4").value = "Yes"
  book.getWorksheet("Assessment")!.getCell("D4").value = "No"
  await book.xlsx.writeFile(source)

  for (const step of ["initial", "id", "en"]) {
    await withDesktop(profile, async (page, desktop) => {
      const id = step === "id"
      const button = (name: string) => page.getByRole("button", { name, exact: true })
      const back = button(id ? "Kembali" : "Back")
      const cell = (row: number) => page.getByRole("table", { name: "Modules" })
        .getByRole("button", { name: `Modules · ${id ? "Baris" : "Row"} ${row} · Language` })
      if (step === "initial") await savePreset(page)
      else {
        await button(id ? "Prasetel" : "Presets").click()
        await page.getByLabel(id ? "Prasetel tersimpan" : "Saved presets").selectOption("Team  Screening")
      }
      await expect(page.getByLabel(id ? "Bahasa modul" : "Module language")).toHaveValue("Indonesian")
      await back.click()
      await button(id ? "Impor Baru" : "New Import").click()
      await chooseWorkbook(page, id ? "Pilih buku kerja" : "Choose workbook", step === "initial" ? source : copy)
      if (step === "initial") {
        await expect(button("Apply preset")).toBeVisible()
        await page.getByLabel("Choose preset").selectOption("Team  Screening")
        await button("Apply preset").click()
        await expect(cell(5)).toHaveText("Indonesian")
        await cell(5).click()
        await page.getByRole("textbox").fill("English")
        await button("Apply correction").click()
        await button("Apply preset").click()
      }
      await button(id ? "Lanjutkan" : "Continue").click()
      await expect(cell(4)).toHaveText("Indonesian")
      await expect(cell(5)).toHaveText("English")
      await expect(page.getByText(id ? "Menit · 24" : "Minutes · 24", { exact: false })).toBeVisible()
      await expect(page.getByText(/Webcam · Yes.*Screen · No/)).toBeVisible()
      await expect(button(id ? "Setujui buku kerja" : "Approve workbook")).toBeEnabled()
      if (step === "initial") {
        await expect(button("Modules · Row 4 · Difficulty")).toHaveText("Complex")
        await desktop.evaluate(({ dialog }, filePath) => {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath })
        }, copy)
        await button("Export copy").click()
        await expect(page.getByText("Copy saved.")).toBeVisible()
      }
      if (step !== "en") {
        await back.click()
        await button(id ? "Pengaturan" : "Settings").click()
        await page.getByLabel(id ? "Bahasa tampilan" : "Display language").selectOption(id ? "en" : "id")
        await expect(page.locator("html")).toHaveAttribute("lang", id ? "en" : "id")
        await button(id ? "Back" : "Kembali").click()
        await button(id ? "New Import" : "Impor Baru").click()
        await expect(button(`Modules · ${id ? "Row" : "Baris"} 4 · Language`)).toHaveText("Indonesian")
        await expect(button(`Modules · ${id ? "Row" : "Baris"} 5 · Language`)).toHaveText("English")
      }
    })
  }
})

test("preset names preserve internal spaces when selecting and updating", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async page => {
    await savePreset(page)
    const saved = page.getByLabel("Saved presets")
    await saved.selectOption("")
    await page.getByLabel("Preset name").fill("Team  A")
    await page.getByLabel("Minutes").fill("15")
    await page.getByLabel("Category").fill("General")
    await page.getByRole("button", { name: "Save preset" }).click()
    await expect(saved).toHaveValue("Team  A")
    await page.getByLabel("Minutes").fill("20")
    await page.getByRole("button", { name: "Save preset" }).click()
    await expect(page.getByText("Preset saved.")).toBeVisible()
    await saved.selectOption("Team  Screening")
    await expect(page.getByLabel("Minutes")).toHaveValue("12")
    await saved.selectOption("Team  A")
    await expect(page.getByLabel("Minutes")).toHaveValue("20")
  })
})

test("resume confirmed changes from the original workbook without export or stale approval", async ({}, info) => {
  const profile = info.outputPath("profile")
  const source = info.outputPath("same-name.xlsx")
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-sample.xlsx", { ignoreNodes: ["dataValidations"] })
  for (const address of ["I4", "I5", "J4"]) book.getWorksheet("Modules")!.getCell(address).value = null
  await book.xlsx.writeFile(source)
  const original = await readFile(source)
  await withRecoveryDesktop(profile, async page => {
    await savePreset(page)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("Back")
    await click("New Import")
    await chooseWorkbook(page, "Choose workbook", source)
    await page.getByLabel("Choose preset").selectOption("Team  Screening")
    await click("Apply preset")
    await click("Modules · Row 5 · Language")
    await page.getByRole("textbox").fill("English")
    await click("Apply correction")
    await click("Continue")
    await page.getByRole("button", { name: "Approve workbook" }).press("Enter")
    await expect(page.getByRole("status").filter({ hasText: "Workbook approved on this device. No changes have started in Algobash." })).toBeInViewport()
    await expect(page.getByText(/Changes saved on this device/)).toBeVisible()
    await click("Back")
    await click("Settings")
    await page.getByLabel("Display language").selectOption("id")
    await expect(page.locator("html")).toHaveAttribute("lang", "id")
    await click("Kembali")
    await click("Impor Baru")
    await expect(page.getByRole("status").filter({ hasText: "Buku kerja disetujui di perangkat ini" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Buka aktivasi perangkat" })).toBeEnabled()
  })
  expect(await readFile(source)).toEqual(original)
  await writeFile(info.outputPath("original.xlsx"), original)
  await withRecoveryDesktop(profile, async page => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Impor Baru").click()
    await chooseWorkbook(page, "Pilih buku kerja", source)
    await button("Pulihkan perubahan").click()
    await expect(button("Modules · Baris 4 · Language")).toHaveText("Indonesian")
    await expect(button("Modules · Baris 5 · Language")).toHaveText("English")
    await button("Lanjutkan").click()
    await expect(button("Setujui buku kerja")).toBeEnabled()
    await button("Kembali ke validasi").click()
    await button("Modules · Baris 4 · Level").click()
    await page.getByRole("textbox").fill("Beginner")
    await button("Terapkan koreksi").click()
    await expect(button("Modules · Baris 4 · Difficulty")).toHaveText("Easy")
    await expect(page.getByText(/Perubahan tersimpan di perangkat ini/)).toBeVisible()
    await button("Kembali").click()
    await button("Pengaturan").click()
    await page.getByLabel("Bahasa tampilan").selectOption("en")
    await expect(page.locator("html")).toHaveAttribute("lang", "en")
  })
  await withRecoveryDesktop(profile, async page => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("New Import").click()
    book.getWorksheet("Modules")!.getCell("I4").value = "English"
    await book.xlsx.writeFile(source)
    await chooseWorkbook(page, "Choose workbook", source)
    await expect(page.getByRole("table", { name: "Modules" })).toBeVisible()
    await expect(button("Resume changes")).toHaveCount(0)
    await chooseWorkbook(page, "Choose workbook", resolve(info.outputDir, "original.xlsx"))
    await button("Resume changes").click()
    await expect(button("Modules · Row 4 · Difficulty")).toHaveText("Easy")
    await expect(button("Modules · Row 5 · Language")).toHaveText("English")
    await button("Delete recovery data").click()
    await button("Confirm deletion").click()
    await expect(page.getByText(/Recovery data deleted/)).toBeVisible()
    await expect(button("Delete recovery data")).toHaveCount(0)
    await chooseWorkbook(page, "Choose workbook", info.outputPath("original.xlsx"))
    await expect(page.getByRole("table", { name: "Modules" }).getByRole("button", { name: "Modules · Row 4 · Language" })).toHaveText("")
  })
})

test("failed autosave keeps edits visible and the next save recovers them until day seven", async ({}, info) => {
  const profile = info.outputPath("profile")
  const source = resolve("docs/algobatch-sample.xlsx")
  await withRecoveryDesktop(profile, async (page, desktop) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("New Import").click()
    await chooseWorkbook(page, "Choose workbook", source)
    await button("Modules · Row 4 · Instructions").click()
    await page.getByRole("textbox").fill("Recovery check")
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"))
    try {
      db.exec("BEGIN IMMEDIATE")
      await button("Apply correction").click()
      await expect(page.getByRole("alert")).toContainText("Export a copy before closing")
      await expect(button("Modules · Row 4 · Instructions")).toHaveText("Recovery check")
    } finally {
      db.close()
    }
    await button("Modules · Row 5 · Instructions").click()
    await page.getByRole("textbox").fill("Second edit")
    await button("Apply correction").click()
    await expect(page.getByText(/Changes saved on this device/)).toBeVisible()
    const advance = (days: number) => desktop.evaluate((_, days) => {
      const time = Date.now() + days * 86400000
      Date.now = () => time
    }, days)
    await advance(6)
    await chooseWorkbook(page, "Choose workbook", source)
    await button("Resume changes").click()
    await expect(button("Modules · Row 4 · Instructions")).toHaveText("Recovery check")
    await expect(button("Modules · Row 5 · Instructions")).toHaveText("Second edit")
    await advance(1)
    await chooseWorkbook(page, "Choose workbook", source)
    await expect(button("Modules · Row 4 · Instructions")).toHaveText("")
    await expect(button("Resume changes")).toHaveCount(0)
  })
})

const pickerFixture = `<script>
sessionStorage.opened = Number(sessionStorage.opened || 0) + 1
const problem = sessionStorage.problem
if (problem === "filter refresh") {
  const header = document.querySelector("header")
  header.setAttribute("role","banner")
  const account = header.querySelector("span")
  account.hidden = true
  header.insertAdjacentHTML("beforeend", '<button aria-label="Menu akun" aria-expanded="false">Menu</button>')
  const menu = header.querySelector("button")
  menu.onclick = () => {
    account.hidden = !account.hidden
    menu.setAttribute("aria-expanded", String(!account.hidden))
  }
}
const size = problem === "small" ? 1 : problem === "empty" ? 0 : 15
const flags = labels => labels.map(label=>'<label><input type=checkbox '+(label.startsWith("Kerjakan") ? "checked" : "")+'>'+label+'</label>').join("")
document.body.insertAdjacentHTML("beforeend",
  '<div id="panel"><div><div><input aria-label="Judul Ujian" value="Untitled Test"></div><button>Sekarang</button><button>Tdk. ada deadline</button></div>' +
  '<button type=button onclick="list.hidden=false; config.hidden=true">1 Modul</button><div id="list"><div id="rows"></div></div>' +
  '<button type=button onclick="list.hidden=true; config.hidden=false">2 Konfigurasi</button><div hidden id="config"><div>' +
  flags(["Snapshot webcam","Snapshot layar","Layar penuh","Tautan unik untuk setiap peserta","Kerjakan modul secara berurutan",
     "AI SummarizationNEW","Hanya Desktop/PC","Izinkan peserta melihat nilainya"]) +
  '</div></div><div><button onclick="sessionStorage.published=1;location.href=&quot;/invitations&quot;">Simpan</button></div></div>' +
  '<div><button id="source"><span>Semua Grup</span></button><div hidden id="groups"><button>Semua Grup</button><button id="company">Perusahaan</button><button>Algobash</button></div></div>' +
  '<input placeholder="Cari"><section id="cards"></section>')
const picked = []
const pickerName = id => id === "fresh" ? "Logic 12" : "Pair"
const search = document.querySelector("[placeholder=Cari]")
const url = new URL(location.href)
function render() {
  const order = problem === "wrong order" && picked.length === 2 ? [...picked].reverse() : picked
  rows.innerHTML = order.map(id=>'<div><button type=button><p>'+pickerName(id)+'</p></button><p>15m</p><p>'+(id==="mc"?2:1)+' Soal</p>' +
    '<button aria-label="Pengaturan" onclick="this.nextElementSibling.hidden=!this.nextElementSibling.hidden"></button>' +
    '<div hidden>'+(id!=="essay"?flags(["Acak urutan pertanyaan","Acak urutan pilihan","Izinkan jawaban kosong"]):"")+'</div></div>').join("") +
    Array.from({length:size},(_,i)=>'<div '+(i<picked.length?"hidden":"")+'><div>#'+(i+1)+' Slot modul</div></div>').join("")
  if(problem==="proctoring" && picked.length===2) config.querySelector("input").checked=true
}
render()
source.onclick=()=>{
  // First render closes the dropdown before a source is selected.
  if (problem==="filter refresh" && !sessionStorage.refreshed) { sessionStorage.refreshed="1"; return }
  groups.hidden=false
}
company.onclick=()=>{
  groups.hidden=true
  source.querySelector("span").innerText="Perusahaan"
  setTimeout(()=>{
    url.searchParams.set("group","company")
    history.replaceState({}, "",url)
  },100)
}
search.oninput=()=>{
  if(!url.searchParams.has("group")) {sessionStorage.stale="1"; return}
  url.searchParams.set("search",search.value)
  history.replaceState({}, "", url)
  cards.innerHTML=""
  for(const id of sessionStorage.combined ? ["essay","fresh"] : ["essay","mc"]) {
    const row=document.createElement("div")
    row.innerHTML='<div><a href="'+location.search+'&show='+id+'"><p title="'+pickerName(id)+'">'+pickerName(id)+'</p></a></div><div><button aria-label="Gunakan modul"></button></div>'
    cards.append(row)
    row.querySelector("button").onclick=()=>{
      picked.push(id)
      sessionStorage.added=picked.join(",")
      url.searchParams.append("mod",problem==="identity"?"wrong":id)
      history.replaceState({}, "",url)
      render()
    }
  }
}
</script>`

async function dashboardFixture(desktop: ElectronApplication) {
  await desktop.evaluate(({ app }, { library, editor, picker }) => {
    const load = process.getBuiltinModule("module").createRequire(app.getAppPath() + "/package.json")
    const { chromium } = load("playwright-core") as typeof import("playwright-core")
    const launch = chromium.launch.bind(chromium)
    chromium.launch = async options => {
      if (!options?.executablePath?.startsWith(process.resourcesPath)) throw Error("Expected bundled Chromium")
      const browser = await launch({ ...options, args: ["--host-resolver-rules=MAP * ~NOTFOUND"] })
      browser.on("context", context => {
        const writes: string[] = []
        Object.assign(globalThis, { writes })
        context.on("request", request => {
          if (request.method() !== "GET" || (!["/", "/modules"].includes(new URL(request.url()).pathname) &&
              request.url() !== "https://team2.algobash.com/assessments")) writes.push(request.url())
        })
        void context.route("**/*", route => {
          const url = new URL(route.request().url())
          if (url.pathname === "/throttle") return route.fulfill({ status: 429, headers: { "retry-after": "2" } })
          if (url.pathname === "/session") return route.fulfill({
            status: 401, headers: { "access-control-allow-origin": "*" },
          })
          if (url.pathname === "/login") return route.fulfill({ status: 302, headers: { location: "/participants" } })
          return route.fulfill({
            contentType: "text/html",
            body: `<html lang="en"><meta charset="utf-8"><body>
              <input type="password"><button onclick="document.body.innerHTML = '<input autocomplete=one-time-code><button onclick=dashboard()>Verify</button>'">Log in</button>
              <script>
              function dashboard() {
                document.body.innerHTML = '<header><span aria-label="Account">ada@example.test</span><span aria-label="Organization">Example Labs</span></header>' +
                  '<nav><a href="/modules">Modul</a><a href="/assessments">Assessments</a></nav>' +
                  '<button onclick="english()">English</button><button onclick="indonesian()">ID</button>' +
                  '<button onclick="location.reload()">Expire</button>'
              }
              function english() {
                document.querySelector("nav a").innerText = "Modules"
                document.querySelector("nav a:last-child").innerText = "Assessments"
              }
              function indonesian() {
                document.querySelector("nav a").innerText = "Modul"
                document.querySelector("nav a:last-child").innerText = "Asesmen"
              }
              if (document.cookie.includes("sid=synthetic-session")) dashboard()
              if (location.pathname === "/modules") {
                sessionStorage.librarySession = "active"
                dashboard()
                if (sessionStorage.language === "id") indonesian()
                if (sessionStorage.language === "en") english()
                document.querySelector("[aria-label=Organization]").remove()
              } else if (sessionStorage.librarySession) {
                dashboard()
                if (sessionStorage.mode === "picker") document.body.insertAdjacentHTML("beforeend",
                  '<a href="/modules?ca=create"><span>Asesmen Baru</span></a>')
                if (sessionStorage.mode === "preview") document.body.insertAdjacentHTML("beforeend",
                  '<input type="number" aria-label="' + (sessionStorage.capacityLabel || "Modules") + '" max="' + (sessionStorage.capacity || 3) + '">' +
                  '<button>Pilihan Ganda</button><input type="number" aria-label="Minutes" max="25">' +
                  '<input type="number" aria-label="Questions" max="' + (sessionStorage.batch ? 32 : 10) + '"><input type="number" aria-label="Options" max="3">' +
                  Object.entries({Language:"English", Difficulty:"Easy", Category:"Logic", Positions:"BA",
                    "Randomize Questions":"No", "Randomize Options":"Yes", Scoring:"Single"})
                    .map(([key,value]) => {
                      if (sessionStorage.assessmentToggles && key === "Randomize Questions") {
                        return '<input type="checkbox" aria-label="Randomize Questions">'
                      }
                      if (sessionStorage.assessmentToggles && key === "Randomize Options") {
                        return '<select aria-label="Randomize Options"><option>Ya</option></select>'
                      }
                      return '<select aria-label="'+key+'"><option>'+value+'</option></select>'
                    }).join("") +
                  '<button>Asesmen Baru</button><button>Gunakan modul</button>' +
                  '<select aria-label="Webcam"><option>Yes</option><option>No</option></select><select aria-label="Screen"><option>No</option></select>' +
                  '<select aria-label="Start"><option>Immediate</option></select><input type="date" aria-label="Deadline" value="2028-04-15">' +
                  '<input aria-label="Deadline timezone" readonly value="Asia/Jakarta"><input aria-label="Deadline cutoff" type="time" value="17:30">' +
                  '<input type="checkbox" aria-label="Sequential completion" ' + (sessionStorage.sequence || "") + '>')
                if (location.pathname === "/" && sessionStorage.fault === "orphan" && sessionStorage.creates) {
                  const heading = document.querySelector("[aria-label=Organization]")
                  heading.hidden = true
                  setTimeout(() => { heading.hidden = false }, 1800)
                }
                if (sessionStorage.mode === "switch") document.querySelector("[aria-label=Organization]").textContent = "Other"
              }
              if (sessionStorage.mode === "picker" && sessionStorage.librarySession && location.pathname === "/") {
                const header = document.querySelector("header")
                header.setAttribute("role","banner")
                const email = header.querySelector("span")
                email.hidden = true
                header.insertAdjacentHTML("beforeend", '<button aria-label="Menu akun" aria-expanded="false">Menu</button>')
                const menu = header.querySelector("button")
                const open = document.querySelector('a[href="/modules?ca=create"]')
                const overlay = document.createElement("div")
                open.insertAdjacentElement("afterend",overlay)
                overlay.style.cssText="position:fixed;inset:0;z-index:2"
                menu.style.cssText="position:relative;z-index:3"
                overlay.hidden=true
                menu.onclick = () => {
                  email.hidden = overlay.hidden = !email.hidden
                  menu.setAttribute("aria-expanded",String(!email.hidden))
                }
              }
              </script>${url.pathname === "/modules" ? (url.searchParams.has("ca") ? picker : library) : editor}</body></html>`,
          })
        })
        context.once("page", page => Object.assign(globalThis, { recruiterPage: page }))
      })
      return browser
    }
  }, { library: libraryFixture, editor: editorFixture, picker: pickerFixture })
}

async function recruiterClick(desktop: ElectronApplication, text: string) {
  await desktop.evaluate(async (_, name) => {
    const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
    await recruiterPage.getByText(name, { exact: true }).click({ timeout: 3000 })
  }, text)
}

async function connectFixture(page: Page, desktop: ElectronApplication, restored = false) {
  await dashboardFixture(desktop)
  await activationFixture(desktop)
  const code = page.getByLabel("Activation code")
  const retry = page.getByRole("button", { name: "Retry", exact: true })
  const email = page.getByLabel("Recruiter email")
  await expect(code.or(retry).or(email)).toBeVisible()
  if (await retry.isVisible()) await retry.click()
  else if (await code.isVisible()) {
    // A fresh Windows profile must persist its secure storage key before redemption.
    if (process.platform === "win32") test.setTimeout(test.info().timeout + 15000)
    await activate(page)
  }
  await email.fill("ada@example.test")
  await desktop.evaluate(() => (globalThis as { restoreStorage?: () => void }).restoreStorage?.())
  await page.getByRole("button", { name: "Connect to Algobash" }).click()
  // The first connection also launches bundled Chromium from the installed app.
  if (!restored) await expect(page.getByText(/Sign in directly/)).toBeVisible({
    timeout: process.platform === "linux" ? 5000 : 15000,
  })
}

async function changeDashboard(desktop: ElectronApplication, script: string) {
  await desktop.evaluate(async (_, script) => {
    const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
    await recruiterPage.evaluate(script)
  }, script)
}

for (const { language, localize, modules, menu, guidance, verified } of [
  { language: "en", localize: "english()", modules: "Modules", menu: "Account menu", guidance: /Dashboard.*account menu/, verified: "Verified" },
  { language: "id", localize: "indonesian()", modules: "Modul", menu: "Menu akun", guidance: /Dasbor.*menu akun/, verified: "Terverifikasi" },
]) {
  test("idle Modules browsing and Dashboard recovery " + language, async ({}, info) => {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await connectPreview(page, desktop)
      if (language === "id") {
        await page.getByRole("button", { name: "Settings" }).click()
        await page.getByLabel("Display language").selectOption("id")
        await page.getByRole("button", { name: "Kembali" }).click()
      }
      const status = page.getByRole("status")
      await changeDashboard(desktop, `sessionStorage.language = "${language}"; ${localize}`)
      await recruiterClick(desktop, modules)
      await expect(status).toHaveText(guidance)
      expect(await page.evaluate(() => window.recruiter.workspace())).toBeNull()
      await expectNoDashboardWrites(desktop)
      await changeDashboard(desktop, `
        history.pushState({}, "", "/")
        dashboard()
        ${localize}
        const account = document.querySelector("header span")
        account.hidden = true
        const menu = document.createElement("button")
        menu.textContent = "${menu}"
        menu.onclick = () => { account.hidden = false }
        account.after(menu)
      `)
      expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe("unconfirmedIdentity")
      await expect(status).toHaveText(guidance)
      await recruiterClick(desktop, menu)
      await expect(status).toContainText(verified)
      await expectNoDashboardWrites(desktop)
    })
  })
}

test("Modules distinguishes fresh identity, mismatch, restricted pages and expiry", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    async function check(script: string, state: Status["state"]) {
      await changeDashboard(desktop, script)
      expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe(state)
      if (state !== "verified") expect(await page.evaluate(() => window.recruiter.workspace())).toBeNull()
      await expectNoDashboardWrites(desktop)
    }
    await check('history.pushState({}, "", "/modules")', "verified")
    await check('document.querySelector("header span:last-child").remove(); document.querySelector("header span").textContent = "other@example.test"', "mismatch")
    await check('dashboard(); document.querySelector("header span:last-child").textContent = "Example labs"', "mismatch")
    await check('dashboard(); history.pushState({}, "", "/modules?invite=1")', "restricted")
    await check('history.pushState({}, "", "/modules"); document.body.insertAdjacentHTML("beforeend", "<div role=alert>Sesi berakhir</div>")', "paused")
    await check("dashboard()", "paused")
  })
})

test("recruiter completes login and 2FA in bundled Chromium before mixed controls verify", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await expect(page.getByText(/verification code/)).toBeVisible()
    await recruiterClick(desktop, "Verify")
    await expect(page.getByText(/Verified.*Example Labs.*ada@example.test.*Bahasa Indonesia.*English/)).toBeVisible()
    // An unexpected directory makes removal fail even when tests run as root.
    const file = info.outputPath("profile", "recruiter.bin")
    await mkdir(file)
    await page.getByRole("button", { name: "Sign out" }).click()
    await expect(page.getByRole("status")).toContainText("Could not sign out")
    await rmdir(file)
    await page.getByRole("button", { name: "Sign out" }).click()
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
  })
})

test("recruiter dashboard checks the account menu, organization branding and navigation independently of summary cards", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await changeDashboard(desktop, `document.body.innerHTML = '
      <div role="banner">
        <div role="navigation"><a href="/modules">Modul</a><a href="/assessments">Asesmen</a></div>
        <button aria-label="Menu akun" aria-expanded="false" onclick="this.setAttribute(&quot;aria-expanded&quot;, &quot;true&quot;); this.nextElementSibling.hidden=false">Profile</button>
        <a href="/profile" hidden><p>Synthetic recruiter</p><p>ada@example.test</p></a>
      </div>
      <div><img alt="Logo"><div><div><h1>Example Labs</h1></div></div></div>
      <a href="/modules">Summary</a><a href="/assessments">Summary</a>
    '`.replaceAll("\n", ""))
    const status = page.getByRole("status")
    await expect(status).toHaveText("Verified · Example Labs · ada@example.test · Bahasa Indonesia")
    await changeDashboard(desktop, 'document.querySelector("h1").replaceWith("Example Labs")')
    await expect(status).toHaveText(/Dashboard.*account menu/)
    await changeDashboard(desktop, 'document.querySelector("img + div div").innerHTML = "<h1>Example Labs</h1>"')
    await expect(status).toContainText("Verified")
    await changeDashboard(desktop, 'document.querySelector("h1").innerText = "Other"')
    await expect(status).toContainText("Stopped")
    await changeDashboard(desktop, 'document.querySelector("h1").innerText = "Example Labs"')
    await expect(status).toContainText("Verified")
    await changeDashboard(desktop, 'document.querySelector("[role=banner] a p:last-child").innerText = "other@example.test"')
    await expect(status).toContainText("Stopped")
    await page.getByRole("button", { name: "Sign out" }).click()
  })
})

test("native session storage restores cookies across restart and clears them on sign-out", async ({}, info) => {
  test.setTimeout(90000)
  const profile = info.outputPath("profile")
  const file = info.outputPath("profile", "recruiter.bin")
  let secured = false
  await withDesktop(profile, async (page, desktop) => {
    secured = await desktop.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()
      && (process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())))
    if (process.platform !== "linux") expect(secured).toBe(true)
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await changeDashboard(desktop, 'document.cookie = "sid=synthetic-session; Secure; Path=/"')
    await recruiterClick(desktop, "Verify")
    await expect(page.getByRole("status")).toContainText("Verified")
    if (secured) {
      const encrypted = await readFile(file)
      expect(encrypted.length).toBeGreaterThan(0)
      expect(encrypted.includes("synthetic-session")).toBe(false)
    } else {
      await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" })
    }
  })
  await withDesktop(profile, async (page, desktop) => {
    await connectFixture(page, desktop, secured)
    if (secured) {
      await expect(page.getByRole("status")).toContainText("Verified")
      await changeDashboard(desktop, 'fetch("/session")')
      await expect(page.getByRole("status")).toContainText("Session expired")
      await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" })
      await changeDashboard(desktop, 'document.cookie = "sid=; Secure; Path=/; Max-Age=0"')
      await recruiterClick(desktop, "Expire")
      await recruiterClick(desktop, "Log in")
      await expect(page.getByRole("status")).toContainText("verification code")
      await changeDashboard(desktop, 'document.cookie = "sid=synthetic-renewed; Secure; Path=/"')
      await recruiterClick(desktop, "Verify")
      await expect(page.getByRole("status")).toContainText("Verified")
      expect((await readFile(file)).length).toBeGreaterThan(0)
    }
    await page.getByRole("button", { name: "Sign out" }).click()
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" })
  })
})

test("session expiry overrides a stale dashboard until personal login and identity verification", async ({}, info) => {
  test.setTimeout(60000)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    const status = page.getByRole("status")
    for (const signal of [
      'fetch("/session")',
      'document.body.insertAdjacentHTML("beforeend", "<main><h2>Session expired</h2><a href=/login>Sign in again</a></main>")',
      'document.body.insertAdjacentHTML("beforeend", "<div role=alert>Sesi Anda telah berakhir. Silakan masuk kembali.</div>")',
    ]) {
      await recruiterClick(desktop, "Log in")
      await recruiterClick(desktop, "Verify")
      await expect(status).toContainText("Verified")
      await changeDashboard(desktop, 'fetch("https://unrelated.example.test/session")')
      await changeDashboard(desktop, 'document.body.insertAdjacentHTML("beforeend", "<h2 hidden>Session expired</h2>")')
      expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe("verified")
      await changeDashboard(desktop, signal)
      await expect(status).toContainText("Session expired")
      await changeDashboard(desktop, "dashboard()")
      expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe("paused")
      await recruiterClick(desktop, "Expire")
      await desktop.evaluate(async () => {
        const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
        await recruiterPage.locator("input[type=password]").waitFor()
      })
      expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe("paused")
    }
    await page.getByRole("button", { name: "Sign out" }).click()
  })
})

test("changing desktop language preserves dashboard controls through expiry and reauthentication", async ({}, info) => {
  const profile = info.outputPath("profile")
  await withDesktop(profile, async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    await recruiterClick(desktop, "English")
    const status = page.getByRole("status")
    await expect(status).toHaveText("Verified · Example Labs · ada@example.test · English")
    await page.getByRole("button", { name: "Settings" }).click()
    await page.getByLabel("Display language").selectOption("id")
    await page.getByRole("button", { name: "Kembali" }).click()
    await expect(status).toHaveText("Terverifikasi · Example Labs · ada@example.test · English")
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.getByText("Assessments", { exact: true }).waitFor({ timeout: 2000 })
    })
    await recruiterClick(desktop, "ID")
    await expect(status).toHaveText("Terverifikasi · Example Labs · ada@example.test · Bahasa Indonesia")
    await changeDashboard(desktop, 'history.replaceState({}, "", "/login")')
    await expect(status).toContainText("Sesi berakhir")
    await changeDashboard(desktop, 'history.replaceState({}, "", "/")')
    expect(await page.evaluate(async () => (await window.recruiter.check()).state)).toBe("paused")
    await recruiterClick(desktop, "Expire")
    await expect(status).toContainText("Sesi berakhir")
    await recruiterClick(desktop, "Log in")
    await expect(status).toContainText("kode verifikasi")
    await changeDashboard(desktop, `document.querySelector("button").onclick = () => {
      dashboard()
      document.querySelector("header span:last-child").innerText = "Other"
    }`)
    await recruiterClick(desktop, "Verify")
    await expect(status).toContainText("Dihentikan")
    await changeDashboard(desktop, "dashboard()")
    await recruiterClick(desktop, "English")
    await expect(status).toHaveText("Terverifikasi · Example Labs · ada@example.test · English")
    await page.getByRole("button", { name: "Keluar" }).click()
  })
  await withDesktop(profile, async (page, desktop) => {
    await activationFixture(desktop)
    await page.reload()
    await expect(page.getByLabel("Email perekrut")).toBeVisible()
  })
})

test("wrong identity, unsupported controls, tutorials and excluded workflows stop verification", async ({}, info) => {
  test.setTimeout(60000)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    const status = page.getByRole("status")
    for (const change of [
      'document.querySelector("header span:last-child").textContent = "Other"',
      'document.querySelector("header span").textContent = "other@example.test"',
      'document.querySelector("nav a").textContent = "Módulos"',
      'document.querySelector("nav").hidden = true',
      'document.querySelector("nav").insertAdjacentHTML("beforeend", "<a href=/modules>Modules</a>")',
      'document.body.insertAdjacentHTML("beforeend", "<dialog open>Tutorial</dialog>")',
      'history.replaceState({}, "", "/participants")',
      'history.replaceState({}, "", "/invitations")',
    ]) {
      await expect(status).toContainText("Verified")
      await changeDashboard(desktop, change)
      await expect(status).toContainText("Stopped")
      await changeDashboard(desktop, 'history.replaceState({}, "", "/"); dashboard()')
    }
    await expect(status).toContainText("Verified")
    await changeDashboard(desktop, 'document.cookie = "sid=synthetic-session; Secure; Path=/"')
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.goto("https://candidate.example.test/").catch(() => {})
    })
    await expect(status).toContainText("restricted")
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.goto("https://team2.algobash.com/")
    })
    await expect(status).toContainText("Verified")
    await page.getByRole("button", { name: "Sign out" }).click()
  })
})

test("Chromium rejects a recruiter redirect before requesting the participant destination", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    const failure = await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.goto("https://team2.algobash.com/login").then(() => "", error => String(error))
    })
    expect(failure).toContain("ERR_BLOCKED_BY_CLIENT")
    await expect(page.getByRole("status")).toContainText("Stopped")
    await page.getByRole("button", { name: "Sign out" }).click()
  })
})

const libraryFixture = `
<main>
  <input placeholder="Cari" value="stale">
  <input placeholder="Semua Jenis"><input placeholder="Filter Kategori"><input placeholder="Filter Pekerjaan">
  <button id="group">Semua Grup</button><button>Semua Level</button>
  <section aria-label="Modul"></section>
  <nav aria-label="Pagination"></nav>
</main>
<script>
if (sessionStorage.mode === "tutorial") document.querySelector("main").setAttribute("data-onboarding", "")
if (sessionStorage.mode === "menu") {
  const account = document.querySelector("header span")
  account.hidden = true
  account.parentElement.setAttribute("role", "banner")
  account.insertAdjacentHTML("afterend", '<button aria-label="Account menu" aria-expanded="false">Menu</button>')
  account.nextSibling.onclick = () => { account.hidden = false }
  document.querySelector("main").onclick = () => { account.hidden = true }
}
const params = new URLSearchParams(location.search)
const n = Number(params.get("pageIndex"))
const company = params.get("group") === "company"
if (company && n === 1) sessionStorage.visit = Number(sessionStorage.visit || 0) + 1
if (sessionStorage.creates && sessionStorage.batch === "library throttle") {
  fetch("/throttle").then(() => { sessionStorage.limited = Date.now() })
}
const visit = Number(sessionStorage.visit)
const query = params.get("search")
const results = document.querySelector("section")
if (query !== null) document.querySelector("input").value = query
if (sessionStorage.mode === "stale") document.querySelector("input").value = "previous"
document.querySelector("#group").textContent = company ? "Perusahaan" : "Algobash"
const loading = sessionStorage.mode === "loading" && n === 1
if (loading) {
  results.setAttribute("aria-busy", "true")
  results.innerHTML = "<p>No modules found</p>"
}
setTimeout(() => {
  results.setAttribute("aria-busy", "false")
  if (company && n === 1 && sessionStorage.creates && sessionStorage.batch === "rename") {
    results.innerHTML = '<div><div><div title="Multiple Choice"></div><a href="'+location.search+'&show=new-1"><p title="Batch 2">Batch 2</p></a></div></div>'
    return
  }
  if (sessionStorage.combined && company && (query === "Pair" || query === "Logic 12" && sessionStorage.weighted)) {
    const id = query === "Pair" ? "essay" : "fresh"
    const type = id === "essay" ? "Esai dan Papan Tulis" : "Pilihan Ganda"
    results.innerHTML = '<div><div><div title="'+type+'"></div><a href="'+location.search+'&show='+id+'"><p title="'+query+'">'+query+'</p></a></div><p>15m</p></div>'
    results.querySelector("a").onclick = event => {
      event.preventDefault()
      history.pushState({}, "", event.currentTarget.href)
      results.insertAdjacentHTML("afterend", '<div role="dialog"><h1>'+query+'</h1><a href="/modules/view/weighted?moduleId='+id+'">Preview</a>' +
        '<table><tr><td>DURASI</td><td>15m</td></tr><tr><td># SOAL</td><td>1 Soal</td></tr></table></div>')
    }
    return
  }
  if (sessionStorage.mode === "reference" && company) {
    if (sessionStorage.combined && !query) {
      results.innerHTML = '<div><div><div title="Esai dan Papan Tulis"></div><a href="'+location.search+'&show=essay"><p title="Pair">Pair</p></a></div><p>15m</p></div>'
    }
    if (sessionStorage.menuAlert && query === "Logic 12") {
      results.addEventListener("click", event => {
        if (event.target.textContent === "Module Baru") {
          if (sessionStorage.menuAlert === "navigate") history.pushState({}, "", "/modules")
          else document.body.insertAdjacentHTML("beforeend", '<p role=alertdialog>Dashboard changed</p>')
          sessionStorage.alertShown = "yes"
        }
      })
    }
    if (sessionStorage.weighted && !sessionStorage.hideListing && (query === "Logic 12" || query === "")) {
      results.innerHTML += '<div><div><div title="Pilihan Ganda"></div><a href="'+location.search+'&show='+(sessionStorage.staleCard ? "other" : "fresh")+'"><p title="Logic 12">Logic 12</p></a></div></div>'
      if (query) return
    }
    results.innerHTML += '<div><div><div title="Pilihan Ganda"></div><a href="'+location.search+'&show=m1"><p title="Synthetic">Synthetic</p></a></div></div>' +
      '<button onclick="this.nextSibling.hidden=!this.nextSibling.hidden">Module Baru</button><a hidden href="/modules/edit/weighted">Pilihan Ganda</a>' +
      (params.get("show") ? '<a href="/modules/edit/weighted?moduleId='+(sessionStorage.wrongLink ? "m2" : "m1")+'">Edit</a>' : '')
    return
  }
  if (sessionStorage.mode === "picker") {
    if (!company) { results.innerHTML = "<p>No modules found</p>"; return }
    results.innerHTML = ["essay","mc"].map(id =>
      '<div><div><div title="'+(id==="mc"?"Pilihan Ganda":"Esai dan Papan Tulis")+'"></div>' +
      '<a href="'+location.search+'&show='+id+'"><p title="Pair">Pair</p></a></div><p>Dimiliki</p><p>15m</p></div>').join("")
    for (const link of results.querySelectorAll("a")) link.onclick = event => {
      event.preventDefault()
      history.pushState({}, "", link.href)
      const id = new URL(link.href).searchParams.get("show")
      const target = sessionStorage.problem === "wrong detail" ? "other" : id
      results.insertAdjacentHTML("afterend", '<div role="dialog"><h1>Pair</h1><a href="/modules/view/weighted?moduleId='+target+'">Pratinjau modul</a>' +
        '<table><tr><td>DURASI</td><td>15m</td></tr><tr><td># SOAL</td><td id="count"></td></tr></table></div>')
      setTimeout(()=>document.querySelector("#count").innerText = (id==="mc"?2:1)+" Soal",80)
    }
    return
  }
  if (query === null || !'Untitled Module'.includes(query)) {
    results.innerHTML = '<p>Maaf, kami tidak dapat menemukan modul Anda!</p>'
    return
  }
  results.innerHTML = '<div data-demo><a href="?show=fake"><p title="Demo">Demo</p></a></div>' +
    Array.from({length: 2}, (_, i) => {
      const overlap = company && n === 2 && (sessionStorage.mode === "repeat" ||
        i === 0 && ["overlap", "renamed"].includes(sessionStorage.mode))
      const id = 'm'+(4*((overlap ? 1 : n)-1)+i*2+(company?1:2))
      const route = visit === 4 ? '/modules/edit/sql?questionId=q1&moduleId=' : '/modules/view/sql?moduleId='
      const name = overlap && sessionStorage.mode === "renamed" ? "Changed" :
        sessionStorage.persisted && id === "m1" ? "Logic 12" :
        sessionStorage.mode === "menu" ? "Algobash" : "Untitled Module"
      if (sessionStorage.mode === "preview" && id === "m1") {
        const headers = ["Question","Scoring",..."ABCDEFGH","Answer",...[..."ABCDEFGH"].map(key => "Score "+key)]
        const values = ["Test?","Single","Yes","No","","","","","","","A"]
        return '<div><div><div title="Multiple Choice"></div><a href="'+location.search+'&show=m1"><p title="'+name+'">'+name+'</p></a></div>'+
          '<p>1 question · 20 min</p><table aria-label="Questions"><thead><tr>'+headers.map(h => '<th>'+h+'</th>').join("")+
          '</tr></thead><tbody><tr>'+headers.map((_,i) => '<td>'+(values[i] || "")+'</td>').join("")+'</tr></tbody></table></div>'
      }
      const target = sessionStorage.mode === "conflict" ? "other" : id
      return '<div><div><div title="SQL"></div><a href="'+location.search+'&show='+id+'"><p title="'+name+'">'+name+'</p></a></div>'+
        (sessionStorage.assembly && id === "m10" ? '<p>2 questions · 10 min</p>' : '<p>3 questions · 20 min</p>')+'<button onclick="localStorage.write=1">Edit</button>'+
        '<a href="'+route+target+'">Preview</a><a href="'+location.search+'&show='+id+'">Detail</a></div>'
    }).join('')
  if (sessionStorage.assembly === "workbook" && company && n === 1) {
    for (const key of Object.keys(sessionStorage).filter(key => key.startsWith("saved:"))) {
      const id = sessionStorage.problem === "replacement" ? "replacement" : key.slice(6)
      const name = JSON.parse(sessionStorage[key]).Name
      if (sessionStorage.problem === "key drift" && id === "new-1" && sessionStorage.creates === "2") {
        const headers = ["Question","Scoring",..."ABCDEFGH","Answer",...[..."ABCDEFGH"].map(key => "Score "+key)]
        const values = ["First?","Single","One","Two","Three","","","","","","A"]
        results.innerHTML += '<div><div><div title="Multiple Choice"></div><a href="'+location.search+'&show='+id+'"><p title="'+name+'">'+name+'</p></a></div>'+
          '<p>1 question · 20 min</p><table aria-label="Questions"><thead><tr>'+headers.map(h => '<th>'+h+'</th>').join("")+
          '</tr></thead><tbody><tr>'+headers.map((_,i) => '<td>'+(values[i] || "")+'</td>').join("")+'</tr></tbody></table></div>'
        continue
      }
      results.innerHTML += '<div><div><div title="Multiple Choice"></div><a href="'+location.search+'&show='+id+'"><p title="'+name+'">'+name+'</p></a></div><p>1 question · 20 min</p></div>'
    }
  }
  if (sessionStorage.mode === "demo" || sessionStorage.mode === "menu" && n === 2) {
    results.setAttribute("data-demo", "")
  }
  document.querySelector('main nav').innerHTML = sessionStorage.mode === "menu"
    ? (n < 3 ? '<a href="?page='+(n+1)+'">Next</a>' : '')
    : '<button>1</button><button>2</button><button>3</button>'
  if (sessionStorage.mode === "icons") {
    const label = company ? "Next" : "Halaman berikutnya"
    document.querySelector('main nav').innerHTML = company
      ? '<button aria-label="'+label+'" '+(n === 3 ? "disabled" : "")+'>›</button>'
      : '<a href="?page='+(n+1)+'" aria-label="'+label+'" aria-disabled="'+(n === 3)+'">›</a>'
  }
}, loading ? 750 : 100)
</script>`

test("Module Library clears persisted filters and searches both groups through numbered pages", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    await expect(page.getByText(/Verified.*Example Labs/)).toBeVisible()
    await page.getByRole("button", { name: "Module Library" }).click()
    const query = page.getByLabel("Module name")
    await query.fill("Untitled", { timeout: 3000 })
    await page.getByRole("button", { name: "Search modules" }).click()
    await expect(page.getByText("Searching…")).toBeVisible()
    await expect(page.getByText("No modules found")).toHaveCount(0)
    await expect(page.getByText("Untitled Module", { exact: true })).toHaveCount(12)
    await expect(page.getByText("Company · m1", { exact: true })).toBeVisible()
    await expect(page.getByText("Algobash · m12", { exact: true })).toBeVisible()
    await expect(page.getByText(/SQL · 3 questions · 20 min/)).toHaveCount(12)
    await query.fill("absent")
    await page.getByRole("button", { name: "Search modules" }).click()
    await expect(page.getByText("No modules found")).toBeVisible()
  })
})

test("Module Library requires acknowledgment and keeps the selected SQL identity through filters and reload", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    await expect(page.getByText(/Verified.*Example Labs/)).toBeVisible()
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Module Library").click()
    await button("Search modules").click()
    const row = page.getByRole("article").filter({ hasText: "Algobash · m10" })
    await expect(row).toContainText("Unverified")
    await expect(page.getByText(/^Selected ·/)).toHaveCount(0)

    await expect(row.getByRole("button")).toBeDisabled()
    await row.getByRole("checkbox").check()
    await expect(page.getByRole("article").first().getByRole("button")).toBeDisabled()
    await row.getByRole("button").click()
    await expect(page.getByText("Selected · Algobash · m10")).toBeVisible()
    await page.getByLabel("Module name").fill("absent")
    await button("Search modules").click()
    await expect(page.getByText("No modules found")).toBeVisible()
    await expect(page.getByText("Selected · Algobash · m10")).toBeVisible()
    await page.reload()
    await button("Settings").click()
    await page.getByLabel("Display language").selectOption("id")
    await button("Kembali").click()
    await button("Pustaka Modul").click()
    await expect(page.getByText("Dipilih · Algobash · m10")).toBeVisible()
    await button("Cari modul").click()
    await expect(page.getByText(/Belum terverifikasi/)).toHaveCount(12)
    await expect(page.getByText("Dipilih · Algobash · m10")).toBeVisible()
    await expect(row.getByRole("button")).toHaveText("Dipilih")
    await button("Cari modul").click()
    await expect(row.getByRole("button")).toHaveText("Dipilih")
    expect(await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.evaluate(() => localStorage.write)
    })).toBeUndefined()
  })
})

test("Module Library stops on onboarding or conflicting identities and rechecks a collapsed account menu", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectFixture(page, desktop)
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    await expect(page.getByText(/Verified.*Example Labs/)).toBeVisible()
    await page.getByRole("button", { name: "Module Library" }).click()
    const search = page.getByRole("button", { name: "Search modules" })
    for (const mode of ["tutorial", "conflict", "stale", "repeat", "renamed"]) {
      await changeDashboard(desktop, `sessionStorage.mode = "${mode}"`)
      await search.click()
      await expect(page.getByText(/Could not confirm/)).toBeVisible()
      await expect(page.getByRole("article")).toHaveCount(0)
    }
    await changeDashboard(desktop, 'sessionStorage.mode = "demo"')
    await search.click()
    await expect(page.getByText("No modules found")).toBeVisible()
    await changeDashboard(desktop, 'sessionStorage.mode = "menu"')
    await search.click()
    await expect(page.getByRole("article")).toHaveCount(8)
    await expect(page.getByText("Algobash · m12", { exact: true })).toBeVisible()
    await expect(page.getByRole("article").filter({ hasText: "Company · m9" }).getByRole("heading")).toHaveText("Algobash")
    expect(await page.evaluate(() => window.recruiter.select("algobash", "m10", false))).toBeNull()
    await expect(page.getByRole("article").filter({ hasText: "Company · m9" }).getByRole("heading")).toHaveText("Algobash")
    expect(await page.evaluate(() => window.recruiter.selection())).toBeUndefined()
    await changeDashboard(desktop, 'sessionStorage.mode = "switch"')
    await search.click()
    await expect(page.getByText(/Stopped/)).toBeVisible()
    await expect(page.getByRole("article")).toHaveCount(0)
  })
})

for (const [mode, scenario] of [
  ["loading", "waits for busy results before accepting an empty message"],
  ["overlap", "keeps new identities across overlapping pages and continues to the last page"],
  ["icons", "follows icon-only pagination until Next is disabled"],
]) {
  test(`Module Library ${scenario}`, async ({}, info) => {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await connectFixture(page, desktop)
      await recruiterClick(desktop, "Log in")
      await recruiterClick(desktop, "Verify")
      await expect(page.getByText(/Verified.*Example Labs/)).toBeVisible()
      await changeDashboard(desktop, `sessionStorage.mode = "${mode}"`)
      await page.getByRole("button", { name: "Module Library" }).click()
      await page.getByRole("button", { name: "Search modules" }).click()
      await expect(page.getByRole("article")).toHaveCount(mode === "overlap" ? 11 : 12, { timeout: 10000 })
      if (mode === "overlap") {
        for (const id of ["m1", "m7", "m11"]) await expect(page.getByText("Company · " + id, { exact: true })).toHaveCount(1)
      }
    })
  })
}

async function expectNoDashboardWrites(desktop: ElectronApplication) {
  expect(await desktop.evaluate(() => (globalThis as typeof globalThis & { writes: string[] }).writes)).toEqual([])
}

test("workbook approval guides keyboard users from offline review to verified preview", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(({ BrowserWindow, dialog }, filePath) => {
      BrowserWindow.getAllWindows()[0].setSize(640, 500)
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, info.outputPath("offline.xlsx"))
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("New Import").click()
    await chooseWorkbook(page, "Choose workbook", "docs/algobatch-sample.xlsx")
    await button("Modules · Row 4 · Language").click()
    await page.getByRole("textbox").fill("Indonesian")
    await button("Apply correction").click()
    await button("Continue").click()
    await button("Approve workbook").press("Enter")
    const activation = button("Go to device activation")
    await expect(activation).toBeFocused()
    await expect(activation).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole("status").filter({ hasText: "Workbook approved on this device" })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press("Tab")
    await expect(button("Export copy")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByText("Copy saved.")).toBeVisible()
    await activation.press("Enter")
    await expect(page.getByLabel("Organization", { exact: true })).toBeFocused()
    await activationFixture(desktop)
    // A fresh Windows profile can take up to 15 seconds to persist its secure storage key.
    if (process.platform === "win32") test.setTimeout(info.timeout + 15000)
    await activate(page)
    await expect(page.getByLabel("Recruiter email")).toBeVisible({ timeout: 20000 })
    await button("New Import").click()
    await expect(button("Modules · Row 4 · Language")).toHaveText("Indonesian")
    await button("Go to Algobash connection").press("Enter")
    await expect(page.getByLabel("Recruiter email")).toBeFocused()
    await dashboardFixture(desktop)
    await page.getByLabel("Recruiter email").fill("ada@example.test")
    await button("Connect to Algobash").click()
    await expect(page.getByText(/Sign in directly/)).toBeVisible({ timeout: 15000 })
    await button("New Import").click()
    await button("View verification instructions").press("Enter")
    await expect(page.getByText(/Sign in directly/)).toBeFocused()
    await button("New Import").click()
    await recruiterClick(desktop, "Log in")
    await recruiterClick(desktop, "Verify")
    await expect(button("Go to Automation Preview")).toBeVisible()
    await recruiterClick(desktop, "Modul")
    await expect(button("View verification instructions")).toBeVisible()
    await changeDashboard(desktop, 'history.back()')
    await expect(button("Go to Automation Preview")).toBeVisible()
    await expect(button("Modules · Row 4 · Language")).toHaveText("Indonesian")
    await button("Go to Automation Preview").press("Enter")
    await expect(button("Check organization")).toBeFocused()
    await expect(button("Check organization")).toBeInViewport()
    await expect(button("Approve automation plan")).toHaveCount(0)
    await expectNoDashboardWrites(desktop)
  })
})

async function connectPreview(page: Page, desktop: ElectronApplication) {
  await connectFixture(page, desktop)
  await recruiterClick(desktop, "Log in")
  await recruiterClick(desktop, "Verify")
  await expect(page.getByText(/Verified.*Example Labs/)).toBeVisible()
  await changeDashboard(desktop, 'sessionStorage.mode = "preview"')
}

test("Automation Preview rechecks before approval, invalidates drift and never writes to Algobash", async ({}, info) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  const modules = book.getWorksheet("Modules")!
  modules.getRow(4).values = ["M", "Untitled Module", "Company"]
  modules.getCell("M4").value = "No"
  modules.getCell("N4").value = "Yes"
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "", "Yes", "No"]
  const path = info.outputPath("plan.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 5000 })
    await click("New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    await click("Continue")
    await click("Approve workbook")
    await expect(page.getByRole("status").filter({ hasText: "Select Check organization" })).toBeVisible()
    await click("Go to Automation Preview")
    await expect(page.getByRole("button", { name: "Check organization" })).toBeFocused()
    await expectNoDashboardWrites(desktop)
    await click("Check organization")
    const approve = page.getByRole("button", { name: "Approve automation plan" })
    await expect(approve).toBeDisabled()
    await expect(page.getByText(/Assisted.*review/i)).toBeVisible()
    await page.getByLabel("Existing module").selectOption("company:m1")
    await page.getByLabel(/content could not be verified/).check()
    await expect(page.locator("article dl")).toContainText("Randomize Questions · No")
    await expect(page.locator("article dl")).toContainText("Randomize Options · Yes")
    await expect(approve).toBeEnabled()
    await changeDashboard(desktop, 'sessionStorage.capacity = "2"')
    await approve.click()
    await expect(page.getByText(/Workspace changed/)).toBeVisible()
    await expect(approve).toBeDisabled()
    await page.getByLabel("Existing module").selectOption("company:m1")
    await page.getByLabel(/content could not be verified/).check()
    await approve.click()
    await expect(page.getByText(/Approved locally.*[a-f0-9]{64}/)).toBeVisible()
    await changeDashboard(desktop, 'sessionStorage.capacity = "1"')
    await click("Check organization")
    await expect(page.getByText(/Workspace changed/)).toBeVisible()
    await expect(page.getByText(/Approved locally/)).toHaveCount(0)
    await expect(approve).toBeDisabled()
    await click("Back to validation")
    await click("Continue")
    await expect(page.getByText(/Approved locally/)).toHaveCount(0)
    await expectNoDashboardWrites(desktop)
    await changeDashboard(desktop, 'if (localStorage.write) throw Error("Unexpected edit")')
  })
})

test("Bahasa Indonesia preview offers verified reuse, revision and confirmed removal", async ({}, info) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", "Untitled Module", "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "No", "Yes"]
  book.getWorksheet("Multiple Choice")!.getRow(4).values = ["M", "Test?", "Single", "Yes", "No", "", "", "", "", "", "", "A"]
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "", "Yes", "No"]
  const path = info.outputPath("plan.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 5000 })
    await click("Settings")
    await page.getByLabel("Display language").selectOption("id")
    await click("Kembali")
    await click("Impor Baru")
    await page.locator("input[type=file]").setInputFiles(path)
    await click("Lanjutkan")
    await click("Periksa organisasi")
    const approve = page.getByRole("button", { name: "Setujui rencana otomatisasi" })
    await expect(approve).toBeDisabled()
    await expect(page.getByText(/Batas organisasi · Menit 1–25/)).toBeVisible()
    await expect(page.getByRole("heading", { name: "Asesmen", exact: true })).toBeVisible()
    await expect(page.getByLabel("Pengerjaan berurutan", { exact: true })).toHaveValue("No")
    await click("Buat revisi · Untitled Module v2")
    await expect(approve).toBeEnabled()
    await click("Hapus dari rencana")
    await page.getByLabel(/pengecualian soal/).check()
    await expect(approve).toBeDisabled()
    await expect(page.getByRole("option", { name: /Disarankan/ })).toHaveCount(1)
    await page.getByLabel("Modul yang tersedia").selectOption("company:m3")
    await page.getByLabel(/kesamaan isi/).check()
    await page.getByLabel(/pengecualian soal/).check()
    await expect(page.getByText(/Tidak didukung.*Acak soal.*Acak pilihan/)).toBeVisible()
    await expect(approve).toBeDisabled()
    await page.getByLabel("Modul yang tersedia").selectOption("company:m1")
    await expect(approve).toBeDisabled()
    await page.getByLabel(/pengecualian soal/).check()
    await expect(approve).toBeEnabled()
  })
})

async function expectModuleSaves(desktop: ElectronApplication, count: number) {
  await changeDashboard(desktop, `{
    if (Number(sessionStorage.saves || 0) !== ${count}) throw Error("Unexpected save count")
    if (sessionStorage.previewClicked) throw Error("Clicked preview")
  }`)
}

const saveNotices = ["Module saved", "Module saved successfully!", "Modul berhasil disimpan", "Berhasil menyimpan modul."]
// A mismatched listing makes the timeout fallback fail if a valid notice is missed.
const saveScenarios: Record<string, Record<string, string>> = {
  ...Object.fromEntries(saveNotices.map(notice => [notice, { notice, staleCard: "yes" }])),
  "preview banner": { previewBanner: "yes", staleCard: "yes" },
  "stale banner": { staleBanner: "yes" },
  "banner with wrong key": { previewBanner: "yes", wrongKey: "yes", staleCard: "yes" },
  "saved without toast": { noToast: "yes" },
  "unrecognized notice": { notice: "Operation completed", staleCard: "yes" },
  "late confirmation": { noToast: "yes", staleCard: "yes" },
  "wrong key": { noToast: "yes", wrongKey: "yes" },
}
for (const outcome of ["wrong link", "manual navigation", "manual editor", "menu alert", ...Object.keys(saveScenarios), "extra question", "unexpected A", "unexpected B"]) {
  test("Single Module uses a read-only Company reference and checks " + outcome, async ({}, info) => {
    test.setTimeout(65000)
    const book = new ExcelJS.Workbook()
    await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
    book.getWorksheet("Modules")!.getRow(4).values =
      ["M", "Logic 12", "New", "Multiple Choice", "", "", "", 15, "English", "Easy", "Logic", "BA"]
    book.getWorksheet("Multiple Choice")!.getRow(4).values = ["M", "Choose", "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
    const path = info.outputPath("reference.xlsx")
    await book.xlsx.writeFile(path)
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await desktop.evaluate(() => {
        process.env.ALGOBATCH_OPERATOR = "ada@example.test"
        process.env.ALGOBATCH_REFERENCE_MODULE = "Synthetic"
        process.env.ALGOBATCH_REFERENCE_POSITION = "BA"
      })
      await connectPreview(page, desktop)
      await changeDashboard(desktop, 'sessionStorage.mode = "reference"')
      const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 6000 })
      await click("New Import")
      await page.locator('input[type=file]').setInputFiles(path)
      await click("Continue")
      await click("Check organization")
      await expect(page.getByText(/Read-only reference/)).toContainText("15, 30", { timeout: 12000 })
      await expect(page.getByRole("button", { name: "Approve automation plan" })).toBeEnabled()
      await desktop.evaluate(async () => {
        const { recruiterPage, writes } = globalThis as unknown as { recruiterPage: Page, writes: string[] }
        if (await recruiterPage.evaluate(() => sessionStorage.touched) ||
          writes.some(url => !url.endsWith("/edit/weighted?moduleId=m1"))) throw Error("Unexpected write")
      })
      if (outcome !== "wrong link") {
        if (outcome.startsWith("unexpected")) await changeDashboard(desktop, `sessionStorage.unexpected = "${outcome.at(-1)}"`)
        if (outcome === "manual editor") await changeDashboard(desktop, 'sessionStorage.holdEditor = "yes"')
        if (outcome === "manual navigation") await changeDashboard(desktop, 'sessionStorage.menuAlert = "navigate"')
        if (outcome === "menu alert") await changeDashboard(desktop, 'sessionStorage.menuAlert = "yes"')
        if (outcome === "extra question") await changeDashboard(desktop, 'sessionStorage.extra = "yes"')
        if (saveScenarios[outcome]) {
          await changeDashboard(desktop, `Object.assign(sessionStorage, ${JSON.stringify(saveScenarios[outcome])})`)
        }
        await click("Approve automation plan")
        await click("Create and verify module")
        if (outcome === "manual editor") {
          await desktop.evaluate(async () => {
            const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
            await recruiterPage.waitForURL("https://team2.algobash.com/modules/edit/weighted", { timeout: 15000 })
            await recruiterPage.goto("https://team2.algobash.com/modules/edit/weighted?moduleId=fresh")
          })
          await expect(page.getByRole("alert")).toBeVisible({ timeout: 20000 })
          await changeDashboard(desktop, 'if (sessionStorage.picked || sessionStorage.input || sessionStorage.saves) throw Error("Wrote to manual draft")')
          return
        }
        if (outcome === "menu alert" || outcome === "manual navigation") {
          await expect(page.getByRole("alert")).toContainText("Workspace changed", { timeout: 15000 })
          await changeDashboard(desktop, 'if (!sessionStorage.alertShown || sessionStorage.creates) throw Error("Unsafe allocation")')
          await changeDashboard(desktop, 'delete sessionStorage.menuAlert')
          await click("Check organization")
          await expect(page.getByRole("button", { name: "Approve automation plan" })).toBeEnabled({ timeout: 12000 })
          return
        }
        if (["stale banner", "unrecognized notice", "late confirmation"].includes(outcome)) {
          await expect(page.getByRole("alert")).toContainText("Save confirmation", { timeout: 26000 })
          await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(0)
          await expectModuleSaves(desktop, outcome === "stale banner" ? 0 : 1)
          if (outcome !== "late confirmation") return
          await changeDashboard(desktop, 'delete sessionStorage.staleCard; sessionStorage.changedMinutes = "yes"')
          await click("Check organization")
          await expect(page.getByRole("link", { name: /Creation already attempted/ })).toBeVisible({ timeout: 12000 })
          await changeDashboard(desktop, 'delete sessionStorage.changedMinutes')
          expect(await page.evaluate(() => window.preferences.localData("history"))).toMatchObject({ history: 0, recovery: 1 })
          await click("Check organization")
        }
        if (saveNotices.includes(outcome) || ["preview banner", "saved without toast", "late confirmation"].includes(outcome)) {
          await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=fresh$/, { timeout: 26000 })
          if (outcome === "late confirmation") {
            expect(await page.evaluate(() => window.preferences.localData())).toMatchObject({ history: 0, recovery: 0 })
          }
          await expectModuleSaves(desktop, 1)
        } else if (outcome.startsWith("unexpected") || outcome === "extra question") {
          await expect(page.getByRole("alert")).toContainText(outcome === "extra question" ? "· Questions" : "· Options", { timeout: 15000 })
          await changeDashboard(desktop, 'if (sessionStorage.picked || sessionStorage.weighted || sessionStorage.input) throw Error("Touched unexpected content")')
        } else {
          await expect(page.getByRole("alert")).toContainText("Answer · B → A", { timeout: 26000 })
          await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(0)
          await expectModuleSaves(desktop, 1)
        }
        expect(await desktop.evaluate(async () => {
          const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
          return recruiterPage.evaluate(() => [sessionStorage.creates, sessionStorage.touched])
        })).toEqual(["1", undefined])
        return
      }
      await changeDashboard(desktop, 'sessionStorage.wrongLink = "yes"')
      await click("Approve automation plan")
      await expect(page.getByRole("alert")).toContainText("Could not verify", { timeout: 12000 })
      await expect(page.getByText(/Approved locally/)).toHaveCount(0)
    })
  })
}

async function singleModule(info: import("@playwright/test").TestInfo,
  run: (page: Page, desktop: ElectronApplication) => Promise<void>, id = false, recovery = false, correction?: string) {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", "Logic 12", "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "No", "Yes", "Sample", "Pick one"]
  book.getWorksheet("Multiple Choice")!.getRow(4).values = ["M", "Choose λ\n  x", "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
  const path = info.outputPath("single.xlsx")
  await book.xlsx.writeFile(path)
  const launch = correction ? withRecoveryDesktop : withDesktop
  await launch(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
    await connectPreview(page, desktop)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 6000 })
    if (id) {
      await click("Settings")
      await page.getByLabel("Display language").selectOption("id")
      await click("Kembali")
    }
    await click(id ? "Impor Baru" : "New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    if (correction) {
      await click("Modules · Row 4 · Instructions")
      await page.getByRole("textbox").fill(correction)
      await click("Apply correction")
    }
    await click(id ? "Lanjutkan" : "Continue")
    await changeDashboard(desktop, 'sessionStorage.fault = "menu"')
    await click(id ? "Periksa organisasi" : "Check organization")
    if (recovery) return run(page, desktop)
    await click(id ? "Setujui rencana otomatisasi" : "Approve automation plan")
    await expect(page.getByText(/Approved locally|Disetujui secara lokal/)).toBeVisible()
    await run(page, desktop)
  })
}

test("Assessment toggles cannot authorize Module creation", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    const approve = page.getByRole("button", { name: "Approve automation plan" })
    await expect(approve).toBeEnabled()
    await changeDashboard(desktop, 'sessionStorage.assessmentToggles = "1"')
    await approve.click()
    await expect(page.getByText(/Workspace changed/)).toBeVisible()
    await expect(approve).toBeDisabled()
    await expect(page.getByText(/Unsupported or unresolved.*Randomize Questions.*Randomize Options/)).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected allocation")')
  }, false, true)
})

test("an approved Run cannot write from Modules without current workspace evidence", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await recruiterClick(desktop, "Modul")
    await page.getByRole("button", { name: "Create and verify module" }).click({ timeout: 3000 })
    await expect(page.getByRole("alert")).toContainText("Could not verify the workspace")
    await expectNoDashboardWrites(desktop)
    await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected creation")')
  })
})

test("Single Module blocks workspace drift after approval before any creation", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await changeDashboard(desktop, 'sessionStorage.capacity = "2"')
    await page.getByRole("button", { name: "Create and verify module" }).click({ timeout: 3000 })
    await expect(page.getByRole("alert")).toContainText("Workspace changed")
    await expect(page.getByText(/Approved locally/)).toHaveCount(0)
    expect(await desktop.evaluate(() => (globalThis as typeof globalThis & { writes: string[] }).writes)).toEqual([])
  })
})

async function mixedQuestions(path: string) {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", "Logic 12", "New", "Multiple Choice", "", "", "", 15, "English", "Easy", "Logic", "BA"]
  const sheet = book.getWorksheet("Multiple Choice")!
  sheet.getRow(4).values = ["M", "Pilih\n    α + β", "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
  sheet.getRow(5).values = ["M", "Nilai ≤ Rp5.000?\n\n    x ≥ 2", "Weighted", " Ya", "Tidak", "±", "", "", "", "", "", "", 0, 2.5, 1]
  await book.xlsx.writeFile(path)
}

async function referenceDashboard(page: Page, desktop: ElectronApplication, scenario: string) {
  await desktop.evaluate(() => {
    process.env.ALGOBATCH_OPERATOR = "ada@example.test"
    process.env.ALGOBATCH_REFERENCE_MODULE = "Synthetic"
    process.env.ALGOBATCH_REFERENCE_POSITION = "BA"
  })
  await connectPreview(page, desktop)
  await changeDashboard(desktop, `sessionStorage.mode = "reference"; sessionStorage.mixed = "${scenario}"`)
}

async function restartMixed(info: import("@playwright/test").TestInfo, stage: "created" | "picked" | "entered",
  inspect: (page: Page, desktop: ElectronApplication) => Promise<void>) {
  test.setTimeout(90000)
  const path = info.outputPath("mixed.xlsx")
  await mixedQuestions(path)
  for (const resume of [false, true]) {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await referenceDashboard(page, desktop, "confirms restart")
      const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
      await click("New Import")
      await page.locator('input[type=file]').setInputFiles(path)
      await click("Continue")
      await click("Check organization")
      if (resume) return inspect(page, desktop)
      await changeDashboard(desktop, 'sessionStorage.interrupt = "' + stage + '"')
      await click("Approve automation plan")
      await click("Create and verify module")
      await expect(page.getByRole("alert")).toContainText(stage === "created" ? "Questions" : "Add option C is blocked", { timeout: 20000 })
      await changeDashboard(desktop, `if (sessionStorage.creates !== "1" || !!sessionStorage.picked !== ${stage !== "created"} || sessionStorage.saves) throw Error("Unexpected checkpoint")`)
      await crashDesktop(desktop)
    })
  }
}

for (const stage of ["created", "picked"] as const) {
  test("Multiple Choice restart completes the untouched stock starter after " + stage, async ({}, info) => {
    await restartMixed(info, stage, async (page, desktop) => {
      await page.getByRole("button", { name: "Resume Run" }).click()
      await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=fresh$/, { timeout: 20000 })
      await expectModuleSaves(desktop, 1)
      await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Duplicate creation")')
    })
  })
}

test("Multiple Choice restart cannot verify an unconfirmed restoration without the Company ID", async ({}, info) => {
  await restartMixed(info, "picked", async (page, desktop) => {
    await changeDashboard(desktop, 'sessionStorage.noToast = sessionStorage.hideListing = "yes"')
    const resume = page.getByRole("button", { name: "Resume Run" })
    await resume.click()
    await expect(page.getByRole("alert")).toContainText("Save confirmation", { timeout: 30000 })
    await resume.click()
    await expect(page.getByRole("button", { name: "Check organization" })).toBeEnabled({ timeout: 20000 })
    await expect(page.getByRole("alert")).toContainText("Save confirmation")
    await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(0)
    await expectModuleSaves(desktop, 1)
  })
})

test("Multiple Choice restart preserves a diagram beside the default prompt", async ({}, info) => {
  await restartMixed(info, "picked", async (page, desktop) => {
    await changeDashboard(desktop, 'sessionStorage.richEdit = "yes"')
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("alert")).toContainText("Open the original module", { timeout: 20000 })
    await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage.input || sessionStorage.picked || sessionStorage.saves) throw Error("Overwrote manual content")')
    const history = await page.evaluate(() => window.runHistory.list("id"))
    expect(JSON.stringify(history)).toContain("Buka modul asli")
  })
})

for (const replaced of [false, true]) {
  test("Multiple Choice restart " + (replaced ? "stops on a replaced question ID" : "keeps the saved first question"), async ({}, info) => {
    await restartMixed(info, "entered", async (page, desktop) => {
      const first = { name: "Logic 12", level: "Mudah", category: "Logic",
        question: "Pilih\n    α + β", options: ["One", "Two", "Three"], key: 1 }
      await changeDashboard(desktop, 'sessionStorage.picked = "original"; sessionStorage.weighted = ' + JSON.stringify(JSON.stringify(first)))
      if (replaced) await changeDashboard(desktop, 'sessionStorage.replaced = "yes"')
      await page.getByRole("button", { name: "Resume Run" }).click()
      if (replaced) await expect(page.getByRole("alert")).toContainText("Open the original module", { timeout: 20000 })
      else await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=fresh$/, { timeout: 20000 })
      await expectModuleSaves(desktop, replaced ? 0 : 1)
      await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage.overwrite || sessionStorage.picked !== "original") throw Error("Replayed saved work")')
    })
  })
}

for (const problem of ["manual edit", "diagram in a completed prompt", "different same-name record", "lost access"]) {
  test("Multiple Choice restart stops for " + problem, async ({}, info) => {
    await restartMixed(info, "picked", async (page, desktop) => {
      if (problem === "lost access") {
        await desktop.evaluate(async () => {
          const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
          await recruiterPage.route("**/edit/weighted?moduleId=fresh", route => route.fulfill({ status: 403, contentType: "text/html", body: "<h1>Access denied</h1>" }))
        })
      } else {
        const record = { name: "Logic 12", level: "Mudah", category: "Logic",
          question: "Pilih\n    α + β", options: ["One", "Two", "Three"], key: problem === "manual edit" ? 0 : 1,
          diagram: problem === "diagram in a completed prompt",
          second: { prompt: "Nilai ≤ Rp5.000?\n\n    x ≥ 2", rows: [[" Ya", "0"], ["Tidak", "2.5"], ["±", "1"]] } }
        await changeDashboard(desktop, 'sessionStorage.weighted = ' + JSON.stringify(JSON.stringify(record)))
        if (problem === "different same-name record") await changeDashboard(desktop, 'sessionStorage.staleCard = "yes"')
      }
      await page.getByRole("button", { name: "Resume Run" }).click()
      const alert = page.getByRole("alert")
      await expect(alert).toContainText(problem === "manual edit" ? "Answer · Expected B · Observed A" :
        problem === "diagram in a completed prompt" ? "Question 1 · Question · Could not verify" :
        problem === "lost access" ? "moduleId" : "Workspace changed", { timeout: 20000 })
      await expect(alert).toContainText("Open the original module")
      await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(0)
      await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage.input || sessionStorage.picked || sessionStorage.saves) throw Error("Unexpected write")')
      await page.getByRole("button", { name: "Back", exact: true }).click()
      await page.getByRole("button", { name: "Run History" }).click()
      await page.locator("summary").filter({ hasText: "Partial" }).click()
      await expect(page.getByRole("article")).toContainText("Open the original module")
      await expect(page.getByRole("link", { name: "Logic 12" })).toHaveAttribute("href", /show=fresh$/)
    })
  })
}

for (const [scenario, message] of [
  ["dismisses Lever ATS", ""],
  ["dismisses Lever ATS in Bahasa Indonesia", ""],
  ["blocks Lever ATS without a close control", "Question 1 · Add option C is blocked"],
  ["blocks Lever ATS with an unknown icon", "Question 1 · Add option C is blocked"],
  ["dismisses recurring Lever ATS", ""],
  ["uses C added during Lever ATS dismissal", ""],
  ["blocks replacement Lever ATS", "Question 1 · Add option C is blocked"],
  ["blocks persistent Lever ATS", "Soal 1 · Penambahan opsi C terhalang. Periksa dialog atau promosi di Algobash. Tutup hanya jika aman."],
  ["blocks workspace drift after Lever ATS", "Question 1 · Before adding option C, check your account and organization in Algobash."],
  ["blocks Module drift after Lever ATS", "Question 1 · moduleId"],
  ["blocks a prefilled C after Lever ATS", "Question 1 · C"],
  ["blocks an unrelated alertdialog", "Question 1 · Add option C is blocked"],
  ["blocks an unrelated dialog", "Question 1 · Add option C is blocked. Check the dialog or promotion in Algobash. Close it only if safe."],
  ["confirms pending edits and verifies every reopened question", ""],
  ["reports a missing score control", "Could not verify. Check the module in Algobash. · Question 2 · Score B"],
  ["blocks ambiguous scoring", "Question 1 · Scoring"],
  ["reports a missing zero", "Question 2 · Score A · 0 → ∅"],
  ["reports reordered options", "Question 2 · A · Ya → Tidak"],
  ["reports a changed final score", "Soal 2 · Skor C · 1 → 4"],
  ["blocks a prefilled option", "Question 2 · A"],
  ["blocks a late score", "Question 2 · Score A"],
  ["blocks a late answer", "Question 1 · Answer"],
  ["blocks a changed starter answer", "Question 1 · Answer"],
  ["blocks a late option", "Question 2 · A"],
  ["blocks unexpected content", "Question 2 · Question"],
  ["blocks a different module", "Question 2 · moduleId"],
]) {
  test("mixed Module " + scenario, async ({}, info) => {
    test.setTimeout(60000)
    const path = info.outputPath("mixed.xlsx")
    await mixedQuestions(path)
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await referenceDashboard(page, desktop, scenario)
      const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 8000 })
      const previewBanner = scenario.startsWith("confirms") || scenario === "reports a changed final score"
      if (previewBanner) {
        await changeDashboard(desktop, 'sessionStorage.staleCard = sessionStorage.previewBanner = "yes"')
      }
      const id = scenario === "reports a changed final score" || scenario === "blocks persistent Lever ATS"
      if (id) {
        await click("Settings")
        await page.getByLabel("Display language").selectOption("id")
        await click("Kembali")
      }
      await click(id ? "Impor Baru" : "New Import")
      await page.locator('input[type=file]').setInputFiles(path)
      await click(id ? "Lanjutkan" : "Continue")
      await click(id ? "Periksa organisasi" : "Check organization")
      await click(id ? "Setujui rencana otomatisasi" : "Approve automation plan")
      const create = id ? "Buat dan verifikasi modul" : "Create and verify module"
      await click(create)
      if (message) {
        await expect(page.getByRole("alert")).toContainText(message, { timeout: 22000 })
        await expect(page.getByRole("link", { name: /Verified module|Modul terverifikasi/ })).toHaveCount(0)
        await expect(page.getByRole("button", { name: create })).toHaveCount(0)
        if (previewBanner) await expectModuleSaves(desktop, 1)
        if (scenario.startsWith("blocks")) {
          await changeDashboard(desktop, 'if (sessionStorage.saves || sessionStorage.overwrite) throw Error("Unexpected write")')
          if (scenario.includes("Lever ATS") || scenario.endsWith("dialog")) {
            await expect(page.getByRole("alert").getByRole("link")).toHaveAttribute("href", /moduleId=fresh$/)
            const dismissals = scenario.includes("Lever ATS") && !/replacement|without a close|unknown icon/.test(scenario) ? 1 : 0
            await changeDashboard(desktop, `if (Number(sessionStorage.dismissals || 0) !== ${dismissals} || sessionStorage.unsafe || sessionStorage.creates !== "1") throw Error("Unexpected dialog action")`)
          }
          if (scenario.startsWith("blocks a late")) {
            await changeDashboard(desktop, 'if (sessionStorage.preserved !== "true") throw Error("Late value was not preserved")')
          }
        }
        return
      }
      await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=fresh$/, { timeout: 22000 })
      if (previewBanner) await expectModuleSaves(desktop, 1)
      if (scenario.includes("Lever ATS")) {
        const dismissals = scenario.includes("recurring") ? 2 : 1
        await changeDashboard(desktop, `if (sessionStorage.dismissals !== "${dismissals}" || sessionStorage.unsafe || sessionStorage.creates !== "1" || sessionStorage.saves !== "1") throw Error("Unsafe promotion handling")`)
      }
      const saved = await desktop.evaluate(async () => {
        const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
        return recruiterPage.evaluate(() => JSON.parse(sessionStorage.weighted))
      })
      expect(saved).toMatchObject({ question: "Pilih\n    α + β", options: ["One", "Two", "Three"], key: 1,
        second: { prompt: "Nilai ≤ Rp5.000?\n\n    x ≥ 2", rows: [[" Ya", "0"], ["Tidak", "2.5"], ["±", "1"]] } })
    })
  })
}

const editorFixture = `<script>
if (location.pathname === "/assessments") {
  dashboard()
  const detail = new URLSearchParams(location.search).get("assessmentId")
  const status = localStorage.cancelled ? "Draf" : "Aktif"
  const summary = '<span aria-label="Status">'+status+'</span><span aria-label="Durasi">30 menit</span>'
  if (detail) {
    localStorage.views = Number(localStorage.views || 0) + 1
    document.body.insertAdjacentHTML("beforeend", '<main><h1>Hiring / April</h1>'+summary+
      '<ol aria-label="Modul"><li><a href="/modules?group=company&show=m1">Untitled Module</a></li>'+
      '<li><a href="/modules?group=algobash&show=m10">Untitled Module</a></li></ol></main>')
  } else {
    const id = localStorage.wrong ? "draft170" : "draft17"
    if (localStorage.paged && !location.search) {
      document.body.insertAdjacentHTML("beforeend", '<main><article><a href="/assessments?assessmentId=other">Other</a></article><nav><a href="?page=2" aria-label="Halaman berikutnya">›</a></nav></main>')
    } else if (!localStorage.hasAssessment) document.body.insertAdjacentHTML("beforeend", '<main><p>No assessments</p></main>')
    else document.body.insertAdjacentHTML("beforeend", '<main><article><a href="/assessments?assessmentId='+id+'">Hiring / April</a>'+summary+'</article></main>')
  }
}
if (sessionStorage.assembly && location.pathname === "/") {
  if (sessionStorage.assembly === "pair") document.querySelector('[aria-label="Randomize Questions"]').outerHTML = '<input type=checkbox aria-label="Randomize Questions">'
  Array.from(document.querySelectorAll("button")).find(b => b.innerText === "Asesmen Baru").onclick = () => {
    sessionStorage.opened = Number(sessionStorage.opened || 0) + 1
    const fault = sessionStorage.problem
    localStorage.hasAssessment = "yes"
    if (fault === "interrupted") return
    history.pushState({}, "", ["no identity", "tutorial"].includes(fault) ? "?ca=create" : "?ca=create&assessmentId=draft17")
    document.querySelector("nav").insertAdjacentHTML("afterend",
      '<form onsubmit="event.preventDefault(); sessionStorage.published=1; location.href=&quot;/invitations&quot;">' +
      '<input aria-label="Assessment title" value="Untitled Test"><input type=checkbox aria-label=Webcam checked>' +
      '<input type=checkbox aria-label=Layar><input type=checkbox aria-label="Sequential completion">' +
      '<select aria-label=Start><option>Immediate</option></select><input type=date aria-label=Deadline value="2028-04-15">' +
      '<input aria-label="Deadline timezone" value="Asia/Jakarta"><input aria-label="Deadline cutoff" value="17:30">' +
      '<input placeholder=Cari><section aria-label="Module results"></section><ol aria-label="Selected modules">' +
      '<li>Empty slot</li>'.repeat(fault === "slots" ? 1 : 15) + '</ol><button>Simpan</button></form>')
    const form = document.querySelector("form")
    form.insertAdjacentHTML("beforeend", '<button type="button">Cancel assessment</button>')
    form.lastChild.onclick = () => {
      localStorage.cancelled = "1"
      location.href = "/assessments?assessmentId=draft17"
    }
    if (fault === "publication" || fault === "stayed") {
      form.onsubmit = event => {
        event.preventDefault()
        sessionStorage.saves = Number(sessionStorage.saves || 0) + 1
        if (fault !== "stayed") setTimeout(() => location.href = "/assessments?assessmentId=draft17", 1200)
      }
    }
    const results = form.querySelector("section")
    if (fault === "tutorial") {
      form.setAttribute("data-tutorial", "")
      history.replaceState({}, "", "?ca=create")
      setTimeout(() => history.replaceState({}, "", "?ca=create&assessmentId=late17"), 100)
    }
    if (fault === "menu account") {
      const header = document.querySelector("header")
      header.setAttribute("role", "banner")
      const email = header.querySelector("span")
      email.hidden = true
      header.insertAdjacentHTML("beforeend", '<button aria-label="Account menu" aria-expanded="false">Menu</button>')
      const menu = header.querySelector("button")
      menu.onclick = () => {
        email.hidden = !email.hidden
        menu.setAttribute("aria-expanded", String(!email.hidden))
      }
    }
    const added = []
    form.querySelector("[placeholder=Cari]").oninput = () => {
      results.innerHTML = ""
      const saved = Object.keys(sessionStorage).filter(key => key.startsWith("saved:")).map(key => key.slice(6))
      for (const id of ["m10", "m1", "m11", ...saved]) {
        const name = JSON.parse(sessionStorage["saved:" + id] || "{}").Name || "Untitled Module"
        const row = document.createElement("article")
        const source = id === "m10" ? "algobash" : "company"
        row.innerHTML = '<a href="/modules?group='+source+'&show='+id+'">'+name+'</a><button type=button>Gunakan modul</button>'
        results.append(row)
        row.querySelector("button").onclick = () => {
          const slot = form.querySelectorAll("li")[added.length]
          added.push(id)
          sessionStorage.added = added.join(",")
          slot.innerHTML = row.querySelector("a").outerHTML + '<p>'+(id !== "m10" ? "1 question · 20 min" : "2 questions · 10 min")+'</p>' +
            (id !== "m10" ? '<input type=checkbox aria-label="Randomize Questions"><input type=checkbox checked aria-label="Randomize Options">' : "")
          if (fault === "organization") document.querySelector("[aria-label=Organization]").innerText = "Other"
          if (added.length === 2) {
            if (fault === "order") slot.parentElement.prepend(slot)
            if (fault === "title") form.querySelector("input").value = "Other"
            if (fault === "minutes") slot.querySelector("p").innerText = "2 questions · 11 min"
            if (fault === "count") slot.querySelector("p").innerText = "3 questions · 10 min"
            if (fault === "randomization") form.querySelector("li input").checked = false
            if (fault === "proctoring") form.querySelector("[aria-label=Webcam]").checked = true
            if (fault === "extra") form.querySelectorAll("li")[2].innerHTML = "<p>Unexpected Module</p>"
          }
          results.innerHTML = ""
        }
      }
    }
  }
}

if (sessionStorage.mode === "reference") {
  const scoringLabel = sessionStorage.mixed?.startsWith("confirms") ? "Penilaian Skor" : "Weighted"
  document.querySelector('[aria-label=Organization]').remove()
  if (location.pathname === "/modules/edit/weighted" && !location.search) {
    sessionStorage.creates = Number(sessionStorage.creates || 0) + 1
    if (!sessionStorage.holdEditor) location.replace("?moduleId=fresh")
  } else if (location.search === "?moduleId=fresh") {
    const account = document.querySelector("header span")
    account.hidden = true
    account.parentElement.setAttribute("role", "banner")
    account.insertAdjacentHTML("afterend", '<button aria-label="Account menu" aria-expanded="false">Menu</button>')
    account.nextSibling.onclick = () => {
      account.hidden = !account.hidden
      account.nextSibling.setAttribute("aria-expanded", String(!account.hidden))
    }
    const saved = JSON.parse(sessionStorage.weighted || "null")
    document.body.insertAdjacentHTML("beforeend",
      '<input id="title" type=text aria-disabled=false value="Untitled Module">' +
      '<input id="category" type=text placeholder="Pilih Kategori"><button hidden id="logic">Logic</button>' +
      '<button id="job">Pilih Tag Pekerjaan</button>' +
      '<div hidden role=dialog aria-modal=true id=picker><input placeholder="Cari"><button id=choose>BA</button><button id=pick>Simpan</button></div>' +
      '<button aria-selected=true>EN</button><button aria-selected=false>ID</button>' +
      '<div id=questions hidden><button disabled>1</button><button aria-label="Tambah Pertanyaan"></button></div>' +
      '<button disabled>1 Jawaban Benar</button><button>15m</button><button id=level>Tidak Ada</button><button hidden id=easy>Mudah</button>' +
      '<iframe title="Rich Text Area" srcdoc="<body contenteditable=true></body>"></iframe>' +
      '<table><tbody></tbody></table><button id=add>Tambahkan Opsi</button><button id=save>Simpan</button>')
    const find = selector => document.querySelector(selector)
    const frame = find("iframe")
    if (sessionStorage.extra) find("#questions").insertAdjacentHTML("beforeend", "<button>2</button>")
    if (sessionStorage.interrupt !== "created") setTimeout(() => { find("#questions").hidden=false }, 1200)
    find("#level").onclick = () => find("#easy").hidden=false
    find("#easy").onclick = () => {
      find("#level").innerText = "Mudah"
      find("#easy").hidden=true
    }
    find("#category").onclick = () => find("#logic").hidden=false
    find("#logic").onclick = () => {
      find("#category").value = "Logic"
      find("#logic").hidden=true
    }
    find("#job").onclick = () => find("#picker").hidden=false
    find("#choose").onclick = () => find("#pick").onclick = () => {
      find("#picker").hidden = true
      find("#job").innerText="BA"
      sessionStorage.picked = "yes"
    }
    const add = () => find("tbody").insertAdjacentHTML("beforeend", '<tr><td>'+"ABC"[find("tbody").rows.length]+'.</td><td><input type=text></td><td><input type=radio name=key></td></tr>')
    find("#add").onclick = add
    function previewBanner() {
      document.body.insertAdjacentHTML("beforeend", '<div>Modul Anda sudah tersimpan, <a href="#preview">klik di sini</a> untuk melihat pratinjau</div>')
      find('a[href="#preview"]').onclick = () => sessionStorage.previewClicked = "yes"
    }
    if (sessionStorage.staleBanner) previewBanner()
    find("#save").onclick = () => {
      if (!sessionStorage.picked) throw Error()
      sessionStorage.saves = Number(sessionStorage.saves || 0) + 1
      sessionStorage.weighted = JSON.stringify({category:find("#category").value, level:find("#level").innerText,
        name:find("#title").value, question:frame.contentDocument.body.innerText,
        options:Array.from(document.querySelectorAll("td input[type=text]"), o=>o.value),
        key:Array.from(document.querySelectorAll("td input[type=radio]")).findIndex(o=>o.checked)})
      if (sessionStorage.previewBanner) previewBanner()
      else if (!sessionStorage.noToast) document.body.insertAdjacentHTML("beforeend",'<div role=status>'+(sessionStorage.notice || "Modul berhasil disimpan")+'</div>')
    }
    if (saved) {
      find("#category").value=saved.category
      find("#level").innerText=saved.level
      find("#title").value=saved.name
      find("#job").innerText="BA"
      frame.onload = () => {
        const load = () => {
          const body = frame.contentDocument.body
          body.style.whiteSpace = "pre-wrap"
          body.innerText = saved.question
          if (saved.diagram) body.insertAdjacentHTML("beforeend", "<span><img alt='manual diagram'></span>")
        }
        if (scoringLabel === "Penilaian Skor") setTimeout(load, 1200)
        else load()
      }
      saved.options.forEach((v,i)=>{
        add()
        find("tbody").rows[i].querySelector("input").value=v
        find("tbody").rows[i].querySelector("input[type=radio]").checked=i===(sessionStorage.wrongKey?0:saved.key)
      })
    } else {
      document.addEventListener("input", () => sessionStorage.input = "yes")
      add()
      add()
      find("tbody").rows[0].querySelector("input").value = sessionStorage.unexpected === "A" ? "Existing" : "Choice 1"
      find("tbody").rows[1].querySelector("input").value = sessionStorage.unexpected === "B" ? "Existing" : "Choice 2"
      if (scoringLabel === "Penilaian Skor" || sessionStorage.mixed === "blocks a changed starter answer") {
        frame.onload = () => {
          // A rich text editor may construct the body in the parent window.
          const body = document.createElement("body")
          body.contentEditable = "true"
          body.innerHTML = "<p>Write your description here ....</p>"
          if (sessionStorage.richEdit) body.insertAdjacentHTML("beforeend", "<img alt='manual diagram'>")
          frame.contentDocument.body.replaceWith(body)
        }
        const index = sessionStorage.mixed === "blocks a changed starter answer" ? 1 : 0
        find("tbody").rows[index].querySelector("input[type=radio]").checked = true
      }
    }
    if (sessionStorage.mixed) {
      const obstruction = sessionStorage.mixed
      if (!saved && (obstruction.includes("Lever ATS") || obstruction.endsWith("dialog"))) {
        const button = find("#add")
        // Captured Indonesian promotion from #58. Its close button has no accessible name.
        const linked = obstruction === "dismisses Lever ATS"
        let banner = document.createElement(linked ? "aside" : "div")
        if (!linked) banner.className = "fixed bottom-[80px] right-10 z-30 max-w-[330px] shadow-lg border rounded-lg p-5 bg-white dark:bg-slate-800 dark:text-white dark:border-slate-600"
        banner.innerHTML = linked
          ? '<a href="/integrations/lever">Connect Lever ATS</a><button type="button" aria-label="Close">×</button>'
          : '<button class="hover:bg-gray-200 hover:dark:bg-slate-700 rounded p-0.5 absolute right-5 top-5">' +
            '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6">' +
            '<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"></path></svg></button>' +
            '<img src="/images/lever-algo-logo.png" class="mb-1">' +
            '<h1 class="text-lg font-semibold leading-tight mb-2">Algobash Sekarang Terintegrasi dengan Lever ATS! 🚀</h1>' +
            '<p class="mb-4 leading-tight">Mengubah proses perekrutan Anda menjadi kisah cinta - kini dilengkapi dengan algoritme dan integrasi tanpa batas!</p>' +
            '<a class="px-5 py-3 rounded bg-blue-500 text-white inline-block hover:bg-blue-600 text-sm" href="/configurations/integrations">Kunjungi Menu Integrasi</a>'
        if (!linked) {
          banner.querySelector("button").style.cssText = "position:absolute;right:20px;top:20px"
          banner.querySelector("svg").style.cssText = "width:24px;height:24px"
          if (obstruction.includes("unknown icon")) banner.querySelector("path").setAttribute("d", "M6 12h12M12 6v12")
        }
        banner.style.cssText = "position:fixed;background:white;z-index:1000;width:330px"
        if (obstruction.endsWith("dialog")) banner.setAttribute("role", obstruction.endsWith("alertdialog") ? "alertdialog" : "dialog")
        find("tbody").rows[1].querySelector("input").oninput = () => {
          button.before(banner)
          const rect = button.getBoundingClientRect()
          banner.style.left = rect.left + "px"
          banner.style.top = rect.top + "px"
          if (obstruction.includes("without a close")) {
            const wrapper = document.createElement("div")
            wrapper.textContent = "Unrelated notice"
            document.body.append(wrapper)
            const other = banner.querySelector("button")
            other.style.cssText = "position:fixed;right:10px;top:10px"
            other.onclick = () => sessionStorage.unsafe = "yes"
            wrapper.append(banner, other)
          }
          if (obstruction.includes("replacement")) {
            banner.querySelector("button").disabled = true
            setTimeout(() => {
              const other = banner.cloneNode(true)
              other.style.top = "0px"
              other.querySelector("button").disabled = false
              other.querySelector("button").onclick = () => sessionStorage.unsafe = "yes"
              banner.replaceWith(other)
            }, 1200)
          }
        }
        banner.querySelector("a").onclick = event => {
          event.preventDefault()
          sessionStorage.unsafe = "yes"
        }
        banner.querySelector("button").onclick = () => {
          sessionStorage.dismissals = Number(sessionStorage.dismissals || 0) + 1
          if (obstruction.includes("persistent")) return
          banner.remove()
          if (obstruction.includes("recurring") && sessionStorage.dismissals === "1") {
            const next = banner.cloneNode(true)
            next.querySelector("button").onclick = banner.querySelector("button").onclick
            next.querySelector("a").onclick = banner.querySelector("a").onclick
            banner = next
            button.before(banner)
          }
          if (obstruction.includes("workspace drift")) account.textContent = "other@example.test"
          if (obstruction.includes("Module drift")) history.replaceState({}, "", "?moduleId=other")
          if (obstruction.includes("C added") || obstruction.includes("prefilled C")) {
            add()
            if (obstruction.includes("prefilled C")) find("tbody").lastChild.querySelector("input").value = "Existing"
          }
        }
        button.addEventListener("click", () => {
          if (banner.isConnected || obstruction.startsWith("blocks")) sessionStorage.unsafe = "yes"
        })
      }
      const first = find("#questions button")
      const second = document.createElement("button")
      second.textContent = "2"
      const mode = find("#questions + button")
      mode.insertAdjacentHTML("afterend", "<button>" + scoringLabel + "</button>")
      const weighted = mode.nextSibling
      if (sessionStorage.interrupt === "picked") find("#add").disabled = true
      if (sessionStorage.mixed === "blocks ambiguous scoring") weighted.disabled = true
      if (sessionStorage.mixed === "blocks a late answer") {
        const [a, b] = document.querySelectorAll("tbody input[type=radio]")
        b.disabled = true
        b.onchange = () => sessionStorage.overwrite = "yes"
        window.addEventListener("pagehide", () => sessionStorage.preserved = String(a.checked && !b.checked))
        find("tbody").addEventListener("focusout", event => {
          if (event.target.value !== "Three") return
          setTimeout(() => {
            a.checked = true
            b.disabled = false
          }, 500)
        })
      }
      function score(row) {
        row.querySelector("input[type=radio]").outerHTML = scoringLabel === "Penilaian Skor" ? '<input type=number value=0>' : '<input type=number>'
      }
      weighted.onclick = () => {
        mode.disabled = false
        weighted.disabled = true
        Array.from(find("tbody").rows).forEach(score)
      }
      find("#add").onclick = () => {
        add()
        if (weighted.disabled) score(find("tbody").lastChild)
        if (weighted.disabled && sessionStorage.interrupt === "entered" && find("tbody").rows.length === 2) find("#add").disabled = true
        if (weighted.disabled && sessionStorage.mixed === "blocks a late option") {
          const option = find("tbody").lastChild.querySelector("input")
          option.readOnly = true
          option.oninput = () => sessionStorage.overwrite = "yes"
          window.addEventListener("pagehide", () => sessionStorage.preserved = String(option.value === "Existing option"))
          setTimeout(() => {
            option.value = "Existing option"
            option.readOnly = false
          }, 500)
        }
        if (weighted.disabled && sessionStorage.mixed === "blocks a late score" && find("tbody").rows.length === 3) {
          const points = find("tbody input[type=number]")
          points.disabled = true
          points.oninput = () => sessionStorage.overwrite = "yes"
          find("tbody").lastChild.querySelector("input").onblur = () => setTimeout(() => {
            points.value = "9"
            points.disabled = false
          }, 500)
          window.addEventListener("pagehide", () => sessionStorage.preserved = String(points.value === "9"))
        }
        if (weighted.disabled && sessionStorage.mixed === "blocks a prefilled option") {
          const option = find("tbody").lastChild.querySelector("input")
          option.value = "Existing option"
          option.oninput = () => sessionStorage.overwrite = "yes"
        }
      }
      function advance() {
        const scenario = sessionStorage.mixed
        const id = scenario === "blocks a different module" ? "m1" : "fresh"
        history.replaceState({}, "", "?moduleId=" + id + "&questionId=" + (sessionStorage.replaced ? "replacement" : "q2"))
        first.after(second)
        second.disabled = true
        // The route changes before the editor has finished switching.
        setTimeout(() => {
          find("tbody").replaceChildren()
          const body = frame.contentDocument.body
          body.style.whiteSpace = "pre-wrap"
          body.innerText = saved?.second?.prompt || (scoringLabel === "Penilaian Skor" ? "Write your description here ...." : "")
          if (scenario === "blocks unexpected content") body.innerText = "Existing prompt"
          if (scenario === "blocks unexpected content" || scenario === "blocks a different module") {
            body.oninput = () => sessionStorage.overwrite = "yes"
          }
          if (saved?.second) {
            if (scenario === "reports a missing zero") saved.second.rows[0][1] = ""
            if (scenario === "reports reordered options") saved.second.rows.unshift(saved.second.rows.splice(1, 1)[0])
            if (scenario === "reports a changed final score") saved.second.rows[2][1] = "4"
            weighted.click()
            for (const [option, points] of saved.second.rows) {
              find("#add").click()
              const row = find("tbody").lastChild
              row.querySelector("input").value = option
              row.querySelector("input[type=number]").value = points
            }
          }
          if (saved && scenario === "reports a missing score control") {
            find("tbody").rows[1].querySelector("input[type=number]").remove()
          }
          first.disabled = false
          second.disabled = true
        }, 200)
      }
      if (saved) {
        first.after(second)
        second.onclick = advance
        if (!saved.second) {
          const edited = () => sessionStorage.overwrite = "yes"
          document.addEventListener("input", () => { if (first.disabled) edited() })
          find("#questions [aria-label]").onclick = edited
          frame.addEventListener("load", () => {
            frame.contentDocument.body.oninput = () => { if (first.disabled) edited() }
          })
        }
      }
      if (!saved?.second) {
        const save = find("#save").onclick
        // TinyMCE strips indentation following a line break outside preformatted blocks.
        function savedPrompt() {
          const body = frame.contentDocument.body
          return body.querySelector("pre") ? body.innerText : body.innerText.replace(/^( +)/gm, "")
        }
        let previous = saved
        if (!saved) find("#questions [aria-label]").onclick = () => {
          document.body.insertAdjacentHTML("beforeend", scoringLabel === "Penilaian Skor"
            ? '<dialog aria-modal="true"><div>Pindah Pertanyaan</div><div>Pertanyaan Anda belum disimpan. Apakah Anda ingin menyimpan pertanyaan ini terlebih dahulu?</div><button>Ya</button><button>Tidak</button><button>Batalkan</button></dialog>'
            : '<dialog aria-label="Pindah Pertanyaan"><button>Ya</button></dialog>')
          const dialog = find("dialog")
          dialog.showModal()
          dialog.querySelector("button").onclick = () => {
            previous = { question:savedPrompt(),
              options:Array.from(find("tbody").rows, row=>row.querySelector("input").value),
              key:Array.from(find("tbody").rows).findIndex(row=>row.querySelector("input[type=radio]").checked) }
            dialog.remove()
            advance()
          }
        }
        find("#save").onclick = () => {
          const rows = Array.from(find("tbody").rows, row=>[row.querySelector("input").value, row.querySelector("input[type=number]").value])
          const second = { prompt:savedPrompt(), rows }
          save()
          sessionStorage.weighted = JSON.stringify({...JSON.parse(sessionStorage.weighted), ...previous, second})
        }
      }
    }
  } else if (location.pathname === "/modules/edit/weighted") {
    document.addEventListener("input", () => sessionStorage.touched = "yes")
    document.body.insertAdjacentHTML("beforeend",
      '<input type=text aria-disabled=false value="Synthetic">' +
      '<input type=text placeholder="Pilih Kategori" value="Logic">' +
      '<button>BA</button><button aria-selected=true>EN</button><button aria-selected=false>ID</button><button>1</button>' +
      '<button disabled>1 Jawaban Benar</button><button onclick="this.nextSibling.hidden=false">15m</button><div hidden><button>15m</button><button>30m</button></div>' +
      '<button onclick="this.nextSibling.hidden=false">Tidak Ada</button><div hidden><button>Mudah</button><button>Medium</button></div>' +
      '<table>'+["A","B","C"].map(letter => '<tr><td>'+letter+'.</td><td><input type=text></td><td><input type=radio '+(letter==="B"?"checked":"")+'></td></tr>').join("")+'</table>' +
      '<button onclick="sessionStorage.touched=1">Simpan</button>')
    if (sessionStorage.mixed) document.body.insertAdjacentHTML("beforeend", "<button>2</button><button>" + scoringLabel + "</button>")
    if (sessionStorage.changedMinutes) document.querySelector("div[hidden] button:last-child").textContent = "45m"
  } else {
    dashboard()
    if (sessionStorage.combined) document.body.insertAdjacentHTML("beforeend", '<a href="/modules?ca=create">Asesmen Baru</a>')
  }
}
if (sessionStorage.mode === "preview") {
  const choice = document.querySelector("button + input[aria-label=Minutes]").previousElementSibling
  if (sessionStorage.fault === "menu") {
    choice.hidden = true
    choice.insertAdjacentHTML("beforebegin", '<button aria-haspopup="menu" aria-expanded="false">Module Baru</button>')
    choice.previousElementSibling.onclick = () => { choice.hidden = false }
  }
  if (location.pathname === "/" && (sessionStorage.problem === "quota after verification" && sessionStorage.creates === "2" ||
    sessionStorage.problem === "quota after revision" && sessionStorage.creates === "3")) {
    document.body.insertAdjacentHTML("afterbegin", '<p role=alert>Quota exceeded</p>')
  }
  if (sessionStorage.batch === "dashboard alert" && sessionStorage.creates && location.pathname === "/") {
    document.body.insertAdjacentHTML("afterbegin", '<p role=alert>Unexpected dashboard change</p>')
  }
  choice.onclick = () => {
    sessionStorage.creates = Number(sessionStorage.creates || 0) + 1
    location.href = "/modules/edit/weighted?moduleId=new-" + sessionStorage.creates
  }
  if (sessionStorage.essay) {
    choice.insertAdjacentHTML("afterend", '<button>Esai dan Papan Tulis</button>' +
      '<select aria-label="Format"><option>Paragraph</option><option>File Upload</option><option>Paragraph + File Upload</option><option>Whiteboard</option></select>' +
      '<select aria-label="AI Scoring"><option>None</option><option>Default</option><option>Hints</option><option>Custom Prompt</option></select>' +
      '<textarea aria-label="AI Guidance"></textarea>')
    const whiteboard = document.querySelector('[aria-label="Format"]').lastElementChild
    if (sessionStorage.essay === "ARIA-disabled Whiteboard") whiteboard.setAttribute("aria-disabled", "true")
    if (sessionStorage.essay === "hidden Whiteboard group") {
      whiteboard.outerHTML = '<optgroup hidden label="Unavailable"><option>Whiteboard</option></optgroup>'
    }
    const guidance = document.querySelector('[aria-label="AI Guidance"]')
    if (sessionStorage.essay === "read-only guidance") guidance.readOnly = true
    if (sessionStorage.essay === "aria readonly") guidance.setAttribute("aria-readonly", "true")
    if (sessionStorage.essay === "short guidance") guidance.maxLength = 5
    if (sessionStorage.essay === "Hints") document.querySelector('[aria-label="Format"]').value = "Paragraph + File Upload"
    choice.nextSibling.onclick = () => {
      sessionStorage.creates = Number(sessionStorage.creates || 0) + 1
      location.href = "/modules/edit?moduleId=essay-" + sessionStorage.creates
    }
  }
  if (location.pathname === "/modules/edit") {
    const saved = JSON.parse(sessionStorage.essayRecord || "null")
    const formats = ["Paragraph", "File Upload", "Whiteboard"]
    document.body.insertAdjacentHTML("beforeend", '<form aria-label="Esai dan Papan Tulis" onsubmit="return false">' +
      '<p role=status aria-label="Module status">' + (saved ? "Saved" : "Unfinished") + '</p>' +
      '<input aria-label="Name" value="Untitled Module"><input type=number aria-label="Minutes">' +
      '<textarea aria-label="Description"></textarea><textarea aria-label="Instructions"></textarea>' +
      ["Language", "Difficulty", "Category", "AI Scoring"].map(key =>
        '<select aria-label="'+key+'"><option value="">Choose</option>'+document.querySelector("select[aria-label='"+key+"']").innerHTML+'</select>').join("") +
      '<button type=button onclick="jobs.showModal()">Positions</button><output aria-label="Positions"></output>' +
      '<iframe hidden title="Rich Text Area"></iframe><iframe title="Rich Text Area"></iframe>' +
      formats.map(key => '<input type=checkbox aria-label="'+key+'">').join("") +
      '<textarea hidden aria-label="AI Guidance"></textarea>' +
      '<button type=button id=save>Simpan</button></form>' +
      '<dialog id=jobs aria-label="Positions"><label><input type=checkbox>BA</label><button>Simpan</button></dialog>')
    const form = document.querySelector("form")
    const body = form.querySelector("iframe:not([hidden])").contentDocument.body
    body.contentEditable = "true"
    const fields = [...form.querySelectorAll("input,textarea,select,output")]
    const mode = form.querySelector('[aria-label="AI Scoring"]')
    const guidance = form.querySelector('[aria-label="AI Guidance"]')
    if (sessionStorage.essay === "disabled editor mode") mode.lastElementChild.setAttribute("aria-disabled", "true")
    mode.onchange = () => guidance.hidden = !["Hints", "Custom Prompt"].includes(mode.value)
    for (const name of ["Submit answer", "Grade"]) {
      const button = document.createElement("button")
      button.type = "button"
      button.textContent = name
      button.onclick = () => sessionStorage.forbidden = name
      form.append(button)
    }
    if (sessionStorage.saves && !saved) {
      if (sessionStorage.essay === "image") body.innerHTML = "<p><img alt='Existing content'></p>"
      if (sessionStorage.essay === "conflict") body.innerText = "Another prompt"
      if (sessionStorage.essay === "ambiguous") form.querySelector("p").hidden = true
      if (sessionStorage.essay === "redirect") history.replaceState({}, "", "?moduleId=m1")
      if (["late description", "late category"].includes(sessionStorage.essay)) {
        const category = sessionStorage.essay === "late category"
        const target = form.querySelector(category ? '[aria-label="Category"]' : '[aria-label="Description"]')
        const trigger = category ? target : form.querySelector('[aria-label="Name"]')
        trigger.onfocus = () => {
          if (category) target.add(new Option("Other", "Other"))
          target.value = category ? "Other" : "Existing description"
          sessionStorage.lateValue = target.value
        }
        target.oninput = () => sessionStorage.overwritten = "yes"
        addEventListener("pagehide", () => { sessionStorage.finalValue = target.value })
      } else if (sessionStorage.essay !== "late save") form.oninput = () => sessionStorage.overwritten = "yes"
    }
    if (saved) {
      sessionStorage.reloaded = location.search
      body.innerText = saved.prompt
      body.style.whiteSpace = "pre-wrap"
      for (const field of fields) field[field.type === "checkbox" ? "checked" : "value"] = saved[field.ariaLabel]
      mode.onchange()
      if (sessionStorage.essay === "missing guidance") guidance.remove()
      if (sessionStorage.essay === "changed guidance") guidance.value = "Different"
      if (sessionStorage.essay === "changed mode") mode.value = "Default"
      if (sessionStorage.essay === "drift") form.querySelector('[aria-label="File Upload"]').checked = true
    }
    jobs.querySelector("button").onclick = () => {
      if (jobs.querySelector("input").checked) form.querySelector("output").value = "BA"
      if (sessionStorage.saves && sessionStorage.essay === "late save") form.querySelector("p").innerText = "Saved"
      jobs.close()
    }
    form.querySelector("#save").onclick = () => {
      sessionStorage.saves = Number(sessionStorage.saves || 0) + 1
      if (sessionStorage.saves === "1" && ["unfinished", "conflict", "ambiguous", "image", "late save", "redirect", "late description", "late category"].includes(sessionStorage.essay)) return
      sessionStorage.essayRecord = JSON.stringify({
        ...Object.fromEntries(fields.map(field => [field.ariaLabel, field.type === "checkbox" ? field.checked : field.value])),
        prompt: body.innerText,
      })
      if (sessionStorage.essay === "silent") return
      form.insertAdjacentHTML("afterend", '<p role=status>Modul berhasil disimpan</p>')
    }
  }
  if (location.pathname === "/modules/edit/weighted") {
    const moduleId = () => new URL(location.href).searchParams.get("moduleId")
    const saved = JSON.parse(sessionStorage["saved:" + moduleId()] || "{}")
    const fault = sessionStorage.fault
    if (saved.Name && (fault === "answer" || sessionStorage.problem === "wrong key" && moduleId() === "new-1")) saved.answer = 0
    if (saved.Name && fault === "minutes") saved.Minutes = "15"
    document.body.insertAdjacentHTML("beforeend", '<form aria-label="Pilihan Ganda" onsubmit="return false">' +
      '<input aria-label="Name"><input aria-label="Minutes" type=number><textarea aria-label="Description"></textarea><textarea aria-label="Instructions"></textarea>' +
      ["Language", "Difficulty", "Category", "Randomize Questions", "Randomize Options", "Scoring"].map(key =>
        '<select aria-label="'+key+'"><option>Other</option>'+document.querySelector("select[aria-label='"+key+"']").innerHTML+'</select>').join("") +
      '<button type=button onclick="jobs.showModal()">Positions</button><output aria-label="Positions"></output>' +
      '<nav aria-label="Questions"><button>1</button></nav>' +
      '<iframe hidden title="Rich Text Area"></iframe><iframe title="Rich Text Area"></iframe>' +
      '<fieldset><legend>Options</legend>'+["A","B","C"].map(letter =>
        '<input aria-disabled="true" aria-label="'+letter+'"><input type=radio name=answer value="'+letter+'">').join("")+'</fieldset>' +
      '<button type=button id=save>simpan</button></form>' +
      '<dialog id=jobs aria-label="Positions"><label><input type=checkbox>BA</label><button>Simpan</button></dialog>')
    const form = document.querySelector("form")
    const body = form.querySelector("iframe:not([hidden])").contentDocument.body
    if (fault === "hidden") body.ownerDocument.defaultView.frameElement.hidden = true
    body.contentEditable = "true"
    body.style.whiteSpace = "pre-wrap"
    body.innerText = saved.prompt || ""
    const fields = [...form.querySelectorAll("input[aria-label],textarea,select,output")]
    const radios = [...form.querySelectorAll("input[type=radio]")]
    fields.forEach(field => { if (saved[field.ariaLabel]) field.value = saved[field.ariaLabel] })
    radios.forEach((radio,i) => radio.checked = saved.answer === i)
    if (saved.Name && fault === "swapped") {
      radios[1].value = "C"
      radios[2].value = "B"
    }
    if (saved.Name && fault === "extra") form.querySelector("nav").insertAdjacentHTML("beforeend", "<button>2</button>")
    if (fault === "drift") jobs.querySelector("input").onchange = () =>
      history.replaceState({}, "", "?moduleId=m1")
    if (fault === "waiting picker" || fault === "waiting module") {
      const picker = fault === "waiting picker"
      const trigger = picker ? jobs.querySelector("input") : radios[1]
      const button = picker ? jobs.querySelector("button") : document.getElementById("save")
      trigger.onchange = () => {
        button.disabled = true
        setTimeout(() => {
          history.replaceState({}, "", "?moduleId=m1")
          button.disabled = false
        }, 800)
      }
    }
    if (saved.Name && fault === "multiple") {
      radios[0].name = "unexpected"
      radios[0].checked = true
    }
    if (fault === "orphan") form.querySelector("[aria-label=Name]").remove()
    jobs.querySelector("button").onclick = () => {
      sessionStorage.pickerSaved = moduleId()
      if (jobs.querySelector("input").checked) form.querySelector("output").value = "BA"
      jobs.close()
    }
    document.getElementById("save").onclick = () => {
      sessionStorage.saveClicks = Number(sessionStorage.saveClicks || 0) + 1
      sessionStorage["saved:" + moduleId()] = JSON.stringify({
        ...Object.fromEntries(fields.map(field => [field.ariaLabel, field.value])),
        prompt: body.innerText, answer: radios.findIndex(radio => radio.checked),
      })
      if (fault === "silent") return
      form.insertAdjacentHTML("afterend", '<p role=status>Modul berhasil disimpan</p>')
    }
    if (sessionStorage.batch) {
      const nav = form.querySelector("nav")
      const options = [...form.querySelectorAll("fieldset input[aria-label]")]
      const scoring = form.querySelector("[aria-label=Scoring]")
      const questions = saved.questions || []
      function capture() {
        questions.push({ prompt: body.innerText, options: options.map(input => input.value),
          answer: radios.findIndex(radio => radio.checked), scoring: scoring.value })
      }
      function show(index) {
        const question = questions[index]
        if (question && sessionStorage.batch === "interrupted" && index === 1) radios[0].value = "C"
        if (index) history.replaceState({}, "", "?moduleId=" + moduleId() + "&questionId=q" + index)
        Array.from(nav.children).forEach((button, i) => button.disabled = i === index)
        body.innerText = question?.prompt || ""
        options.forEach((input, i) => input.value = question?.options[i] || "")
        radios.forEach((radio, i) => radio.checked = question?.answer === i)
        scoring.value = question?.scoring || "Other"
      }
      function number() {
        const index = nav.children.length
        const button = document.createElement("button")
        button.type = "button"
        button.textContent = index + 1
        button.onclick = () => show(index)
        nav.append(button)
      }
      nav.replaceChildren()
      number()
      if (saved.Name) {
        while (nav.children.length < questions.length) number()
      } else {
        nav.insertAdjacentHTML("afterend", '<button type=button id=add>Add question</button>')
        document.getElementById("add").onclick = () => {
          const dialog = document.createElement("dialog")
          dialog.ariaLabel = "Switch Question"
          dialog.innerHTML = "<button>Yes</button>"
          document.body.append(dialog)
          dialog.showModal()
          dialog.firstChild.onclick = () => {
            capture()
            dialog.remove()
            number()
            show(questions.length)
          }
        }
        const button = document.getElementById("save")
        const save = button.onclick
        button.onclick = () => {
          if (sessionStorage.batch === "drift") sessionStorage.capacity = "2"
          if (moduleId() === "new-2" && sessionStorage.batch === "http") {
            fetch("/throttle").then(() => {
              sessionStorage.limited = Date.now()
              form.insertAdjacentHTML("afterend", '<p role=alert>Request failed</p>')
            })
            return
          }
          if (moduleId() === "new-2" && !["wrong", "resume"].includes(sessionStorage.batch)) {
            form.insertAdjacentHTML("afterend", '<p role=alert>' + sessionStorage.batch + '</p>')
            return
          }
          capture()
          save()
          const key = "saved:" + moduleId()
          if (sessionStorage.batch === "interrupted") questions[0].answer = 0
          if (sessionStorage.batch === "wrong" && moduleId() === "new-2") questions[16].answer = 0
          sessionStorage[key] = JSON.stringify({ ...JSON.parse(sessionStorage[key]), questions })
        }
      }
      show(0)
    }
  }
}
</script>`

async function essayModule(info: import("@playwright/test").TestInfo, scenario: string,
  check: (page: Page, desktop: ElectronApplication) => Promise<void>, response = ["Paragraph"], correctIn?: "en" | "id") {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", scenario === "other run" ? "Essay 22" : "Essay 21", "New", "Essay", "", "", "", 20, "English", "Easy", "Logic", "BA", "", "", "Sample", "Explain why"]
  book.getWorksheet("Essay")!.getRow(4).values = ["M", correctIn ? "" : "Explain λ\n  x < y", ...response]
  const path = info.outputPath("essay.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
    await connectPreview(page, desktop)
    await changeDashboard(desktop, 'sessionStorage.essay = ' + JSON.stringify(scenario))
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 6000 })
    const id = correctIn === "id" || scenario === "conflict" || scenario === "Hints"
    if (id) {
      await click("Settings")
      await page.getByLabel("Display language").selectOption("id")
      await click("Kembali")
    }
    await click(id ? "Impor Baru" : "New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    if (correctIn) {
      await expect(page.getByRole("button", { name: id ? "Lanjutkan" : "Continue" })).toBeDisabled()
      await page.getByRole("alert").getByText(id ? "Essay · Baris 4 · Question" : "Essay · Row 4 · Question").click()
      await page.getByRole("textbox").fill("Explain λ\n  x < y")
      await click(id ? "Terapkan koreksi" : "Apply correction")
    }
    await click(id ? "Lanjutkan" : "Continue")
    await click(id ? "Periksa organisasi" : "Check organization")
    if (response[1]) {
      await expect(page.locator("fieldset").getByText(id ? /bahasa yang sama.*kredit/ : /same language.*credits/)).toBeVisible()
      if (response[2]) await expect(page.locator("fieldset").getByText(response[2], { exact: true })).toBeVisible()
    }
    if (scenario === "access" || scenario === "recover" || blockedEssayCases.has(scenario)) return check(page, desktop)
    await click(id ? "Setujui rencana otomatisasi" : "Approve automation plan")
    await click(id ? "Buat dan verifikasi modul" : "Create and verify module")
    await check(page, desktop)
  })
}

async function expectVerifiedEssay(page: Page, name = "Verified module") {
  const verified = page.getByRole("link", { name })
  await expect(verified).toBeVisible({ timeout: 12000 })
  await expect(verified).toHaveAttribute("href", "https://team2.algobash.com/modules/edit?moduleId=essay-1")
}

const blockedEssayCases = new Map([
  ["ARIA-disabled Whiteboard", "Format"], ["hidden Whiteboard group", "Format"],
  ["read-only guidance", "AI Guidance"], ["aria readonly", "AI Guidance"],
  ["short guidance", "AI Guidance"], ["unconfirmed combination", "AI Scoring"],
])

for (const [scenario, issue] of blockedEssayCases) {
  test("Extended Essay blocks " + scenario + " before allocation", async ({}, info) => {
    await essayModule(info, scenario, async (page, desktop) => {
      await expect(page.getByRole("button", { name: "Approve automation plan" })).toBeDisabled()
      await expect(page.getByText("Unsupported or unresolved · " + issue, { exact: true })).toBeVisible()
      await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected creation")')
    }, issue === "Format" ? ["Whiteboard"] : [scenario === "unconfirmed combination" ? "Paragraph + File Upload" : "Paragraph", "Hints", "Check logic"])
  })
}

test("Extended Essay stops before saving if the editor disables the approved mode", async ({}, info) => {
  await essayModule(info, "disabled editor mode", async (page, desktop) => {
    await expect(page.getByRole("alert")).toContainText(
      "Could not verify. Check the module in Algobash. · AI Scoring", { timeout: 14000 })
    await changeDashboard(desktop, `{
      if (sessionStorage.creates !== "1" || sessionStorage.saves || sessionStorage.forbidden)
        throw Error("Expected one Essay allocation without saving or grading")
    }`)
  }, ["Paragraph", "Custom Prompt", "Check logic"])
})

for (const [scenario, message] of [
  ["missing guidance", "Could not verify. Check the module in Algobash. · AI Guidance"],
  ["changed guidance", "AI Guidance · Check logic → Different"],
  ["changed mode", "AI Scoring · Custom Prompt → Default"],
]) {
  test("Extended Essay stops on " + scenario, async ({}, info) => {
    await essayModule(info, scenario, async (page, desktop) => {
      await expect(page.getByRole("alert")).toContainText(message, { timeout: 14000 })
      await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(0)
      await changeDashboard(desktop, `{
        if (sessionStorage.forbidden || sessionStorage.creates !== "1" || sessionStorage.saves !== "1")
          throw Error("Unexpected action after AI discrepancy")
      }`)
    }, ["Paragraph", "Custom Prompt", "Check logic"])
  })
}

for (const [mode, guidance] of [
  ["Default", ""], ["Hints", "First\n  Dampak λ"], ["Custom Prompt", "  Grade <logic>\n    Check examples"],
]) {
  test("Extended Essay verifies AI " + mode, async ({}, info) => {
    await essayModule(info, mode, async (page, desktop) => {
      await expectVerifiedEssay(page, mode === "Hints" ? "Modul terverifikasi" : "Verified module")
      await changeDashboard(desktop, `{
        const saved = JSON.parse(sessionStorage.essayRecord)
        if (sessionStorage.forbidden || sessionStorage.reloaded !== "?moduleId=essay-1" ||
          saved["AI Scoring"] !== "${mode}" || saved["AI Guidance"] !== ${JSON.stringify(guidance)})
          throw Error("Incorrect AI configuration or candidate action")
      }`)
    }, [mode === "Hints" ? "Paragraph + File Upload" : "Paragraph", mode, guidance])
  })
}

for (const [format, paragraph, file, board] of [
  ["File Upload", false, true, false],
  ["Paragraph + File Upload", true, true, false],
  ["Whiteboard", false, false, true],
] as const) {
  test("Extended Essay verifies " + format, async ({}, info) => {
    await essayModule(info, "confirmed", async (page, desktop) => {
      await expectVerifiedEssay(page)
      await changeDashboard(desktop, `{
        const saved = JSON.parse(sessionStorage.essayRecord)
        if (sessionStorage.reloaded !== "?moduleId=essay-1" || saved.Paragraph !== ${paragraph} ||
          saved["File Upload"] !== ${file} || saved.Whiteboard !== ${board} || saved["AI Scoring"] !== "None")
          throw Error("Incorrect response settings")
      }`)
    }, [format])
  })
}

for (const language of ["en", "id"] as const) {
  test("inline Essay correction persists after recovery in " + language, async ({}, info) => {
    await essayModule(info, "unfinished", async (page, desktop) => {
      await expectVerifiedEssay(page, language === "id" ? "Modul terverifikasi" : "Verified module")
      await changeDashboard(desktop, `
        if (sessionStorage.creates !== "1" || sessionStorage.saves !== "2" ||
            JSON.parse(sessionStorage.essayRecord).prompt !== "Explain λ\\n  x < y")
          throw Error("Expected corrected prompt on the original Essay")
      `)
    }, ["Paragraph"], language)
  })
}

for (const scenario of ["confirmed", "unfinished", "silent"]) {
  test("Paragraph Essay verifies after save with " + scenario + " state", async ({}, info) => {
    await essayModule(info, scenario, async (page, desktop) => {
      await expectVerifiedEssay(page)
      await changeDashboard(desktop, `{
        const saved = JSON.parse(sessionStorage.essayRecord)
        if (sessionStorage.creates !== "1" || sessionStorage.saves !== "${scenario === "unfinished" ? 2 : 1}" || sessionStorage.reloaded !== "?moduleId=essay-1" ||
            saved.Name !== "Essay 21" || saved.Minutes !== "20" || saved.Language !== "English" || saved.Difficulty !== "Easy" ||
            saved.Category !== "Logic" || saved.Positions !== "BA" || saved.Description !== "Sample" || saved.Instructions !== "Explain why" ||
            saved.prompt !== "Explain λ\\n  x < y" || saved.Paragraph !== true || saved["File Upload"] !== false ||
            saved.Whiteboard !== false || saved["AI Scoring"] !== "None") throw Error("Incorrect persisted Essay")
      }`)
    })
  })
}

for (const [scenario, message] of [
  ["late category", "Could not verify. Check the module in Algobash. · Category"],
  ["late description", "Could not verify. Check the module in Algobash. · Description"],
  ["image", "Could not verify. Check the module in Algobash. · Question"],
  ["late save", "Could not verify. Check the module in Algobash. · Save confirmation"],
  ["redirect", "Could not verify. Check the module in Algobash. · moduleId"],
  ["conflict", "Tidak dapat memverifikasi. Periksa modul di Algobash. · Soal"],
  ["ambiguous", "Could not verify. Check the module in Algobash. · Save confirmation"],
  ["drift", "Format · Paragraph → Paragraph, File Upload"],
]) {
  test("Paragraph Essay stops on " + scenario, async ({}, info) => {
    await essayModule(info, scenario, async (page, desktop) => {
      await expect(page.getByRole("alert")).toContainText(message, { timeout: 14000 })
      await changeDashboard(desktop, `{
        if (["late description", "late category"].includes(sessionStorage.essay) &&
          (!sessionStorage.lateValue || sessionStorage.finalValue !== sessionStorage.lateValue))
          throw Error("Delayed metadata was lost")
        if (sessionStorage.creates !== "1" || sessionStorage.saves !== "1" || sessionStorage.overwritten)
          throw Error("Rewrote an uncertain Essay")
      }`)
    })
  })
}

test("Paragraph Essay refuses an unfinished identity from another Run absent from the library", async ({}, info) => {
  test.setTimeout(60000)
  await essayModule(info, "ambiguous", async page => {
    await expect(page.getByRole("alert")).toContainText("Save confirmation", { timeout: 14000 })
  })
  // A new browser session returns the same ID for a different approved workbook.
  await essayModule(info, "other run", async (page, desktop) => {
    await expect(page.getByText(/Workspace changed/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.saves) throw Error("Reused another Run’s ID")')
  })
})

test("Single Module verifies the persisted editor and links to its identity", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await page.getByRole("button", { name: "Create and verify module" }).click()
    await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href",
      "https://team2.algobash.com/modules/edit/weighted?moduleId=new-1", { timeout: 12000 })
    await changeDashboard(desktop, `{
      const saved = JSON.parse(sessionStorage["saved:new-1"])
      if (sessionStorage.creates !== "1" || saved.Name !== "Logic 12" || saved.Positions !== "BA" ||
          saved.prompt !== "Choose λ\\n  x" || saved.answer !== 1 || saved.C !== "Three" ||
          saved.Minutes !== "20" || saved.Scoring !== "Single") throw Error("Incorrect persisted module")
    }`)
    await page.getByRole("link", { name: "Verified module" }).click()
    await expect.poll(() => desktop.evaluate(() => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.url()
    })).toContain("moduleId=new-1")
  })
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "Run History" }).click()
    const search = page.getByLabel("Search runs")
    await search.fill("unrelated")
    await expect(page.getByText("No matching runs.")).toBeVisible()
    await search.fill("logic 12")
    await page.getByText(/Completed/).click()
    await expect(page.getByRole("link", { name: "Logic 12" })).toHaveAttribute("href",
      "https://team2.algobash.com/modules?group=company&show=new-1")
    const path = info.outputPath("report.txt")
    await desktop.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, path)
    await page.getByRole("button", { name: "Download report" }).click()
    await expect(page.getByText("Report saved.")).toBeVisible()
    const summary = await readFile(path, "utf8")
    expect(summary).toContain("New 1 · Reused 0 · Duration 20 min")
    expect(summary).toMatch(/Started .*Z.*Updated .*Z.*Elapsed \d+(?:\.\d+)? s/)
    expect(summary).not.toMatch(/Choose λ|Pick one|Three|ada@example/)
  })
})

for (const [fault, message] of [
  ["waiting picker", "Could not verify. Check the module in Algobash. · moduleId"],
  ["waiting module", "Could not verify. Check the module in Algobash. · moduleId"],
  ["swapped", "Could not verify. Check the module in Algobash. · Answer"],
  ["extra", "Questions · 1 → 2"],
  ["drift", "Could not verify. Check the module in Algobash. · moduleId"],
  ["answer", "Kunci jawaban · B → A"],
  ["multiple", "Answer · B → A, B"],
  ["minutes", "Minutes · 20 → 15"],
  ["hidden", "Could not verify. Check the module in Algobash. · Question"],
  ["silent", "Could not verify. Check the module in Algobash. · Save confirmation"],
  ["orphan", "Could not verify. Check the module in Algobash. · Name"],
]) {
  test("Single Module blocks " + fault, async ({}, info) => {
    const restart = fault === "orphan" || fault === "silent"
    // Each launch extracts the AppImage. Recovery also waits for missing editor evidence.
    if (restart) test.setTimeout(90000)
    const id = fault === "answer"
    await singleModule(info, async (page, desktop) => {
      let logs = ""
      if (id) {
        desktop.process().stdout?.on("data", chunk => { logs += chunk })
        desktop.process().stderr?.on("data", chunk => { logs += chunk })
        page.on("console", message => { logs += message.text() })
        await changeDashboard(desktop, 'document.cookie = "sid=private-history-cookie; Secure; Path=/"')
      }
      await changeDashboard(desktop, 'sessionStorage.fault = "' + fault + '"')
      await page.getByRole("button", { name: id ? "Buat dan verifikasi modul" : "Create and verify module" }).click()
      if (fault.startsWith("waiting ")) {
        await expect(page.getByRole("alert")).toBeVisible({ timeout: 12000 })
        await changeDashboard(desktop, `{
          if (sessionStorage.pickerSaved === "m1" || sessionStorage["saved:m1"]) throw Error("Wrote to Existing Module m1")
          if (sessionStorage["saved:new-1"] || sessionStorage.creates !== "1") throw Error("Unexpected Module write")
        }`)
      }
      await expect(page.getByRole("alert")).toContainText(message, { timeout: 20000 })
      await expect(page.getByRole("alert").getByRole("link")).toHaveAttribute("href", /moduleId=new-1$/)
      await expect(page.getByRole("link", { name: /Verified module|Modul terverifikasi/ })).toHaveCount(0)
      if (id) {
        await page.getByRole("button", { name: "Kembali", exact: true }).click()
        await page.getByRole("button", { name: "Riwayat Proses" }).click()
        await page.getByText(/Sebagian/).click()
        const path = info.outputPath("ringkasan.txt")
        await desktop.evaluate(({ dialog }, filePath) => {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath })
        }, path)
        await page.getByRole("button", { name: "Unduh laporan" }).click()
        await expect(page.getByText("Laporan disimpan.")).toBeVisible()
        const summary = await readFile(path, "utf8")
        expect(summary).toContain("Kunci jawaban · Berbeda · Buat revisi")
        expect(/private-history-cookie|Choose λ|Pick one|Three|B → A|"Answer":"B"|data:image/.test(summary + logs)).toBe(false)
      }
      if (restart) {
        if (fault === "silent") await changeDashboard(desktop, 'sessionStorage.persisted = "yes"')
        await page.getByRole("button", { name: "Check organization" }).click()
        await expect(page.getByRole("link", { name: /Creation already/ })).toHaveAttribute("href", /moduleId=new-1$/)
      }
      if (fault === "drift") await changeDashboard(desktop, 'if (sessionStorage.pickerSaved) throw Error("Wrong record")')
      if (fault === "hidden" || fault === "orphan") {
        await changeDashboard(desktop, 'if (sessionStorage["saved:new-1"]) throw Error("Unexpected save")')
      }
    }, id)
    if (restart) {
      await singleModule(info, async (page, desktop) => {
        await expect(page.getByRole("alert")).toContainText("Creation already attempted", { timeout: 12000 })
        await expect(page.getByRole("button", { name: "Create and verify module" })).toHaveCount(0)
        await expect(page.getByRole("button", { name: "Approve automation plan" })).toBeDisabled()
        await expect(page.getByRole("link", { name: /Creation already/ })).toHaveAttribute("href", /moduleId=new-1$/)
        await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage["saved:new-1"]) throw Error("Repeated write")')
      }, false, true)
    }
  })
}

for (const language of ["en", "id"] as const) {
  const id = language === "id"
  test("a conflicting Run blocks creation and explains how to recover" + (id ? " (id)" : " (en)"), async ({}, info) => {
    await singleModule(info, async (page, desktop) => {
      await desktop.evaluate(() => { process.env.CONFLICT = "busy" })
      await page.getByRole("button", { name: id ? "Buat dan verifikasi modul" : "Create and verify module" }).click()
      await expect(page.getByRole("alert")).toContainText(id ? "Tunggu hingga proses selesai" : "Wait for the other Run", { timeout: 12000 })
      await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected creation")')
    }, id)
  })
}

test("coordination loss after allocation prevents saving the Module", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await desktop.evaluate(() => { process.env.OUTAGE = "after allocation" })
    await page.getByRole("button", { name: "Buat dan verifikasi modul" }).click()
    await expect(page.getByRole("alert")).toContainText("Koordinasi terhenti", { timeout: 12000 })
    await changeDashboard(desktop, `if (sessionStorage.creates !== "1" || sessionStorage.pickerSaved ||
      sessionStorage["saved:new-1"]) throw Error("Unexpected write")`)
  }, true)
})

test("a failed release keeps verified results in Run History", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await desktop.evaluate(() => { process.env.FAIL_COORDINATION = "complete" })
    await page.getByRole("button", { name: "Create and verify module" }).click()
    await expect(page.getByRole("alert")).toContainText("Coordination stopped", { timeout: 16000 })
    await page.getByRole("button", { name: "Back", exact: true }).click()
    await page.getByRole("button", { name: "Run History" }).click()
    await page.locator("summary").click()
    await expect(page.getByRole("article")).toContainText("Verified 1/1")
  })
})

test("Single Module denies another operator", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "other@example.test" })
    await page.getByRole("button", { name: "Create and verify module" }).click()
    await expect(page.getByRole("alert")).toContainText("designated operator")
    await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected creation")')
  })
})

async function batch(info: import("@playwright/test").TestInfo, counts: number[], scenario: string,
  check: (page: Page, desktop: ElectronApplication) => Promise<void>, language: "en" | "id" = "en") {
  const useIndonesian = language === "id"
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  let row = 4
  for (const [index, count] of counts.entries()) {
    const ref = "Batch " + (index + 1)
    book.getWorksheet("Modules")!.getRow(4 + index).values =
      [ref, ref, "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "No", "Yes"]
    for (let i = 1; i <= count; i++) book.getWorksheet("Multiple Choice")!.getRow(row++).values =
      [ref, ref + " item " + i, "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
  }
  const path = info.outputPath("batch.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
    await connectPreview(page, desktop)
    await changeDashboard(desktop, "sessionStorage.batch = " + JSON.stringify(scenario))
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 6000 })
    if (useIndonesian) {
      await click("Settings")
      await page.getByLabel("Display language").selectOption("id")
      await click("Kembali")
    }
    await click(useIndonesian ? "Impor Baru" : "New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    await click(useIndonesian ? "Lanjutkan" : "Continue")
    if (scenario === "resume") await click(useIndonesian ? "Setujui buku kerja" : "Approve workbook")
    await click(useIndonesian ? "Periksa organisasi" : "Check organization")
    await click(useIndonesian ? "Setujui rencana otomatisasi" : "Approve automation plan")
    await click(useIndonesian ? "Buat dan verifikasi semua modul" : "Create and verify modules")
    await check(page, desktop)
  })
}

test("Modules-only batch verifies 127 questions except one wrong key and preserves independent work", async ({}, info) => {
  test.setTimeout(240000)
  await batch(info, [32, 32, 32, 31], "wrong", async (page, desktop) => {
    const run = page.getByRole("region", { name: "Module progress" })
    await expect(run).toContainText(/Batch 1 · Question \d+\/32/, { timeout: 15000 })
    await expect(run).toContainText(/Elapsed 0:0[1-9]/)
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Back").click()
    await button("Presets").click()
    const input = page.getByLabel("Preset name")
    await input.click()
    await page.keyboard.type("Independent input")
    await expect(page.locator("section[aria-label='Module progress']")).toContainText("Batch 2 · Question", { timeout: 90000 })
    await expect(input).toBeFocused()
    await expect(input).toHaveValue("Independent input")
    await button("Back").click()
    await button("New Import").click()
    await expect(run).toContainText("Verified modules 3/4 · Questions 126/127", { timeout: 210000 })
    await expect(run.getByRole("alert")).toContainText("Batch 2 · Question 17 · Answer · Expected B · Observed A")
    await expect(run.getByRole("alert")).toContainText("Create a revision")
    await expect(run.getByRole("link", { name: "Verified module" })).toHaveCount(3)
    const urls = await desktop.evaluate(() => (globalThis as typeof globalThis & { writes: string[] }).writes)
    expect(urls.map(url => new URL(url).pathname + new URL(url).search)).toEqual(
      [1, 2, 3, 4].flatMap(i => Array(2).fill("/modules/edit/weighted?moduleId=new-" + i)))
    await changeDashboard(desktop, `{
      for (const i of [1,2,3,4]) {
        const record = JSON.parse(sessionStorage["saved:new-" + i])
        if (record.Name !== "Batch " + i || record.questions.length !== (i === 4 ? 31 : 32)) throw Error()
      }
    }`)
  })
})

test("Modules-only continues after an explicit isolated rejection", async ({}, info) => {
  await batch(info, [2, 1, 1], "Module rejected", async page => {
    const run = page.getByRole("region", { name: "Module progress" })
    await expect(run).toContainText("Verified modules 2/3 · Questions 3/4", { timeout: 15000 })
    await expect(run.getByRole("alert")).toContainText("Batch 2 · Module rejected")
  })
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "Run History" }).click()
    await page.getByText(/Partial/).click()
    await expect(page.getByRole("article")).toContainText("Batch 2 · Module rejected")
    await expect(page.getByRole("article")).toContainText("Verified 2/3")
  })
})

for (const [notice, message] of [
  ["Quota exceeded", "Quota reached"],
  ["Langganan berakhir", "Subscription expired"],
  ["Unexpected dashboard change", "Could not verify"],
  ["Too many requests", "Rate limited"],
  ["http", "Rate limited"],
]) {
  test("Modules-only stops on " + notice, async ({}, info) => {
    await batch(info, [1, 1, 1], notice, async (page, desktop) => {
      const run = page.getByRole("region", { name: "Module progress" })
      await expect(run).toContainText("Batch 3 · Not started", { timeout: 15000 })
      await expect(run).toContainText("Verified modules 1/3 · Questions 1/3")
      await expect(run).toContainText(message)
      if (notice === "http") await changeDashboard(desktop,
        'if (performance.timeOrigin - Number(sessionStorage.limited) < 1900) throw Error("Returned before Retry-After")')
      await changeDashboard(desktop, 'if (sessionStorage.creates !== "2" || sessionStorage["saved:new-2"]) throw Error()')
    })
  })
}

test("Modules-only stops before allocation on workspace drift and reports in Bahasa Indonesia", async ({}, info) => {
  await batch(info, [1, 1, 1], "drift", async (page, desktop) => {
    const run = page.getByRole("region", { name: "Progres modul" })
    await expect(run).toContainText("Batch 2 · Ruang kerja berubah", { timeout: 15000 })
    await expect(run).toContainText("Modul terverifikasi 1/3 · Soal 1/3")
    await expect(run).toContainText("Batch 3 · Belum dimulai")
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "1") throw Error()')
  }, "id")
})

for (const [scenario, message] of [
  ["dashboard alert", "Workspace changed"],
  ["rename", "Workspace changed"],
  ["library throttle", "Rate limited"],
  ["interrupted", "Question 1 · Answer · Expected B · Observed A"],
]) {
  test("Modules-only preserves evidence and stops on " + scenario, async ({}, info) => {
    await batch(info, [2, 1, 1], scenario, async (page, desktop) => {
      const run = page.getByRole("region", { name: "Module progress" })
      await expect(run).toContainText("Batch 3 · Not started", { timeout: 15000 })
      await changeDashboard(desktop, 'if (sessionStorage.creates !== "1") throw Error("Unexpected allocation")')
      await expect(run).toContainText(message)
      if (scenario === "interrupted") {
        await expect(run).toContainText("Question 2 · Answer")
        const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
        await click("Back")
        await click("Sign out")
        await expect(page.getByRole("button", { name: "Connect to Algobash", exact: true })).toBeVisible()
        await click("New Import")
        await expect(run).not.toContainText("Expected B")
        await click("Back")
        await click("Run History")
        await page.getByText(/Partial/).click()
        const record = page.getByRole("article")
        await expect(record).toContainText("Question 1 · Answer")
        await expect(record).toContainText("Question 2 · Answer")
        await expect(record).not.toContainText("Expected B")
      }
      if (scenario === "library throttle") await changeDashboard(desktop,
        'if (!sessionStorage.limited || performance.timeOrigin - Number(sessionStorage.limited) < 1900) throw Error("Early navigation")')
    })
  })
}

test("configure an Assessment from repeated library names without a workbook", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Module Library").click()
    const check = button("Check assessment")
    await expect(check).toBeDisabled()
    await page.getByLabel("Assessment title").fill("Hiring / April")
    await expect(check).toBeDisabled()
    await button("Search modules").click()
    for (const label of ["Company · m3", "Algobash · m10"]) {
      const card = page.getByRole("article").filter({ hasText: label })
      await card.getByRole("checkbox").check()
      await card.getByRole("button").click()
      await expect(page.getByText("Selected · " + label)).toBeVisible()
    }
    await expect(page.getByText("0 new · 2 reused (1 Company, 1 Algobash)")).toBeVisible()
    await expect(page.getByText("6 questions · 40 min")).toBeVisible()
    await page.getByLabel("Warn above (minutes)").fill("30")
    await expect(page.getByText("Duration exceeds 30 min")).toBeVisible()
    const rows = page.getByRole("listitem")
    await rows.first().getByRole("button", { name: "Move down" }).click()
    await expect(rows.first()).toContainText("m10")
    await rows.first().dragTo(rows.last())
    await expect(rows.first()).toContainText("m3")
    await changeDashboard(desktop, 'sessionStorage.capacity = "1"')
    await check.click()
    await expect(page.getByText("Workspace limit exceeded (1)")).toBeVisible()
    await rows.first().getByRole("button", { name: "Remove" }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText("m10")
    await expect(page.getByText("0 new · 1 reused (0 Company, 1 Algobash)")).toBeVisible()
    await expect(page.getByText("3 questions · 20 min", { exact: true })).toBeVisible()
    await expect(page.getByText("Duration exceeds 30 min")).toHaveCount(0)
    await page.getByLabel("Assessment title").fill("  ")
    await expect(check).toBeDisabled()
    await page.getByLabel("Assessment title").fill("Hiring / April")
    await check.click()
    await expect(page.getByText("Assessment preview · Hiring / April")).toBeVisible()
    await page.getByLabel("Deadline", { exact: true }).fill("2028-02-29")
    await expect(page.getByText(/Asia.Jakarta.*17:30.*10:30:00Z/)).toBeVisible()
    await page.getByLabel("Webcam", { exact: true }).selectOption("No")
    await page.getByLabel("Screen", { exact: true }).selectOption("No")
    await changeDashboard(desktop, 'sessionStorage.sequence = "disabled"')
    await check.click()
    await expect(page.getByText(/Sequential completion.*Unavailable/)).toBeVisible()
    await button("Back").click()
    await button("Settings").click()
    await expect(page.getByRole("spinbutton", { name: "Warn above (minutes)" })).toHaveValue("30")
  })
})

test("Bahasa Indonesia keeps the draft on Back and flags incomplete or missing Modules", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Module Library").click()
    await page.getByLabel("Assessment title").fill("Rekrutmen")
    await button("Back").click()
    await button("Settings").click()
    await page.getByLabel("Display language").selectOption("id")
    await button("Kembali").click()
    await button("Pustaka Modul").click()
    await expect(page.getByLabel("Judul asesmen")).toHaveValue("Rekrutmen")
    await changeDashboard(desktop, 'sessionStorage.mode = "reference"')
    await button("Cari modul").click()
    const card = page.getByRole("article").filter({ hasText: "Perusahaan · m1" }).first()
    await card.getByRole("checkbox").check()
    await card.getByRole("button").click()
    await expect(page.getByText("0 soal (sebagian) · 0 menit (sebagian)")).toBeVisible()
    const other = page.getByRole("article").filter({ hasText: "Algobash · m10" })
    await other.getByRole("checkbox").check()
    await other.getByRole("button").click()
    await expect(page.getByText("Dipilih · Algobash · m10")).toBeVisible()
    await changeDashboard(desktop, 'sessionStorage.mode = "demo"')
    await button("Periksa asesmen").click()
    const missing = page.getByText("Tidak ditemukan di pustaka")
    await expect(missing).toHaveCount(2)
    await button("Turunkan").first().click()
    await expect(page.getByRole("listitem").first()).toContainText("m10")
    await page.getByLabel("Judul asesmen").fill("Rekrutmen 2")
    await expect(missing).toHaveCount(2)
    await expect(page.getByText("0 soal (sebagian) · 0 menit (sebagian)")).toBeVisible()
    await expect(page.getByText(/Pratinjau asesmen/)).toHaveCount(0)
    await changeDashboard(desktop, 'sessionStorage.mode = "preview"; sessionStorage.capacityLabel = "Modul"')
    await button("Periksa asesmen").click()
    await expect(page.getByText("Pratinjau asesmen · Rekrutmen 2")).toBeVisible()
  })
})

test("older desktops see the first selected Module and preserve other recruiters and organizations", async ({}, info) => {
  const profile = info.outputPath("profile")
  await mkdir(profile, { recursive: true })
  const db = new DatabaseSync(resolve(profile, "algobatch.sqlite"))
  try {
    // Use the schema and queries from the single-selection desktop.
    db.exec(`CREATE TABLE module_selection (
      account TEXT, organization TEXT, source TEXT, id TEXT, name TEXT,
      PRIMARY KEY (account, organization)
    )`)
    const save = db.prepare("INSERT OR REPLACE INTO module_selection VALUES (?, ?, ?, ?, ?)")
    const read = db.prepare("SELECT source, id, name FROM module_selection WHERE account = ? AND organization = ?")
    const account = "ada@example.test"
    const org = "Example Labs"
    const legacy = () => read.get(account, org)
    save.run(account, org, "company", "m3", "Untitled Module")
    save.run("other@example.test", org, "company", "m5", "Other account")
    save.run(account, "Other Labs", "company", "m7", "Other organization")

    await withDesktop(profile, async (page, desktop) => {
      await connectPreview(page, desktop)
      const open = () => page.getByRole("button", { name: "Module Library" }).click()
      const rows = page.getByRole("listitem")
      await open()
      await expect(rows).toHaveText([/Company · m3/])
      await page.getByRole("button", { name: "Search modules" }).click()
      const card = page.getByRole("article").filter({ hasText: "Algobash · m10" })
      await card.getByRole("checkbox").check()
      await card.getByRole("button").click()
      await expect(rows).toHaveCount(2)
      expect(legacy()).toEqual({ source: "company", id: "m3", name: "Untitled Module" })
      await rows.last().getByRole("button", { name: "Move up" }).click()
      await expect(rows.first()).toContainText("m10")
      expect(legacy()).toEqual({ source: "algobash", id: "m10", name: "Untitled Module" })

      // The original ordered-selection build removed the legacy row.
      db.prepare("DELETE FROM module_selection WHERE account = ? AND organization = ?").run(account, org)
      await page.reload()
      await open()
      await expect(rows).toHaveText([/Algobash · m10/, /Company · m3/])
      expect(legacy()?.id).toBe("m10")

      // Simulate changing the selection in the older desktop before upgrading again.
      save.run(account, org, "company", "m3", "Untitled Module")
      await page.reload()
      await open()
      await expect(rows).toHaveText([/Company · m3/, /Algobash · m10/])
      await expect(page.getByText("3 questions (partial) · 20 min (partial)")).toBeVisible()
      await rows.first().getByRole("button", { name: "Remove" }).click()
      await expect(rows).toHaveCount(1)
      expect(legacy()?.id).toBe("m10")
      await rows.first().getByRole("button", { name: "Remove" }).click()
      await expect(rows).toHaveCount(0)
      expect(legacy()).toBeUndefined()
      expect(read.get("other@example.test", org)?.id).toBe("m5")
      expect(read.get(account, "Other Labs")?.id).toBe("m7")
    })
  } finally {
    db.close()
  }
})

test("assessment settings require review and recheck tenant defaults before approval", async ({}, info) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values = ["M", "Untitled Module", "Company"]
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "2028-02-29", "", "", 30, 0]
  const path = info.outputPath("settings.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    await changeDashboard(desktop, 'sessionStorage.assessmentToggles = "1"')
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("New Import").click()
    await page.locator('input[type=file]').setInputFiles(path)
    await button("Continue").click()
    await button("Check organization").click()
    await page.getByLabel("Existing module").selectOption("company:m1")
    await page.getByLabel(/content could not be verified/).check()
    const approve = button("Approve automation plan")
    await expect(approve).toBeDisabled()
    const toggle = (name: string) => page.getByLabel(name, { exact: true })
    await expect(toggle("Randomize Questions")).toHaveValue("No")
    await toggle("Randomize Questions").selectOption("Yes")
    await expect(toggle("Randomize Options")).toHaveValue("Yes")
    await expect(toggle("Webcam")).toHaveValue("")
    await toggle("Webcam").selectOption("No")
    await expect(approve).toBeDisabled()
    await toggle("Screen").selectOption("No")
    await expect(page.getByText(/Passing Score · 0.*Report only/)).toBeVisible()
    await expect(page.getByText(/Expected Minutes · 30.*20.*Different/)).toBeVisible()
    await expect(toggle("Sequential completion")).toHaveValue("No")
    await changeDashboard(desktop, 'sessionStorage.sequence = "checked"')
    await approve.click()
    await expect(page.getByText(/Workspace changed/)).toBeVisible()
    await expect(toggle("Sequential completion")).toHaveValue("Yes")
    await expect(approve).toBeDisabled()
  })
})

test("new selections distinguish retained defaults and explain unavailable controls", async ({}, info) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Modules")!.getRow(4).values =
    ["M", "Logic", "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "", "Yes"]
  book.getWorksheet("Multiple Choice")!.getRow(4).values = ["M", "Test?", "Single", "Yes", "No", "", "", "", "", "", "", "A"]
  book.getWorksheet("Assessment")!.getRow(4).values = ["Exam", "", "Yes", "No"]
  const path = info.outputPath("defaults.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    await click("Continue")
    await click("Check organization")
    const row = page.getByRole("article").filter({ hasText: "Create · Logic" })
    await expect(page.getByText(/Start · Immediate.*Deadline · 2028-04-15/)).toBeVisible()
    await expect(row).toContainText("Retained default · No")
    await expect(row).toContainText("Workspace default · Yes")
    await expect(page.getByText(/Fullscreen.*Unavailable.*Algobash/)).toBeVisible()
  })
})

async function prepareAssembly(page: Page, desktop: ElectronApplication, fault = "", language: "en" | "id" = "en") {
  const id = language === "id"
  await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
  await connectPreview(page, desktop)
  await changeDashboard(desktop, `sessionStorage.assembly = "pair"; sessionStorage.capacity = "15"; sessionStorage.problem = ${JSON.stringify(fault)}`)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  if (id) {
    await button("Settings").click()
    await page.getByLabel("Display language").selectOption("id")
    await button("Kembali").click()
  }
  await button(id ? "Pustaka Modul" : "Module Library").click()
  await page.getByLabel(id ? "Judul asesmen" : "Assessment title").fill("Hiring / April")
  await button(id ? "Cari modul" : "Search modules").click()
  for (const label of [id ? "Perusahaan · m1" : "Company · m1", "Algobash · m10"]) {
    const card = page.getByRole("article").filter({ hasText: label }).first()
    await card.getByRole("checkbox").check()
    await card.getByRole("button").click()
    await expect(page.getByText((id ? "Dipilih · " : "Selected · ") + label, { exact: true })).toBeVisible()
  }
  await button(id ? "Periksa asesmen" : "Check assessment").click()
  await page.getByLabel(id ? "Kamera" : "Webcam", { exact: true }).selectOption("No")
  await page.getByLabel(id ? "Layar" : "Screen", { exact: true }).selectOption("No")
  await page.getByLabel(id ? "Acak soal" : "Randomize Questions", { exact: true }).selectOption("Yes")
  await page.getByLabel(id ? "Tenggat" : "Deadline", { exact: true }).fill("2028-02-29")
  await button(id ? "Periksa asesmen" : "Check assessment").click()
  await expect(button(id ? "Periksa asesmen" : "Check assessment")).toBeEnabled()
  await expect(page.getByText(id ? "3 soal · 30 menit" : "3 questions · 30 min", { exact: true })).toBeVisible()
  await changeDashboard(desktop, 'if (sessionStorage.opened) throw Error("Early creation")')
  return button(id ? "Setujui dan susun" : "Approve and assemble")
}

test("assemble the approved library pair and leave the verified form unsaved", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop, "menu account")
    await approve.click({ timeout: 3000 })
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 12000 })
    await page.getByText("Compare verified form").click({ timeout: 2000 })
    await expect(page.getByRole("row").filter({ hasText: "Webcam" })).toHaveText("WebcamNoNo")
    await expect(page.getByRole("row").filter({ hasText: "company:m1" })).toContainText("20 min")
    await changeDashboard(desktop, `
      if (sessionStorage.opened !== "1" || sessionStorage.published || sessionStorage.added !== "m1,m10" ||
        document.querySelector('[aria-label="Assessment title"]').value !== "Hiring / April" ||
        document.querySelector('form [aria-label=Deadline]').value !== "2028-02-29" ||
        !document.querySelector('li input').checked || document.querySelector('form [aria-label=Webcam]').checked)
        throw Error("Incorrect assembly")
    `)
    expect(await desktop.evaluate(() => (globalThis as typeof globalThis & { writes: string[] }).writes)).toEqual([])
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
    try {
      expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").all()).toEqual([
        { stage: "verified", remote_id: "draft17" },
      ])
    } finally { db.close() }
  })
})

for (const fault of ["slots", "tutorial", "extra", "order", "title", "minutes", "count", "randomization", "proctoring"]) {
  test("assembly blocks " + fault + " mismatch without publishing", async ({}, info) => {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      const approve = await prepareAssembly(page, desktop, fault)
      await approve.click()
      await expect(page.getByText(/Assembly stopped/)).toBeVisible({ timeout: 12000 })
      if (fault === "tutorial") {
        const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
        try {
          expect(db.prepare("SELECT remote_id FROM assessment_attempts").get()?.remote_id).toBe("late17")
        } finally { db.close() }
      }
      await changeDashboard(desktop, `
        if (sessionStorage.published || sessionStorage.opened !== "1" ||
          (sessionStorage.added || "") !== "${["slots", "tutorial"].includes(fault) ? "" : "m1,m10"}") throw Error("Unexpected action")
      `)
      expect(await desktop.evaluate(() => (globalThis as typeof globalThis & { writes: string[] }).writes)).toEqual([])
    })
  })
}

test("an Assessment title found after reservation on page two prevents opening the form", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop)
    await changeDashboard(desktop, 'localStorage.paged = localStorage.hasAssessment = "yes"')
    await approve.click()
    await expect(page.getByRole("alert")).toContainText("existing assessment", { timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.opened) throw Error("Duplicate assessment")')
  })
})

test("assembly rechecks capacity before opening creation controls", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop)
    await changeDashboard(desktop, 'sessionStorage.capacity = "1"')
    await approve.click()
    await expect(page.getByText(/Assembly stopped/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.opened) throw Error("Unexpected creation")')
  })
})

test("assembly stops adding when the organization changes and retains the issued identity", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop, "organization")
    await approve.click()
    await expect(page.getByText(/Assembly stopped|Check the email and exact workspace/i).first()).toBeVisible({ timeout: 10000 })
    await changeDashboard(desktop, 'if (sessionStorage.added !== "m1" || sessionStorage.published) throw Error("Unexpected action")')
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
    try {
      expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").all()).toEqual([
        { stage: "opened", remote_id: "draft17" },
      ])
    } finally { db.close() }
  })
})

async function assembleInIndonesian(page: Page, desktop: ElectronApplication, fault: string) {
  await (await prepareAssembly(page, desktop, fault, "id")).click()
  await expect(page.getByText(/Siap ditinjau di Algobash/)).toBeVisible({ timeout: 10000 })
}

test("Bahasa Indonesia confirms publication only after human Save", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await assembleInIndonesian(page, desktop, "publication")
    await changeDashboard(desktop, 'if (sessionStorage.saves) throw Error("Automated Save")')
    await recruiterClick(desktop, "Simpan")
    await expect(page.getByText(/Asesmen diterbitkan/)).toBeVisible({ timeout: 10000 })
    await changeDashboard(desktop, 'if (sessionStorage.saves !== "1") throw Error("Unexpected Save count")')
  })
})

test("Bahasa Indonesia assembly keeps an unsaved form without a remote identity", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await assembleInIndonesian(page, desktop, "no identity")
    await changeDashboard(desktop, 'if (sessionStorage.published || location.search !== "?ca=create") throw Error("Unexpected submission")')
    await page.getByText("Bandingkan formulir terverifikasi").click()
    await expect(page.getByRole("row").filter({ hasText: "Kamera" })).toHaveText("KameraTidakTidak")
    await recruiterClick(desktop, "Cancel assessment")
    await expect(page.getByText("Dikonfirmasi belum diterbitkan draft17")).toBeVisible()
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
    try {
      expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").get()).toEqual({ stage: "unpublished", remote_id: "draft17" })
    } finally { db.close() }
    await changeDashboard(desktop, 'if (sessionStorage.published) throw Error("Unexpected Save")')
  })
})

test("an interrupted assessment opening retains intent and blocks a second creation", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop, "interrupted")
    await approve.click()
    await expect(page.getByText(/Assembly stopped/)).toBeVisible({ timeout: 12000 })
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
    try {
      expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").all()).toEqual([
        { stage: "intent", remote_id: null },
      ])
    } finally { db.close() }
    await page.getByRole("button", { name: "Check assessment" }).click()
    await approve.click()
    await expect(page.getByText(/Already attempted/)).toBeVisible({ timeout: 10000 })
    await changeDashboard(desktop, 'if (sessionStorage.opened !== "1") throw Error("Repeated creation")')
  })
})

async function checkPicker(page: Page, desktop: ElectronApplication, problem = "") {
  await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
  await connectPreview(page, desktop)
  await changeDashboard(desktop, `sessionStorage.mode = "picker"; sessionStorage.problem = ${JSON.stringify(problem)}`)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("Module Library").click()
  await page.getByLabel("Assessment title").fill("Synthetic pair")
  await button("Search modules").click()
  for (const id of ["mc", "essay"]) {
    const card = page.getByRole("article").filter({ hasText: "Company · " + id })
    await card.getByRole("checkbox").check()
    await card.getByRole("button").click()
    await expect(page.getByText("Selected · Company · " + id, { exact: true })).toBeVisible()
  }
  await expect(page.getByText("0 questions (partial) · 30 min", { exact: true })).toBeVisible()
  await button("Check assessment").click()
  await expect(button("Check assessment")).toBeEnabled({ timeout: 10000 })
  await changeDashboard(desktop, 'if (location.search.includes("ca=create") || sessionStorage.opened) throw Error("Early opening")')
  return button
}

test("compact picker reads delayed counts by detail identity before approval", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await checkPicker(page, desktop)
    await expect(page.getByText("3 questions · 30 min", { exact: true })).toBeVisible()
  })
})

test("compact picker rejects a different identity in a same-name detail dialog", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const button = await checkPicker(page, desktop, "wrong detail")
    await expect(page.getByText(/Could not check the workspace/)).toBeVisible()
    await expect(button("Approve and assemble")).toHaveCount(0)
  })
})

for (const problem of ["", "filter refresh", "small", "empty", "identity", "wrong order", "proctoring"]) {
  test("compact picker checks numbered slots and ordered identities · " + (problem || "success"), async ({}, info) => {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      const button = await checkPicker(page, desktop, problem)
      await expect(page.getByText(/Count available slots/)).toBeVisible()
      await page.getByLabel("Webcam", { exact: true }).selectOption("No")
      await page.getByLabel("Screen", { exact: true }).selectOption("No")
      await button("Check assessment").click()
      await button("Approve and assemble").click({ timeout: 8000 })
      await expect(page.getByText(problem && problem !== "filter refresh" ? /Assembly stopped/ : /Ready for review/)).toBeVisible({ timeout: 12000 })
      if (problem === "filter refresh") {
        // Background checks must leave the account menu closed during manual review.
        await expect.poll(() => page.evaluate(async () => (await window.recruiter.check()).state)).toBe("review")
        await changeDashboard(desktop, 'if (!document.querySelector("[aria-label=Account]").hidden) throw Error("Covered review")')
        await expect(button("Search modules")).toBeHidden()
        await expect(page.getByText(/Ready for review/)).toBeVisible()
        await changeDashboard(desktop, 'document.querySelector("[aria-label=Account]").textContent="other@example.test"; document.querySelector("header button").click()')
        await expect(page.getByText(/Stopped/)).toBeVisible()
      }
      const added = ["small", "empty"].includes(problem) ? "" : problem === "identity" ? "mc" : "mc,essay"
      await changeDashboard(desktop, `
        if (sessionStorage.opened !== "1" || sessionStorage.published || sessionStorage.stale || (sessionStorage.added || "") !== "${added}") throw Error("Unexpected action")
        if (!sessionStorage.added && document.querySelector('[aria-label="Judul Ujian"]').value !== "Untitled Test") throw Error("Premature title")
      `)
    })
  })
}

async function mixedWorkbook(info: import("@playwright/test").TestInfo, problem: string,
  check: (page: Page, desktop: ElectronApplication) => Promise<void>, language: "en" | "id" = "en") {
  const useIndonesian = language === "id"
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getRow(4).values = ["Mixed", "", "", "No"]
  const modules = book.getWorksheet("Modules")!
  modules.getRow(4).values = ["C", "Untitled Module", "Company"]
  modules.getRow(6).values = ["A", "Untitled Module", "Algobash"]
  for (const [index, ref] of ["First", "Last"].entries()) {
    modules.getRow(5 + 2 * index).values =
      [ref, ref, "New", "Multiple Choice", "", "", "", 20, "English", "Easy", "Logic", "BA", "No", "Yes"]
    book.getWorksheet("Multiple Choice")!.getRow(4 + index).values =
      [ref, ref + "?", "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
  }
  const path = info.outputPath("mixed.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
    await connectPreview(page, desktop)
    await changeDashboard(desktop, `sessionStorage.assembly = "workbook"; sessionStorage.capacity = "15"; sessionStorage.problem = ${JSON.stringify(problem)}`)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 8000 })
    if (useIndonesian) {
      await click("Settings")
      await page.getByLabel("Display language").selectOption("id")
      await click("Kembali")
    }
    await click(useIndonesian ? "Impor Baru" : "New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    await click(useIndonesian ? "Lanjutkan" : "Continue")
    await click(useIndonesian ? "Periksa organisasi" : "Check organization")
    for (const [index, key] of ["company:m1", "algobash:m10"].entries()) {
      await page.getByLabel(useIndonesian ? "Modul yang tersedia" : "Existing module").nth(index).selectOption(key)
      await page.getByLabel(/content could not be verified|kesamaan isi/).nth(index).check()
    }
    await page.getByLabel(useIndonesian ? "Kamera" : "Webcam", { exact: true }).selectOption("No")
    await click(useIndonesian ? "Setujui rencana otomatisasi" : "Approve automation plan")
    await click(useIndonesian ? "Buat modul dan susun asesmen" : "Create modules and assemble assessment")
    await check(page, desktop)
  })
}

async function expectMixedHandoff(desktop: ElectronApplication) {
  await changeDashboard(desktop, `
    if (sessionStorage.creates !== "2" || sessionStorage.opened !== "1" || sessionStorage.published ||
      sessionStorage.added !== "m1,new-1,m10,new-2" || document.querySelector('form [aria-label=Webcam]').checked)
      throw Error("Wrong mixed assessment")
  `)
}

test("Bahasa Indonesia mixed workbook hands off the verified order without publishing", async ({}, info) => {
  await mixedWorkbook(info, "", async (page, desktop) => {
    await expect(page.getByText(/Siap ditinjau di Algobash/)).toBeVisible({ timeout: 18000 })
    await expectMixedHandoff(desktop)
  }, "id")
})

test("mixed workbook hands off the approved interleaved identities once", async ({}, info) => {
  await mixedWorkbook(info, "", async (page, desktop) => {
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 18000 })
    await expectMixedHandoff(desktop)
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.context().browser()!.close()
    })
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
    await expect(page.getByText("Compare verified form")).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Verified module" })).toHaveCount(2)
    await page.getByRole("button", { name: "Recheck publication" }).click()
    await expect(page.getByText(/Sign in directly/)).toBeVisible()
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
  })
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "Run History" }).click()
    await page.getByText(/Publication unconfirmed/).click()
    await expect(page.getByRole("article")).toContainText("New 2 · Reused 2")
    await expect(page.getByRole("article")).toContainText("Check publication in Algobash")
    await expect(page.getByRole("article")).not.toContainText("Assessment published")
  })
})

test("mixed workbook stops before assembly when a verified identity is replaced", async ({}, info) => {
  await mixedWorkbook(info, "replacement", async (page, desktop) => {
    await expect(page.getByText(/Penyusunan dihentikan/)).toBeVisible({ timeout: 18000 })
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "1" || sessionStorage.opened || sessionStorage.published)
        throw Error("Unexpected write after identity drift")
    `)
  }, "id")
})

test("mixed workbook reuses independent work and a verified revision after a second interruption", async ({}, info) => {
  test.setTimeout(90000)
  await mixedWorkbook(info, "wrong key", async (page, desktop) => {
    await expect(page.getByText(/Assembly stopped/)).toBeVisible({ timeout: 18000 })
    const run = page.getByRole("region", { name: "Module progress" })
    await expect(run).toContainText("First · Answer · Expected B · Observed A")
    await expect(run).toContainText("Last · Verified module")
    const noAssembly = () => changeDashboard(desktop, `
      if (sessionStorage.creates !== "2" || sessionStorage.opened || sessionStorage.published)
        throw Error("Premature assembly or duplicate creation")
    `)
    await noAssembly()
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Check organization").click()
    const first = page.getByRole("article").filter({ hasText: "First" })
    await first.getByLabel("Existing module").selectOption("company:new-1")
    await first.getByLabel(/content could not be verified/).check()
    await first.getByLabel(/exclusion of imported questions/).check()
    await expect(first).toContainText("Create a revision with the corrected values")
    await button("Create revision · First v2").click()
    const last = page.getByRole("article").filter({ hasText: "Last" })
    await last.getByLabel("Existing module").selectOption("company:new-2")
    await last.getByLabel(/content could not be verified/).check()
    await last.getByLabel(/exclusion of imported questions/).check()
    const execute = button("Create modules and assemble assessment")
    await expect(execute).toHaveCount(0)
    await button("Approve automation plan").click()
    await expect(execute).toBeVisible()
    await noAssembly()
    await changeDashboard(desktop, 'sessionStorage.problem = "quota after revision"')
    await execute.click()
    await expect(run).toContainText("Quota reached", { timeout: 18000 })
    await expect(run).toContainText("First v2 · Verified module")
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "3" || sessionStorage.opened) throw Error("Premature assembly")
      delete sessionStorage.problem
      document.querySelector("[role=alert]").remove()
    `)
    await button("Check organization").click()
    await first.getByLabel("Existing module").selectOption("company:new-3")
    await first.getByLabel(/content could not be verified/).check()
    await first.getByLabel(/exclusion of imported questions/).check()
    await expect(button("Assemble assessment")).toHaveCount(0)
    await button("Approve automation plan").click()
    await button("Assemble assessment").click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 18000 })
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "3" || sessionStorage.opened !== "1" || sessionStorage.published ||
        sessionStorage.added !== "m1,new-3,m10,new-2" || JSON.parse(sessionStorage["saved:new-3"]).Name !== "First v2")
        throw Error("Verified work was not reused")
    `)
  })
})

test("mixed workbook verifies a reference-based creation before compact picker handoff", async ({}, info) => {
  test.setTimeout(75000)
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile("docs/algobatch-template.xlsx", { ignoreNodes: ["dataValidations"] })
  book.getWorksheet("Assessment")!.getRow(4).values = ["Mixed", "", "No", "No"]
  book.getWorksheet("Modules")!.getRow(4).values = ["E", "Pair", "Company"]
  book.getWorksheet("Modules")!.getRow(5).values =
    ["M", "Logic 12", "New", "Multiple Choice", "", "", "", 15, "English", "Easy", "Logic", "BA"]
  book.getWorksheet("Multiple Choice")!.getRow(4).values =
    ["M", "Choose", "Single", "One", "Two", "Three", "", "", "", "", "", "B"]
  const path = info.outputPath("combined.xlsx")
  await book.xlsx.writeFile(path)
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(() => {
      process.env.ALGOBATCH_OPERATOR = "ada@example.test"
      process.env.ALGOBATCH_REFERENCE_MODULE = "Synthetic"
      process.env.ALGOBATCH_REFERENCE_POSITION = "BA"
    })
    await connectPreview(page, desktop)
    await changeDashboard(desktop, 'sessionStorage.mode = "reference"; sessionStorage.combined = "yes"')
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 16000 })
    await click("New Import")
    await page.locator('input[type=file]').setInputFiles(path)
    await click("Continue")
    await click("Check organization")
    await page.getByLabel("Existing module").selectOption("company:essay", { timeout: 15000 })
    await page.getByLabel(/content could not be verified/).check()
    await click("Approve automation plan")
    await click("Create modules and assemble assessment")
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 30000 })
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "1" || sessionStorage.opened !== "1" || sessionStorage.published ||
        sessionStorage.added !== "essay,fresh" || sessionStorage.touched) throw Error("Wrong picker handoff")
    `)
  })
})

test("mixed workbook resumes after a final quota block without creating any more Modules", async ({}, info) => {
  test.setTimeout(60000)
  await mixedWorkbook(info, "quota after verification", async (page, desktop) => {
    await expect(page.getByText(/Quota reached/)).toBeVisible({ timeout: 20000 })
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "2" || sessionStorage.opened) throw Error("Premature assembly")
      delete sessionStorage.problem
      document.querySelector("[role=alert]").remove()
    `)
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await button("Check organization").click()
    for (const [index, name] of ["First", "Last"].entries()) {
      const row = page.getByRole("article").filter({ hasText: name })
      await row.getByLabel("Existing module").selectOption("company:new-" + (index + 1))
      await row.getByLabel(/content could not be verified/).check()
      await row.getByLabel(/exclusion of imported questions/).check()
    }
    await button("Approve automation plan").click()
    await button("Assemble assessment").click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 15000 })
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "2" || sessionStorage.opened !== "1" || sessionStorage.published ||
        sessionStorage.added !== "m1,new-1,m10,new-2") throw Error("Duplicate creation or wrong order")
    `)
  })
})

test("mixed workbook withdraws verification when an Answer Key changes before assembly", async ({}, info) => {
  await mixedWorkbook(info, "key drift", async (page, desktop) => {
    const run = page.getByRole("region", { name: "Module progress" })
    await expect(run).toContainText("Assembly stopped", { timeout: 18000 })
    await expect(run).toContainText("First · Module content changed")
    await expect(run).toContainText("Last · Verified module")
    await expect(run).toContainText("Verified modules 1/2")
    await changeDashboard(desktop, `
      if (sessionStorage.creates !== "2" || sessionStorage.opened || sessionStorage.published)
        throw Error("Unexpected write after Answer Key drift")
    `)
    await page.getByRole("button", { name: "Check organization" }).click()
    const first = page.getByRole("article").filter({ hasText: "First" })
    await first.getByLabel("Existing module").selectOption("company:new-1")
    await expect(first).toContainText("Create a revision with the corrected values")
  })
})

test("human Save redirects late, wrong list identity requires read-only recheck", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop, "publication")).click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.saves) throw Error("Automated Save"); localStorage.wrong = "1"')
    await recruiterClick(desktop, "Simpan")
    await page.getByRole("button", { name: "Check publication", exact: true }).click({ timeout: 1000 })
    await expect(page.getByText(/Assessment published/)).toHaveCount(0)
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible({ timeout: 6000 })
    await expect.poll(() => desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.evaluate(() => localStorage.views).catch(() => undefined)
    })).toBe("3")
    await page.getByRole("button", { name: "Back", exact: true }).click()
    await page.getByRole("button", { name: "Run History" }).click()
    await expect(page.locator("summary").filter({ hasText: "Hiring / April" })).toContainText("Publication unconfirmed")
    await changeDashboard(desktop, 'delete localStorage.wrong')
    await page.getByRole("button", { name: "Recheck publication" }).click()
    await expect(page.locator("summary").filter({ hasText: "Hiring / April" })).toContainText("Assessment published")
    await changeDashboard(desktop, 'if (sessionStorage.saves !== "1" || Number(localStorage.views) < 2) throw Error("Expected one Save and fresh detail")')
  })
})

test("an unrelated matching detail after an identity-free review cannot confirm publication", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop, "no identity")).click()
    await expect(page.getByText(/Ready for review/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'location.href = "/assessments?assessmentId=draft17"')
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
    await page.getByRole("button", { name: "Recheck publication" }).click()
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
  })
})

for (const [signal, expire] of [
  ["HTTP 401", 'fetch("/session").then(response => { if (response.status !== 401) throw Error() })'],
  ["a session expiry notice", 'document.body.insertAdjacentHTML("beforeend", "<h2>Sesi Anda telah berakhir</h2>")'],
]) {
  test("a missed redirect retains confirmation and clears comparisons after " + signal, async ({}, info) => {
    await withDesktop(info.outputPath("profile"), async (page, desktop) => {
      await (await prepareAssembly(page, desktop, "stayed")).click()
      await expect(page.getByText(/Ready for review/)).toBeVisible({ timeout: 12000 })
      await recruiterClick(desktop, "Simpan")
      await expect(page.getByText(/Assessment published/)).toBeVisible({ timeout: 8000 })
      await changeDashboard(desktop, 'if (!document.querySelector("form") || sessionStorage.saves !== "1") throw Error("Form lost or resubmitted")')
      const comparison = page.getByText("Compare verified form")
      await expect(comparison).toBeVisible()
      await changeDashboard(desktop, expire)
      await expect(comparison).toHaveCount(0)
      const status = await page.evaluate(() => window.recruiter.check())
      expect(status.publication?.outcome).toBe("published")
      expect(status.publication?.comparisons.length).toBe(0)
      await desktop.evaluate(async () => {
        const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
        await recruiterPage.close()
      })
      await expect(page.getByText(/Could not check Algobash/)).toBeVisible()
      await expect(page.getByText(/Assessment published/)).toBeVisible()
      const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
      try {
        expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").get()).toEqual({ stage: "published", remote_id: "draft17" })
      } finally { db.close() }
    })
  })
}

test("failed Save on an ID-less form cannot adopt an older matching Assessment", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop, "no identity")).click()
    await expect(page.getByText(/Ready for review/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, `
      document.querySelector("form").onsubmit = event => {
        event.preventDefault()
        document.body.insertAdjacentHTML("beforeend", "<p>Save failed</p>")
      }
    `)
    await recruiterClick(desktop, "Simpan")
    await changeDashboard(desktop, 'if (!document.body.innerText.includes("Save failed")) throw Error("Expected failed Save")')
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.goto("https://team2.algobash.com/assessments?assessmentId=draft17")
    })
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
    await page.getByRole("button", { name: "Recheck publication" }).click()
    await expect(page.getByText(/Publication unconfirmed/)).toBeVisible()
    const db = new DatabaseSync(info.outputPath("profile", "algobatch.sqlite"), { readOnly: true })
    try {
      expect(db.prepare("SELECT stage, remote_id FROM assessment_attempts").get()).toEqual({ stage: "unconfirmed", remote_id: null })
    } finally { db.close() }
  })
})

test("an ID-less form can identify the Assessment directly opened by human Save", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop, "no identity")).click()
    await expect(page.getByText(/Ready for review/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, `
      document.querySelector("form").onsubmit = event => {
        event.preventDefault()
        location.href = "/assessments?assessmentId=draft17"
      }
    `)
    await recruiterClick(desktop, "Simpan")
    await expect(page.getByText("Assessment published draft17")).toBeVisible()
  })
})

for (const language of ["en", "id"] as const) {
  const id = language === "id"
  test("pause at a Module boundary and resume after checking saved content" + (id ? " (id)" : " (en)"), async ({}, info) => {
    await batch(info, [2, 1], "resume", async (page, desktop) => {
      await page.getByRole("button", { name: id ? "Jeda proses" : "Pause Run" }).click({ timeout: 5000 })
      await expect(page.getByRole("status").filter({ hasText: /Workbook approved on this device|Buku kerja disetujui di perangkat ini/ })).toHaveCount(0)
      await expect(page.getByText(id ? /Proses dijeda/ : /Run paused/)).toBeVisible({ timeout: 15000 })
      await changeDashboard(desktop, 'if (sessionStorage.creates !== "1" || !sessionStorage["saved:new-1"]) throw Error()')
      await page.getByRole("button", { name: id ? "Lanjutkan proses" : "Resume Run" }).click()
      await expect(page.getByText(id ? "Modul terverifikasi 2/2 · Soal 3/3" : "Verified modules 2/2 · Questions 3/3")).toBeVisible({ timeout: 15000 })
      await changeDashboard(desktop, 'if (sessionStorage.creates !== "2" || !sessionStorage["saved:new-2"]) throw Error()')
    }, language)
  })
}

test("cancel keeps verified work and leaves remaining Modules untouched", async ({}, info) => {
  await batch(info, [2, 1], "drift", async (page, desktop) => {
    await page.getByRole("button", { name: "Batalkan proses" }).click()
    await expect(page.getByText(/Proses dibatalkan/)).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole("link", { name: "Modul terverifikasi" })).toHaveCount(1)
    await expect(page.getByRole("button", { name: "Lanjutkan proses" })).toHaveCount(0)
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "1" || !sessionStorage["saved:new-1"]) throw Error()')
  }, "id")
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "Riwayat Proses" }).click()
    await page.locator("summary").filter({ hasText: "Dibatalkan" }).click()
    await expect(page.getByRole("article")).toContainText("Batch 2 · Dibatalkan sebelum dimulai")
    await expect(page.getByRole("article")).toContainText("Terverifikasi 1/2")
    await expect(page.getByRole("button", { name: "Unduh laporan" })).toBeVisible()
  })
})

test("resume stops before further writes if a verified Answer Key changed", async ({}, info) => {
  await batch(info, [2, 1], "resume", async (page, desktop) => {
    await page.getByRole("button", { name: "Pause Run" }).click()
    await expect(page.getByText(/Run paused/)).toBeVisible({ timeout: 15000 })
    await changeDashboard(desktop, `{
      const saved = JSON.parse(sessionStorage["saved:new-1"])
      saved.questions[0].answer = 0
      sessionStorage["saved:new-1"] = JSON.stringify(saved)
    }`)
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("alert").first()).toContainText("Answer · Expected B · Observed A", { timeout: 15000 })
    await expect(page.getByText(/Run stopped/)).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "1") throw Error("Continued after drift")')
  })
})

async function crashDesktop(desktop: ElectronApplication) {
  // Crash this disposable Electron process without running shutdown handlers.
  const closed = new Promise<void>(resolve => desktop.once("close", () => resolve()))
  // AppImage launches Electron through a wrapper that must survive to clean up.
  const mainPid = await desktop.evaluate(() => process.pid)
  expect(process.kill(mainPid, "SIGKILL")).toBe(true)
  await closed
}

test("Multiple Choice restart verifies manual completion after position selection without writes", async ({}, info) => {
  test.setTimeout(60000)
  await singleModule(info, async (page, desktop) => {
    await changeDashboard(desktop, 'sessionStorage.fault = "waiting module"')
    await page.getByRole("button", { name: "Create and verify module" }).click()
    await expect.poll(() => desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.evaluate(() => sessionStorage.pickerSaved)
    }).catch(() => undefined), { timeout: 12000 }).toBe("new-1")
    await crashDesktop(desktop)
  })
  await singleModule(info, async (page, desktop) => {
    const manual = {
      Name: "Logic 12", Minutes: "20", Description: "Sample", Instructions: "Pick one",
      Language: "English", Difficulty: "Easy", Category: "Logic", Positions: "BA",
      "Randomize Questions": "No", "Randomize Options": "Yes",
      prompt: "Choose λ\n  x", Scoring: "Single", A: "One", B: "Two", C: "Three", answer: 1,
    }
    await desktop.evaluate(() => { process.env.CONFLICT = "stale" })
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("alert")).toContainText("clear the reservation", { timeout: 12000 })
    await desktop.evaluate(() => { delete process.env.CONFLICT })
    await changeDashboard(desktop, 'sessionStorage["saved:new-1"] = ' + JSON.stringify(JSON.stringify(manual)))
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=new-1$/, { timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage.pickerSaved || sessionStorage.saveClicks) throw Error("Repeated write")')
  }, false, true)
})

for (const timing of ["before", "after"]) {
  test("restart " + timing + " Module save never repeats creation or save", async ({}, info) => {
    test.setTimeout(60000)
    let record: string | undefined
    await singleModule(info, async (page, desktop) => {
      await changeDashboard(desktop, 'sessionStorage.fault = "' + (timing === "before" ? "waiting module" : "silent") + '"')
      await page.getByRole("button", { name: "Create and verify module" }).click()
      await expect.poll(() => desktop.evaluate(async (_, timing) => {
        const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
        return recruiterPage.evaluate(timing => !!sessionStorage[timing === "before" ? "pickerSaved" : "saved:new-1"], timing)
      }, timing).catch(() => false), { timeout: 10000 }).toBe(true)
      record = await desktop.evaluate(async () => {
        const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
        return recruiterPage.evaluate(() => sessionStorage["saved:new-1"])
      })
      expect(!!record).toBe(timing === "after")
      await crashDesktop(desktop)
    })
    await withDesktop(info.outputPath("profile"), async page => {
      await page.getByRole("button", { name: "Run History" }).click()
      await page.locator("summary").filter({ hasText: "Partial" }).click()
      await expect(page.getByRole("article")).toContainText("Started · Result unknown")
      await expect(page.getByRole("link", { name: "Logic 12" })).toHaveAttribute("href", /show=new-1$/)
    })
    await singleModule(info, async (page, desktop) => {
      if (record) await changeDashboard(desktop, 'sessionStorage["saved:new-1"] = ' + JSON.stringify(record))
      await page.getByRole("button", { name: "Resume Run" }).click()
      await expect(page.getByRole("button", { name: "Check organization" })).toBeEnabled({ timeout: 12000 })
      if (record) await expect(page.getByRole("link", { name: "Verified module" })).toBeVisible({ timeout: 12000 })
      else await expect(page.getByRole("alert")).toContainText("Possible unfinished module")
      await changeDashboard(desktop, 'if (sessionStorage.creates || sessionStorage.pickerSaved || sessionStorage.saveClicks) throw Error("Repeated write")')
    }, false, true)
  })
}

test("a read-back outage waits after two retries and resumes without another save", async ({}, info) => {
  await singleModule(info, async (page, desktop) => {
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      let reads = 0
      await recruiterPage.route("**/modules/edit/weighted?*", route => {
        if (!reads++) return route.fallback()
        return route.fulfill({ status: 503, contentType: "text/html", body: "<p>Unavailable</p>" })
      })
      Object.assign(globalThis, { readCount: () => reads - 1 })
    })
    await page.getByRole("button", { name: "Create and verify module" }).click()
    await expect(page.getByRole("alert")).toContainText("Could not verify", { timeout: 15000 })
    expect(await desktop.evaluate(() => (globalThis as unknown as { readCount(): number }).readCount())).toBe(3)
    await desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      await recruiterPage.unroute("**/modules/edit/weighted?*")
    })
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("link", { name: "Verified module" })).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "1" || sessionStorage.saveClicks !== "1") throw Error()')
  })
})

test("pause a library Run before opening the Assessment and resume with the same selection", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    const approve = await prepareAssembly(page, desktop)
    await approve.click()
    await page.getByRole("button", { name: "Pause Run" }).click({ timeout: 4000 })
    await expect(page.getByText(/Run paused/)).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.opened) throw Error("Early creation")')
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.opened !== "1" || sessionStorage.published) throw Error()')
  })
})

test("after restart a matching Assessment is checked without opening or publishing again", async ({}, info) => {
  test.setTimeout(60000)
  const profile = info.outputPath("profile")
  await withDesktop(profile, async (page, desktop) => {
    await (await prepareAssembly(page, desktop, "publication")).click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 12000 })
    await recruiterClick(desktop, "Simpan")
    await changeDashboard(desktop, 'if (sessionStorage.saves !== "1") throw Error()')
  })
  await withDesktop(profile, async (page, desktop) => {
    await desktop.evaluate(() => { process.env.ALGOBATCH_OPERATOR = "ada@example.test" })
    await connectPreview(page, desktop)
    // The fresh Chromium context must see the record saved before restart.
    await changeDashboard(desktop, 'sessionStorage.assembly = "pair"; sessionStorage.capacity = "15"; localStorage.hasAssessment = "yes"')
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("Module Library")
    await page.getByLabel("Assessment title").fill("Hiring / April")
    await click("Check assessment")
    await page.getByLabel("Webcam", { exact: true }).selectOption("No")
    await page.getByLabel("Screen", { exact: true }).selectOption("No")
    await page.getByLabel("Randomize Questions", { exact: true }).selectOption("Yes")
    await page.getByLabel("Deadline", { exact: true }).fill("2028-02-29")
    await click("Check assessment")
    await click("Approve and assemble")
    await expect(page.getByText(/Assessment published/)).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.opened || sessionStorage.saves || !localStorage.views) throw Error()')
  })
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await page.getByRole("button", { name: "Run History" }).click()
    await page.getByText(/Assessment published/).click()
    await expect(page.getByRole("article")).toHaveCount(1)
    await expect(page.getByRole("article")).toContainText("New 0 · Reused 2")
    await expect(page.getByRole("link", { name: "Hiring / April" })).toHaveAttribute("href", /assessments\?assessmentId=/)
  })
})

test("session expiry blocks resume until reauthentication and preserves the saved Module", async ({}, info) => {
  test.setTimeout(60000)
  await batch(info, [2, 1], "resume", async (page, desktop) => {
    await page.getByRole("button", { name: "Pause Run" }).click()
    await expect(page.getByText(/Run paused/)).toBeVisible({ timeout: 15000 })
    await changeDashboard(desktop, 'fetch("/session")')
    const resume = page.getByRole("button", { name: "Resume Run" })
    await expect(resume).toBeDisabled()
    await changeDashboard(desktop, `{
      if (sessionStorage.creates !== "1") throw Error()
      document.body.innerHTML = '<input type=password><button onclick="dashboard()">Log in</button>'
    }`)
    await expect.poll(() => page.evaluate(async () => (await window.recruiter.check()).state)).toBe("paused")
    await recruiterClick(desktop, "Log in")
    await resume.click()
    await expect(page.getByText("Verified modules 2/2 · Questions 3/3")).toBeVisible({ timeout: 15000 })
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "2" || sessionStorage.saveClicks !== "2") throw Error()')
  })
})

test("restart restores only the captured unfinished Essay with untouched defaults", async ({}, info) => {
  test.setTimeout(60000)
  await essayModule(info, "unfinished", async (_, desktop) => {
    await expect.poll(() => desktop.evaluate(async () => {
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      return recruiterPage.evaluate(() => sessionStorage.saves)
    }).catch(() => undefined), { timeout: 12000 }).toBe("1")
    await crashDesktop(desktop)
  })
  await essayModule(info, "recover", async (page, desktop) => {
    await page.getByRole("button", { name: "Resume Run" }).click()
    await expect(page.getByRole("link", { name: "Verified module" })).toHaveAttribute("href", /moduleId=essay-1$/, { timeout: 15000 })
    await changeDashboard(desktop, `if (sessionStorage.creates || sessionStorage.saves !== "1" ||
      sessionStorage.reloaded !== "?moduleId=essay-1") throw Error("Expected restoration of the same Essay")`)
  })
})

test("Settings clears saved recovery independently of history and originals", async ({}, info) => {
  const profile = info.outputPath("profile")
  const source = info.outputPath("original.xlsx")
  const bytes = await readFile("docs/algobatch-sample.xlsx")
  await writeFile(source, bytes)
  await withRecoveryDesktop(profile, async page => {
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("New Import")
    await chooseWorkbook(page, "Choose workbook", source)
    await click("Modules · Row 4 · Instructions")
    await page.getByRole("textbox").fill("private fixture")
    await click("Apply correction")
    await expect(page.getByText(/Changes saved on this device/)).toBeVisible()
    await click("Back")
    await click("Settings")
    await expect(page.getByText("Recovery data · 1")).toBeVisible()
    expect((await readFile(resolve(profile, "algobatch.sqlite"))).includes("private fixture")).toBe(false)
    await page.getByLabel("Display language").selectOption("id")
    await click("Hapus data pemulihan")
    await click("Konfirmasi penghapusan")
    await expect(page.getByText("Data pemulihan · 0")).toBeVisible()
    await click("Kembali")
    await click("Impor Baru")
    await chooseWorkbook(page, "Pilih buku kerja", source)
    await expect(page.getByRole("button", { name: "Modules · Baris 4 · Instructions" })).toHaveText("")
    expect(await readFile(source)).toEqual(bytes)
  })
})

test("completion offers corrected export, keeps edits on cancellation and clears only the app copy", async ({}, info) => {
  const copy = info.outputPath("download.xlsx")
  await singleModule(info, async (page, desktop) => {
    await desktop.evaluate(() => {
      const channels = process.getBuiltinModule("diagnostics_channel")
      const external: string[] = []
      Object.assign(globalThis, { external })
      for (const name of ["http.client.request.start", "undici:request:create"]) {
        channels.subscribe(name, () => external.push(name))
      }
      const { recruiterPage } = globalThis as unknown as { recruiterPage: Page }
      recruiterPage.context().on("request", request => {
        const origin = new URL(request.url()).origin
        if (origin !== "https://team2.algobash.com") external.push(origin)
      })
    })
    const original = await readFile(info.outputPath("single.xlsx"))
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 5000 })
    await click("Create and verify module")
    await expect(page.getByRole("link", { name: "Verified module" })).toBeVisible({ timeout: 12000 })
    await desktop.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true, filePath: "" })
    })
    await click("Export and clear workbook")
    await expect(page.getByRole("button", { name: "Export and clear workbook" })).toBeEnabled()
    await expect.poll(() => page.evaluate(async () => (await window.preferences.localData()).recovery)).toBe(1)
    await desktop.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, copy)
    await click("Export and clear workbook")
    await expect(page.getByRole("button", { name: "Choose workbook" })).toBeVisible()
    expect(await page.evaluate(() => window.preferences.localData())).toMatchObject({ recovery: 0, history: 1 })
    expect(await readFile(info.outputPath("single.xlsx"))).toEqual(original)
    await click("Back")
    await click("Settings")
    await click("Delete run history")
    await click("Confirm deletion")
    await expect(page.getByText("Run history · 0")).toBeVisible()
    expect(await page.evaluate(() => window.recruiter.attempt("Logic 12"))).toMatchObject({ url: expect.stringContaining("moduleId=new-1") })
    expect(await desktop.evaluate(() => (globalThis as unknown as { external: string[] }).external)).toEqual([])
    const exported = new ExcelJS.Workbook()
    await exported.xlsx.readFile(copy)
    expect(exported.getWorksheet("Modules")!.getCell("P4").text).toBe("Edited instructions")
  }, false, false, "Edited instructions")
})

test("startup expires old diagnostics and Settings removes current files without sending local history", async ({}, info) => {
  const profile = info.outputPath("profile")
  const directory = info.outputPath("profile", "diagnostics")
  const networkLog = info.outputPath("network.json")
  await mkdir(directory, { recursive: true })
  for (const file of ["failure-1.png", "failure-2.png", "technical-1.log", "technical-2.log", "download.txt"]) {
    const path = resolve(directory, file)
    await writeFile(path, "synthetic")
    if (file.includes("-1.")) await utimes(path, 0, 0)
  }
  const { RunHistory } = await import("../src/run-history")
  const db = new DatabaseSync(resolve(profile, "algobatch.sqlite"))
  try {
    new RunHistory(db).start("workbook:1", { modules: [], title: "Private fixture title" })
  } finally { db.close() }
  await withDesktop(profile, async page => {
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("Run History")
    await expect(page.getByText(/Private fixture title/)).toBeVisible()
    for (const file of ["failure-1.png", "technical-1.log"]) {
      await expect(stat(resolve(directory, file))).rejects.toMatchObject({ code: "ENOENT" })
    }
    await click("Back")
    await click("Settings")
    for (const [name, file] of [["failure screenshots", "failure-2.png"], ["technical logs", "technical-2.log"]]) {
      await click("Delete " + name)
      await click("Confirm deletion")
      await expect.poll(async () => stat(resolve(directory, file)).then(() => true, () => false)).toBe(false)
    }
    await expect(page.getByText("Run history · 1")).toBeVisible()
    expect(await readFile(resolve(directory, "download.txt"), "utf8")).toBe("synthetic")
    if (process.platform !== "win32") expect((await stat(resolve(profile, "algobatch.sqlite"))).mode & 0o777).toBe(0o600)
    const error = await page.evaluate(() => window.workbook.saveChanges("a".repeat(64), "private-answer-key")
      .catch(error => String(error)))
    expect(error).toContain("Workbook recovery unavailable")
    expect(error).not.toContain("private-answer-key")
  }, `--log-net-log=${networkLog}`)
  const { events } = JSON.parse(await readFile(networkLog, "utf8"))
  expect(events.length).toBeGreaterThan(0)
  expect(events.filter((event: { params?: { url?: string } }) => /^(https?|wss?):/i.test(event.params?.url ?? ""))).toEqual([])
})

test("clearing paused recovery requires fresh choices and preserves the created Module", async ({}, info) => {
  await batch(info, [2, 1], "resume", async (page, desktop) => {
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 6000 })
    await click("Pause Run")
    await expect(page.getByText(/Run paused/)).toBeVisible({ timeout: 15000 })
    await click("Back")
    await click("Settings")
    await click("Delete recovery data")
    await click("Confirm deletion")
    await expect(page.getByText("Recovery data · 0")).toBeVisible()
    await click("Back")
    await click("New Import")
    await expect(page.getByRole("button", { name: "Resume Run" })).toHaveCount(0)
    await click("Check organization")
    await expect(page.getByText(/repeat your approved choices/)).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.creates !== "1" || !sessionStorage["saved:new-1"]) throw Error()')
  })
})

test("unreadable edits can be deleted even with unavailable diagnostic storage", async ({}, info) => {
  const profile = info.outputPath("profile")
  const file = resolve("docs/algobatch-sample.xlsx")
  const { createHash } = await import("node:crypto")
  const key = createHash("sha256").update(await readFile(file)).digest("hex")
  await withDesktop(profile, async page => {
    const db = new DatabaseSync(resolve(profile, "algobatch.sqlite"))
    try {
      db.prepare("INSERT INTO workbook_changes VALUES (?, ?, ?)").run(key, "os:unreadable", Date.now() + 86400000)
    } finally { db.close() }
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 3000 })
    await click("New Import")
    await chooseWorkbook(page, "Choose workbook", file)
    await expect(page.getByText(/Could not load saved changes/)).toBeVisible()
    await click("Delete recovery data")
    await click("Confirm deletion")
    await expect(page.getByText(/Recovery data deleted/)).toBeVisible()
    expect(await page.evaluate(key => window.workbook.readChanges(key), key)).toBeNull()
    const directory = resolve(profile, "diagnostics")
    await mkdir(directory, { recursive: true })
    if (process.platform !== "win32") await chmod(directory, 0)
    try {
      await click("Back")
      await click("Settings")
      await expect(page.getByText("Recovery data · 0")).toBeVisible()
      if (process.platform !== "win32") await expect(page.getByText("Technical logs · Unavailable")).toBeVisible()
    } finally {
      if (process.platform !== "win32") await chmod(directory, 0o700)
    }
  })
})

test("Bahasa Indonesia offers export before confirmed discard on completion", async ({}, info) => {
  await singleModule(info, async page => {
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("Buat dan verifikasi modul")
    await expect(page.getByRole("button", { name: "Ekspor dan hapus buku kerja" })).toBeVisible({ timeout: 12000 })
    await click("Hapus tanpa mengekspor")
    await click("Batal")
    await click("Hapus tanpa mengekspor")
    await click("Konfirmasi penghapusan")
    await expect(page.getByRole("button", { name: "Pilih buku kerja" })).toBeVisible()
    expect(await page.evaluate(() => window.preferences.localData())).toMatchObject({ recovery: 0, history: 1 })
  }, true)
})

test("without secure storage corrections stay in memory and can still be exported", async ({}, info) => {
  const profile = info.outputPath("profile")
  const copy = info.outputPath("export.xlsx")
  await withDesktop(profile, async (page, desktop) => {
    await desktop.evaluate(({ safeStorage, dialog }, filePath) => {
      if (process.platform !== "linux") safeStorage.isEncryptionAvailable = () => false
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, copy)
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
    await click("New Import")
    await chooseWorkbook(page, "Choose workbook", resolve("docs/algobatch-sample.xlsx"))
    await click("Modules · Row 4 · Instructions")
    await page.getByRole("textbox").fill("sensitive correction")
    await click("Apply correction")
    await expect(page.getByRole("alert")).toContainText("Export a copy before closing")
    expect(await page.evaluate(() => window.preferences.localData())).toMatchObject({ recovery: 0 })
    expect((await readFile(resolve(profile, "algobatch.sqlite"))).includes("sensitive correction")).toBe(false)
    await click("Export copy")
    await expect(page.getByText("Copy saved.")).toBeVisible()
    const exported = new ExcelJS.Workbook()
    await exported.xlsx.readFile(copy)
    expect(exported.getWorksheet("Modules")!.getCell("P4").text).toBe("sensitive correction")
  }, "--password-store=basic")
})

test("revocation during a verified session disables library actions and clears the local session", async ({}, info) => {
  const profile = info.outputPath("profile")
  await withRecoveryDesktop(profile, async (page, desktop) => {
    await connectPreview(page, desktop)
    await page.getByRole("button", { name: "Module Library" }).click()
    await expect(page.getByLabel("Assessment title")).toBeVisible()
    await activationFixture(desktop, true)
    await page.getByRole("button", { name: "Search modules" }).click()
    await expect(page.getByText(/revoked/)).toBeVisible()
    await expect(page.getByRole("button", { name: "Search modules" })).toBeDisabled()
    await expect(page.getByLabel("Assessment title")).toHaveCount(0)
    await expect.poll(() => desktop.evaluate(() =>
      (globalThis as unknown as { recruiterPage: Page }).recruiterPage.isClosed())).toBe(true)
  })
  await expect(readFile(join(profile, "recruiter.bin"))).rejects.toMatchObject({ code: "ENOENT" })
})

test("Assessment Review warns on renewal loss and recovers without reopening the form", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop)).click()
    await expect(page.getByText(/Ready for review in Algobash/)).toBeVisible({ timeout: 12000 })
    await desktop.evaluate(() => { process.env.FAIL_COORDINATION = "renew" })
    await page.evaluate(() => window.recruiter.checkDevice())
    await expect(page.getByText(/Could not renew the reservation/)).toBeVisible()
    await desktop.evaluate(() => { delete process.env.FAIL_COORDINATION })
    await page.evaluate(() => window.recruiter.checkDevice())
    await expect(page.getByText(/Could not renew the reservation/)).toHaveCount(0)
    await recruiterClick(desktop, "Cancel assessment")
    await expect(page.getByText(/Confirmed unpublished/)).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.opened !== "1" || sessionStorage.published) throw Error()')
  })
})

test("a device service outage pauses access without losing the unsaved Assessment Review", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await (await prepareAssembly(page, desktop)).click()
    const ready = page.getByText(/Ready for review in Algobash/)
    await expect(ready).toBeVisible({ timeout: 12000 })
    await desktop.evaluate(() => { globalThis.fetch = async () => new Response(null, { status: 503 }) })
    await page.getByRole("button", { name: "Check publication" }).click()
    await expect(page.getByText(/Could not check device access/)).toBeVisible()
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
    await activationFixture(desktop)
    await page.getByRole("button", { name: "Retry" }).click()
    await expect(ready).toBeVisible()
    await changeDashboard(desktop, 'if (sessionStorage.opened !== "1" || sessionStorage.published) throw Error()')
  })
})

test("a single Module stops before allocation when authorization drops after approval", async ({}, info) => {
  await essayModule(info, "access", async (page, desktop) => {
    await page.getByRole("button", { name: "Approve automation plan" }).click()
    const create = page.getByRole("button", { name: "Create and verify module" })
    await expect(create).toBeEnabled()
    await desktop.evaluate(() => {
      const allowed = globalThis.fetch
      globalThis.fetch = async (...args) => {
        if (String(args[0]).endsWith("/coordinate") && JSON.parse(String(args[1]?.body)).action === "reserve") {
          globalThis.fetch = async () => new Response(null, { status: 503 })
        }
        return allowed(...args)
      }
    })
    await create.click()
    await expect(page.getByText("Essay 21 · Not started")).toBeVisible({ timeout: 12000 })
    await changeDashboard(desktop, 'if (sessionStorage.creates) throw Error("Unexpected creation")')
  })
})

test("offline workbook validation remains available during a coordination outage", async ({}, info) => {
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await activationFixture(desktop)
    await activate(page)
    await expect(page.getByLabel("Recruiter email")).toBeVisible({ timeout: 20000 })
    await desktop.evaluate(() => { globalThis.fetch = async () => new Response(null, { status: 503 }) })
    await page.evaluate(() => window.recruiter.checkDevice())
    await expect(page.getByText(/Could not check device access/)).toBeVisible()
    await page.getByRole("button", { name: "New Import" }).click()
    await chooseWorkbook(page, "Choose workbook", resolve("docs/algobatch-template.xlsx"))
    await expect(page.getByText("No data. Add modules from row 4 before starting a run.")).toBeVisible()
  })
})

test("an incompatible build keeps activation and offline preparation", async ({}, info) => {
  await withDesktop(info.outputPath("blocked"), async (page, desktop) => {
    await activationFixture(desktop)
    await activate(page)
    await expect(page.getByLabel("Recruiter email")).toBeVisible({ timeout: 20000 })
    await desktop.evaluate(() => { process.env.BLOCK_BUILD = "1" })
    await page.getByLabel("Recruiter email").fill("ada@example.test")
    await page.getByRole("button", { name: "Connect to Algobash" }).click()
    await expect(page.getByText(/Update Algobatch in Settings/)).toBeVisible()
    await expect(page.getByLabel("Recruiter email")).toHaveCount(0)
    await page.getByRole("button", { name: "New Import" }).click()
    await chooseWorkbook(page, "Choose workbook", resolve("docs/algobatch-sample.xlsx"))
    await expect(page.getByRole("heading", { name: "Multiple Choice (2)" })).toBeVisible()
    await desktop.evaluate(() => { delete process.env.BLOCK_BUILD })
    await page.reload()
    await expect(page.getByLabel("Recruiter email")).toBeVisible()
  })
})

test("an incompatible build explains the block during a connected import", async ({}, info) => {
  await withRecoveryDesktop(info.outputPath("profile"), async (page, desktop) => {
    await connectPreview(page, desktop)
    await page.getByRole("button", { name: "New Import" }).click()
    await desktop.evaluate(() => { process.env.BLOCK_BUILD = "1" })
    await page.evaluate(() => window.recruiter.checkDevice())
    await expect(page.getByText(/Update Algobatch in Settings/)).toBeVisible()
    await page.getByRole("button", { name: "Back" }).click()
    await page.getByRole("button", { name: "Module Library" }).click()
    await expect(page.getByRole("button", { name: "Search modules" })).toBeDisabled()
  })
})

test("Settings rejects an invalid update in both languages", async ({}, info) => {
  const file = info.outputPath("invalid.algobatch")
  await writeFile(file, "broken")
  await withDesktop(info.outputPath("profile"), async (page, desktop) => {
    await desktop.evaluate(({ dialog, shell }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      shell.showItemInFolder = () => { process.env.REVEALED = "1" }
    }, file)
    await page.getByRole("button", { name: "Settings" }).click()
    await page.getByRole("button", { name: "Verify update" }).click({ timeout: 3000 })
    const keyed = process.env.ALGOBATCH_UPGRADE === "stage" || !!process.env.ALGOBATCH_UPDATE_PUBLIC_KEY
    await expect(page.getByText(keyed ? /Nothing was installed/ : /Could not verify updates with this build/)).toBeVisible()
    await page.getByLabel("Display language").selectOption("id")
    await page.getByRole("button", { name: "Verifikasi pembaruan" }).click()
    await expect(page.getByText(keyed ? /Tidak ada yang dipasang/ : /Gagal memverifikasi pembaruan dengan versi ini/)).toBeVisible()
    expect(await desktop.evaluate(() => process.env.REVEALED)).toBeUndefined()
  })
})

if (process.env.ALGOBATCH_UPGRADE) test("native upgrade preserves activation and local records", async () => {
  test.setTimeout(90000)
  const profile = resolve("release/previous/profile")
  const downloads = resolve("release/previous/downloads")
  await withDesktop(profile, async (page, desktop) => {
    await activationFixture(desktop)
    const version = await desktop.evaluate(({ app }) => app.getVersion())
    if (process.env.ALGOBATCH_UPGRADE === "stage") {
      expect(version).toBe("0.1.0")
      await activate(page)
      await expect(page.getByLabel("Recruiter email")).toBeVisible({ timeout: 20000 })
      await page.evaluate(() => window.roles.save("Project Manager", "PjM"))
      await mkdir(downloads, { recursive: true })
      const files = (await readdir("release")).filter(name => name.endsWith(".algobatch"))
      expect(files).toHaveLength(1)
      await desktop.evaluate(({ app, dialog, shell }, { file, downloads }) => {
        app.setPath("downloads", downloads)
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
        shell.showItemInFolder = path => { process.env.REVEALED = path }
      }, { file: resolve("release", files[0]), downloads })
      await page.getByRole("button", { name: "Settings" }).click()
      await page.getByRole("button", { name: "Verify update" }).click()
      await expect(page.getByText(/Verified in Downloads/)).toBeVisible({ timeout: 45000 })
      const path = await desktop.evaluate(() => process.env.REVEALED!)
      expect(path.startsWith(downloads)).toBe(true)
      expect((await stat(path)).size).toBeGreaterThan(0)
      await page.getByLabel("Display language").selectOption("id")
      await expect(page.getByRole("heading", { name: "Pengaturan" })).toBeVisible()
    } else {
      expect(version).toBe(JSON.parse(await readFile("package.json", "utf8")).version)
      await page.reload()
      await expect(page.getByLabel("Email perekrut")).toBeVisible()
      expect(await page.evaluate(() => window.workbook.readChanges("d".repeat(64)))).toBe('["saved correction"]')
      expect(await page.evaluate(() => window.roles.list())).toMatchObject([{ abbreviation: "PjM", name: "Project Manager" }])
    }
  })
  if (process.env.ALGOBATCH_UPGRADE === "stage") {
    // Restore the original five-column checkpoint schema and a pre-encryption draft.
    const db = new DatabaseSync(join(profile, "algobatch.sqlite"))
    try {
      db.exec("ALTER TABLE module_creation ADD COLUMN run_id INTEGER")
      db.prepare("INSERT INTO workbook_changes VALUES (?, ?, ?)").run(
        "d".repeat(64), '["saved correction"]', Date.now() + 86400000)
    } finally { db.close() }
  }
})
