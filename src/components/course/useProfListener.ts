import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MAX_RECORD_MS, micReduce, pickTranscribeEngine, recognitionErrorKey, recognitionLang,
  releaseAction, voiceBlockedKey, levelFromRms, type MicEvent, type MicState,
} from '../../lib/profTalk'
import { transcribeOnServer, voiceStatus } from '../../lib/profVoice'

/* Zuhoeren fuer Prof. Emmanuel (2026-09-30).
 *
 * Aufbau und Ablauf folgen Konstantins Demo (startBrowserTalk / startMediaTalk /
 * talkStart): Browser-Erkennung zuerst, live mit Zwischenergebnis; nur wo es sie nicht gibt
 * (Firefox) Aufnahme per MediaRecorder und Erkennung ueber die Edge Function prof-voice.
 * Die Demo schickte die Aufnahme mit dem Schluessel aus dem Browser direkt an ElevenLabs;
 * hier geht sie an prof-voice, der Schluessel bleibt auf dem Server.
 *
 * Bedienung: Halten und sprechen (Loslassen sendet, Wegziehen verwirft) ODER kurz antippen
 * (weiter aufnehmen, der naechste Tipp sendet), so wie die Demo es als Umschalter hatte.
 * Der Zustandsautomat und die Freigaberegel liegen in src/lib/profTalk.ts.
 */

const CONSENT_KEY = 'le_prof_voice_ok'

interface RecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => RecognitionLike

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition || w.webkitSpeechRecognition
}

function readConsent() {
  try { return localStorage.getItem(CONSENT_KEY) === '1' } catch { return false }
}
function writeConsent() {
  try { localStorage.setItem(CONSENT_KEY, '1') } catch { /* privater Modus: gilt nur fuer diese Sitzung */ }
}

export interface ProfListenerOptions {
  lang: string
  /** Endergebnis der Erkennung. */
  onFinal: (text: string) => void
  /** Zwischenstand waehrend des Sprechens (Browser-Erkennung). */
  onDraft: (text: string) => void
  /** Statuszeile: Schluessel + optionale Werte. */
  onStatus: (key: string, vars?: Record<string, string | number>) => void
  /** Wird beim Druecken aufgerufen: Prof. verstummt, sonst hoert die Erkennung ihn selbst. */
  onStart: () => void
}

