/* Sprechen mit Prof. Emmanuel: reine Logik (2026-09-30).
 *
 * Bewusst ohne Supabase-/React-Import (Muster wie gating.ts, serialSaver.ts), damit
 * Test und Regeln ohne Browser laufen. Hier liegen: Sprachwahl, Grenzen, die Frage
 * "welche Erkennung", der Zustandsautomat des Mikrofonknopfs, die Freigabe-Regel
 * (Halten oder Antippen) und die Aufbereitung des Antworttexts fuers Sprechen.
 */

/** Grenzen. Der Server (supabase/functions/prof-voice) prueft dieselben Werte. */
export const MAX_RECORD_MS = 30_000
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024
export const MIN_AUDIO_BYTES = 700
export const MAX_SPEAK_CHARS = 600
/** Kuerzer als das ist ein Antippen (Umschalter), laenger ein Halten (Walkie-Talkie). */
export const HOLD_THRESHOLD_MS = 350
/** So lange bleibt das erkannte Wort im Feld editierbar, bevor es abgeschickt wird. */
export const AUTO_SEND_DELAY_MS = 2000

/** Erkennungssprache des Browsers je Oberflaechensprache. Kirundi gibt es dort nicht, dann Franzoesisch. */
export function recognitionLang(uiLang: string): string {
  switch ((uiLang || 'en').slice(0, 2).toLowerCase()) {
    case 'de': return 'de-DE'
    case 'fr': return 'fr-FR'
    case 'rn': return 'fr-FR'
    case 'sw': return 'sw-KE'
    case 'ar': return 'ar-IQ'
    default: return 'en-KE'
  }
}

/** Sprache der Stimme (BCP 47) fuer die Browser-Stimme. */
export function speechLang(uiLang: string): string {
  const l = (uiLang || 'en').slice(0, 2).toLowerCase()
  return l === 'rn' ? 'fr' : l
}

/** BCP-47-Tag fuer eine Browser-Utterance (u.lang). Kirundi hat keine Stimme, dann Franzoesisch. */
export function speechTag(uiLang: string): string {
  switch (speechLang(uiLang)) {
    case 'de': return 'de-DE'
    case 'fr': return 'fr-FR'
    case 'sw': return 'sw-KE'
    case 'ar': return 'ar'
    case 'en': return 'en-KE'
    default: return speechLang(uiLang) || 'en-KE'
  }
}

export type SpeechVoicePick =
  /** de/en/sw: die Lippensync-Engine waehlt selbst (bevorzugt en-KE, sw-KE usw.). */
  | { mode: 'engine' }
  /** Eine installierte Stimme fuer genau diese Sprache. */
  | { mode: 'voice'; name: string }
  /** Stimmen sind geladen, aber keine fuer diese Sprache: NICHT mit fremder Stimme sprechen. */
  | { mode: 'none' }
  /** Stimmenliste noch leer (laedt asynchron): Utterance mit Sprach-Tag, der Browser waehlt. */
  | { mode: 'unknown' }

/**
 * Welche Browser-Stimme spricht den Text? Die Lippensync-Engine kennt nur de/en/sw
 * und nahm fuer alles andere eine englische Stimme, die dann Franzoesisch oder
 * Arabisch vorlas (Befund 2026-09-30, trifft die Burundi-Kohorte). Deshalb wird die
 * Stimme fuer jede andere Sprache hier ausgesucht und an die Engine uebergeben.
 */
export function pickSpeechVoice(voices: ReadonlyArray<{ name: string; lang: string }>, uiLang: string): SpeechVoicePick {
  const l = speechLang(uiLang)
  if (l === 'de' || l === 'en' || l === 'sw') return { mode: 'engine' }
  if (voices.length === 0) return { mode: 'unknown' }
  const tag = speechTag(uiLang).toLowerCase()
  const norm = (v: { lang: string }) => v.lang.replace('_', '-').toLowerCase()
  const exact = voices.find(v => norm(v) === tag)
  const same = exact ?? voices.find(v => norm(v).split('-')[0] === l)
  return same ? { mode: 'voice', name: same.name } : { mode: 'none' }
}

export type TranscribeEngine = 'browser' | 'server' | 'none'

/** PROTOTYPE (Team 2): Whisper on the Emily backend first (same result in every browser, knows the lesson
 *  words), browser recognition only when the server cannot transcribe. */
export function pickTranscribeEngine(env: { hasSpeechRecognition: boolean; canRecord: boolean; serverConfigured: boolean }): TranscribeEngine {
  if (env.canRecord && env.serverConfigured) return 'server'
  if (env.hasSpeechRecognition) return 'browser'
  return 'none'
}

/** Warum Sprechen hier gar nicht gehen kann (leer = es kann). Schluessel fuer t(). */
export function voiceBlockedKey(env: { secure: boolean; electron: boolean; micAllowedByPolicy: boolean }): string {
  if (env.electron) return 'player.talk.err.app'
  if (!env.micAllowedByPolicy) return 'player.talk.err.embedded'
  if (!env.secure) return 'player.talk.err.insecure'
  return ''
}

