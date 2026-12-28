import { indonesianControls } from "./assessment-controls.js"
import type { CreationResult, Language } from "./preload.cjs"

const indonesian = new Map(Object.entries({
  Answer: "Kunci jawaban", confirmation: "Konfirmasi penyimpanan", moduleId: "ID modul",
  picked: "Posisi dipilih", question: "Penyimpanan soal", entered: "Soal tersimpan", saved: "Modul tersimpan",
  changed: "Isi berubah", restoring: "Pemulihan modul", intent: "Pembuatan dimulai", created: "Modul dibuat", picker: "Pemilihan posisi", saving: "Penyimpanan", verified: "Terverifikasi",
  Minutes: "Menit", Questions: "Soal", Options: "Pilihan", Modules: "Modul", Assessment: "Asesmen",
  ...indonesianControls, Title: "Judul", "Expected Minutes": "Perkiraan menit",
  "Passing Score": "Nilai kelulusan", Category: "Kategori", Positions: "Posisi", Language: "Bahasa",
  Difficulty: "Kesulitan", Name: "Nama", Type: "Jenis", Source: "Sumber", Role: "Peran", Level: "Tingkat",
  Scoring: "Penilaian",
  "Multiple Choice": "Pilihan Ganda", Essay: "Esai", Question: "Soal", "AI Scoring": "Penilaian AI",
  Description: "Deskripsi", Instructions: "Petunjuk", "AI Guidance": "Panduan AI", Format: "Format",
}))

export function label(key: string, language: Language) {
  if (/^Workspace for option [A-H]$/.test(key)) return language === "id"
    ? `Sebelum menambahkan opsi ${key.slice(-1)}, periksa akun dan organisasi Anda di Algobash.`
    : `Before adding option ${key.slice(-1)}, check your account and organization in Algobash.`
  if (/^Add option [A-H]$/.test(key)) return language === "id"
    ? `Penambahan opsi ${key.slice(-1)} terhalang. Periksa dialog atau promosi di Algobash. Tutup hanya jika aman.`
    : `${key} is blocked. Check the dialog or promotion in Algobash. Close it only if safe.`
  if (language === "id" && /^Score [A-H]$/.test(key)) return "Skor " + key.slice(-1)
  return language === "id" ? indonesian.get(key) ?? key : key === "confirmation" ? "Save confirmation" : key
}

export function recoveryAdvice(language: Language, reason: CreationResult["recovery"]) {
  if (reason === "identity") return language === "id"
    ? "Modul lain memiliki nama yang sama tetapi ID berbeda. Buka modul asli dari Riwayat Proses dan periksa isinya di Algobash."
    : "A module with the same name has a different ID. Open the original module from Run History and check its contents in Algobash."
  return language === "id"
    ? "Buku kerja dan akun cocok. Isi modul belum terverifikasi. Buka modul asli dari Riwayat Proses dan periksa soal serta kunci jawaban sebelum menyimpan lagi."
    : "Workbook and account matched. Module content is unverified. Open the original module from Run History and check the questions and answer keys before saving again."
}
