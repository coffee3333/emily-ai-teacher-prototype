/* Demo content: the lesson the prototype plays, in the card shape the platform's player renders.
 *
 *   vibe-m1l1  "Vibe coding: build your first web page with AI" (Team 2 demo lesson): scenes with
 *              slide cues and word-bound emotions, question cards, practice tasks, quiz, final
 *              check from a pool, badge with skill map. Narration pre-recorded with Kokoro (Heart).
 *
 * IMPORTANT difference to the platform: quiz answers are graded in the browser here. On the
 * platform the correct option never leaves the server (course-content strips it, grade-quiz
 * grades). This file is demo data only and must not be used as a pattern.
 */
import type { PracticeCheckpoint, PracticeLessonInput } from '../lib/practicePrompts'
import type { SlideCue, SlideShow } from './LessonExtras'
import { currentAvatar, voiceForAvatar } from '../lib/avatarStyle'
import { resolveMoodCues, type MoodCue } from '../lib/emilyAccent'
// PROTOTYPE (Team 2): lesson content and recordings come from the backend (GET /api/v1/lessons/:id).
import type { AudioLinks, LessonDetail } from '../api/lessonApi'

/** Same shape as ProfessorNarration: with audio_url + alignment_url the card plays the recording
 *  and the mouth follows its character timestamps; without them the browser voice reads `script`. */
export interface DemoNarration {
  script: string; audio_url?: string | null; alignment_url?: string | null
  /** PROTOTYPE (Team 2): emotions bound to words of the script (emilyAccent.ts). */
  moods?: MoodCue[]
}

// PROTOTYPE (Team 2): narration pre-recorded with Kokoro (backend/scripts/record_lesson.py). The
// backend sends one manifest per lesson and voice: script text -> recording URLs under
// /api/v1/media/<lesson>/<voice>/. The voice follows the chosen teacher (avatarStyle.ts).
type PhraseMood = { at: string; mood?: string; ms?: number }

function narrate(audio: AudioLinks, script: string, phraseMoods?: PhraseMood[]): DemoNarration {
  const hit = audio[voiceForAvatar(currentAvatar())]?.[script]
  const moods = resolveMoodCues(script, phraseMoods)
  return {
    script,
    ...(hit ? { audio_url: hit.audio, alignment_url: hit.alignment } : {}),
    ...(moods.length ? { moods } : {}),
  }
}
/** PROTOTYPE (Team 2): `ref` names the card for the tutor backend (beat:0, flash:2, practice:<id>, quiz,
 *  final, badge, lab). The backend looks the card text up itself; the browser only says where it is. */
export type DemoCard = { ref?: string } & (
  | { kind: 'text'; title: string; body: string; narration: DemoNarration; cues?: SlideCue[]; scene?: string; sceneNote?: string }
  // PROTOTYPE (Team 2): Explain/Try/Check task and the final check (LessonExtras.tsx).
  | { kind: 'practice'; title: string; cp: PracticeCheckpoint; narration: DemoNarration }
  | { kind: 'final'; title: string; pool: PracticeCheckpoint[]; narration: DemoNarration }
  // PROTOTYPE (Team 2): in-lesson question card ("flashcard"), supporting both open answers and choice/Yes-No options.
  | { kind: 'flash'; title: string; front: string; back: string; keywords: string[]; keywordsAll?: boolean; options?: string[]; correct?: number; beatCard: number; narration: DemoNarration }
  | { kind: 'lab'; title: string; caption: string; url: string; narration: DemoNarration }
  /** `mode: 'game'`: a timed round with points (QuizGame.tsx); otherwise the classic stepper. */
  | { kind: 'quiz'; title: string; questions: DemoQuestion[]; narration?: DemoNarration; mode?: 'game' }
  /** Links for after the lesson (found by Emily's web search, checked by the server). Never blocks Continue. */
  | { kind: 'resources'; title: string; items: LessonResource[]; narration: DemoNarration }
  | { kind: 'badge'; title: string; narration: DemoNarration; takeaways: string[] }
)

