/* Emily's voice and speech recognition.
 *
 * PROTOTYPE (Team 2): both come from the Emily backend now (backend/, FastAPI): Kokoro for the voice,
 * Whisper for speech to text. The old Edge Function prof-voice is no longer called. Every path here
 * is still an OFFER: if the backend is not running or a model is still loading, the result is `null`
 * or `configured: false`, and the caller stays with browser recognition and the browser voice.
 */
import { checkRecording, clampForSpeech } from './profTalk'
// PROTOTYPE (Team 2): pick Kokoro voice matching the active avatar.
import { currentAvatar, voiceForAvatar } from './avatarStyle'
import { health, synthesize, transcribe } from '../api/speechApi'
import { ApiError } from '../api/client'
import { currentLesson } from '../demo/lessonStore'

interface VoiceStatus { configured: boolean; speak: boolean; engine?: string }
let statusPromise: Promise<VoiceStatus> | null = null
let statusAt = 0
/** A good answer is kept for a minute (Whisper may finish loading later), a failure for 15 s. */
const OK_TTL_MS = 60_000
const FAILED_TTL_MS = 15_000
let lastOk = false

/** What the backend can do right now: `configured` = it can transcribe, `speak` = it has Emily's voice. */
export function voiceStatus(): Promise<VoiceStatus> {
  const ttl = lastOk ? OK_TTL_MS : FAILED_TTL_MS
  if (!statusPromise || Date.now() - statusAt > ttl) {
    statusAt = Date.now()
    statusPromise = health()
      .then(h => {
        lastOk = h.tts && h.stt === 'ready'
        return { configured: h.stt === 'ready', speak: h.tts, engine: h.tts ? 'kokoro' : undefined }
      })
      .catch(() => { lastOk = false; return { configured: false, speak: false } })
  }
  return statusPromise
}

export type TranscribeResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'unconfigured' | 'tooSmall' | 'tooBig' | 'limit' | 'failed' }

/** Lesson words help Whisper with names and terms ("vibe coding", "prompt", "Amina"). */
function lessonHint(): string {
  const c = currentLesson()?.content as { title?: string; flashcards?: Array<{ keywords?: string[] }> } | undefined
  if (!c) return ''
  const words = new Set((c.flashcards ?? []).flatMap(f => (f.keywords ?? []).map(k => k.split('|')[0])))
  return [c.title ?? '', ...words].join(', ')
}

/** Recording (at most 2 MB / 30 s) to the backend for recognition. It is not stored there. */
export async function transcribeOnServer(blob: Blob, lang: string): Promise<TranscribeResult> {
  const size = checkRecording(blob.size)
  if (size !== 'ok') return { ok: false, reason: size }
  try {
    return { ok: true, text: await transcribe(blob, lang, lessonHint()) }
  } catch (err) {
    if (!(err instanceof ApiError)) return { ok: false, reason: 'failed' }
    if (err.code === 'stt_unavailable' || err.code === 'offline') return { ok: false, reason: 'unconfigured' }
    if (err.code === 'too_small') return { ok: false, reason: 'tooSmall' }
    if (err.status === 413) return { ok: false, reason: 'tooBig' }
    return { ok: false, reason: err.status === 429 ? 'limit' : 'failed' }
  }
}

export interface SpokenAudio { audioUrl: string; alignmentUrl: string; revoke: () => void }

function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type })
}

/**
 * Answer in Emily's voice with character timestamps (the mouth follows them). `null` when the backend
 * has no voice or fails: then the browser voice speaks. The result lives as blob URLs, `revoke()`
 * frees them. Nothing is stored.
 */
export async function speakOnServer(text: string): Promise<SpokenAudio | null> {
  const st = await voiceStatus()
  if (!st.speak) return null
  try {
    const d = await synthesize(clampForSpeech(text), voiceForAvatar(currentAvatar()))
    const audioUrl = URL.createObjectURL(base64ToBlob(d.audio_base64, d.audio_mime ?? 'audio/mpeg'))
    const alignmentUrl = URL.createObjectURL(new Blob([JSON.stringify(d.alignment)], { type: 'application/json' }))
    return { audioUrl, alignmentUrl, revoke: () => { URL.revokeObjectURL(audioUrl); URL.revokeObjectURL(alignmentUrl) } }
  } catch {
    return null
  }
}
