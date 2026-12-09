/* Lessons come from the backend (GET /api/v1/lessons). */
import { api } from './client'

/** voice -> narration script -> recording URLs */
export type AudioLinks = Record<string, Record<string, { audio: string; alignment: string }>>

export interface LessonSummary {
  id: string
  label: string
  title: string
  course_id: string
  course_title: string
  module_title: string
  /** Two sentences from the lesson's end; "" in the detail view. */
  summary?: string
}

export interface LessonDetail extends LessonSummary {
  /** Lesson content as written by the author (beats, flashcards, practice, quiz, ...). */
  content: unknown
  audio: AudioLinks
  reactions: AudioLinks
}

export const listLessons = () => api<LessonSummary[]>('/lessons')
export const getLesson = (id: string) => api<LessonDetail>(`/lessons/${encodeURIComponent(id)}`)

/** All lessons with content, loaded once before the app starts. */
export async function loadAllLessons(): Promise<LessonDetail[]> {
  const list = await listLessons()
  return Promise.all(list.map(l => getLesson(l.id)))
}
