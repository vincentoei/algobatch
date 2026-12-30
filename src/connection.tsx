import { assessmentCopy } from "./assessment-builder"
import { Activation } from "./activation"
import type { DeviceStatus } from "./device"
import { label } from "./assessment-settings-form"
import { ModuleLibrary } from "./module-library"
import { Activity, useEffect, useImperativeHandle, useRef, useState } from "react"
import type { Language } from "./preload.cjs"
import type { Status } from "./recruiter.cjs"
import { Button } from "./components/ui/button"

const copy = {
  en: {
    reservationLost: "Could not renew the reservation. Keep this form open and reconnect. If the warning persists, ask the maintainer to check the Run.",
    review: "Ready for review in Algobash. Only you can save the assessment.",
    published: "Assessment published", unpublished: "Confirmed unpublished",
    unconfirmed: "Publication unconfirmed. Check Algobash before taking any further action. Do not save again.",
    check: "Check publication", recheck: "Recheck publication",
    compare: "Compare verified form", expected: "Expected", actual: "Actual", field: "Field",
    email: "Recruiter email", organization: "Organization", connect: "Connect to Algobash",
    signOut: "Sign out", verified: "Verified", waiting: "Opening Chromium…",
    login: "Sign in directly in the Algobash window.",
    challenge: "Enter your verification code in Algobash.",
    paused: "Session expired. Sign in again in Algobash. If no login form appears, sign out and reconnect.",
    unconfirmedIdentity: "You can browse Modules. To resume automation, return to the Dashboard and open the account menu.",
    mismatch: "Stopped. The account or workspace differs. Switch back to the expected account and workspace in Algobash.",
    restricted: "Stopped. This page is restricted. Return to the Algobash Dashboard.",
    blocked: "Stopped. Close any tutorial and open the account menu. Check the email and exact workspace name. Use English or Bahasa Indonesia.",
    cleanup: "Could not sign out completely. Retry sign-out to remove local session data.",
    failed: "Could not check Algobash. Sign out and reconnect.",
  },
  id: {
    reservationLost: "Reservasi tidak dapat diperpanjang. Biarkan formulir terbuka dan sambungkan kembali. Jika peringatan tetap muncul, minta pengelola memeriksa proses.",
    review: "Siap ditinjau di Algobash. Hanya Anda yang dapat menyimpan asesmen.",
    published: "Asesmen diterbitkan", unpublished: "Dikonfirmasi belum diterbitkan",
    unconfirmed: "Publikasi belum terkonfirmasi. Periksa Algobash sebelum melanjutkan. Jangan simpan lagi.",
    check: "Periksa publikasi", recheck: "Periksa ulang publikasi",
    compare: "Bandingkan formulir terverifikasi", expected: "Diharapkan", actual: "Aktual", field: "Kolom",
    email: "Email perekrut", organization: "Organisasi", connect: "Hubungkan ke Algobash",
    signOut: "Keluar", verified: "Terverifikasi", waiting: "Membuka Chromium…",
    login: "Masuk langsung di jendela Algobash.",
    challenge: "Masukkan kode verifikasi Anda di Algobash.",
    paused: "Sesi berakhir. Masuk kembali di Algobash. Jika formulir masuk tidak muncul, keluar lalu hubungkan kembali.",
    unconfirmedIdentity: "Anda dapat melihat Modul. Untuk melanjutkan otomatisasi, kembali ke Dasbor dan buka menu akun.",
    mismatch: "Dihentikan. Akun atau ruang kerja berbeda. Kembali ke akun dan ruang kerja yang sesuai di Algobash.",
    restricted: "Dihentikan. Halaman ini dibatasi. Kembali ke Dasbor Algobash.",
    blocked: "Dihentikan. Tutup tutorial dan buka menu akun. Periksa email dan nama ruang kerja yang tepat. Gunakan bahasa Inggris atau Bahasa Indonesia.",
    cleanup: "Gagal keluar sepenuhnya. Coba keluar lagi untuk menghapus data sesi lokal.",
    failed: "Algobash tidak dapat diperiksa. Keluar lalu hubungkan kembali.",
  },
}

export type ConnectionStep = "activate" | "retry" | "update" | "connect" | "verify" | "verified" | "review"

