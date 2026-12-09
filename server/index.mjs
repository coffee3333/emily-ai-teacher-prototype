// Production server for Emily AI Teacher: serves static dist/, /functions/v1/* API routes (behind the access
// code, see accessGuard.mjs), and /healthz. The lesson API itself is the Python backend under /api.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { handleFunctionsRequest, sendJson } from './apiHandlers.mjs'
import { accessAllowed, sendLocked } from './accessGuard.mjs'

const PORT = Number(process.env.PORT || 8080)
const HOST = process.env.HOST || '0.0.0.0'
const DIST_DIR = resolve(process.cwd(), 'dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.woff2': 'font/woff2',
  '.riv': 'application/octet-stream',
  '.wasm': 'application/wasm',
}

async function serveFile(res, filePath, urlPath) {
  const data = await readFile(filePath)
  const ext = extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
  if (urlPath.startsWith('/assets/') || urlPath.startsWith('/avatar/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  } else if (ext === '.html') {
    res.setHeader('Cache-Control', 'no-cache')
  }
  res.end(data)
}

const server = createServer(async (req, res) => {
  const urlPath = (req.url ?? '/').split('?')[0]

  if (urlPath === '/healthz') {
    return sendJson(res, 200, { ok: true })
  }

  // The access code guards the Claude and voice routes (the backend checks the cookie).
  if (urlPath.startsWith('/functions/v1/') && req.method !== 'OPTIONS' && !(await accessAllowed(req))) {
    return sendLocked(res)
  }
  if (handleFunctionsRequest(req, res, process.env)) return

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Method not allowed' })
  }

  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')
  const candidate = resolve(DIST_DIR, rel)
  if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + sep)) {
    return sendJson(res, 403, { error: 'Forbidden' })
  }

  try {
    const info = await stat(candidate)
    if (info.isFile()) {
      await serveFile(res, candidate, urlPath)
      return
    }
  } catch { /* fall back to SPA index.html */ }

  try {
    await serveFile(res, resolve(DIST_DIR, 'index.html'), '/index.html')
  } catch (err) {
    console.error('[server]', err)
    sendJson(res, 500, { error: 'dist/index.html missing — run npm run build first' })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[emily-web] listening on http://${HOST}:${PORT} (kokoro=${process.env.KOKORO_URL || 'http://127.0.0.1:8880'}, anthropic=${process.env.ANTHROPIC_API_KEY ? 'live' : 'demo-fallback'})`)
})
