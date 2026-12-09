// Shared HTTP handler for /functions/v1/anthropic/* and /functions/v1/prof-voice.
// Used by both Vite dev/preview middleware (dev/localFunctions.ts) and production server (server/index.mjs).
import { Readable } from 'node:stream'

const MAX_AUDIO_BYTES = 2 * 1024 * 1024
const MAX_SPEAK_CHARS = 600
const STT_LANGS = new Set(['en', 'de', 'fr', 'sw', 'ar'])
const KOKORO_VOICE_RE = /^[a-z]{2}_[a-z]+$/
const DEFAULT_KOKORO_URL = 'http://127.0.0.1:8880'

export function sendJson(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.end(JSON.stringify(data))
}

function toWebRequest(req) {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach(x => headers.append(k, x))
    else if (typeof v === 'string') headers.set(k, v)
  }
  return new Request(`http://local${req.url ?? '/'}`, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req),
    duplex: 'half',
  })
}

function lastUserText(body) {
  const msgs = body?.messages ?? []
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m.role !== 'user') continue
    if (typeof m.content === 'string') return m.content
    if (Array.isArray(m.content)) {
      const t = m.content.find(b => b?.type === 'text')
      if (t?.text) return t.text
    }
  }
  return ''
}

function offlineMessage(body) {
  const q = lastUserText(body).trim().slice(0, 160)
  const text =
    'I am running in offline demo mode, so I cannot think about your question yet. ' +
    (q ? `You asked: "${q}". ` : '') +
    'As soon as an Anthropic key is set for Emily, I will answer from this lesson. ' +
    'Until then, look again at the bold words on the board and try the next step yourself.'
  return {
    id: `msg_offline_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: 'offline-demo',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  }
}

// Smart offline LLM stand-in for Final Check evaluation when ANTHROPIC_API_KEY is not set yet.
function offlineFinalCheck(body) {
  const sys = typeof body?.system === 'string' ? body.system : ''
  if (!sys.includes('[FINAL_CHECK_EVAL]')) return null
  const rawUser = lastUserText(body)
  let payload
  try { payload = JSON.parse(rawUser) } catch { return null }

  const ans = (payload.answer ?? '').toLowerCase()
  const items = Array.isArray(payload.checklist) ? payload.checklist : []
  const STOP = new Set(['that', 'this', 'with', 'from', 'have', 'they', 'what', 'your', 'about', 'must', 'only', 'then', 'when', 'says', 'shows', 'gives', 'asks', 'page', 'into', 'example'])

  const matchedIds = []
  const missing = []
  for (const item of items) {
    const words = item.text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 3 && !STOP.has(w))
    const nums = words.filter(w => /^\d+$/.test(w))
    const numOk = nums.length === 0 || nums.some(n => ans.includes(n))
    const hits = words.filter(w => ans.includes(w)).length
    const ok = ans.trim().length >= 15 && numOk && (hits >= 2 || (words.length <= 3 && hits >= 1))
    if (ok) matchedIds.push(item.id)
    else missing.push(item.text.replace(/\.$/, ''))
  }

  const total = items.length
  const got = matchedIds.length
  const summary = got === total && total > 0
    ? `Great job! Your answer covers all ${total} key points clearly and accurately. Have a quick look at the checklist to confirm, then finish your check.`
    : got > 0
      ? `Good start — you covered ${got} out of ${total} points, including the main idea. Still consider adding: ${missing[0]}.`
      : `Thanks for trying! Your draft is still quite brief or missing key details such as: ${missing[0] ?? 'the specific facts from the case'}. Update it or compare with the checklist below.`

  return {
    id: `msg_eval_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: 'offline-final-eval',
    content: [{ type: 'text', text: JSON.stringify({ matchedIds, summary }) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  }
}

async function handleAnthropic(req, res, env) {
  const web = toWebRequest(req)
  const body = await web.json().catch(() => null)
  if (!body) return sendJson(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Invalid JSON' } })
  const key = env.ANTHROPIC_API_KEY
  if (!key) return sendJson(res, 200, offlineFinalCheck(body) ?? offlineMessage(body))
  if (env.ANTHROPIC_MODEL_OVERRIDE) body.model = env.ANTHROPIC_MODEL_OVERRIDE
  const headers = {
    'x-api-key': key,
    'anthropic-version': web.headers.get('anthropic-version') ?? '2023-06-01',
    'content-type': 'application/json',
  }
  const beta = web.headers.get('anthropic-beta')
  if (beta) headers['anthropic-beta'] = beta
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) })
  res.statusCode = r.status
  res.setHeader('Content-Type', r.headers.get('content-type') ?? 'application/json')
  res.end(Buffer.from(await r.arrayBuffer()))
}

