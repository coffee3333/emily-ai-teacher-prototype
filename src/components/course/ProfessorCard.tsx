import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Play, RotateCcw, Square, Turtle } from 'lucide-react'
import { useLang } from '../../contexts/LanguageContext'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { pickSpeechVoice, speechTag } from '../../lib/profTalk'
import { charIndexFromAlignment, estimateCharIndex, splitAtWord } from '../../lib/profCaption'
import { currentAvatar, riveOptionsFor, voiceForAvatar } from '../../lib/avatarStyle'
import { speakOnServer, type SpokenAudio } from '../../lib/profVoice'

// PROTOTYPE (Team 2): cache dynamic Kokoro synthesis (e.g. Quiz questions/results) so non-prerecorded
// cards speak with Emily's Kokoro voice instead of falling back to browser SpeechSynthesis.
const ttsCache = new Map<string, Promise<SpokenAudio | null>>()
function cachedSpeak(text: string, lang: string): Promise<SpokenAudio | null> {
  const key = `${voiceForAvatar(currentAvatar())}|${lang}|${text}`
  let p = ttsCache.get(key)
  if (!p) {
    p = speakOnServer(text).then(res => {
      if (!res) ttsCache.delete(key)
      return res
    })
    ttsCache.set(key, p)
  }
  return p
}

/* Emily Rive stage + audio/LipSync driver. */

const LIPSYNC_SCRIPT = '/avatar/lipsync.js'
const TEXT_ONLY_KEY = 'le_prof_text_only'

interface Alignment {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}
interface LipSyncApi {
  speak(text: string, opts?: { lang?: string; rate?: number; voice?: string }): void
  playSilent(text: string, lang?: string, rate?: number): void
  playCharAlignment(audio: HTMLAudioElement, al: Alignment, lang?: string): void
  stop(): void
  voicesFor(lang: string): SpeechSynthesisVoice[]
  events: { onSpeakStart: null | (() => void); onSpeakEnd: null | (() => void) }
  readonly isSpeaking: boolean
}
interface AvatarApi { destroy(): void; setMood?(mood?: string): void; still?: boolean; whenReady?: Promise<boolean> }
declare global {
  interface Window {
    LipSync?: LipSyncApi
  }
}

let loading: Promise<void> | null = null
function loadScript(src: string) {
  return new Promise<void>((res, rej) => {
    const s = document.createElement('script')
    s.src = src; s.async = false
    s.onload = () => res(); s.onerror = () => rej(new Error('load ' + src))
    document.head.appendChild(s)
  })
}
function loadLipSync() {
  if (!loading) {
    loading = loadScript(LIPSYNC_SCRIPT).catch(e => { loading = null; throw e })
  }
  return loading
}

function readTextOnly() {
  try { return localStorage.getItem(TEXT_ONLY_KEY) === '1' } catch { return false }
}
function writeTextOnly(v: boolean) {
  try { if (v) localStorage.setItem(TEXT_ONLY_KEY, '1'); else localStorage.removeItem(TEXT_ONLY_KEY) } catch { /* ignore */ }
}
/** Aufnahme als <audio> mit Opus bevorzugt (Konvention: tools/avatar/transcode_audio.py legt .webm/.ogg/.mp3 nebeneinander). */
function makeAudio(url: string): HTMLAudioElement {
  const a = document.createElement('audio')
  a.preload = 'auto'
  const add = (src: string, type?: string) => { const s = document.createElement('source'); s.src = src; if (type) s.type = type; a.appendChild(s) }
  const m = /^(.*)\.(mp3|m4a|ogg|opus|webm)(\?.*)?$/i.exec(url)
  if (!m) { add(url); return a }
  const base = m[1], ext = m[2], q = m[3] || ''
  const webm = 'audio/webm; codecs="opus"', ogg = 'audio/ogg; codecs="opus"'
  if (/^(mp3|m4a)$/i.test(ext)) {
    // Opus-Varianten zuerst; was der Browser nicht kann, wird gar nicht angefragt. Die Ausgangs-URL bleibt Rueckfall.
    if (a.canPlayType(webm)) add(`${base}.webm${q}`, webm)
    if (a.canPlayType(ogg)) add(`${base}.ogg${q}`, ogg)
    add(url)
  } else {
    const type = /webm$/i.test(ext) ? webm : ogg
    if (a.canPlayType(type)) add(url, type)
    add(`${base}.mp3${q}`, 'audio/mpeg')   // z. B. aeltere iOS-Versionen
  }
  return a
}

