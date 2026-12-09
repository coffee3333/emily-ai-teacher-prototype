/* Small fetch wrapper for the Emily backend (backend/, FastAPI).
 * In development Vite forwards /api to http://127.0.0.1:8890 (vite.config.ts).
 * Errors come back as { code, message } and are thrown as ApiError. */

export const API_BASE = '/api/v1'

/** Fired when the backend answers 401 "locked": AccessGate shows the access page. */
export const LOCKED_EVENT = 'emily:locked'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, init)
  } catch {
    throw new ApiError(0, 'offline', 'The Emily backend is not reachable.')
  }
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null) as { code?: string; message?: string } | null
  if (!res.ok) {
    // The access cookie is gone (browser closed, Lock, or the code changed): show the access page again.
    if (res.status === 401 && body?.code === 'locked') window.dispatchEvent(new Event(LOCKED_EVENT))
    throw new ApiError(res.status, body?.code ?? 'error', body?.message ?? res.statusText)
  }
  return body as T
}

export function postJson<T>(path: string, data: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
}

export function patchJson<T>(path: string, data: unknown): Promise<T> {
  return api<T>(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
}