async function handleProfVoice(req, res, env) {
  const apiKey = env.ELEVENLABS_API_KEY ?? ''
  const voiceId = env.ELEVENLABS_VOICE_ID ?? ''
  const sttModel = env.ELEVENLABS_STT_MODEL || 'scribe_v1'
  const ttsModel = env.ELEVENLABS_TTS_MODEL || 'eleven_flash_v2_5'
  const kokoroUrl = (env.KOKORO_URL || DEFAULT_KOKORO_URL).replace(/\/+$/, '')
  const web = toWebRequest(req)
  const ctype = web.headers.get('content-type') ?? ''

  let action
  let text = ''
  let lang = ''
  let voice = ''
  let file = null
  if (ctype.includes('multipart/form-data')) {
    const form = await web.formData()
    action = 'transcribe'
    lang = String(form.get('lang') ?? '')
    const f = form.get('file')
    file = f instanceof File ? f : null
  } else {
    const b = await web.json().catch(() => ({}))
    action = String(b.action ?? '')
    text = typeof b.text === 'string' ? b.text : ''
    lang = String(b.lang ?? '')
    voice = typeof b.voice === 'string' ? b.voice : ''
  }

  if (action === 'status') {
    if (!apiKey) {
      try {
        const r = await fetch(`${kokoroUrl}/health`, { signal: AbortSignal.timeout(1500) })
        if (r.ok) {
          await r.json().catch(() => null)
          return sendJson(res, 200, { configured: true, speak: true, engine: 'kokoro' })
        }
      } catch { /* Kokoro unreachable: fall back to browser voice */ }
    }
    return sendJson(res, 200, { configured: !!apiKey, speak: !!apiKey && !!voiceId })
  }
  if (action !== 'transcribe' && action !== 'speak') return sendJson(res, 400, { error: 'Unknown action' })

  if (action === 'transcribe') {
    if (!apiKey) return sendJson(res, 200, { configured: false })
    if (!file || file.size < 1) return sendJson(res, 400, { error: 'No recording' })
    if (file.size > MAX_AUDIO_BYTES) return sendJson(res, 413, { error: 'Recording too large (max 2 MB)' })
    const form = new FormData()
    form.append('model_id', sttModel)
    form.append('file', file, file.name || 'question.webm')
    const code = lang.slice(0, 2).toLowerCase()
    if (STT_LANGS.has(code)) form.append('language_code', code)
    const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': apiKey }, body: form })
    if (!r.ok) return sendJson(res, 502, { configured: true, error: 'transcribe_failed', upstream_status: r.status })
    const j = await r.json().catch(() => ({}))
    return sendJson(res, 200, { configured: true, text: typeof j.text === 'string' ? j.text.trim() : '' })
  }

  if (!apiKey) {
    text = text.trim()
    if (!text) return sendJson(res, 400, { error: 'No text' })
    if (text.length > MAX_SPEAK_CHARS) return sendJson(res, 413, { error: 'Text too long (max 600 characters)' })
    const kokoroVoice = (KOKORO_VOICE_RE.test(voice) ? voice : '') || env.KOKORO_VOICE || 'af_heart'
    try {
      const r = await fetch(`${kokoroUrl}/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice: kokoroVoice }),
      })
      if (!r.ok) return sendJson(res, 502, { configured: true, error: 'speak_failed' })
      const j = await r.json().catch(() => null)
      if (!j?.audio_base64) return sendJson(res, 502, { configured: true, error: 'speak_failed' })
      return sendJson(res, 200, {
        configured: true,
        audio_base64: j.audio_base64,
        alignment: j.alignment ?? null,
        audio_mime: j.audio_mime ?? 'audio/mpeg',
      })
    } catch {
      return sendJson(res, 502, { configured: true, error: 'speak_failed' })
    }
  }

  if (!voiceId) return sendJson(res, 200, { configured: false })

  text = text.trim()
  if (!text) return sendJson(res, 400, { error: 'No text' })
  if (text.length > MAX_SPEAK_CHARS) return sendJson(res, 413, { error: 'Text too long (max 600 characters)' })
  const r = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_22050_32`,
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, model_id: ttsModel, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
    },
  )
  if (!r.ok) return sendJson(res, 502, { configured: true, error: 'speak_failed', upstream_status: r.status })
  const j = await r.json().catch(() => null)
  if (!j?.audio_base64) return sendJson(res, 502, { configured: true, error: 'speak_failed' })
  return sendJson(res, 200, { configured: true, audio_base64: j.audio_base64, alignment: j.normalized_alignment ?? j.alignment ?? null })
}

/** Handle `/functions/v1/*` requests. Returns `true` if handled, `false` if path does not match. */
export function handleFunctionsRequest(req, res, env = process.env) {
  const url = req.url ?? ''
  if (!url.startsWith('/functions/v1/')) return false
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'authorization, x-client-info, apikey, content-type, anthropic-version, anthropic-beta, x-stainless-arch, x-stainless-lang, x-stainless-os, x-stainless-package-version, x-stainless-retry-count, x-stainless-runtime, x-stainless-runtime-version, x-stainless-timeout')
    res.statusCode = 204
    res.end()
    return true
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return true
  }
  const path = url.split('?')[0]
  const run = path.startsWith('/functions/v1/anthropic/') ? handleAnthropic
    : path === '/functions/v1/prof-voice' ? handleProfVoice
    : null
  if (!run) {
    sendJson(res, 404, { error: `No handler for ${path}` })
    return true
  }
  run(req, res, env).catch(err => {
    console.error('[functions]', err)
    sendJson(res, 500, { error: 'Internal error' })
  })
  return true
}
