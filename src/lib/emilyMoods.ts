// PROTOTYPE (Team 2): pure mood mapping and spoken reaction lines for Emily (Rive character).
// No React, no DOM, no component imports.

export const EMOTIONS = [
  'Talking',
  'Idle',
  'Celebration',
  'Confident',
  'Wink',
  'Vsign',
  'Sagura',
  'Idea',
  'Happy',
  'Funny',
  'Curious',
] as const

export type Emotion = (typeof EMOTIONS)[number]

export const LESSON_EVENTS = [
  'card-learn',
  'card-learn-done',
  'flash-open',
  'flash-correct',
  'flash-missing-keyword',
  'rate-knew',
  'rate-almost',
  'rate-notyet',
  'explain-again',
  'quiz-open',
  'quiz-pass',
  'quiz-fail',
  'badge',
  'lab-open',
] as const

export type LessonEvent = (typeof LESSON_EVENTS)[number]

export interface MoodSpec {
  mood: Emotion
  holdMs: number | null
  then?: Emotion
}

const MOOD_MAP: Record<LessonEvent, MoodSpec> = {
  'card-learn': { mood: 'Idle', holdMs: null },
  'card-learn-done': { mood: 'Confident', holdMs: null },
  'flash-open': { mood: 'Curious', holdMs: null },
  'flash-correct': { mood: 'Happy', holdMs: 3500, then: 'Confident' },
  'flash-missing-keyword': { mood: 'Idea', holdMs: null },
  'rate-knew': { mood: 'Vsign', holdMs: 2500, then: 'Happy' },
  'rate-almost': { mood: 'Wink', holdMs: 2500, then: 'Confident' },
  'rate-notyet': { mood: 'Confident', holdMs: 2000, then: 'Idea' },
  'explain-again': { mood: 'Idea', holdMs: null },
  'quiz-open': { mood: 'Curious', holdMs: null },
  'quiz-pass': { mood: 'Celebration', holdMs: 4000, then: 'Vsign' },
  'quiz-fail': { mood: 'Confident', holdMs: null },
  'badge': { mood: 'Celebration', holdMs: 4000, then: 'Vsign' },
  'lab-open': { mood: 'Idea', holdMs: null },
}

export function moodForEvent(e: LessonEvent): { mood: Emotion; holdMs: number | null; then?: Emotion } {
  const spec = MOOD_MAP[e]
  return spec.then !== undefined
    ? { mood: spec.mood, holdMs: spec.holdMs, then: spec.then }
    : { mood: spec.mood, holdMs: spec.holdMs }
}

export type ReactionKey = 'correct' | 'missing' | 'knew' | 'almost' | 'notyet' | 'quizPass' | 'quizFail'

export const REACTIONS: Record<ReactionKey, string[]> = {
  correct: [
    'Nice work! You spotted the key idea right away.',
    'Spot on! That covers the important part clearly.',
  ],
  missing: [
    'Good start. Compare your answer with the key word below.',
    'You are close. Check the key word we highlighted.',
  ],
  knew: [
    'Awesome! That one really stuck with you.',
    'Great job! You have a solid handle on this.',
  ],
  almost: [
    'Almost there! A quick glance will lock it in.',
    'So close! You already have most of it.',
  ],
  notyet: [
    'No worries at all. We will bring this one back later.',
    'That is totally fine. Let us practice this again soon.',
  ],
  quizPass: [
    'Well done! You passed the quiz and mastered this lesson.',
    'Fantastic work! You really know your stuff now.',
  ],
  quizFail: [
    'Not quite yet. Read the hints and try once more.',
    'Good effort! Check the feedback and give it another try.',
  ],
}

export function pickReaction(key: ReactionKey, seed: number): string {
  const lines = REACTIONS[key]
  const n = lines.length
  const idx = ((Math.trunc(seed) % n) + n) % n
  return lines[idx]
}

export const REACTION_LINES: string[] = Object.values(REACTIONS).flat()
