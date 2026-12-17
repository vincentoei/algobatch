import { app, BrowserWindow, Menu, session } from "electron"
import { join } from "node:path"

function openDashboard() {
  const window = new BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 640,
    minHeight: 500,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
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
  openDashboard()
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openDashboard()
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit()
})