/**
 * Die Lippensync-Engine kennt de/en/sw; alles andere bewegt den Mund mit englischen
 * Regeln. Das gilt NUR fuer die Mundformen: welche STIMME spricht, waehlt
 * pickSpeechVoice (profTalk.ts), sonst las eine englische Stimme Franzoesisch vor.
 */
function lipLang(lang: string) {
  const l = (lang || 'en').slice(0, 2).toLowerCase()
  return l === 'de' || l === 'sw' ? l : 'en'
}

export interface ProfessorNarration {
  script: string
  audio_url?: string | null
  alignment_url?: string | null
  script_lang?: string | null
}

/**
 * Zwei Arten, die Karte zu fuettern: die alten Einzelwerte (kind='teacher') oder
 * ein `narration`-Objekt (Prof. Emmanuel auf jeder Kartenart). `compact` ist die
 * schmale Buehne oben auf einer Karte bzw. im Hilfe-Sheet.
 */
/** Zustand, den die Seitenleiste (fill) ueber das Foto legt. */
export interface ProfFillState {
  speaking: boolean
  loading: boolean
  failed: boolean
  played: boolean
  slow: boolean
  toggleSlow: () => void
  play: () => void
  stop: () => void
  textOnly: boolean
  toggleTextOnly: () => void
  /** Gesprochener Text, geteilt am aktuellen Wort (nur waehrend er spricht). */
  spoken: { before: string; word: string; after: string } | null
  /** Kein Text vorhanden (nur Ruhefoto). */
  empty: boolean
  /** Hinweise, wenn keine passende Stimme da ist bzw. Datensparmodus. */
  hint: string | null
}

/**
 * Seitenleiste (2026-10-07, Variante A der Entwurfsseite): das Foto fuellt die ganze Flaeche,
 * die Bedienung liegt als Overlay darueber und wird vom Aufrufer gezeichnet (`render`).
 * `full` = Vollbild: das Foto steht dann mittig in voller Hoehe, seitlich in den Grund ausgeblendet.
 */
export interface ProfFillOptions {
  full?: boolean
  render: (s: ProfFillState) => ReactNode
}

/** Zeichnet das Overlay der Seitenleiste als eigene Komponente (nicht im Render von ProfessorCard). */
function FillSlot({ render, state }: { render: ProfFillOptions['render']; state: ProfFillState }) {
  return <>{render(state)}</>
}

