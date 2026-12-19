import { AssessmentBuilder } from "./assessment-builder"
import { moduleKey } from "./module-key.js"
import { useEffect, useState } from "react"
import type { ExistingModule } from "./library.cjs"
import type { Language, Selection } from "./preload.cjs"
import { Button } from "./components/ui/button"

const copy = {
  en: {
    selected: "Selected", select: "Select", warning: "Unverified · Questions and answer keys are unavailable.",
    acknowledge: "I understand that the content could not be verified.",
    name: "Module name", search: "Search modules", loading: "Searching…", empty: "No modules found",
    connect: "Connect to Algobash to search.", company: "Company", algobash: "Algobash",
    saveError: "Selection unchanged. Check the connection and retry your edit.",
    error: "Could not confirm the results. Check the dashboard and try again.",
  },
  id: {
    selected: "Dipilih", select: "Pilih", warning: "Belum terverifikasi · Soal dan kunci jawaban tidak tersedia.",
    acknowledge: "Saya memahami bahwa isi modul tidak dapat diverifikasi.",
    name: "Nama modul", search: "Cari modul", loading: "Mencari…", empty: "Tidak ada modul",
    connect: "Hubungkan ke Algobash untuk mencari.", company: "Perusahaan", algobash: "Algobash",
    saveError: "Pilihan tidak berubah. Periksa koneksi lalu coba ubah lagi.",
    error: "Hasil tidak dapat dikonfirmasi. Periksa dasbor lalu coba lagi.",
  },
}

export function ModuleLibrary({ language, verified }: { language: Language, verified: boolean }) {
  const t = copy[language]
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<ExistingModule[] | null>()
  const [selection, setSelection] = useState<Selection[]>([])
  const [failed, setFailed] = useState<"error" | "saveError">()
  useEffect(() => {
    if (!verified) return
    void window.recruiter.selection().then(value => {
      if (value === null) setFailed("error")
      else setSelection(value ?? [])
    })
  }, [verified])
  async function save(request: Promise<Selection[] | null>) {
    setBusy(true)
    const saved = await request.catch(() => null)
    setFailed(saved ? undefined : "saveError")
    if (saved) setSelection(saved)
    setBusy(false)
  }
  return <div className="mt-6 border-t border-slate-200 pt-5">
    {verified && <AssessmentBuilder language={language} selected={selection} busy={busy}
      arrange={keys => save(window.recruiter.arrange(keys))} />}
    {failed && <p role="alert">{t[failed]}</p>}
    <form className="flex items-end gap-3" onSubmit={async event => {
      event.preventDefault()
      const query = String(new FormData(event.currentTarget).get("query")).trim()
      setResults(undefined)
      setBusy(true)
      setResults(await window.recruiter.search(query).catch(() => null))
      setBusy(false)
    }}>
      <label className="grid flex-1 gap-1 text-sm font-medium">{t.name}
        <input name="query" disabled={!verified || busy} maxLength={250} onChange={() => setResults(undefined)}
          className="min-w-0 rounded-lg border border-slate-400 p-2 focus:outline-teal-700" />
      </label>
      <Button disabled={!verified || busy}>{busy ? t.loading : t.search}</Button>
    </form>
    <p aria-live="polite" className="mt-3 text-sm">{!verified ? t.connect : results === null ? t.error :
      results?.length === 0 ? t.empty : null}</p>
    {verified && results?.map(item => <article key={moduleKey(item)} className="border-t border-slate-200 py-4 break-words">
      <h2 className="font-semibold">{item.name}</h2>
      <p className="text-sm text-teal-800">{t[item.source]} · {item.id}</p>
      <p className="text-sm">{item.metadata}</p>
      <Confirm selected={selection.some(card => moduleKey(item) === moduleKey(card))} busy={busy}
        item={item} language={language} onSelect={acknowledged => save(window.recruiter.select(item.source, item.id, acknowledged))} />
    </article>)}
  </div>
}

function Confirm({ selected, busy, item, language, onSelect }: {
  selected: boolean, busy: boolean, item: ExistingModule, language: Language, onSelect: (acknowledged: boolean) => Promise<void>
}) {
  const t = copy[language]
  const [checked, setChecked] = useState(false)
  return <>
    <p className="mt-2 text-sm text-amber-900">{t.warning}</p>
    <div className="flex items-center justify-between gap-3">
      {!selected && <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} />
        {t.acknowledge}
      </label>}
      <Button aria-label={(selected ? t.selected : t.select) + " " + t[item.source] + " " + item.id} disabled={busy || selected || !checked}
        onClick={() => onSelect(checked)}>{selected ? t.selected : t.select}</Button>
    </div>
  </>
}
