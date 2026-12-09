/* PROTOTYPE (Team 2): Emily's voice and speech recognition from the backend. */
import { api, postJson } from './client'

export interface Health { status: string; tts: boolean; stt: 'ready' | 'loading' | 'off' | 'error'; ai: boolean; voices: string[] }
export interface Alignment { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }
export interface Synthesized { audio_base64: string; audio_mime: string; alignment: Alignment; duration: number }

export const health = () => api<Health>('/health')

export const synthesize = (text: string, voice?: string) =>
  postJson<Synthesized>('/speech/synthesize', { text, ...(voice ? { voice } : {}) })

/** Recording to text (Whisper on the server). The audio is not stored. */
export async function transcribe(blob: Blob, lang: string, hint?: string): Promise<string> {
  const form = new FormData()
  form.append('file', blob, blob.type.includes('mp4') ? 'question.m4a' : 'question.webm')
  form.append('lang', lang)
  if (hint) form.append('hint', hint.slice(0, 400))
  const { text } = await api<{ text: string }>('/speech/transcribe', { method: 'POST', body: form })
  return text
}