export function ProfessorCard({ script: scriptProp, lang: langProp, audioUrl: audioProp, alignmentUrl: alignProp, narration, compact, fill, autoPlayKey, stopKey, onSpoken, mood }: {
  script?: string
  lang: string
  audioUrl?: string | null
  alignmentUrl?: string | null
  narration?: ProfessorNarration | null
  compact?: boolean
  /** Seitenleiste bzw. Vollbild: Foto fuellt die Flaeche, Overlay vom Aufrufer. */
  fill?: ProfFillOptions
  /** Sprechen mit ihm (2026-09-30): steigt der Wert (> 0), spricht die Karte ihren aktuellen Text von selbst. */
  autoPlayKey?: number
  /** Steigt der Wert, verstummt die Karte sofort (Mikrofon wird gedrueckt, Sheet spricht gerade zu). */
  stopKey?: number
  /** Emmanuel leitet (2026-10-19): meldet das gerade gesprochene Wort (null = er schweigt),
   *  damit die Tafel den Begriff markieren kann. */
  onSpoken?: (s: { before: string; word: string } | null) => void
  /** PROTOTYPE (Team 2): requested expression/action state for EANI / Emily (e.g. Curious, Idea, Happy, Celebration, Wink, Vsign). */
  mood?: string
}) {
  const script = narration?.script ?? scriptProp ?? ''
  const audioUrl = narration ? narration.audio_url : audioProp
  const alignmentUrl = narration ? narration.alignment_url : alignProp
  // Sprache des tatsaechlich ausgelieferten Texts (course-content setzt script_lang)
  const lang = narration?.script_lang || langProp
  const { t } = useLang()
  const stageRef = useRef<HTMLDivElement>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const avatarRef = useRef<{ api?: AvatarApi; promise?: Promise<boolean> }>({})
  const moodRef = useRef(mood)
  const goneRef = useRef(false)
  const plainRef = useRef(false)
  // PROTOTYPE (Team 2): phones show the spoken text folded until tapped.
  const [fullText, setFullText] = useState(false)
  // 'idle' = nichts spielt (Stufe 2 kann schon geladen sein), 'loading' = Stufe 2 laedt
  const [state, setState] = useState<'idle' | 'loading' | 'speaking'>('idle')
  const [failed, setFailed] = useState(false)
  const [slow, setSlow] = useState(false)
  const [played, setPlayed] = useState(false)
  const [textOnly, setTextOnly] = useState(readTextOnly)
  // Keine Stimme fuer die Sprache des Texts auf diesem Geraet (etwa Arabisch auf vielen Android-Geraeten).
  const [noLangVoice, setNoLangVoice] = useState(false)
  // Der Browser hat das Abspielen ohne Tippen abgelehnt (Autoplay-Sperre, typisch beim
  // Selbst-Sprechen im gefuehrten Modus). Dann NICHT auf die Browser-Stimme ausweichen: die
  // klingt wie ein anderer Mensch (Befund Nils 2026-10-19). Er wartet, bis jemand tippt.
  const [blocked, setBlocked] = useState(false)
  // Wer reduzierte Bewegung eingestellt hat, bekommt den bewegten Avatar gar nicht (#64):
  // avatar.js v2 laesst Kopf wiegen, atmen und nicken, solange er laeuft, und ist unter
  // dem unveraenderlichen Cache-Pfad nicht abschaltbar. Stattdessen spricht er wie bei
  // "Nur Text" ueber playPlain: Standbild, Ton, Text darunter. Kein Lippensync, aber auch
  // keine Bewegung, und die ~0,3 MB Stufe 2 werden gar nicht erst geladen.
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  // Jeder play()-Lauf traegt eine Nummer. stop() zaehlt hoch: ein Lauf, der nach
  // einem await (Stufe 2 laden, Zeitstempel holen) merkt, dass inzwischen gestoppt
  // oder ein anderer Text gekommen ist, spricht nicht mehr los.
  const playTokenRef = useRef(0)
  const hasVoice = typeof window !== 'undefined' && 'speechSynthesis' in window
  // Untertitel (nur Buehne): woher die aktuelle Zeichenposition kommt. Aufnahme mit
  // Zeitstempeln = genau; Aufnahme ohne = anteilig an der Laufzeit; eigene Utterance =
  // boundary-Ereignisse; Lippensync-Engine mit Browser-Stimme = Schaetzung ueber die Zeit.
  const trackRef = useRef<
    | { kind: 'align'; starts: number[]; scale: number }
    | { kind: 'audio' }
    | { kind: 'boundary'; idx: number }
    | { kind: 'estimate'; t0: number; rate: number }
    | null
  >(null)
  const [charIdx, setCharIdx] = useState(0)

  const startAvatar = useCallback((): Promise<boolean> => {
    if (avatarRef.current.promise) return avatarRef.current.promise
    setFailed(false)
    setState(s => (s === 'idle' ? 'loading' : s))
    const p = loadLipSync().then(async () => {
      if (goneRef.current || !stageRef.current) return false
      const api = (await import('../../lib/riveAvatar')).createRiveAvatar(stageRef.current, riveOptionsFor())
      if (!api) return false
      avatarRef.current.api = api
      api.setMood?.(moodRef.current ?? 'Idle')
      await api.whenReady
      return true
    }).catch(() => { avatarRef.current.promise = undefined; if (!goneRef.current) setFailed(true); return false })
      .finally(() => { if (!goneRef.current) setState(s => (s === 'loading' ? 'idle' : s)) })
    avatarRef.current.promise = p
    return p
  }, [])

  useEffect(() => {
    moodRef.current = mood
    avatarRef.current.api?.setMood?.(mood ?? 'Idle')
  }, [mood])

  useEffect(() => {
    goneRef.current = false
    // Stimmenliste vorwaermen: Chrome liefert sie erst nach voiceschanged, ohne
    // das waere der erste Klick stumm oder mit der falschen Stimme.
    if (hasVoice) speechSynthesis.getVoices()
    return () => {
      goneRef.current = true
      window.LipSync?.stop()
      audioRef.current?.pause(); audioRef.current = null
      if (plainRef.current && hasVoice) speechSynthesis.cancel()
      avatarRef.current.api?.destroy(); avatarRef.current = {}
    }
  }, [hasVoice])

  useEffect(() => {
    const el = stageRef.current
    if (textOnly || reducedMotion || !el) return
    if (!('IntersectionObserver' in window)) { void startAvatar(); return }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); void startAvatar() } })
    io.observe(el)
    return () => io.disconnect()
  }, [textOnly, reducedMotion, startAvatar])

  // Reduzierte Bewegung erst WAEHREND der Sitzung eingeschaltet, der Avatar lief schon:
  // sobald er schweigt, zurueck zum Standbild (play() nimmt ab dann ohnehin playPlain).
  // Die Ruhebewegung des Kopfes laeuft in avatar.js dauerhaft (v2, immutable).
  useEffect(() => {
    if (!reducedMotion || state !== 'idle' || !avatarRef.current.api) return
    const id = window.setTimeout(() => {
      avatarRef.current.api?.destroy()
      avatarRef.current = {}
    }, 400)
    return () => window.clearTimeout(id)
  }, [reducedMotion, state])

  function stop() {
    playTokenRef.current++
    trackRef.current = null
    window.LipSync?.stop()
    audioRef.current?.pause(); audioRef.current = null
    if (plainRef.current && hasVoice) speechSynthesis.cancel()
    plainRef.current = false
    setState(s => (s === 'speaking' ? 'idle' : s))
  }

  /** Ohne Avatar: Aufnahme oder Browser-Stimme direkt, kein Lippensync. */
  function playPlain() {
    plainRef.current = true
    setState('speaking')
    const done = () => { plainRef.current = false; setState(s => (s === 'speaking' ? 'idle' : s)) }
    if (audioUrl) {
      const a = makeAudio(audioUrl)
      a.playbackRate = slow ? 0.85 : 1
      a.onended = done; a.onerror = done
      audioRef.current = a
      trackRef.current = { kind: 'audio' }
      a.play().catch(done)
      return
    }
    if (hasVoice) {
      const voices = speechSynthesis.getVoices()
      const pick = pickSpeechVoice(voices, lang)
      // Keine Stimme fuer diese Sprache: lieber still (der Text steht darunter) als eine fremde Stimme.
      if (pick.mode === 'none') { setNoLangVoice(true); done(); return }
      const u = new SpeechSynthesisUtterance(script)
      u.lang = speechTag(lang)
      if (pick.mode === 'voice') { const v = voices.find(x => x.name === pick.name); if (v) u.voice = v }
      u.rate = slow ? 0.78 : 0.92
      const track = { kind: 'boundary' as const, idx: 0 }
      trackRef.current = track
      u.onboundary = e => { track.idx = e.charIndex }
      u.onend = done; u.onerror = done
      speechSynthesis.cancel(); speechSynthesis.speak(u)
      return
    }
    done()
  }

  async function play() {
    stop()
    const my = playTokenRef.current
    const stale = () => goneRef.current || my !== playTokenRef.current
    setPlayed(true)
    setNoLangVoice(false)
    setBlocked(false)
    if (textOnly || reducedMotion) { playPlain(); return }
    // Erster Tipp mit noch ungeladenem Avatar: die Sprachausgabe im Tipp freischalten (iOS erlaubt
    // sie nur direkt aus einer Geste), dann erst nachladen.
    if (!avatarRef.current.promise && hasVoice) {
      const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u)
    }
    const ok = await startAvatar()
    if (stale()) return
    const ls = window.LipSync
    if (!ok || !ls) { playPlain(); return }
    const done = () => { if (my === playTokenRef.current) setState(s => (s === 'speaking' ? 'idle' : s)) }
    ls.events.onSpeakStart = () => { if (my === playTokenRef.current) setState('speaking') }
    ls.events.onSpeakEnd = done
    setState('speaking')

    // 1) Aufnahme mit Zeitstempeln, wenn hinterlegt — oder dynamisch ueber Kokoro/Server-TTS (z. B. Quiz)
    const playAligned = async (aUrl: string, alUrl: string): Promise<'ok' | 'blocked' | 'fail'> => {
      let a: HTMLAudioElement | null = null
      try {
        const al = await fetch(alUrl).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
        if (stale()) return 'ok'
        a = makeAudio(aUrl)
        a.playbackRate = slow ? 0.85 : 1
        a.onended = done; a.onerror = done
        audioRef.current = a
        // Erst abspielen, dann den Mund daran haengen: lehnt der Browser ab (iOS nach
        // einem await, keine abspielbare Quelle), feuert weder onended noch onerror, und
        // die Karte hinge auf "Stopp" mit stehendem Mund. So faellt es in den catch.
        await a.play()
        if (stale()) { a.pause(); return 'ok' }
        const alignment = (al.normalized_alignment || al.alignment || al) as Alignment
        ls.playCharAlignment(a, alignment, lipLang(lang))
        const starts = Array.isArray(alignment.character_start_times_seconds) ? alignment.character_start_times_seconds : []
        // Weicht die Zeichenzahl ab (normalisierte Zeitstempel), anteilig auf den Text umrechnen.
        trackRef.current = starts.length
          ? { kind: 'align', starts, scale: script.length / starts.length }
          : { kind: 'audio' }
        return 'ok'
      } catch (err) {
        a?.pause()
        if (audioRef.current === a) audioRef.current = null
        if (stale()) return 'ok'
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          ls.stop()
          setBlocked(true)
          setState(st => (st === 'speaking' ? 'idle' : st))
          return 'blocked'
        }
        return 'fail'
      }
    }

    if (audioUrl && alignmentUrl) {
      const res = await playAligned(audioUrl, alignmentUrl)
      if (res !== 'fail' || stale()) return
    } else if (script.trim()) {
      const spoken = await cachedSpeak(script, lang)
      if (stale()) return
      if (spoken) {
        const res = await playAligned(spoken.audioUrl, spoken.alignmentUrl)
        if (res !== 'fail' || stale()) return
      }
    }
    // 2) Browser-Stimme, in der Sprache des Texts (nicht der Lippen-Regeln)
    const rate = slow ? 0.78 : 0.92
    trackRef.current = { kind: 'estimate', t0: performance.now(), rate }
    if (hasVoice) {
      const voices = speechSynthesis.getVoices()
      const pick = pickSpeechVoice(voices, lang)
      if (pick.mode === 'engine') { ls.speak(script, { lang: lipLang(lang), rate }); return }
      if (pick.mode === 'voice') { ls.speak(script, { lang: lipLang(lang), rate, voice: pick.name }); return }
      if (pick.mode === 'unknown') {
        // Stimmenliste noch nicht geladen: Utterance mit Sprach-Tag, der Browser waehlt die
        // Stimme; der Mund folgt dem Text (ohne Wortgrenzen). playSilent zuerst, es stoppt selbst.
        ls.playSilent(script, lipLang(lang), rate)
        const u = new SpeechSynthesisUtterance(script)
        u.lang = speechTag(lang); u.rate = rate
        u.onend = () => { ls.stop(); done() }; u.onerror = u.onend
        speechSynthesis.speak(u)
        return
      }
      // 'none': keine Stimme fuer diese Sprache, also nicht mit einer fremden sprechen
      setNoLangVoice(true)
    }
    // 3) Ohne passende Stimme bewegen sich nur die Lippen, der Text steht darunter
    ls.playSilent(script, lipLang(lang), rate)
    window.setTimeout(done, Math.min(60000, script.length * 75))
  }

  // Von aussen ausgeloest (gesprochene Antwort): immer die NEUESTE play/stop-Fassung nehmen,
  // weil der Effekt im selben Commit laeuft, in dem script/audioUrl gewechselt haben.
  const playRef = useRef(play)
  const stopRef = useRef(stop)
  useEffect(() => {
    playRef.current = play
    stopRef.current = stop
  })
  // Neuer Text (andere Karte, neue Antwort): der alte darf nicht weitersprechen. MUSS vor dem
  // Autoplay-Effekt stehen, sonst verstummt die frische Antwort im selben Commit sofort wieder.
  useEffect(() => { stopRef.current() }, [script, audioUrl])
  useEffect(() => {
    if (autoPlayKey && autoPlayKey > 0) void playRef.current()
  }, [autoPlayKey])
  useEffect(() => {
    if (stopKey && stopKey > 0) stopRef.current()
  }, [stopKey])

  function toggleTextOnly() {
    stop()
    if (!textOnly) { avatarRef.current.api?.destroy(); avatarRef.current = {}; setFailed(false) }
    writeTextOnly(!textOnly)
    setTextOnly(!textOnly)
    setState('idle')
  }

  // Kein Text (Ruhezustand in der Prof-Spalte): nur die Buehne, keine Knoepfe.
  const empty = !script.trim() && !audioUrl
  const speaking = state === 'speaking'
  const loadingAv = state === 'loading'

  // Seitenleiste: waehrend er spricht, je Bildschirm-Frame die aktuelle Zeichenposition
  // nachfuehren (State nur bei Aenderung setzen); daraus markiert das Overlay das Wort.
  const isFill = !!fill
  const trackChars = isFill || !!onSpoken
  useEffect(() => {
    if (!trackChars || !speaking) return
    let raf = 0
    const tick = () => {
      const tr = trackRef.current
      let idx = -1
      if (tr?.kind === 'align' && audioRef.current) idx = Math.floor(charIndexFromAlignment(tr.starts, audioRef.current.currentTime) * tr.scale)
      else if (tr?.kind === 'audio' && audioRef.current && audioRef.current.duration > 0) idx = Math.floor(audioRef.current.currentTime / audioRef.current.duration * script.length)
      else if (tr?.kind === 'boundary') idx = tr.idx
      else if (tr?.kind === 'estimate') idx = estimateCharIndex((performance.now() - tr.t0) / 1000, tr.rate, script.length)
      if (idx >= 0) setCharIdx(prev => (prev === idx ? prev : idx))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [trackChars, speaking, script])

  // Gesprochenes Wort nach aussen melden (Tafel). Ref, damit ein neuer Callback je Render
  // den Effekt nicht bei jedem Frame neu ausloest.
  const onSpokenRef = useRef(onSpoken)
  useEffect(() => { onSpokenRef.current = onSpoken })
  useEffect(() => {
    const cb = onSpokenRef.current
    if (!cb) return
    const sp = speaking && script ? splitAtWord({ start: 0, end: script.length, text: script }, charIdx) : null
    cb(sp ? { before: sp.before, word: sp.word } : null)
  }, [speaking, charIdx, script])

  if (fill) {
    const spoken = speaking && script ? splitAtWord({ start: 0, end: script.length, text: script }, charIdx) : null
    const hint = blocked ? t('player.prof.tapToListen')
      : !hasVoice && !audioUrl && !empty ? t('player.prof.noVoice')
      : hasVoice && noLangVoice ? t('player.prof.noVoiceLang')
      : null
    const state: ProfFillState = {
      speaking, loading: loadingAv, failed, played, slow,
      toggleSlow: () => setSlow(v => !v), play: () => { void play() }, stop,
      textOnly, toggleTextOnly, spoken, empty, hint,
    }
    return (
      <div className={`relative h-full w-full overflow-hidden ${textOnly ? 'bg-brand-green' : 'bg-white'}`}>
        {!textOnly && (
          <div
            className={fill.full ? 'absolute inset-y-0 left-1/2 -translate-x-1/2 h-full' : 'absolute inset-0'}
            style={fill.full ? {
              aspectRatio: '960 / 1129',
              WebkitMaskImage: 'linear-gradient(to right, transparent 0%, #000 22%, #000 78%, transparent 100%)',
              maskImage: 'linear-gradient(to right, transparent 0%, #000 22%, #000 78%, transparent 100%)',
            } : undefined}
          >
            <div ref={stageRef} className="le-prof-stage absolute inset-0" aria-hidden="true" />
          </div>
        )}
        {!empty && <p className="sr-only">{script}</p>}
        <FillSlot render={fill.render} state={state} />
      </div>
    )
  }

  const status = loadingAv ? t('player.prof.loading') : failed ? t('player.prof.error') : null

  // In the compact stage the buttons fill the narrow column on phones, so they line up.
  const fit = compact ? 'justify-center' : ''
  const controls = !empty && (
    <div className="flex flex-wrap items-center gap-2">
      {speaking ? (
        <button type="button" onClick={stop} className={`inline-flex items-center gap-2 bg-ink text-white px-4 min-h-[44px] text-[15px] font-semibold ${fit}`}>
          <Square size={16} /> {t('player.prof.stop')}
        </button>
      ) : (
        <button type="button" onClick={play} disabled={loadingAv}
          className={`inline-flex items-center gap-2 bg-brand-green text-white px-4 min-h-[44px] text-[15px] font-bold hover:bg-ink disabled:opacity-50 transition-colors ${fit}`}>
          {played ? <RotateCcw size={16} /> : <Play size={16} />} {played ? t('player.prof.replay') : t(textOnly ? 'player.prof.listen' : 'player.prof.play')}
        </button>
      )}
      <button type="button" onClick={() => setSlow(s => !s)} aria-pressed={slow}
        className={`inline-flex items-center gap-2 px-3 min-h-[44px] text-[15px] font-semibold ${fit} ${slow ? 'bg-brand-green text-white' : 'bg-ink/5 text-ink-2'}`}>
        <Turtle size={16} /> {t('player.prof.slower')}
      </button>
      {!hasVoice && !audioUrl && <span className="text-[13px] text-ink-3">{t('player.prof.noVoice')}</span>}
      {hasVoice && noLangVoice && <span className="text-[13px] text-ink-3">{t('player.prof.noVoiceLang')}</span>}
    </div>
  )

  /* Der Text steht immer mit da: ohne Ton, fuer Hoerbehinderte, zum Nachlesen.
     PROTOTYPE (Team 2): on phones the spoken text is folded to three lines (the card shows the same content). */
  const scriptBlock = !empty && (
    <p className={`max-w-[70ch] text-[15px] leading-relaxed text-ink-2 border-s-4 border-brand-green ps-4 ${compact && !fullText ? 'line-clamp-3 sm:line-clamp-none' : ''}`}>{script}</p>
  )
  const moreToggle = compact && !empty && script.length > 110 && (
    <button type="button" onClick={() => setFullText(v => !v)} aria-expanded={fullText}
      className="sm:hidden inline-flex items-center min-h-[44px] px-2 -mx-2 text-[13px] font-semibold text-brand-green underline underline-offset-2">
      {t(fullText ? 'player.prof.textLess' : 'player.prof.textMore')}
    </button>
  )

  /* Datensparen ist fuer die Zentren das wichtigste Bedienelement: volles 44-px-Ziel. */
  const textOnlyToggle = !empty && (
    <button type="button" onClick={toggleTextOnly} className="inline-flex items-center min-h-[44px] px-2 -mx-2 text-[13px] text-ink-3 underline underline-offset-2">
      {t(textOnly ? 'player.prof.showAvatar' : 'player.prof.textOnly')}
    </button>
  )

  // PROTOTYPE (Team 2): compact stage below lg. No box: Emily stands large and centred on the card,
  // with her whole picture (the stage has the avatar's own 960 x 1129 ratio, so nothing is cut off);
  // her buttons under her, then her text.
  if (compact) {
    return (
      <div className="flex flex-col items-center gap-3">
        {!textOnly && (
          <div className="relative w-[min(80%,260px)] sm:w-[300px] aspect-[960/1129]">
            <div ref={stageRef} className="le-prof-stage absolute inset-0" aria-hidden="true" />
          </div>
        )}
        {status && <p className="text-[13px] text-ink-3">{status}</p>}
        {controls && <div className="flex justify-center">{controls}</div>}
        {!empty && (
          <div className="w-full">
            {scriptBlock}
            <div className="flex flex-wrap items-center gap-x-5">{moreToggle}{textOnlyToggle}</div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {!textOnly && (
        <div className="relative w-full overflow-hidden bg-white max-w-[640px] aspect-[4/3]">
          <div ref={stageRef} className="le-prof-stage absolute inset-0" aria-hidden="true" />
          {loadingAv && (
            <span className="absolute bottom-3 start-3 bg-ink/70 px-3 py-1 text-[13px] text-white">{t('player.prof.loading')}</span>
          )}
          {failed && (
            <span className="absolute bottom-3 start-3 end-3 bg-ink/70 px-3 py-1 text-[13px] text-white">{t('player.prof.error')}</span>
          )}
          <span className="absolute start-3 top-3 bg-brand-green text-white text-[13px] font-bold px-3 py-1">
            {t('player.prof.says')}
          </span>
        </div>
      )}
      {controls}
      {scriptBlock}
      {textOnlyToggle}
    </div>
  )
}