export interface DemoQuestion { q: string; opts: string[]; correct: number; fb: string; seconds?: number }

export interface LessonResource {
  kind: 'video' | 'article' | 'book' | 'course'
  title: string
  url: string
  source?: string
  why?: string
  minutes?: number | null
}

interface RawMission {
  key: string
  title: string
  unit: string
  minutes: number
  summary: string
  /** PROTOTYPE (Team 2): `moods` and `cues[].mood` mark words where Emily shows an emotion. */
  beats: { title: string; body: string; say: string; moods?: PhraseMood[]; cues?: Array<{ at: string; mood?: string; ms?: number; show?: SlideShow }>; scene?: string; sceneNote?: string }[]
  practice?: PracticeCheckpoint[]
  finalPool?: PracticeCheckpoint[]
  finalIntro?: string
  /** PROTOTYPE (Team 2): optional question cards inserted right after their beat's text card (open answer or options). */
  flashcards?: { front: string; back: string; keywords?: string[]; keywordsAll?: boolean; options?: string[]; correct?: number; afterBeat: number }[]
  /** Optional: not every lesson has an HTML lab (the pilot's hands-on part is the practice layer). */
  lab?: { file: string; title: string; caption: string; say: string }
  quiz: { q: string; opts: string[]; a: number; fb: string; seconds?: number }[]
  quizIntro?: string
  quizMode?: 'game'
  resources?: LessonResource[]
  resourcesIntro?: string
  badge: { title: string; say: string }
  takeaways: string[]
  misconceptions: string[]
}

/** Same idea as course.mjs: the source writes the right option first, the build rotates it. */
function rotate(q: RawMission['quiz'][number], i: number): DemoQuestion {
  const shift = (i * 3 + 1) % q.opts.length
  const opts = q.opts.map((_, k) => q.opts[(k - shift + q.opts.length) % q.opts.length])
  return { q: q.q, opts, correct: opts.indexOf(q.opts[q.a]), fb: q.fb, ...(q.seconds ? { seconds: q.seconds } : {}) }
}

interface LessonMeta { id: string; label: string; courseId: string; courseTitle: string; moduleTitle: string }

