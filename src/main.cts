import { app, BrowserWindow, dialog, ipcMain, Menu, session } from "electron"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Language } from "./preload.cjs"

function withPreferences<T>(operation: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(join(app.getPath("userData"), "algobatch.sqlite"))
  try {
    db.exec("CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    return operation(db)
  } finally {
    db.close()
  }
}

function registerPreferences() {
  ipcMain.handle("language:read", (): Language => withPreferences(db => {
    const row = db.prepare("SELECT value FROM preferences WHERE key = 'displayLanguage'").get()
    return row?.value === "id" ? "id" : "en"
  }))
  ipcMain.handle("language:save", (event, language: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || (language !== "en" && language !== "id")) {
      throw new Error("Invalid language request")
    }
    withPreferences(db => {
      db.prepare(`INSERT INTO preferences (key, value) VALUES ('displayLanguage', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(language)
    })
  })
}

function openDashboard() {
  const window = new BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 640,
    minHeight: 500,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  window.webContents.on("will-navigate", event => event.preventDefault())
  void window.loadFile(join(__dirname, "index.html"))
}

app.whenReady().then(() => {
  // Disabling spellcheck on the window alone still downloads a dictionary at startup.
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_, respond) => respond({ cancel: true }),
  )
  session.defaultSession.setPermissionRequestHandler((_, __, respond) => respond(false))
  Menu.setApplicationMenu(process.platform === "darwin"
    ? Menu.buildFromTemplate([{ role: "appMenu" }])
    : null)
  ipcMain.handle("workbook:save-copy", async (event, bytes: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || event.senderFrame !== event.sender.mainFrame || !(bytes instanceof ArrayBuffer)) {
      throw new Error("Invalid workbook request")
    }
    const { canceled, filePath } = await dialog.showSaveDialog(owner, {
      defaultPath: "algobatch-copy.xlsx", filters: [{ name: "Excel", extensions: ["xlsx"] }],
    })
    if (canceled) return false
    if (!/\.xlsx$/i.test(filePath)) throw new Error("Invalid workbook extension")
    // Exclusive creation also protects originals reached through aliases or symlinks.
    await writeFile(filePath, new Uint8Array(bytes), { flag: "wx" })
    return true
  })
  registerPreferences()
  openDashboard()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openDashboard()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
