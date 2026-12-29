import { Updates } from "./updates"
import { LocalData } from "./local-data-view"
import { HistoryView } from "./history-view"
import { DurationThreshold } from "./assessment-builder"
import { Connection, type ConnectionStep } from "./connection"
import { PresetEditor } from "./presets"
import { RoleDirectory } from "./roles"
import { flushSync } from "react-dom"
import { useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import {
  ArrowLeft, ArrowRight, FileSpreadsheet, History, Layers, Library, Settings, SlidersHorizontal,
} from "lucide-react"
import { Button } from "./components/ui/button"
import { WorkbookImport } from "./workbook-import"
import type { Language } from "./preload.cjs"
import "./app.css"

const icons = { import: FileSpreadsheet, library: Library, history: History, presets: SlidersHorizontal, settings: Settings }
type Destination = keyof typeof icons

// These are literal Excel sheet, column and cell values in both interfaces.
const modulesSheet = <code lang="en">Modules</code>
const languageColumn = <code lang="en">Language</code>
const english = <code lang="en">English</code>
const indonesian = <code lang="en">Indonesian</code>

const messages = {
  en: {
    dashboard: "Dashboard", back: "Back", language: "Display language",
    saveError: "Could not save the display language. Try again.",
    moduleLanguageHelp: <>On the {modulesSheet} sheet, enter {english} or {indonesian} in the {languageColumn} column for each new module.</>,
    import: { name: "New Import", action: "Choose workbook", description: "Start with an Assessment Workbook in Excel." },
    library: { name: "Module Library", action: "Search modules", description: "Find existing modules to reuse." },
    history: { name: "Run History", description: "Review past runs and their results." },
    presets: { name: "Presets", description: "Save module settings and manage role abbreviations." },
    settings: { name: "Settings", description: "Choose your display language." },
  },
  id: {
    dashboard: "Dasbor", back: "Kembali", language: "Bahasa tampilan",
    saveError: "Bahasa tampilan gagal disimpan. Coba lagi.",
    moduleLanguageHelp: <>Di lembar {modulesSheet}, isi kolom {languageColumn} dengan {english} atau {indonesian} untuk setiap modul baru.</>,
    import: { name: "Impor Baru", action: "Pilih buku kerja", description: "Mulai dengan buku kerja asesmen di Excel." },
    library: { name: "Pustaka Modul", action: "Cari modul", description: "Temukan modul yang sudah ada untuk digunakan kembali." },
    history: { name: "Riwayat Proses", description: "Tinjau proses sebelumnya dan hasilnya." },
    presets: { name: "Prasetel", description: "Simpan pengaturan modul dan kelola singkatan peran." },
    settings: { name: "Pengaturan", description: "Pilih bahasa tampilan Anda." },
  },
}

function App({ initialLanguage }: { initialLanguage: Language }) {
  const [language, setLanguage] = useState(initialLanguage)
  const [running, setRunning] = useState(false)
  const [recoveryVersion, resetRecovery] = useState(0)
  const [step, setStep] = useState<ConnectionStep>("retry")
  const connection = useRef<HTMLElement>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [current, setCurrent] = useState<Destination>()
  const t = messages[language]
  const CurrentIcon = current && icons[current]
  function openConnection() {
    flushSync(() => setCurrent(step === "update" ? "settings" : undefined))
    const section = connection.current
    const target = step === "update" ? document.querySelector<HTMLElement>("h1")
      : section?.querySelector<HTMLElement>("input:enabled, [role=status], button:enabled") ?? section
    target?.focus()
  }
  async function changeLanguage(next: Language) {
    setSaving(true)
    try {
      await window.preferences.saveLanguage(next)
      document.documentElement.lang = next
      setLanguage(next)
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <header className="flex items-center gap-2.5 border-b border-slate-200 bg-white px-8 py-5 text-xl font-bold tracking-tight">
        <Layers className="size-8 rounded-lg bg-teal-800 p-1.5 text-white" />
        Algobatch
      </header>
      <main className="mx-auto max-w-4xl px-8 py-10">
        {current && (
          <Button variant="ghost" className="-ml-3 mb-5" disabled={saving} onClick={() => { setSaveFailed(false); setCurrent(undefined) }}>
            <ArrowLeft size={16} /> {t.back}
          </Button>
        )}
        <h1 tabIndex={-1} className="mb-7 text-3xl font-semibold tracking-tight">{current ? t[current].name : t.dashboard}</h1>
        <Connection hidden={!!current && current !== "library"} ref={connection} onStep={setStep} library={current === "library"} language={language} />
        <section hidden={current !== "import"} className="rounded-2xl border border-slate-200 bg-white p-8">
          <FileSpreadsheet className="mb-4 text-teal-800" size={32} />
          <p className="mb-6">{t.import.description}</p>
          <p className="mb-6 text-slate-700">{t.moduleLanguageHelp}</p>
          <WorkbookImport running={running} setRunning={setRunning} recoveryVersion={recoveryVersion} step={step} openConnection={openConnection} active={current === "import"} language={language} action={t.import.action} />
        </section>
        {current === "import" || current === "library" ? null : current && CurrentIcon ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-8">
            <CurrentIcon className="mb-4 text-teal-800" size={32} />
            <p className="mb-6">{t[current].description}</p>
            {current === "settings" ? (
              <div className="grid gap-5">
                <label className="flex flex-col items-start gap-2 font-medium">
                  {t.language}
                  <select className="rounded-lg border border-slate-400 px-3 py-2 focus:outline-teal-700"
                    disabled={saving} value={language} onChange={event => changeLanguage(event.target.value as Language)}>
                    <option lang="en" value="en">English</option>
                    <option lang="id" value="id">Bahasa Indonesia</option>
                  </select>
                </label>
                <DurationThreshold language={language} />
                <Updates language={language} running={running} />
                <LocalData running={running} language={language} cleared={() => resetRecovery(n => n + 1)} />
              </div>
            ) : current === "presets" ? (
              <>
                <PresetEditor language={language} />
                <RoleDirectory language={language} />
              </>
            ) : (
              <HistoryView language={language} />
            )}
            {saveFailed && <p role="alert" className="mt-3 text-red-800">{t.saveError}</p>}
          </section>
        ) : (
          <nav className="grid gap-4 min-[760px]:grid-cols-2">
            {(Object.keys(icons) as Destination[]).map(destination => {
              const { name, description } = t[destination]
              const Icon = icons[destination]
              return (
                <Button key={destination} variant="tile" aria-label={name} onClick={() => setCurrent(destination)}
                  className="group first:col-span-full first:border-teal-800 first:bg-teal-800 first:py-8 first:text-white first:hover:bg-teal-900">
                  <Icon className="size-11 shrink-0 rounded-xl bg-teal-50 p-2.5 text-teal-800" />
                  <span>
                    <span className="block text-lg font-semibold">{name}</span>
                    <span className="font-normal text-slate-600 group-first:text-teal-50">{description}</span>
                  </span>
                  <ArrowRight className="ml-auto shrink-0" size={18} />
                </Button>
              )
            })}
          </nav>
        )}
      </main>
    </>
  )
}

window.preferences.readLanguage().catch(() => "en" as const).then(language => {
  document.documentElement.lang = language
  createRoot(document.getElementById("root")!).render(<App initialLanguage={language} />)
})