export function Connection({ language, library, onStep, hidden, ref }: {
  hidden: boolean, onStep: (step: ConnectionStep) => void, language: Language, library: boolean
  ref: React.Ref<{ focus: () => void }>
}) {
  const t = copy[language]
  const section = useRef<HTMLElement>(null)
  useImperativeHandle(ref, () => ({
    focus() {
      const target = section.current?.querySelector<HTMLElement>("input:enabled, [role=status][tabindex], button:enabled")
      ;(target ?? section.current)?.focus()
    },
  }), [])
  const [status, setStatus] = useState<Status>({ state: "offline" })
  const [device, setDevice] = useState<DeviceStatus>()
  useEffect(() => {
    void window.recruiter.checkDevice().then(setDevice, () => setDevice({ state: "unavailable" }))
    return window.recruiter.onDenied(denied => {
      setStatus({ state: "offline" })
      setDevice(denied)
    })
  }, [])
  const [busy, setBusy] = useState(false)
  const step: ConnectionStep = !device || device.state === "storage" || device.state === "unavailable" ? "retry"
    : device.state === "incompatible" ? "update"
    : device.state !== "active" ? "activate"
    : busy ? "verify"
    : status.state === "offline" ? "connect"
    : status.state === "review" ? "review"
    : status.state === "verified" ? "verified" : "verify"
  useEffect(() => onStep(step), [step, onStep])
  useEffect(() => {
    if (busy || device?.state !== "active") return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      const next = await window.recruiter.check().catch(() => ({ state: "failed" as const }))
      if (!active) return
      setStatus(next)
      if (next.state !== "offline") timer = setTimeout(check, 750)
    }
    void check()
    return () => { active = false; clearTimeout(timer) }
  }, [busy, device])

  async function update(action: Promise<Status>) {
    setBusy(true)
    try { setStatus(await action) }
    catch { setStatus({ state: "failed" }) }
    finally { setBusy(false) }
  }

  const active = device?.state === "active"
  return <section ref={section} tabIndex={-1} hidden={hidden && !status.publication && device?.state !== "unavailable" && device?.state !== "incompatible"} className="mb-5 rounded-2xl border border-slate-200 bg-white p-5">
    {!device ? null : device.state !== "active" ? <Activation language={language} status={device} update={setDevice} /> :
    status.state === "offline" ? <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      void update(window.recruiter.connect({
        account: String(data.get("account")).trim(), organization: String(data.get("organization")).trim(),
      }))
    }}>
      {(["account", "organization"] as const).map(field =>
        <label key={field} className="grid flex-1 gap-1 text-sm font-medium">
          {field === "account" ? t.email : t.organization}
          <input required name={field} readOnly={field === "organization"} defaultValue={field === "organization" ? device.organization : undefined} type={field === "account" ? "email" : "text"} maxLength={field === "account" ? 254 : 200}
            pattern={field === "organization" ? ".*\\S.*" : undefined}
            className="min-w-0 rounded-lg border border-slate-400 p-2 focus:outline-teal-700" />
        </label>)}
      <Button disabled={busy}>{busy ? t.waiting : t.connect}</Button>
    </form> : <div className="flex items-center justify-between gap-4">
      <div>
        {status.state !== "review" && <p role="status" tabIndex={-1} className="break-all">{status.state === "verified"
          ? [t.verified, status.identity.organization, status.identity.account,
            status.locale === "mixed" ? "Bahasa Indonesia / English" : status.locale === "id" ? "Bahasa Indonesia" : "English"].join(" · ")
          : status.state === "assemblyStopped" ? assessmentCopy[language][status.reason] : t[status.state]}</p>}
        {status.reservationLost && <p role="alert">{t.reservationLost}</p>}
        {status.publication && <p role="status" tabIndex={-1} className="font-medium">
          {status.publication.outcome === "ready" ? t.review : t[status.publication.outcome]} {status.publication.id}
        </p>}
      </div>
      <Button disabled={busy} className="shrink-0" onClick={() => update(window.recruiter.signOut())}>{t.signOut}</Button>
    </div>}
    {device && !active && device.state !== "required" && <>
      <Button className="mt-3" variant="ghost" disabled={busy} onClick={() => update(window.recruiter.signOut())}>{t.signOut}</Button>
      {status.state === "cleanup" && <p role="alert">{t.cleanup}</p>}
    </>}
    {active && status.publication && ["ready", "unconfirmed"].includes(status.publication.outcome) &&
      <Button className="mt-2" disabled={busy} onClick={() => update(window.recruiter.recheckPublication())}>
        {status.publication.outcome === "ready" ? t.check : t.recheck}
      </Button>}
    {active && !!status.publication?.comparisons.length && <details className="mt-3">
      <summary className="cursor-pointer font-medium text-teal-800">{t.compare}</summary>
      <table className="mt-2 w-full table-fixed text-left text-sm wrap-anywhere">
        <thead><tr><th>{t.field}</th><th>{t.expected}</th><th>{t.actual}</th></tr></thead>
        <tbody>{status.publication.comparisons.map(({ field, expected, actual, position }, index) =>
          <tr key={index} className="border-t align-top">
            <th className="py-2 font-medium">{position && position + ". "}{label(field, language)}</th>
            {[expected, actual].map((value, i) => <td className="p-2" key={i}>
              {field === "Title" ? value : field === "Module"
                ? value.replace(/ Q$/, language === "id" ? " soal" : " questions")
                : label(value, language) || "—"}
            </td>)}
          </tr>)}</tbody>
      </table>
    </details>}
    <Activity mode={library && status.state !== "review" ? "visible" : "hidden"}>
      <ModuleLibrary key={status.state} language={language} verified={active && status.state === "verified"} />
    </Activity>
  </section>
}
