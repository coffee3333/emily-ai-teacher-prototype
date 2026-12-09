/* PROTOTYPE (Team 2): the lesson that is open right now (set by the lesson page).
 * Voice helpers outside React (reactions, Whisper hint) read it from here. */
import type { LessonDetail } from '../api/lessonApi'

let current: LessonDetail | null = null

export function setCurrentLesson(lesson: LessonDetail | null): void { current = lesson }
export function currentLesson(): LessonDetail | null { return current }
