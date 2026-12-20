import { useEffect, useState } from "react"
import { Button } from "./components/ui/button"
import type { Language } from "./preload.cjs"
import type { HistoryItem } from "./run-history"

export function HistoryView({ language }: { language: Language }) {
  const [runs, setRuns] = useState<HistoryItem[]>()
  const [query, setQuery] = useState("")
  const [failed, setFailed] = useState(false)
  const en = language === "en"
  useEffect(() => {
    function refresh() {
      window.runHistory.list(language).then(setRuns).catch(() => setFailed(true))
    }
    const unsubscribe = window.runHistory.subscribe(refresh)
    refresh()
    return unsubscribe
  }, [language])
  if (failed) return <p role="alert">{en ? "Could not load history." : "Gagal memuat riwayat."}</p>
  if (!runs) return null
  if (!runs.length) return <p>{en ? "No runs on this device yet." : "Belum ada proses di perangkat ini."}</p>
  const matches = runs.filter(run => [run.title, run.status, run.timing, "#" + run.id, ...run.modules.map(item => item.name)]
    .some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
  return <div className="grid gap-4">
    <label className="grid gap-2 font-medium">
      {en ? "Search runs" : "Cari proses"}
      <input type="search" className="rounded-lg border border-slate-400 px-3 py-2 focus:outline-teal-700"
        value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    {!matches.length && <p>{en ? "No matching runs." : "Tidak ada proses yang cocok."}</p>}
    {matches.map(run => <RunDetails key={run.id} run={run} language={language} />)}
  </div>
}

function RunDetails({ run, language }: { run: HistoryItem, language: Language }) {
  const en = language === "en"
  const [message, setMessage] = useState("")
  async function save() {
    setMessage("")
    try {
      if (await window.runHistory.save(language, run.id)) setMessage(en ? "Report saved." : "Laporan disimpan.")
    } catch {
      setMessage(en ? "Could not save. Choose a new .txt file." : "Gagal menyimpan. Pilih berkas .txt baru.")
    }
  }
  function link(name: string, url?: string) {
    return url ? <a className="text-teal-800 underline" href={url} onClick={event => {
      event.preventDefault()
      window.runHistory.open(language, run.id, url).catch(() => setMessage(en ? "Could not open link." : "Gagal membuka tautan."))
    }}>{name}</a> : name
  }
  return <details className="rounded-xl border border-slate-200 p-4 break-words">
    <summary className="cursor-pointer font-semibold">
      #{run.id} · {run.title} · {run.status}
      <span className="block text-sm font-normal text-slate-600">{new Date(run.started).toLocaleString(language)}</span>
    </summary>
    <article className="mt-3 grid gap-3">
      {run.url && link(run.title, run.url)}
      <p>{run.counts}</p>
      <p className="text-sm text-slate-600">{run.timing}</p>
      {run.next && <p className="font-medium">{run.next}</p>}
      <ol className="list-decimal space-y-2 pl-5">
        {run.modules.map((item, index) => <li key={index}>{link(item.name, item.url)} · {item.detail}</li>)}
      </ol>
      <Button className="justify-self-start" onClick={save}>{en ? "Download report" : "Unduh laporan"}</Button>
      {message && <p role="status">{message}</p>}
    </article>
  </details>
}