export function useProfListener(opts: ProfListenerOptions) {
  const optsRef = useRef(opts)
  useEffect(() => { optsRef.current = opts })

  const [state, setStateRaw] = useState<MicState>('idle')
  const stateRef = useRef<MicState>('idle')
  const [level, setLevel] = useState(0)
  const [holding, setHolding] = useState(false)
  const [engine, setEngine] = useState<'browser' | 'server' | null>(null)

  const recRef = useRef<RecognitionLike | null>(null)
  const mediaRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef(0)
  const rafRef = useRef(0)
  const ctxRef = useRef<AudioContext | null>(null)
  const pressedAtRef = useRef(0)
  const toggledRef = useRef(false)
  const wantRef = useRef<'send' | 'cancel' | null>(null)
  const cancelledRef = useRef(false)
  const draftRef = useRef('')
  const goneRef = useRef(false)

  const dispatch = useCallback((ev: MicEvent) => {
    const next = micReduce(stateRef.current, ev, !readConsent())
    stateRef.current = next
    setStateRaw(next)
    if (next === 'idle') { setHolding(false); setLevel(0) }
    return next
  }, [])

  const teardownAudio = useCallback(() => {
    window.clearTimeout(timerRef.current); timerRef.current = 0
    cancelAnimationFrame(rafRef.current); rafRef.current = 0
    streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null
    void ctxRef.current?.close().catch(() => {}); ctxRef.current = null
  }, [])

  /** Fehler melden und zurueck auf Ruhe. Getippt werden kann immer. */
  const fail = useCallback((key: string | null, vars?: Record<string, string | number>) => {
    teardownAudio()
    recRef.current = null; mediaRef.current = null
    dispatch('fail')
    if (key) optsRef.current.onStatus(key, vars)
  }, [dispatch, teardownAudio])

  const finishWith = useCallback((text: string) => {
    const clean = text.trim()
    dispatch('done')
    if (!clean) { optsRef.current.onStatus('player.talk.err.noCatch'); return }
    optsRef.current.onFinal(clean)
  }, [dispatch])

  /** Laufende Aufnahme beenden. `send` = Ergebnis verwenden, sonst verwerfen. */
  const end = useCallback((send: boolean) => {
    cancelledRef.current = !send
    window.clearTimeout(timerRef.current); timerRef.current = 0
    const rec = recRef.current
    if (rec) { try { if (send) rec.stop(); else rec.abort() } catch { /* schon beendet */ } if (!send) { recRef.current = null; dispatch('cancel') } return }
    const mr = mediaRef.current
    if (mr && mr.state === 'recording') { try { mr.stop() } catch { /* schon beendet */ } return }
    if (!send) { teardownAudio(); dispatch('cancel') }
  }, [dispatch, teardownAudio])

  const applyWanted = useCallback(() => {
    const w = wantRef.current
    wantRef.current = null
    if (w) end(w === 'send')
  }, [end])

  const startBrowser = useCallback((Ctor: RecognitionCtor) => {
    const rec = new Ctor()
    rec.lang = recognitionLang(optsRef.current.lang)
    rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1
    let fin = ''
    let failed = false
    draftRef.current = ''
    rec.onresult = e => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) fin += (fin ? ' ' : '') + r[0].transcript.trim()
        else interim += r[0].transcript
      }
      const draft = (fin + (fin && interim ? ' ' : '') + interim).trim()
      draftRef.current = draft
      optsRef.current.onDraft(draft)
      optsRef.current.onStatus('player.talk.hearing', { text: draft.slice(0, 90) })
    }
    rec.onerror = e => {
      const m = recognitionErrorKey(e.error)
      if (m.fatal) { failed = true; fail(m.key); return }
      if (m.key) optsRef.current.onStatus(m.key)
    }
    rec.onend = () => {
      recRef.current = null
      teardownAudio()
      if (failed || goneRef.current) return
      if (cancelledRef.current) { dispatch('cancel'); return }
      finishWith(draftRef.current)
    }
    try {
      rec.start()
      recRef.current = rec
      dispatch('ready')
      optsRef.current.onStatus('player.talk.listening')
      timerRef.current = window.setTimeout(() => end(true), MAX_RECORD_MS)
      applyWanted()
    } catch {
      fail('player.talk.err.open')
    }
  }, [applyWanted, dispatch, end, fail, finishWith, teardownAudio])

  const startServer = useCallback(async () => {
    optsRef.current.onStatus('player.talk.opening')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch {
      fail('player.talk.err.blocked'); return
    }
    if (goneRef.current || stateRef.current !== 'starting') { stream.getTracks().forEach(t => t.stop()); return }
    streamRef.current = stream
    chunksRef.current = []
    // Pegel: Analyser auf dem Mikrofon, etwa 15 Aktualisierungen je Sekunde.
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (AC) {
        const ctx = new AC()
        ctxRef.current = ctx
        const an = ctx.createAnalyser(); an.fftSize = 1024
        ctx.createMediaStreamSource(stream).connect(an)
        const buf = new Float32Array(an.fftSize)
        let last = 0
        const tick = (ts: number) => {
          if (ts - last > 66) {
            last = ts
            an.getFloatTimeDomainData(buf)
            let sum = 0
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
            setLevel(levelFromRms(Math.sqrt(sum / buf.length)))
          }
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      }
    } catch { /* ohne Pegel geht es trotzdem */ }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(m))
    const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
    mediaRef.current = mr
    mr.ondataavailable = e => { if (e.data && e.data.size) chunksRef.current.push(e.data) }
    mr.onerror = () => fail('player.talk.err.recording')
    mr.onstop = () => {
      const type = mr.mimeType || 'audio/webm'
      const blob = new Blob(chunksRef.current, { type })
      mediaRef.current = null
      teardownAudio()
      if (goneRef.current) return
      if (cancelledRef.current) { dispatch('cancel'); return }
      dispatch('recorded')
      optsRef.current.onStatus('player.talk.transcribing')
      void transcribeOnServer(blob, optsRef.current.lang).then(r => {
        if (goneRef.current) return
        if (r.ok) { finishWith(r.text); return }
        const key = r.reason === 'tooSmall' ? 'player.talk.err.tooSmall'
          : r.reason === 'tooBig' ? 'player.talk.err.tooBig'
          : r.reason === 'limit' ? 'player.talk.err.limit'
          : 'player.talk.err.transcribe'
        fail(key)
      })
    }
    mr.start(250)
    dispatch('ready')
    optsRef.current.onStatus('player.talk.listening')
    timerRef.current = window.setTimeout(() => end(true), MAX_RECORD_MS)
    applyWanted()
  }, [applyWanted, dispatch, end, fail, finishWith, teardownAudio])

  /** Nach Hinweis/Druecken: Engine waehlen und starten. */
  const begin = useCallback(async () => {
    const policy = (() => {
      try {
        const fp = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy
        return fp ? fp.allowsFeature('microphone') : true
      } catch { return true }
    })()
    const blocked = voiceBlockedKey({
      secure: window.isSecureContext,
      electron: /Electron|Claude\//i.test(navigator.userAgent),
      micAllowedByPolicy: policy,
    })
    if (blocked) { fail(blocked); return }
    const Ctor = recognitionCtor()
    const canRecord = typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined'
    // PROTOTYPE (Team 2): always ask the backend first, Whisper is preferred over the browser.
    const serverConfigured = canRecord ? (await voiceStatus()).configured : false
    const eng = pickTranscribeEngine({ hasSpeechRecognition: !!Ctor, canRecord, serverConfigured })
    if (goneRef.current || stateRef.current !== 'starting') return
    if (eng === 'none') { fail(canRecord && !serverConfigured ? 'player.talk.err.noServer' : 'player.talk.err.noSupport'); return }
    setEngine(eng)
    if (eng === 'browser' && Ctor) startBrowser(Ctor)
    else void startServer()
  }, [fail, startBrowser, startServer])

  /** Knopf gedrueckt (Zeiger runter / Leertaste runter). */
  const pressStart = useCallback(() => {
    pressedAtRef.current = performance.now()
    if (stateRef.current !== 'idle') return
    toggledRef.current = false
    wantRef.current = null
    cancelledRef.current = false
    setHolding(true)
    optsRef.current.onStart()
    const next = dispatch('press')
    if (next === 'starting') void begin()
  }, [begin, dispatch])

  /** Knopf losgelassen. `inside` = Zeiger liegt noch ueber dem Knopf. */
  const pressEnd = useCallback((inside: boolean) => {
    setHolding(false)
    const s = stateRef.current
    if (s !== 'listening' && s !== 'starting') return
    const action = releaseAction(performance.now() - pressedAtRef.current, inside, toggledRef.current)
    if (action === 'keep') { toggledRef.current = true; return }
    if (s === 'starting') { wantRef.current = action === 'send' ? 'send' : 'cancel'; return }
    end(action === 'send')
  }, [end])

  /** Abbrechen ohne Senden (Escape, Sheet schliesst). */
  const cancel = useCallback(() => {
    if (stateRef.current === 'idle' || stateRef.current === 'notice') { if (stateRef.current === 'notice') dispatch('dismiss'); return }
    if (stateRef.current === 'starting') { wantRef.current = 'cancel'; return }
    end(false)
  }, [dispatch, end])

  const confirmNotice = useCallback(() => {
    writeConsent()
    const next = dispatch('consent')
    if (next === 'starting') void begin()
  }, [begin, dispatch])
  const dismissNotice = useCallback(() => { dispatch('dismiss') }, [dispatch])

  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
      cancelledRef.current = true
      try { recRef.current?.abort() } catch { /* egal */ }
      try { if (mediaRef.current?.state === 'recording') mediaRef.current.stop() } catch { /* egal */ }
      teardownAudio()
    }
  }, [teardownAudio])

  return { state, level, holding, engine, pressStart, pressEnd, cancel, confirmNotice, dismissNotice }
}
