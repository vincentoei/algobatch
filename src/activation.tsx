import { useState } from "react"
import { Button } from "./components/ui/button"
import type { DeviceStatus } from "./device"
import type { Language } from "./preload.cjs"

const copy = {
  en: {
    incompatible: "Automation is paused for this version. Update Algobatch in Settings. You can still prepare workbooks offline.",
    required: "To connect to Algobash, enter the one-time code from your maintainer. You can prepare workbooks offline.",
    invalid: "The code is invalid or already used. Check the organization and code.",
    revoked: "Device access was revoked. Ask your maintainer for a new code.",
    storage: "Unlock your operating system’s secure storage and retry. If the code was used, request a new one.",
    unavailable: "Could not check device access. Check your connection or contact your maintainer.",
    organization: "Organization", code: "Activation code", activate: "Activate device", retry: "Retry",
  },
  id: {
    incompatible: "Otomatisasi dijeda untuk versi ini. Perbarui Algobatch di Pengaturan. Anda tetap dapat menyiapkan buku kerja secara luring.",
    required: "Untuk terhubung ke Algobash, masukkan kode sekali pakai dari pengelola. Anda dapat menyiapkan buku kerja secara luring.",
    invalid: "Kode tidak valid atau sudah digunakan. Periksa organisasi dan kode.",
    revoked: "Akses perangkat dicabut. Minta kode baru dari pengelola.",
    storage: "Buka kunci penyimpanan aman sistem operasi dan coba lagi. Jika kode sudah digunakan, minta kode baru.",
    unavailable: "Akses perangkat tidak dapat diperiksa. Periksa koneksi atau hubungi pengelola.",
    organization: "Organisasi", code: "Kode aktivasi", activate: "Aktifkan perangkat", retry: "Coba lagi",
  },
}

export function Activation({ language, status, update }: {
  language: Language, status: Exclude<DeviceStatus, { state: "active" }>, update: (value: DeviceStatus) => void
}) {
  const [busy, setBusy] = useState(false)
  const t = copy[language]
  if (status.state === "incompatible") return <p role="alert">{t.incompatible}</p>
  const retry = status.state === "storage" || status.state === "unavailable"
  return <form className="flex flex-wrap items-end gap-3" onSubmit={async event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    form.reset()
    setBusy(true)
    try {
      update(await (retry ? window.recruiter.checkDevice() :
        window.recruiter.activateDevice(String(data.get("org")).trim(), String(data.get("code")).trim())))
    } catch { update({ state: "unavailable" }) }
    finally { setBusy(false) }
  }}>
    <p aria-live="polite" className="w-full text-sm">{t[status.state]}</p>
    {!retry && (["organization", "code"] as const).map(field =>
      <label key={field} className="grid flex-1 gap-1 text-sm font-medium">{t[field]}
        <input required disabled={busy} autoComplete="off" type={field === "code" ? "password" : "text"}
          name={field === "code" ? "code" : "org"} maxLength={field === "code" ? 36 : 200}
          className="min-w-0 rounded-lg border border-slate-400 p-2 focus:outline-teal-700" />
      </label>)}
    <Button disabled={busy}>{retry ? t.retry : t.activate}</Button>
  </form>
}
