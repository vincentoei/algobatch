import type { DeviceStatus } from "./device.js"
import type { LocalCategory, LocalCounts } from "./retention.js"
import type { HistoryItem } from "./run-history.js"
import type { AssemblyInput, AssessmentEvidence } from "./assessment.js"
import type { Sheet } from "./workbook.js"
import type { Decisions } from "./preview.js"
import type { Workspace } from "./workspace.cjs"
import type { ExistingModule } from "./library.cjs"
import type { Identity, Status } from "./recruiter.cjs"

import type { Preset } from "./preset.js"
import { contextBridge, ipcRenderer } from "electron"

export type Language = "en" | "id"

export type Role = { id: number, name: string, abbreviation: string }

const presets = {
  list: (): Promise<Preset[]> => ipcRenderer.invoke("presets:list"),
  save: (preset: Preset, updating: boolean): Promise<boolean> => ipcRenderer.invoke("presets:save", preset, updating),
}

contextBridge.exposeInMainWorld("presets", presets)

const roles = {
  list: (): Promise<Role[]> => ipcRenderer.invoke("roles:list"),
  save: (name: string, abbreviation: string, id?: number): Promise<boolean> =>
    ipcRenderer.invoke("roles:save", name, abbreviation, id),
}

contextBridge.exposeInMainWorld("roles", roles)

const runHistory = {
  subscribe: (refresh: () => void) => {
    const listener = () => refresh()
    ipcRenderer.on("history-changed", listener)
    return () => { ipcRenderer.off("history-changed", listener) }
  },
  list: (language: Language): Promise<HistoryItem[]> => ipcRenderer.invoke("history", language),
  save: (language: Language, id: number): Promise<boolean> => ipcRenderer.invoke("history", language, id),
  open: (language: Language, id: number, link: string): Promise<void> => ipcRenderer.invoke("history", language, id, link),
}
contextBridge.exposeInMainWorld("runHistory", runHistory)

const preferences = {
  verifyUpdate: (): Promise<"invalid" | "ready" | "unavailable" | "storage" | undefined> => ipcRenderer.invoke("verify-update"),
  localData: (clear?: LocalCategory): Promise<LocalCounts> => ipcRenderer.invoke("local-data", clear),
  durationThreshold: (minutes?: number | null): Promise<number | null> => ipcRenderer.invoke("duration:threshold", minutes),
  readLanguage: (): Promise<Language> => ipcRenderer.invoke("language:read"),
  saveLanguage: (language: Language): Promise<void> => ipcRenderer.invoke("language:save", language),
}

const workbook = {
  readChanges: (key: string): Promise<string | null> => ipcRenderer.invoke("workbook:changes", key),
  saveChanges: (key: string, changes: string): Promise<void> => ipcRenderer.invoke("workbook:changes", key, changes),
  deleteChanges: (key: string): Promise<void> => ipcRenderer.invoke("workbook:changes", key, null),
  saveCopy: (bytes: ArrayBuffer): Promise<boolean> => ipcRenderer.invoke("workbook:save-copy", bytes),
}

contextBridge.exposeInMainWorld("workbook", workbook)

export type Selection = Pick<ExistingModule, "source" | "id" | "name" | "metadata">

export type Difference = {
  state: "difference", question?: number, field: string, url?: string, expected: string, observed: string
}

type CoordinationFailure = import("./coordination.js").CoordinationFailure
export type CreationResult = { recovery?: "identity" | "content" } & (
  | { state: CoordinationFailure | "operator" | "changed" | "error" }
  | { state: "rejected" | "quota" | "subscription" | "throttled", url?: string, discrepancy?: Difference }
  | { state: "contentChanged", url: string }
  | { state: "verified", url: string }
  | { state: "pending", stage: string, url?: string }
  | { state: "missing", question?: number, field: string, url?: string, discrepancy?: Difference }
  | Difference
)

export type RunInput = { ids?: string[], expired?: boolean, decisions?: Decisions, review?: import("./assessment-settings.js").Review, fingerprint: string }
export type AssemblyOutcome = import("./assembly.cjs").AssemblyResult | "blocked" | "paused" | "cancelled"
  | import("./publication.js").Publication["outcome"]

