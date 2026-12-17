import { contextBridge, ipcRenderer } from "electron"

export type Language = "en" | "id"

const preferences = {
  readLanguage: (): Promise<Language> => ipcRenderer.invoke("language:read"),
  saveLanguage: (language: Language): Promise<void> => ipcRenderer.invoke("language:save", language),
}

declare global {
  interface Window {
    preferences: typeof preferences
  }
}

contextBridge.exposeInMainWorld("preferences", preferences)
