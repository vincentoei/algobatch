import { useState } from "react"
import type { Language } from "./preload.cjs"
import { Button } from "./components/ui/button"

const copy = {
  en: {
    action: "Verify update", busy: "Checking update…",
    help: "Finish any Run or review and save your edits. Choose the .algobatch file from your maintainer.",
    invalid: "Could not verify this update. Nothing was installed. Ask your maintainer for a newer signed file for this computer.",
    unavailable: "Could not verify updates with this build. Ask your maintainer for a trusted installer.",
    storage: "Could not save the update. Check space and access to Downloads, then retry.",
    ready: "Verified in Downloads. Quit Algobatch, then open the highlighted installer. Replace the app on macOS or the AppImage on Linux. Reopen Algobatch with the same computer account.",
  },
  id: {
    action: "Verifikasi pembaruan", busy: "Memeriksa pembaruan…",
    help: "Selesaikan proses atau tinjauan dan simpan perubahan. Pilih berkas .algobatch dari pengelola.",
    invalid: "Gagal memverifikasi pembaruan. Tidak ada yang dipasang. Minta berkas bertanda tangan yang lebih baru untuk komputer ini kepada pengelola.",
    unavailable: "Gagal memverifikasi pembaruan dengan versi ini. Minta penginstal tepercaya kepada pengelola.",
    storage: "Pembaruan gagal disimpan. Periksa ruang dan akses ke folder Unduhan, lalu coba lagi.",
    ready: "Terverifikasi di Unduhan. Tutup Algobatch, lalu buka penginstal yang disorot. Ganti aplikasi di macOS atau AppImage di Linux. Buka kembali Algobatch dengan akun komputer yang sama.",
  },
}

export function Updates({ language, running }: { language: Language, running: boolean }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.preferences.verifyUpdate>>>()
  const [busy, setBusy] = useState(false)
  const t = copy[language]
  return <div className="grid justify-items-start gap-2">
    <p>{t.help}</p>
    <Button disabled={busy || running} onClick={async () => {
      setBusy(true)
      setResult(undefined)
      try { setResult(await window.preferences.verifyUpdate()) }
      catch { setResult("invalid") }
      finally { setBusy(false) }
    }}>{busy ? t.busy : t.action}</Button>
    <p role="status">{result && t[result]}</p>
  </div>
}
