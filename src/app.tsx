import { useState } from "react"
import { createRoot } from "react-dom/client"
import {
  ArrowLeft, ArrowRight, FileSpreadsheet, History, Layers, Library, Settings, SlidersHorizontal,
} from "lucide-react"
import { Button } from "./components/ui/button"
import "./app.css"

const destinations = [
  {
    name: "New Import", icon: FileSpreadsheet, action: "Choose workbook",
    description: "Start with an Assessment Workbook in Excel.",
  },
  {
    name: "Module Library", icon: Library, action: "Search modules",
    description: "Find existing modules to reuse.",
  },
  {
    name: "Run History", icon: History, action: "Open run",
    description: "Review past runs and their results.",
  },
  {
    name: "Presets", icon: SlidersHorizontal, action: "Create preset",
    description: "Save frequently used module settings.",
  },
  {
    name: "Settings", icon: Settings, action: "Change language",
    description: "Choose your display language.",
  },
]

function App() {
  const [current, setCurrent] = useState<typeof destinations[number]>()
  return (
    <>
      <header className="flex items-center gap-2.5 border-b border-slate-200 bg-white px-8 py-5 text-xl font-bold tracking-tight">
        <Layers className="size-8 rounded-lg bg-teal-800 p-1.5 text-white" />
        Algobatch
      </header>
      <main className="mx-auto max-w-4xl px-8 py-10">
        {current && (
          <Button variant="ghost" className="-ml-3 mb-5" onClick={() => setCurrent(undefined)}>
            <ArrowLeft size={16} /> Back
          </Button>
        )}
        <h1 className="mb-7 text-3xl font-semibold tracking-tight">{current?.name ?? "Dashboard"}</h1>
        {current ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-8">
            <current.icon className="mb-4 text-teal-800" size={32} />
            <p className="mb-6">{current.description}</p>
            <Button disabled aria-describedby="availability">{current.action}</Button>
            <p id="availability" className="mt-3 text-sm text-slate-600">Unavailable in this version</p>
          </section>
        ) : (
          <nav className="grid gap-4 min-[760px]:grid-cols-2">
            {destinations.map(destination => {
              const { name, description, icon: Icon } = destination
              return (
                <Button key={name} variant="tile" aria-label={name} onClick={() => setCurrent(destination)}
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

createRoot(document.getElementById("root")!).render(<App />)
