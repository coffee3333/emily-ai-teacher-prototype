/* Chat history of the prototype.
 *
 * On the platform ChatBody loads and upserts the table `student_ai_chat` (one row per
 * student + course, RLS: own rows only). The prototype has no database, so the same list is
 * kept in localStorage under the same key shape. Interface: load() and save() return what the
 * Supabase calls returned, so ChatBody keeps its error handling unchanged.
 */
export interface StudentAiChatMessage { role: 'user' | 'assistant'; content: string; ts: string }

const key = (studentId: string, courseId: string | null) => `le_proto_chat:${studentId}:${courseId ?? 'none'}`

export async function loadChat(studentId: string, courseId: string | null): Promise<{ data: StudentAiChatMessage[]; error: null } | { data: null; error: Error }> {
  try {
    const raw = localStorage.getItem(key(studentId, courseId))
    return { data: raw ? (JSON.parse(raw) as StudentAiChatMessage[]) : [], error: null }
  } catch (e) {
    return { data: null, error: e as Error }
  }
}

export async function saveChat(studentId: string, courseId: string | null, messages: StudentAiChatMessage[]): Promise<{ error: Error | null }> {
  try {
    localStorage.setItem(key(studentId, courseId), JSON.stringify(messages))
    return { error: null }
  } catch (e) {
    return { error: e as Error }
  }
}

export function clearChat(studentId: string, courseId: string | null): void {
  try { localStorage.removeItem(key(studentId, courseId)) } catch { /* nothing stored */ }
}
