export const proctoring = ["Webcam", "Screen"] as const
export const sequence = "Sequential completion"
export const additional = ["Fullscreen", "Unique links", "Desktop restriction", "Score visibility", "AI summarization"] as const
export const assessmentControls = [...proctoring, sequence, ...additional] as const
export const randomization = ["Randomize Questions", "Randomize Options"]
export const selectionControls = [...randomization, "Allow blank answers"]

export const indonesianControls: Record<string, string> = {
  Webcam: "Kamera", Screen: "Layar", [sequence]: "Pengerjaan berurutan",
  Fullscreen: "Layar penuh", "Unique links": "Tautan unik", "Desktop restriction": "Hanya desktop",
  "Score visibility": "Tampilkan nilai", "AI summarization": "Ringkasan AI", "Allow blank answers": "Izinkan jawaban kosong",
  "Randomize Questions": "Acak soal", "Randomize Options": "Acak pilihan",
  Start: "Mulai", Deadline: "Tenggat", "Deadline timezone": "Zona waktu tenggat", "Deadline cutoff": "Jam tenggat",
}

export const assemblyButtons = {
  Assessment: ["New Assessment", "Asesmen Baru"],
  Reuse: ["Use module", "Gunakan modul"],
}