export type BatchProgress = {
  coordination?: CoordinationFailure
  complete?: boolean
  interrupted?: "paused" | "cancelled"
  modules: { name: string, total: number, outcome?: CreationResult }[]
  block?: import("./recruiter.cjs").WorkspaceBlock["state"]
  assembly?: AssemblyOutcome
  stopped?: boolean
  verified: number
  current?: { index: number, question: number, phase: "writing" | "checking" }
}

const recruiter = {
  checkDevice: (): Promise<DeviceStatus> => ipcRenderer.invoke("recruiter", "checkDevice"),
  activateDevice: (organization: string, code: string): Promise<DeviceStatus> =>
    ipcRenderer.invoke("recruiter", "activateDevice", { organization, code }),
  onDenied: (listener: (status: DeviceStatus) => void) => {
    const receive = (_event: Electron.IpcRendererEvent, status: DeviceStatus) => listener(status)
    ipcRenderer.on("device-denied", receive)
    return () => { ipcRenderer.off("device-denied", receive) }
  },
  interrupt: (fingerprint: string, action: "paused" | "cancelled"): Promise<boolean> =>
    ipcRenderer.invoke("recruiter", "interrupt", { fingerprint, action }),
  recovery: (sheets: Sheet[]): Promise<RunInput | null> => ipcRenderer.invoke("recruiter", "recovery", sheets),
  openModule: (name: string, url: string): Promise<boolean> => ipcRenderer.invoke("recruiter", "openModule", { name, url }),
  reconcile: (name: string, snapshot: string): Promise<CreationResult | null> =>
    ipcRenderer.invoke("recruiter", "reconcile", { name, snapshot }),
  attempt: (name: string): Promise<CreationResult | null> => ipcRenderer.invoke("recruiter", "attempt", name),
  createModule: async (approval: RunInput & { sheets: Sheet[], resume?: boolean },
    progress: (value: BatchProgress) => void): Promise<CreationResult | { state: "batch", progress: BatchProgress }> => {
    const receive = (_event: Electron.IpcRendererEvent, value: BatchProgress) => progress(value)
    ipcRenderer.on("module-progress", receive)
    try {
      return await ipcRenderer.invoke("recruiter", "createModule", approval)
    } finally {
      ipcRenderer.off("module-progress", receive)
    }
  },
  workspace: (names?: string[]): Promise<Workspace | null> => ipcRenderer.invoke("recruiter", "workspace", names),
  assemble: async (input: AssemblyInput, fingerprint: string, opening: () => void): Promise<AssemblyOutcome | "operator" | CoordinationFailure> => {
    const receive = () => opening()
    ipcRenderer.on("assessment-opening", receive)
    try {
      return await ipcRenderer.invoke("recruiter", "assemble", { ...input, fingerprint })
    } finally {
      ipcRenderer.off("assessment-opening", receive)
    }
  },
  assessment: (): Promise<AssessmentEvidence | null> => ipcRenderer.invoke("recruiter", "assessment"),
  arrange: (keys: string[]): Promise<Selection[] | null> => ipcRenderer.invoke("recruiter", "arrange", keys),
  selection: (): Promise<Selection[] | undefined | null> => ipcRenderer.invoke("recruiter", "selection"),
  select: (source: ExistingModule["source"], id: string, acknowledged: boolean): Promise<Selection[] | null> =>
    ipcRenderer.invoke("recruiter", "select", { source, id, acknowledged }),
  search: (query: string): Promise<ExistingModule[] | null> => ipcRenderer.invoke("recruiter", "search", query),
  connect: (identity: Identity): Promise<Status> => ipcRenderer.invoke("recruiter", "connect", identity),
  recheckPublication: (): Promise<Status> => ipcRenderer.invoke("recruiter", "recheckPublication"),
  check: (): Promise<Status> => ipcRenderer.invoke("recruiter", "check"),
  signOut: (): Promise<Status> => ipcRenderer.invoke("recruiter", "signOut"),
}
contextBridge.exposeInMainWorld("recruiter", recruiter)

declare global {
  interface Window {
    runHistory: typeof runHistory
    recruiter: typeof recruiter
    presets: typeof presets
    roles: typeof roles
    workbook: typeof workbook
    preferences: typeof preferences
  }
}

contextBridge.exposeInMainWorld("preferences", preferences)
