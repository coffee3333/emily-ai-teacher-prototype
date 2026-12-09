/* Voice input for the lesson chat: tap the mic, speak, tap again. The recording goes to the
 * backend's Whisper (POST /speech/transcribe, language detected) and the text lands in the
 * message box, so the teacher can check it before sending. The audio is not stored. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { transcribe } from '../../api/speechApi'

export type DictationState = 'idle' | 'recording' | 'transcribing'

const MAX_MS = 120_000

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported(m))
}

export function useDictation(onText: (text: string) => void) {
  const [state, setState] = useState<DictationState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const timers = useRef<number[]>([])
  const onTextRef = useRef(onText)
  const cancelled = useRef(false)
  useEffect(() => { onTextRef.current = onText })

  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
    && typeof MediaRecorder !== 'undefined'

  const cleanup = useCallback(() => {
    timers.current.forEach(id => window.clearInterval(id))
    timers.current = []
    stream.current?.getTracks().forEach(t => t.stop())
    stream.current = null
    recorder.current = null
  }, [])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const start = useCallback(async () => {
    if (!supported || recorder.current) return
    setError(null)
    cancelled.current = false
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setError('Microphone is blocked. Allow it in the browser and try again.')
      cleanup()
      return
    }
    const mime = pickMime()
    const rec = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined)
    recorder.current = rec
    chunks.current = []
    rec.ondataavailable = e => { if (e.data.size) chunks.current.push(e.data) }
    rec.onstop = async () => {
      const blob = new Blob(chunks.current, { type: rec.mimeType || mime || 'audio/webm' })
      cleanup()
      if (cancelled.current) { setState('idle'); return }
      setState('transcribing')
      try {
        const text = (await transcribe(blob, 'auto')).trim()
        if (text) onTextRef.current(text)
        else setError('I heard nothing. Try again a bit closer to the mic.')
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not understand the recording.')
      } finally {
        setState('idle')
      }
    }
    rec.start()
    setSeconds(0)
    setState('recording')
    const began = Date.now()
    timers.current.push(window.setInterval(() => {
      const ms = Date.now() - began
      setSeconds(Math.floor(ms / 1000))
      if (ms >= MAX_MS) stop()
    }, 250))
  }, [supported, cleanup, stop])

  // Leaving the page while recording: drop the recording, release the mic.
  useEffect(() => () => {
    cancelled.current = true
    if (recorder.current?.state === 'recording') recorder.current.stop()
    else cleanup()
  }, [cleanup])

  return { supported, state, error, seconds, start, stop, clearError: () => setError(null) }
}
