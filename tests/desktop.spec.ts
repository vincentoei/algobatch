import { _electron, expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

const executable = {
  win32: "win-unpacked/Algobatch.exe",
  darwin: `mac${process.arch === "arm64" ? "-arm64" : ""}/Algobatch.app/Contents/MacOS/Algobatch`,
  linux: "linux-unpacked/algobatch",
}

test("packaged Dashboard navigates offline and marks unavailable actions", async ({}, testInfo) => {
  const networkLog = testInfo.outputPath("network.json")
  const desktop = await _electron.launch({
    chromiumSandbox: true,
    executablePath: process.env.ALGOBATCH_EXECUTABLE ?? resolve("release", executable[process.platform as keyof typeof executable]),
    args: [
      `--user-data-dir=${testInfo.outputPath("profile")}`,
      `--log-net-log=${networkLog}`,
    ],
  })
  try {
    expect(await desktop.evaluate(({ app }) => app.isPackaged)).toBe(true)
    const page = await desktop.firstWindow()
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
      ["Settings", "Change language"],
    ]) {
      await page.getByRole("button", { name: destination, exact: true }).click()
      await expect(page.getByRole("heading", { name: destination })).toBeVisible()
      await expect(page.getByRole("button", { name: action })).toBeDisabled()
      await expect(page.getByText("Unavailable in this version")).toBeVisible()
      await page.getByRole("button", { name: "Back" }).click()
      await expect(dashboard).toBeVisible()
    }
  } finally {
    await desktop.close()
  }

  // Chromium starts logging before Playwright can attach to the first window.
  const { events } = JSON.parse(await readFile(networkLog, "utf8"))
  const urls: string[] = events.flatMap((event: { params?: { url?: string } }) =>
    event.params?.url ? [event.params.url] : [],
  )
  expect(events.length).toBeGreaterThan(0)
  expect(urls.filter(url => /^(https?|wss?):/i.test(url))).toEqual([])
})
