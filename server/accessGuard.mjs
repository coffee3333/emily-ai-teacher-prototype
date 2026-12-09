// The access code for the /functions/v1/* routes (Claude proxy, voice, practice saving).
// The backend (backend/, FastAPI) owns the code and the session cookie; this guard only asks it
// whether the request's cookie is unlocked. Fail closed: no backend, no answer, no access.

const CACHE_MS = 30_000
const cache = new Map() // cookie header -> { ok, until }

function backendUrl(env) {
  return (env.EMILY_BACKEND_URL || 'http://127.0.0.1:8890').replace(/\/+$/, '')
}

/** True when the request carries a valid access cookie. */
export async function accessAllowed(req, env = process.env) {
  const cookie = req.headers?.cookie || ''
  if (!cookie.includes('emily_access=')) return false
  const hit = cache.get(cookie)
  if (hit && hit.until > Date.now()) return hit.ok
  let ok = false
  try {
    const res = await fetch(`${backendUrl(env)}/api/v1/auth/status`, {
      headers: { cookie },
      signal: AbortSignal.timeout(3000),
    })
    ok = res.ok && (await res.json())?.unlocked === true
  } catch {
    ok = false
  }
  if (cache.size > 1000) cache.clear()
  cache.set(cookie, { ok, until: Date.now() + CACHE_MS })
  return ok
}

/** Sends the same answer as the backend's access check. */
export function sendLocked(res) {
  res.statusCode = 401
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ code: 'locked', message: 'Enter the access code.' }))
}
