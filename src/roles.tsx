import { useEffect, useState } from "react"
import { Button } from "./components/ui/button"
import type { Language, Role } from "./preload.cjs"

const messages = {
  en: {
    title: "Role directory", name: "Role name", abbreviation: "Abbreviation", save: "Save role",
    search: "Search roles", edit: "Edit", cancel: "Cancel", duplicate: "This abbreviation is already in use.",
    failed: "Could not access the role directory. Try again.",
  },
  id: {
    title: "Daftar peran", name: "Nama peran", abbreviation: "Singkatan", save: "Simpan peran",
    search: "Cari peran", edit: "Ubah", cancel: "Batal", duplicate: "Singkatan ini sudah digunakan.",
    failed: "Daftar peran tidak dapat diakses. Coba lagi.",
  },
}

const input = "block rounded-lg border border-slate-400 bg-white px-3 py-2 mt-1 w-full"

export function RoleDirectory({ language }: { language: Language }) {
  const t = messages[language]
  const [roles, setRoles] = useState<Role[]>([])
  const [editing, setEditing] = useState<Role>()
  const [search, setSearch] = useState("")
  const [error, setError] = useState<"duplicate" | "failed">()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    window.roles.list().then(setRoles).catch(() => setError("failed"))
  }, [])

  function edit(role?: Role) {
    setError(undefined)
    setEditing(role)
  }

  return (
    <section className="mb-6 border-b border-slate-200 pb-6">
      <h2 className="text-xl font-semibold">{t.title}</h2>
      <form key={editing?.id} className="my-4 flex flex-wrap items-end gap-3" onSubmit={async event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        setSaving(true)
        try {
          if (!await window.roles.save(String(data.get("role")), String(data.get("abbr")), editing?.id)) {
            setError("duplicate")
            return
          }
          setRoles(await window.roles.list())
          form.reset()
          setSearch("")
          edit()
        } catch {
          setError("failed")
        } finally {
          setSaving(false)
        }
      }}>
        <label>{t.name}<input className={input} name="role" required pattern=".*\S.*" defaultValue={editing?.name} /></label>
        <label>{t.abbreviation}<input className={input} name="abbr" required pattern=".*\S.*" defaultValue={editing?.abbreviation} /></label>
        <Button disabled={saving}>{t.save}</Button>
        {editing && <Button type="button" variant="ghost" onClick={() => edit()}>{t.cancel}</Button>}
      </form>
      {error && <p role="alert" className="text-red-900">{t[error]}</p>}
      <label>{t.search}
        <input type="search" className={input} value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <ul className="mt-2 divide-y divide-slate-200">
        {roles.filter(role => [role.name, role.abbreviation].some(value =>
          value.toLowerCase().includes(search.trim().toLowerCase()))).map(role => (
          <li key={role.id} className="flex items-center justify-between py-1">
            <span>{role.abbreviation} · {role.name}</span>
            <Button variant="ghost" aria-label={t.edit + " " + role.abbreviation} onClick={() => edit(role)}>{t.edit}</Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function RolePicker({ language, choose }: { language: Language, choose: (value: string) => void }) {
  const [roles, setRoles] = useState<Role[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    window.roles.list().then(setRoles).catch(() => setFailed(true))
  }, [])
  if (failed) return <p role="alert">{messages[language].failed}</p>
  if (!roles.length) return <p className="mb-3 text-sm">
    {language === "en" ? "Add roles in Presets or enter an abbreviation above."
      : "Tambahkan peran di Prasetel atau masukkan singkatan di atas."}
  </p>
  return (
    <label className="mb-3 block">
      {language === "en" ? "Choose role" : "Pilih peran"}
      <select className={input} value="" onChange={event => choose(event.target.value)}>
        <option value="" disabled>—</option>
        {roles.map(role => <option key={role.id} value={role.abbreviation}>{role.abbreviation} · {role.name}</option>)}
      </select>
    </label>
  )
}
