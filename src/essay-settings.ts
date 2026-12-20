export const aiWarning = {
  en: "AI scoring requires a paragraph answer in the same language as the question and may use credits.",
  id: "Penilaian AI memerlukan jawaban paragraf dalam bahasa yang sama dengan soal dan dapat menggunakan kredit.",
}

export function requiresGuidance(mode: string) {
  return mode === "Hints" || mode === "Custom Prompt"
}

export function guidanceText(value: string) {
  // Browser textareas expose LF even when Excel supplied CRLF.
  return value.replace(/\r\n?/g, "\n")
}
