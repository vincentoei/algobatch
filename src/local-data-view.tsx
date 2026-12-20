import { useEffect, useState } from "react"
import { retentionDays as days, type LocalCategory, type LocalCounts } from "./retention"
import type { Language } from "./preload.cjs"
import { Button } from "./components/ui/button"

const labels = {
  en: { recovery: "Recovery data", screenshots: "Failure screenshots", logs: "Technical logs", history: "Run history" },
  id: { recovery: "Data pemulihan", screenshots: "Tangkapan layar kegagalan", logs: "Log teknis", history: "Riwayat proses" },
}

export function LocalData({ language, cleared, running }: { running: boolean, language: Language, cleared: () => void }) {
  const en = language === "en"
  const [counts, setCounts] = useState<LocalCounts>()
  const [confirm, setConfirm] = useState<LocalCategory>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function refresh(clear?: LocalCategory) {
    setBusy(true)
    setFailed(false)
    try {
      setCounts(await window.preferences.localData(clear))
      if (clear === "recovery") cleared()
      setConfirm(undefined)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  return <section className="grid gap-3 border-t border-slate-200 pt-5">
    <h2 className="text-lg font-semibold">{en ? "On this device" : "Di perangkat ini"}</h2>
    <p>{en ? "Originals, downloads, module IDs and duplicate checks are kept."
      : "Berkas asli, unduhan, ID modul, dan catatan pemeriksaan duplikat tetap tersimpan."}</p>
    {running && <p>{en ? "Pause the run before deleting recovery data." : "Jeda proses sebelum menghapus data pemulihan."}</p>}
    {counts && (Object.keys(days) as LocalCategory[]).map(kind => {
      const name = labels[language][kind]
      return <div key={kind} className="flex flex-wrap items-center justify-between gap-2">
        <div><p>{name} · {counts[kind] ?? (en ? "Unavailable" : "Tidak tersedia")}</p>
          <p className="text-sm text-slate-600">{en ? `Kept for ${days[kind]} days` : `Disimpan selama ${days[kind]} hari`}</p>
        </div>
        {confirm === kind ? <div className="grid gap-2">
          <p>{kind === "recovery"
            ? en ? "Export edits first. This removes saved edits and run choices and pauses autosave for the open workbook."
              : "Ekspor perubahan dahulu. Perubahan dan pilihan proses tersimpan akan dihapus. Simpan otomatis dijeda untuk buku kerja yang terbuka."
            : en ? "Delete all these records permanently?" : "Hapus semua catatan ini secara permanen?"}</p>
          <div><Button disabled={busy} onClick={() => refresh(kind)}>{en ? "Confirm deletion" : "Konfirmasi penghapusan"}</Button>
            <Button disabled={busy} variant="ghost" onClick={() => setConfirm(undefined)}>{en ? "Cancel" : "Batal"}</Button></div>
        </div> : <Button variant="ghost" disabled={busy || !counts[kind] || (kind === "recovery" && running)} onClick={() => setConfirm(kind)}>
          {en ? "Delete " : "Hapus "}{name.toLowerCase()}
        </Button>}
      </div>
    })}
    {failed && <p role="alert">{en ? "Could not update local data. Reopen Settings to retry."
      : "Gagal memperbarui data lokal. Buka kembali Pengaturan untuk mencoba lagi."}</p>}
  </section>
}
