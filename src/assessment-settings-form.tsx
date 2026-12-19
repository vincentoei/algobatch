import { assessmentControls, selectionControls, indonesianControls, additional } from "./assessment-controls"
import { assessmentReport, assessmentSettings, multipleChoice, toggleChoice,
  type Controls, type Fields, type Review } from "./assessment-settings"
import type { Language } from "./preload.cjs"

const copy = {
  en: {
    choose: "Choose Yes or No", missing: "Unavailable. Check this setting on the assessment form in Algobash.",
    default: "Workspace default", retained: "Retained default", unknown: "Total unknown", match: "Matches", different: "Different",
    manual: "Verify the timezone and cutoff in Algobash. Correct the date or conflicting time and check again.",
    local: "Report only", invalid: "Enter positive whole minutes and a score from 0 to 100.",
    random: "Randomization unavailable for this module type. Check the assessment form. Leave the original module unchanged.",
  },
  id: {
    choose: "Pilih Ya atau Tidak", missing: "Tidak tersedia. Periksa pengaturan ini di formulir asesmen Algobash.",
    default: "Bawaan ruang kerja", retained: "Bawaan dipertahankan", unknown: "Total belum diketahui", match: "Sesuai", different: "Berbeda",
    manual: "Periksa zona waktu dan jam tenggat di Algobash. Perbaiki tanggal atau waktu yang berbeda lalu periksa lagi.",
    local: "Hanya untuk laporan", invalid: "Masukkan menit bulat positif dan nilai dari 0 hingga 100.",
    random: "Pengacakan tidak tersedia untuk jenis modul ini. Periksa formulir asesmen tanpa mengubah modul asli.",
  },
}
const translations: Fields = {
  ...indonesianControls, Title: "Judul", Module: "Modul", Yes: "Ya", No: "Tidak", Immediate: "Langsung", "No deadline": "Tanpa tenggat",
  "Expected Minutes": "Perkiraan menit", "Passing Score": "Nilai kelulusan",
}
export function label(key: string, language: Language) {
  return language === "id" && Object.hasOwn(translations, key) ? translations[key] : key
}

type Props = { language: Language, live: Controls, review: Review, change: (value: Review) => void }
const style = "rounded-lg border border-slate-400 bg-white p-2"

function Toggle({ language, live, name, value, set }: Pick<Props, "language" | "live"> & {
  name: string, value?: string, set: (value: string) => void
}) {
  const t = copy[language]
  const { options, initial, current, supported } = toggleChoice(live, name, value)
  const title = label(name, language)
  if (!options.length) return <p className="text-amber-900">{title} · {t.missing}</p>
  return <label className="grid content-start gap-1">{title}
    <select className={style} aria-label={title} value={supported ?? ""} onChange={event => set(event.target.value)}>
      <option disabled value="">{t.choose}</option>
      {options.map(option => <option key={option} value={option}>{label(option, language)}</option>)}
    </select>
    {initial && options.includes(initial) && <small>{supported && !value?.trim() ? t.retained : t.default} · {label(initial, language)}</small>}
    {current && !supported && <small>{label(current, language)} · {t.missing}</small>}
  </label>
}

export function SelectionReview({ language, live, review, change, id, type, fields }: Props & {
  id: string, type?: string, fields?: Fields
}) {
  if (!multipleChoice(type)) return <p>{copy[language].random}</p>
  const overrides = review.selections?.[id]
  return <div className="grid gap-2 sm:grid-cols-2">
    {selectionControls.map(name => <Toggle key={name} {...{ language, live, name }} value={overrides?.[name] ?? fields?.[name]}
      set={value => change({ ...review, selections: { ...review.selections, [id]: { ...overrides, [name]: value } } })} />)}
  </div>
}

export function AssessmentSettingsForm({ language, live, review, change, input, report, edit }: Props & {
  input: Fields, report: ReturnType<typeof assessmentReport>, edit?: (key: string, value: string) => void
}) {
  const t = copy[language]
  const { settings, issues } = assessmentSettings(input, live)
  const unavailable = additional.filter(name => !live.choices[name])
  const retained = ["Start", "Deadline"].filter(key => !input[key]?.trim() && live.defaults?.[key])
  const zone = live.defaults?.["Deadline timezone"]
  const cutoff = live.defaults?.["Deadline cutoff"]
  return <div className="my-3 space-y-2">
    {edit && <div className="grid gap-2 sm:grid-cols-3">
      {["Deadline", "Expected Minutes", "Passing Score"].map(key =>
        <label key={key} className="grid gap-1">{label(key, language)}
          <input className={style} placeholder={key === "Deadline" ? "YYYY-MM-DD" : key === "Passing Score" ? "0–100" : ""}
            value={input[key] ?? ""} onChange={event => edit(key, event.target.value)} />
        </label>)}
    </div>}
    {!!retained.length && <p>{t.retained} · {retained.map(key =>
      label(key, language) + " · " + label(live.defaults![key], language)).join(" · ")}</p>}
    {input.Deadline && <p>{label("Deadline", language)} · {input.Deadline} · {zone || "—"} · {cutoff || "—"} · {settings.Deadline || t.manual}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      {assessmentControls.filter(key => !unavailable.some(name => name === key)).map(name =>
        <Toggle key={name} {...{ language, live, name }} value={input[name]}
          set={value => change({ ...review, [name]: value })} />)}
    </div>
    {!!unavailable.length && <p className="text-amber-900">
      {unavailable.map(key => label(key, language)).join(", ")} · {t.missing}
    </p>}
    {report.comparison && <p>{label("Expected Minutes", language)} · {input["Expected Minutes"]} · {report.comparison !== "unknown" && report.minutes} · {t[report.comparison]}</p>}
    {report.score && <p>{label("Passing Score", language)} · {report.score} · {t.local}</p>}
    {issues.some(key => ["Expected Minutes", "Passing Score"].includes(key)) && <p role="alert">{t.invalid}</p>}
  </div>
}
