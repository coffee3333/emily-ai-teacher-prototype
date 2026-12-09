/* Prof. Emmanuel leitet (2026-10-19, Entwurf https://claude.ai/artifact/FCJkuhR26digeggiSuZQwr).
 *
 * Bewusst ohne React- und Supabase-Import, damit ohne DB testbar
 * (Test: npx tsx tools/course-quality/profLead.test.ts).
 *
 * Ein Kurs traegt `courses.prof_role`: 'assist' = er begleitet (ITE, Deutsch A1),
 * 'lead' = er leitet (Hydrogen). null/unbekannt = AUS (Pilot-Schalter, Konsolidierung
 * 2026-10-19): der Player verhaelt sich dann wie vor Emmanuel, mit dem normalen
 * Lernassistenten. Neue Kurse bekommen ihn also nur, wenn jemand ihn bewusst einschaltet. Leiten heisst: die Textkarten sind kurze Takte, er spricht beim
 * Oeffnen jeder Karte von selbst, und die fett gesetzten Begriffe auf der Tafel leuchten auf,
 * wenn er sie sagt. Weiter geht es trotzdem NUR per Klick (Entscheidung Nils 2026-10-19).
 */

export type ProfRole = 'off' | 'assist' | 'lead'

export function profRoleFrom(value: unknown): ProfRole {
  return value === 'lead' ? 'lead' : value === 'assist' ? 'assist' : 'off'
}

/** Abschnitt einer Mission, wie er in der Kopfzeile ueber der Tafel steht. */
export type LeadPhase = 'learn' | 'try' | 'check' | 'done'

export function leadPhaseFor(kind: string | null | undefined): LeadPhase {
  switch (kind) {
    case 'lab': case 'workbook': case 'submission': return 'try'
    case 'quiz': case 'exam': return 'check'
    case 'badge': return 'done'
    default: return 'learn'
  }
}

/** Karten, an denen er anhaelt und die Studierenden dran sind ("Your turn"). */
export function isYourTurnKind(kind: string | null | undefined): boolean {
  const p = leadPhaseFor(kind)
  return p === 'try' || p === 'check'
}

/** Vergleichsform eines Wortes bzw. Begriffs: klein, ohne Satzzeichen, ohne Plural-s. */
export function normalizeTerm(text: string): string {
  const s = text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
  return s.split(' ').map(w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ')
}

/** Fett gesetzte Begriffe einer Markdown-Tafel (`**...**`), in Reihenfolge, ohne Dubletten. */
export function boardKeywords(markdown: string | null | undefined): string[] {
  if (!markdown) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of markdown.matchAll(/\*\*([^*\n]{1,60})\*\*/g)) {
    const raw = m[1].trim().replace(/[:.,;]+$/, '')
    const key = normalizeTerm(raw)
    // "Your task:" und "Hint for the check:" sind Gliederung, keine Fachbegriffe.
    if (!key || key === 'your task' || key.startsWith('hint')) continue
    if (seen.has(key)) continue
    seen.add(key)
    out.push(raw)
  }
  return out
}

/**
 * Welcher Begriff der Tafel gerade gesagt wird. `before` ist der schon gesprochene Text,
 * `word` das aktuelle Wort. Mehrwortbegriffe ("external conductor") treffen, sobald ihr
 * letztes Wort gesprochen wird und die Woerter davor unmittelbar vorausgingen.
 * Liefert den Begriff in seiner Schreibweise auf der Tafel, sonst null.
 */
export function spokenKeyword(before: string, word: string, keywords: string[]): string | null {
  if (!word || !keywords.length) return null
  const tail = normalizeTerm(`${before.slice(-80)} ${word}`)
  if (!tail) return null
  let best: string | null = null
  let bestLen = 0
  for (const k of keywords) {
    const nk = normalizeTerm(k)
    if (!nk) continue
    if (tail === nk || tail.endsWith(` ${nk}`)) {
      if (nk.length > bestLen) { best = k; bestLen = nk.length }
    }
  }
  return best
}

export function sameTerm(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return normalizeTerm(a) === normalizeTerm(b)
}
