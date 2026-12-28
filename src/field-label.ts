import { indonesianControls } from "./assessment-controls.js"
import type { Language } from "./preload.cjs"

const indonesian = new Map(Object.entries({
  Answer: "Kunci jawaban", confirmation: "Konfirmasi penyimpanan", moduleId: "ID modul",
  picked: "Posisi dipilih", question: "Penyimpanan soal", entered: "Soal tersimpan", saved: "Modul tersimpan",
  changed: "Isi berubah", restoring: "Pemulihan esai", intent: "Pembuatan dimulai", created: "Modul dibuat", picker: "Pemilihan posisi", saving: "Penyimpanan", verified: "Terverifikasi",
  Minutes: "Menit", Questions: "Soal", Options: "Pilihan", Modules: "Modul", Assessment: "Asesmen",
  ...indonesianControls, Title: "Judul", "Expected Minutes": "Perkiraan menit",
  "Passing Score": "Nilai kelulusan", Category: "Kategori", Positions: "Posisi", Language: "Bahasa",
  Difficulty: "Kesulitan", Name: "Nama", Type: "Jenis", Source: "Sumber", Role: "Peran", Level: "Tingkat",
  Scoring: "Penilaian",
  "Multiple Choice": "Pilihan Ganda", Essay: "Esai", Question: "Soal", "AI Scoring": "Penilaian AI",
  Description: "Deskripsi", Instructions: "Petunjuk", "AI Guidance": "Panduan AI", Format: "Format",
}))

export function label(key: string, language: Language) {
  if (/^Add option [A-H]$/.test(key)) return language === "id"
    ? `Penambahan opsi ${key.slice(-1)} terhalang. Periksa penghalang di Algobash sebelum melanjutkan.`
    : `${key} is blocked. Review the obstruction in Algobash before continuing.`
  if (language === "id" && /^Score [A-H]$/.test(key)) return "Skor " + key.slice(-1)
  return language === "id" ? indonesian.get(key) ?? key : key === "confirmation" ? "Save confirmation" : key
}
