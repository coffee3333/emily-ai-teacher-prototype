/* PROTOTYPE (Team 2): final exam from the backend. The right options and checklists only come back
 * after grading; written answers are checked by Claude on the server. */
import { api, postJson } from './client'

export type ExamKind = 'choice' | 'choose_explain' | 'write'
export interface ExamQuestion { id: string; kind: ExamKind; prompt: string; case_text: string; options: string[] }
export interface Exam { seed: number; pass_percent: number; questions: ExamQuestion[] }
export interface ExamAnswer { id: string; choice: number | null; text: string }

export interface ExamItemResult {
  id: string
  kind: ExamKind
  chosen: number | null
  correct_option: number | null
  chosen_correct: boolean | null
  checklist: Array<{ id: string; text: string; skill: number }>
  /** null: not graded by the AI, the learner ticks the checklist. */
  met: string[] | null
  open_weight: number
  /** Earned so far, 0..1. */
  points: number
  feedback: string
}

export interface ExamGrade {
  graded_by: 'ai' | 'self'
  summary: string
  mood: string
  score: number | null
  passed: boolean | null
  pass_percent: number
  items: ExamItemResult[]
}

const base = (lessonId: string) => `/lessons/${encodeURIComponent(lessonId)}/exam`

export const getExam = (lessonId: string, seed: number) => api<Exam>(`${base(lessonId)}?seed=${seed}`)
export const gradeExam = (lessonId: string, seed: number, answers: ExamAnswer[]) =>
  postJson<ExamGrade>(`${base(lessonId)}/grade`, { seed, answers })

/** Score when the learner checked the written answers themselves (same weights as the backend). */
export function selfCheckedScore(items: ExamItemResult[], ticks: Record<string, Record<string, boolean>>): number {
  const total = items.reduce((sum, i) => {
    if (i.met !== null || !i.open_weight || !i.checklist.length) return sum + i.points
    const ticked = i.checklist.filter(c => ticks[i.id]?.[c.id]).length
    return sum + i.points + i.open_weight * (ticked / i.checklist.length)
  }, 0)
  return Math.round((100 * total) / Math.max(items.length, 1))
}
