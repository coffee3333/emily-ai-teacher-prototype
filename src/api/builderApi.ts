/* Chat-first slide-by-slide lesson builder API. */
import { api, patchJson, postJson } from './client'

export type Phase = 'intake' | 'planning' | 'list' | 'slides' | 'done'
export type SlideKind = 'explain' | 'choice' | 'open'

export interface SlideShow {
  type: 'point' | 'example' | 'compare' | 'image' | 'highlight'
  n?: number
  title?: string
  text?: string
  tone?: 'good' | 'bad'
  icon?: string
}

export interface Cue {
  at: string
  mood?: string
  ms?: number
  show?: SlideShow
}

export interface ExplainSlide {
  type: 'explain'
  title: string
  body: string
  say: string
  cues: Cue[]
  moods: { at: string; mood?: string }[]
  /** HTML/CSS animation on the board (made by Emily on request); shown by SceneFrame. */
  scene?: string | null
  scene_note?: string
}

export interface ChoiceSlide {
  type: 'choice'
  question: string
  options: string[]
  correct: number
  explain: string
}

export interface OpenSlide {
  type: 'open'
  question: string
  answer: string
  keywords: string[]
}

export type Slide = ExplainSlide | ChoiceSlide | OpenSlide

export interface DeckItem {
  kind: SlideKind
  title: string
  about: string
  slide: Slide | null
}

export type ResourceKind = 'video' | 'article' | 'book' | 'course'

/** A link for learners, found by Emily's web search; the server checked that it opens. */
export interface Resource {
  kind: ResourceKind
  title: string
  url: string
  source?: string
  why?: string
  minutes?: number | null
}

/** One question of the quiz game; options[0] is the right answer (the player shuffles). */
export interface GameQuestion {
  q: string
  options: string[]
  fb: string
  seconds: number
}

export interface Deck {
  title: string
  goal: string
  items: DeckItem[]
  resources?: Resource[]
  game?: GameQuestion[]
  game_intro?: string
}

export interface ChatMessage {
  role: 'teacher' | 'emily'
  text: string
  at: string
  kind?: string
  job_id?: string
  lesson_id?: string
  focus?: number
  slide?: number
  failed?: boolean
  changes?: number
}

export interface Finding {
  item: string
  severity: 'error' | 'warn'
  code: string
  message: string
}

export interface Session {
  id: string
  phase: Phase
  brief: Record<string, unknown>
  chat: ChatMessage[]
  draft: Deck | null
  findings: Finding[]
  lesson_id: string | null
  created_at: string
  updated_at: string
}

export interface Job {
  id: string
  kind: 'plan' | 'slide' | 'scene' | 'resources' | 'game' | 'finish' | 'record'
  status: 'queued' | 'running' | 'done' | 'error'
  result: Record<string, unknown> | null
  error: string | null
  session_id: string | null
  lesson_id: string | null
}

export type DraftOp = {
  op: 'replace' | 'add' | 'remove'
  path: string
  value?: unknown
}

export const startChat = (): Promise<Session> =>
  postJson<Session>('/builder/sessions', {})

export const getSession = (id: string): Promise<Session> =>
  api<Session>(`/builder/sessions/${encodeURIComponent(id)}`)

export const sendMessage = (id: string, text: string, focus?: number): Promise<Session> =>
  postJson<Session>(
    `/builder/sessions/${encodeURIComponent(id)}/chat`,
    focus === undefined ? { text } : { text, focus },
  )

export const patchDraft = (id: string, ops: DraftOp[]): Promise<Session> =>
  patchJson<Session>(`/builder/sessions/${encodeURIComponent(id)}/draft`, { ops })

export const finishLesson = (id: string): Promise<Job> =>
  postJson<Job>(`/builder/sessions/${encodeURIComponent(id)}/finish`, {})

export const getJob = (id: string): Promise<Job> =>
  api<Job>(`/jobs/${encodeURIComponent(id)}`)

/** Polls a job every 1.5 s until it is done, failed, or aborted. */
export async function waitForJob(id: string, onUpdate?: (job: Job) => void, signal?: AbortSignal): Promise<Job> {
  for (;;) {
    const job = await getJob(id)
    if (signal?.aborted) return job
    onUpdate?.(job)
    if (job.status === 'done' || job.status === 'error') return job
    await new Promise<void>(resolve => {
      if (signal?.aborted) {
        resolve()
        return
      }
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, 1500)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    if (signal?.aborted) return job
  }
}
