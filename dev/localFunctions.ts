/* Vite dev/preview middleware for Emily: reuses server/apiHandlers.mjs plus dev-only practice saving. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Connect, Plugin } from 'vite'
import { handleFunctionsRequest, sendJson } from '../server/apiHandlers.mjs'
import { accessAllowed, sendLocked } from '../server/accessGuard.mjs'

type Env = Record<string, string>

const PRACTICE_DIR = resolve(process.cwd(), 'src/demo/practice')
const MAX_PRACTICE_BYTES = 1024 * 1024

/** The access code also guards the dev-only routes here: they spend the Claude key or write files. */
function accessGuard(env: Env): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? ''
    if (req.method === 'OPTIONS' || !(url.startsWith('/functions/v1/') || url.startsWith('/__dev/'))) return next()
    accessAllowed(req, env)
      .then(ok => (ok ? next() : sendLocked(res)))
      .catch(() => sendLocked(res))
  }
}

function middleware(env: Env): Connect.NextHandleFunction {
  return (req, res, next) => {
    if (!handleFunctionsRequest(req, res, env)) next()
  }
}

async function readBody(req: Parameters<Connect.NextHandleFunction>[0], limit: number): Promise<string | null> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > limit) return null
    chunks.push(c as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function practiceStore(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const m = (req.url ?? '').split('?')[0].match(/^\/__dev\/practice\/([a-z0-9_-]{1,40})$/)
    if (!m) return next()
    const file = resolve(PRACTICE_DIR, `${m[1]}.json`)
    const run = async () => {
      if (req.method === 'GET') {
        const text = await readFile(file, 'utf8').catch(() => null)
        return text ? sendJson(res, 200, JSON.parse(text)) : sendJson(res, 404, { error: 'not saved yet' })
      }
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' })
      const text = await readBody(req, MAX_PRACTICE_BYTES)
      if (text == null) return sendJson(res, 413, { error: 'too large' })
      let data: { version?: unknown; pack?: { lessonKey?: unknown } }
      try { data = JSON.parse(text) } catch { return sendJson(res, 400, { error: 'Invalid JSON' }) }
      if (data?.version !== 1 || data.pack?.lessonKey !== m[1]) return sendJson(res, 400, { error: 'Not a practice pack for this lesson' })
      await mkdir(PRACTICE_DIR, { recursive: true })
      await writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
      return sendJson(res, 200, { ok: true, file: `src/demo/practice/${m[1]}.json` })
    }
    run().catch(err => {
      console.error('[practiceStore]', err)
      sendJson(res, 500, { error: 'Internal error' })
    })
  }
}

export function localFunctions(env: Env): Plugin {
  const kokoroUrl = (env.KOKORO_URL || 'http://127.0.0.1:8880').replace(/\/+$/, '')
  const status = () =>
    `[localFunctions] anthropic: ${env.ANTHROPIC_API_KEY ? 'live key' : 'OFFLINE preview'} · ` +
    `prof-voice: ${env.ELEVENLABS_API_KEY ? (env.ELEVENLABS_VOICE_ID ? 'ElevenLabs STT + TTS' : 'ElevenLabs STT only') : `Kokoro (${kokoroUrl}, fallback: browser voice)`}`
  return {
    name: 'le-local-functions',
    configureServer(server) {
      server.middlewares.use(accessGuard(env))
      server.middlewares.use(practiceStore())
      server.middlewares.use(middleware(env))
      server.httpServer?.once('listening', () => console.log(status()))
    },
    configurePreviewServer(server) {
      server.middlewares.use(accessGuard(env))
      server.middlewares.use(middleware(env))
    },
  }
}
