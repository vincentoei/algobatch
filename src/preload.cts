import { contextBridge, ipcRenderer } from "electron"

export type Language = "en" | "id"

export type Role = { id: number, name: string, abbreviation: string }

const roles = {
  list: (): Promise<Role[]> => ipcRenderer.invoke("roles:list"),
  save: (name: string, abbreviation: string, id?: number): Promise<boolean> =>
    ipcRenderer.invoke("roles:save", name, abbreviation, id),
}

contextBridge.exposeInMainWorld("roles", roles)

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
    roles: typeof roles
    workbook: typeof workbook
    preferences: typeof preferences
  }
}

contextBridge.exposeInMainWorld("preferences", preferences)
