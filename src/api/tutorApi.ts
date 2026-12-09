/* PROTOTYPE (Team 2): conversation with Emily (LangGraph + Claude on the backend).
 * The backend keeps the history per session, so only the new message is sent. */
import { ApiError, api, postJson } from './client'

export interface TutorReply { reply: string; intent: string; mood: string; asks_back: boolean }
export interface TutorCard { ref: string; revealed?: boolean }

const KEY = (lessonId: string) => `emily.tutor.session.${lessonId}`

function stored(lessonId: string): string | null {
  try { return localStorage.getItem(KEY(lessonId)) } catch { return null }
}
function store(lessonId: string, id: string | null): void {
  try { if (id) localStorage.setItem(KEY(lessonId), id); else localStorage.removeItem(KEY(lessonId)) } catch { /* private mode */ }
}

async function startSession(lessonId: string): Promise<string> {
  const { session_id } = await postJson<{ session_id: string }>('/tutor/sessions', { lesson_id: lessonId })
  store(lessonId, session_id)
  return session_id
}

export async function askEmily(lessonId: string, text: string, card: TutorCard | null, spoken: boolean): Promise<TutorReply> {
  const body = { text, card_ref: card?.ref ?? null, card_revealed: !!card?.revealed, spoken }
  const send = (sid: string) => postJson<TutorReply>(`/tutor/sessions/${encodeURIComponent(sid)}/messages`, body)
  const sid = stored(lessonId) ?? await startSession(lessonId)
  try {
    return await send(sid)
  } catch (err) {
    // Server forgot the session (database reset): start a new one once.
    if (err instanceof ApiError && err.code === 'session_not_found') return send(await startSession(lessonId))
    throw err
  }
}

/** "Forget our conversation": deletes it on the server and locally. */
export async function forgetConversation(lessonId: string): Promise<void> {
  const sid = stored(lessonId)
  store(lessonId, null)
  if (sid) await api<void>(`/tutor/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' }).catch(() => undefined)
}
