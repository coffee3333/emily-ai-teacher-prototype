/* Untertitel auf der Buehne von Prof. Emmanuel (2026-10-07).
 *
 * Wie im Artifact "Prof. Emmanuel": der gesprochene Text steht nicht als Absatz unter dem
 * Foto, sondern als Untertitel AUF ihm, hoechstens zwei Zeilen, das gerade gesprochene Wort
 * gold. Diese Datei teilt den Text in Bloecke und findet Block und Wort zu einer
 * Zeichenposition. Bewusst ohne React und ohne Supabase-Import, damit ohne DOM testbar
 * (tools/course-quality/profCaption.test.ts).
 */

export interface CaptionChunk {
  /** Zeichenposition im Gesamttext, an der der Block beginnt (inklusive). */
  start: number
  /** Zeichenposition, an der der Block endet (exklusive). */
  end: number
  text: string
}

/** Ein Untertitel-Block passt bei der Spaltenbreite in zwei Zeilen. */
export const CAPTION_MAX_CHARS = 110

/**
 * Teilt den Text an Wortgrenzen in Bloecke von hoechstens `maxChars` Zeichen. Satzenden
 * werden bevorzugt: ein Block endet lieber nach einem Punkt als mitten im Satz, sofern er
 * dabei nicht zu kurz wird (unter einem Drittel der Laenge). Ein einzelnes Wort, das laenger
 * ist als `maxChars`, bildet einen eigenen Block statt zerschnitten zu werden.
 */
export function captionChunks(script: string, maxChars = CAPTION_MAX_CHARS): CaptionChunk[] {
  const chunks: CaptionChunk[] = []
  const words: Array<{ start: number; end: number }> = []
  const re = /\S+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(script))) words.push({ start: m.index, end: m.index + m[0].length })
  if (words.length === 0) return chunks

  let first = 0
  while (first < words.length) {
    let last = first
    let sentenceEnd = -1
    while (last + 1 < words.length && words[last + 1].end - words[first].start <= maxChars) {
      if (/[.!?…:;]["')\]]?$/.test(script.slice(words[last].start, words[last].end))) sentenceEnd = last
      last++
    }
    // Reicht der Rest nicht bis zum Textende, lieber am letzten Satzende schneiden.
    const reachesEnd = last === words.length - 1
    if (!reachesEnd && sentenceEnd >= first && words[sentenceEnd].end - words[first].start >= maxChars / 3) last = sentenceEnd
    const start = words[first].start, end = words[last].end
    chunks.push({ start, end, text: script.slice(start, end) })
    first = last + 1
  }
  return chunks
}

/** Index des Blocks, der die Zeichenposition enthaelt (Leerraum zaehlt zum folgenden Block). */
export function chunkIndexAt(chunks: CaptionChunk[], charIdx: number): number {
  if (chunks.length === 0) return -1
  for (let i = 0; i < chunks.length; i++) if (charIdx < chunks[i].end) return i
  return chunks.length - 1
}

/** Teilt einen Block in vorher / aktuelles Wort / nachher (fuer die goldene Markierung). */
export function splitAtWord(chunk: CaptionChunk, charIdx: number): { before: string; word: string; after: string } {
  const local = Math.max(0, Math.min(chunk.text.length, charIdx - chunk.start))
  let e = local
  // Position liegt auf Leerraum: das naechste Wort markieren, nicht das vorige.
  while (e < chunk.text.length && /\s/.test(chunk.text[e])) e++
  let s = e
  while (s > 0 && !/\s/.test(chunk.text[s - 1])) s--
  while (e < chunk.text.length && !/\s/.test(chunk.text[e])) e++
  return { before: chunk.text.slice(0, s), word: chunk.text.slice(s, e), after: chunk.text.slice(e) }
}

/**
 * Zeichenposition aus einer Aufnahme mit ElevenLabs-Zeitstempeln: das letzte Zeichen,
 * dessen Startzeit erreicht ist. Die Zeiten sind aufsteigend, deshalb binaere Suche.
 */
export function charIndexFromAlignment(startTimes: number[], seconds: number): number {
  let lo = 0, hi = startTimes.length - 1, ans = 0
  if (hi < 0) return 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (startTimes[mid] <= seconds) { ans = mid; lo = mid + 1 } else hi = mid - 1
  }
  return ans
}

/**
 * Schaetzung fuer die Browser-Stimme, die keine Zeitstempel liefert: Zeichen je Sekunde bei
 * Sprechtempo 1. Gemessen an der Aufnahme der Intros (Keith Muoki, Tempo 0,85): rund 310
 * Zeichen in 25 Sekunden, also gut 12 je Sekunde; Browser-Stimmen sind eher schneller.
 */
export const CHARS_PER_SECOND = 14

export function estimateCharIndex(elapsedSeconds: number, rate: number, length: number): number {
  return Math.max(0, Math.min(length - 1, Math.floor(elapsedSeconds * CHARS_PER_SECOND * rate)))
}