export function buildLesson(raw: unknown, meta: LessonMeta, audio: AudioLinks = {}) {
  const m = raw as RawMission
  const say = (script: string, moods?: PhraseMood[]) => narrate(audio, script, moods)
  // PROTOTYPE (Team 2): insert each flash card right after its beat's explain card.
  const cards: DemoCard[] = []
  m.beats.forEach((b, beatIdx) => {
    const beatCard = cards.length
    // PROTOTYPE (Team 2): slide cues resolved to character positions of the narration.
    const cues: SlideCue[] = (b.cues ?? [])
      .filter((c): c is { at: string; show: SlideShow } => !!c.show && b.say.includes(c.at))
      .map(c => ({ at: b.say.indexOf(c.at), show: c.show }))
      .sort((x, y) => x.at - y.at)
    cards.push({ ref: `beat:${beatIdx}`, kind: 'text', title: b.title, body: b.body, narration: say(b.say, [...(b.moods ?? []), ...(b.cues ?? [])]), ...(cues.length ? { cues } : {}), ...(b.scene ? { scene: b.scene, sceneNote: b.sceneNote } : {}) })
    for (const [flashNo, f] of (m.flashcards ?? []).entries()) {
      if (f.afterBeat !== beatIdx) continue
      const flashIdx = cards.length
      let rotatedOpts: string[] | undefined
      let correctIdx: number | undefined
      if (f.options?.length && f.correct != null) {
        const shift = f.options.length === 2 ? (flashIdx % 2) : (flashIdx * 3 + 1) % f.options.length
        rotatedOpts = f.options.map((_, k) => f.options![(k - shift + f.options!.length) % f.options!.length])
        correctIdx = rotatedOpts.indexOf(f.options[f.correct])
      }
      cards.push({
        ref: `flash:${flashNo}`,
        kind: 'flash',
        title: 'Question',
        front: f.front,
        back: f.back,
        keywords: f.keywords ?? [],
        // PROTOTYPE (Team 2): every keyword group must appear (keywordCheck.ts), e.g. the four parts of a prompt.
        ...(f.keywordsAll ? { keywordsAll: true } : {}),
        ...(rotatedOpts ? { options: rotatedOpts, correct: correctIdx } : {}),
        beatCard,
        narration: say(f.front),
      })
    }
  })
  if (m.lab) {
    cards.push({ ref: 'lab', kind: 'lab', title: m.lab.title, caption: m.lab.caption, url: `/demo/labs/${m.lab.file}`, narration: say(m.lab.say) })
  }
  for (const cp of m.practice ?? []) cards.push({ ref: `practice:${cp.id}`, kind: 'practice', title: cp.title, cp, narration: say(cp.prompt) })
  const resources = (m.resources ?? []).filter(r => r.url?.startsWith('https://'))
  if (resources.length) {
    cards.push({
      ref: 'resources',
      kind: 'resources',
      title: 'Learn more',
      items: resources,
      narration: say(m.resourcesIntro ?? 'Do you want to learn more? Here are some videos and things to read after the lesson. You need the internet to open them.'),
    })
  }
  // Lessons made in the chat before the quiz game existed have no quiz: skip the card instead of an empty test.
  if (m.quiz?.length) {
    const game = m.quizMode === 'game'
    cards.push({
      ref: 'quiz',
      kind: 'quiz',
      title: game ? 'Quiz game' : 'Check your understanding',
      questions: m.quiz.map(rotate),
      narration: say(m.quizIntro ?? 'Now it is your turn! Answer these four quick questions to check what you have learned.'),
      ...(game ? { mode: 'game' as const } : {}),
    })
  }
  if (m.finalPool?.length) cards.push({ ref: 'final', kind: 'final', title: 'Final exam', pool: m.finalPool, narration: say(m.finalIntro ?? 'Now the final check. This time you work on your own, without hints. Take your time.') })
  cards.push({ ref: 'badge', kind: 'badge', title: m.badge.title, narration: say(m.badge.say), takeaways: m.takeaways })

  const mission = {
    ...meta,
    key: m.key,
    title: m.title,
    summary: m.summary,
    takeaways: m.takeaways,
    /** courses.gating_quiz_min of the pilot course. */
    quizMin: 60,
    cards,
  }
  /** Lesson text for the assistant's grounding (the platform passes the lesson body it loaded). */
  const body = m.beats.map(b => `## ${b.title}\n${b.body}`).join('\n\n')
  /** Source for the practice generator (course-builder side: it may see answers and
   *  misconceptions, like generateLessonRubric does on the platform; the player never does). */
  const source: PracticeLessonInput = {
    key: m.key,
    title: m.title,
    summary: m.summary,
    beats: m.beats.map(b => ({ title: b.title, body: b.body })),
    takeaways: m.takeaways,
    misconceptions: m.misconceptions,
    quiz: m.quiz ?? [],
    labCaption: m.lab?.caption,
  }
  /** Narration for a script of this lesson, with its recording when one exists. */
  const narrationFor = (script: string) => say(script)
  return { mission, body, source, narrationFor }
}

export type BuiltLesson = ReturnType<typeof buildLesson>

/** PROTOTYPE (Team 2): a lesson from the backend, ready for the player. */
export function lessonFromApi(detail: LessonDetail): BuiltLesson {
  return buildLesson(detail.content, {
    id: detail.id,
    label: detail.label,
    // No courses any more: the lesson keys Emily's chat history and stands in for the course title.
    courseId: detail.course_id || detail.id,
    courseTitle: detail.course_title || detail.label || detail.id,
    moduleTitle: detail.module_title,
  }, detail.audio)
}
