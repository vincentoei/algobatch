import { contextBridge, ipcRenderer } from "electron"

export type Language = "en" | "id"

const preferences = {
  readLanguage: (): Promise<Language> => ipcRenderer.invoke("language:read"),
  saveLanguage: (language: Language): Promise<void> => ipcRenderer.invoke("language:save", language),
}

const workbook = {
  saveCopy: (bytes: ArrayBuffer): Promise<boolean> => ipcRenderer.invoke("workbook:save-copy", bytes),
}

contextBridge.exposeInMainWorld("workbook", workbook)

declare global {
  interface Window {
    workbook: typeof workbook
    preferences: typeof preferences
  }
}

contextBridge.exposeInMainWorld("preferences", preferences)
