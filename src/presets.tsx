import { useEffect, useState } from "react"
import { Button } from "./components/ui/button"
import type { Language } from "./preload.cjs"
import { difficulties, levels, type Preset } from "./preset.js"

const messages = {
  en: {
    saved: "Saved presets", create: "New preset", name: "Preset name", language: "Module language",
    minutes: "Minutes", category: "Category", instructions: "Instructions", difficulty: "Difficulty without Level",
    questions: "Randomize questions", options: "Randomize options", yes: "Yes", no: "No",
    save: "Save preset", success: "Preset saved.", duplicate: "Choose another preset name.",
    failed: "Could not access presets. Try again.", multiple: "Multiple Choice only",
    mapping: "Difficulty by Level · Check availability in Algobash.",
  },
  id: {
    saved: "Prasetel tersimpan", create: "Prasetel baru", name: "Nama prasetel", language: "Bahasa modul",
    minutes: "Menit", category: "Kategori", instructions: "Petunjuk", difficulty: "Kesulitan tanpa Level",
    questions: "Acak soal", options: "Acak pilihan", yes: "Ya", no: "Tidak",
    save: "Simpan prasetel", success: "Prasetel tersimpan.", duplicate: "Pilih nama prasetel lain.",
    failed: "Prasetel tidak dapat diakses. Coba lagi.", multiple: "Khusus pilihan ganda",
    mapping: "Kesulitan menurut Level · Periksa ketersediaan di Algobash.",
  },
}

const input = "mt-1 block w-full rounded-lg border border-slate-400 bg-white px-3 py-2"
const defaults = { difficulty: "Medium", Beginner: "Easy", Intermediate: "Medium", Advanced: "Complex" }

export function PresetEditor({ language }: { language: Language }) {
  const t = messages[language]
  const [presets, setPresets] = useState<Preset[]>([])
  const [name, setName] = useState("")
  const [status, setStatus] = useState<"failed" | "duplicate" | "success" | "saving">()
  const current = presets.find(p => p.name === name)
  useEffect(() => {
    window.presets.list().then(setPresets).catch(() => setStatus("failed"))
  }, [])

  return (
    <section className="mb-6 border-b border-slate-200 pb-6">
      <label className="font-semibold">{t.saved}
        <select className={input} disabled={status === "saving"} value={name} onChange={event => {
          setName(event.target.value)
          setStatus(undefined)
        }}>
          <option value="">{t.create}</option>
          {presets.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
      </label>
      <form key={name} onChange={() => setStatus(undefined)} onSubmit={async event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const preset = {
          ...Object.fromEntries(data), name: String(data.get("name")).trim(),
          category: String(data.get("category")).trim(), minutes: Number(data.get("minutes")),
        } as Preset
        setStatus("saving")
        try {
          if (!await window.presets.save(preset, !!current)) return setStatus("duplicate")
          setPresets(previous => [...previous.filter(item => item.name !== preset.name), preset]
            .sort((a, b) => a.name.localeCompare(b.name)))
          setName(preset.name)
          setStatus("success")
        } catch {
          setStatus("failed")
        }
      }}>
        <fieldset disabled={status === "saving"} className="my-4 grid gap-3 sm:grid-cols-2">
          <label>{t.name}<input className={input} name="name" required pattern=".*\S.*" readOnly={!!current} defaultValue={name} /></label>
          <label>{t.language}
            <select className={input} name="language" defaultValue={current?.language}>
              <option value="English">English</option>
              <option value="Indonesian">Bahasa Indonesia</option>
            </select>
          </label>
          <label>{t.minutes}<input className={input} name="minutes" required type="number" min="1" max={Number.MAX_SAFE_INTEGER} defaultValue={current?.minutes} /></label>
          <label>{t.category}<input className={input} name="category" required pattern=".*\S.*" defaultValue={current?.category} /></label>
          <label className="col-span-full">{t.instructions}<textarea className={input} name="instructions" defaultValue={current?.instructions} /></label>
          <p className="col-span-full font-medium">{t.mapping}</p>
          {(["difficulty", ...levels] as const).map(field => (
            <label key={field}>{field === "difficulty" ? t.difficulty : field}
              <select className={input} name={field} defaultValue={current?.[field] ?? defaults[field]}>
                {difficulties.map(value => <option key={value}>{value}</option>)}
              </select>
            </label>
          ))}
          <p className="col-span-full font-medium">{t.multiple}</p>
          {(["questions", "options"] as const).map(field => (
            <label key={field}>{t[field]}
              <select className={input} name={field} defaultValue={current?.[field]}>
                <option value="">—</option>
                <option value="Yes">{t.yes}</option>
                <option value="No">{t.no}</option>
              </select>
            </label>
          ))}
        </fieldset>
        <Button disabled={status === "saving"}>{t.save}</Button>
        {status && status !== "saving" && <span className="ml-3" role={status === "success" ? "status" : "alert"}>{t[status]}</span>}
      </form>
    </section>
  )
}

export function PresetPicker({ language, disabled, apply }: {
  language: Language, disabled: boolean, apply: (preset: Preset) => void
}) {
  const [presets, setPresets] = useState<Preset[]>([])
  const [name, setName] = useState("")
  const [failed, setFailed] = useState(false)
  const selected = presets.find(p => p.name === name)
  useEffect(() => {
    window.presets.list().then(setPresets).catch(() => setFailed(true))
  }, [])
  if (failed) return <p role="alert">{messages[language].failed}</p>
  if (!presets.length) return null
  return (
    <div className="rounded-lg bg-teal-50 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0">{language === "en" ? "Choose preset" : "Pilih prasetel"}
          <select className={input} value={name} onChange={event => setName(event.target.value)}>
            <option value="" disabled>—</option>
            {presets.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </label>
        <Button disabled={disabled || !selected} onClick={() => selected && apply(selected)}>
          {language === "en" ? "Apply preset" : "Terapkan prasetel"}
        </Button>
      </div>
      <p className="mt-2 text-sm">{language === "en"
        ? "Fills blanks and updates preset values on new modules. Select a cell to override it. Export a copy to keep your changes."
        : "Mengisi sel kosong dan memperbarui nilai prasetel pada modul baru. Pilih sel untuk mengubahnya. Ekspor salinan untuk menyimpan perubahan."}</p>
    </div>
  )
}