/** Fehlercode der Browser-Erkennung auf Meldungsschluessel abbilden (null = stumm). */
export function recognitionErrorKey(code: string): { key: string | null; fatal: boolean } {
  if (code === 'not-allowed' || code === 'service-not-allowed') return { key: 'player.talk.err.blocked', fatal: true }
  if (code === 'no-speech') return { key: 'player.talk.err.noSpeech', fatal: false }
  if (code === 'network') return { key: 'player.talk.err.network', fatal: true }
  if (code === 'aborted') return { key: null, fatal: false }
  return { key: 'player.talk.err.generic', fatal: true }
}

/* ---- Zustandsautomat des Mikrofonknopfs ---- */

export type MicState = 'idle' | 'notice' | 'starting' | 'listening' | 'transcribing'
export type MicEvent =
  | 'press'        // Knopf gedrueckt (Zeiger runter / Leertaste runter)
  | 'consent'      // Hinweis bestaetigt
  | 'dismiss'      // Hinweis abgelehnt
  | 'ready'        // Mikrofon/Erkennung laeuft
  | 'stop'         // regulaer beenden, Ergebnis verwenden
  | 'cancel'       // verwerfen
  | 'recorded'     // Aufnahme liegt vor, geht zur Erkennung (nur Server-Weg)
  | 'done'         // Ergebnis liegt vor
  | 'fail'         // Fehler

/** `needsConsent`: der Hinweis wurde noch nie bestaetigt. */
export function micReduce(state: MicState, ev: MicEvent, needsConsent = false): MicState {
  switch (state) {
    case 'idle':
      if (ev === 'press') return needsConsent ? 'notice' : 'starting'
      return state
    case 'notice':
      if (ev === 'consent') return 'starting'
      if (ev === 'dismiss' || ev === 'cancel' || ev === 'fail') return 'idle'
      return state
    case 'starting':
      if (ev === 'ready') return 'listening'
      if (ev === 'cancel' || ev === 'fail' || ev === 'stop') return 'idle'
      return state
    case 'listening':
      if (ev === 'recorded') return 'transcribing'
      if (ev === 'stop' || ev === 'done' || ev === 'cancel' || ev === 'fail') return 'idle'
      return state
    case 'transcribing':
      if (ev === 'done' || ev === 'fail' || ev === 'cancel') return 'idle'
      return state
  }
}

export type ReleaseAction = 'cancel' | 'send' | 'keep'

/**
 * Was passiert beim Loslassen?
 *  - lange gehalten und noch ueber dem Knopf: abschicken (Walkie-Talkie)
 *  - lange gehalten, aber weggezogen: verwerfen
 *  - kurz angetippt: weiter aufnehmen, der naechste Tipp beendet (Umschalter wie in der Demo)
 * `wasToggled` = die Aufnahme lief schon im Umschalt-Modus, dann beendet jeder Tipp sie.
 */
export function releaseAction(heldMs: number, inside: boolean, wasToggled = false): ReleaseAction {
  if (wasToggled) return inside ? 'send' : 'keep'
  if (heldMs >= HOLD_THRESHOLD_MS) return inside ? 'send' : 'cancel'
  return 'keep'
}

/** Pegel 0..1 aus dem quadratischen Mittel (RMS, 0..1) einer Audioprobe. Sanft angehoben, damit Sprechen sichtbar ausschlaegt. */
export function levelFromRms(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0
  return Math.min(1, Math.sqrt(rms) * 1.9)
}

/** Ergebnis der Groessenpruefung einer Aufnahme. */
export function checkRecording(size: number): 'ok' | 'tooSmall' | 'tooBig' {
  if (size < MIN_AUDIO_BYTES) return 'tooSmall'
  if (size > MAX_AUDIO_BYTES) return 'tooBig'
  return 'ok'
}

/* ---- Antworttext fuers Sprechen ---- */

/** Markdown, Listenpunkte und Formelreste raus, damit die Stimme nichts Unsinniges vorliest. */
export function plainForSpeech(text: string): string {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Auf `max` Zeichen kuerzen, moeglichst an einer Satzgrenze (fuer die kostenpflichtige Stimme). */
export function clampForSpeech(text: string, max = MAX_SPEAK_CHARS): string {
  const t = plainForSpeech(text)
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('.'))
  if (end >= max * 0.5) return cut.slice(0, end + 1).trim()
  const sp = cut.lastIndexOf(' ')
  return (sp > 0 ? cut.slice(0, sp) : cut).trim() + '.'
}

/** iOS erlaubt Sprachausgabe nur aus einer Geste: im Tipp still anstossen, spaeter darf es sprechen. */
export function unlockSpeech(): void {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ')
      u.volume = 0
      speechSynthesis.speak(u)
    }
  } catch { /* ohne Sprachausgabe geht es ohne */ }
}

/** Zusatz fuer den volatilen Teil des Assistenten-Prompts, wenn die Antwort vorgelesen wird. */
export const SPOKEN_ANSWER_HINT =
  'The student is talking with you by voice and your answer will be read aloud. Answer in at most 3 to 4 short sentences, in plain spoken words. No lists, no formulas, no markdown, no headings. Write it the way you would say it.'
