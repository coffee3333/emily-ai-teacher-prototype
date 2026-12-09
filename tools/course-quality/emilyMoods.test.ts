// PROTOTYPE (Team 2): unit checks for Emily's mood mapping and spoken reactions (src/lib/emilyMoods.ts).
// Run: npx tsx tools/course-quality/emilyMoods.test.ts
import {
  EMOTIONS,
  LESSON_EVENTS,
  REACTIONS,
  REACTION_LINES,
  moodForEvent,
  pickReaction,
  type Emotion,
  type LessonEvent,
  type ReactionKey,
} from '../../src/lib/emilyMoods'

let fail = 0
function chk(name: string, ok: boolean, info?: unknown) {
  if (!ok) fail++
  console.log((ok ? '  OK   ' : '  BAD  ') + name + (ok ? '' : ' ' + JSON.stringify(info)))
}

const VALID_EMOTIONS = new Set<string>(EMOTIONS)
const EXPECTED_EVENTS: LessonEvent[] = [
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
]

console.log('== Events & Emotions')
chk('all 14 lesson events present', LESSON_EVENTS.length === EXPECTED_EVENTS.length && EXPECTED_EVENTS.every(e => LESSON_EVENTS.includes(e)))
for (const ev of EXPECTED_EVENTS) {
  const spec = moodForEvent(ev)
  chk(`${ev} -> valid mood`, VALID_EMOTIONS.has(spec.mood), spec)
  const holdConsistent = spec.holdMs === null
    ? spec.then === undefined
    : typeof spec.holdMs === 'number' && spec.holdMs > 0 && spec.then !== undefined && VALID_EMOTIONS.has(spec.then)
  chk(`${ev} -> holdMs/then consistent`, holdConsistent, spec)
}

const EXPECTED_SPECS: Record<LessonEvent, { mood: Emotion; holdMs: number | null; then?: Emotion }> = {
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
for (const ev of EXPECTED_EVENTS) {
  const got = moodForEvent(ev)
  const exp = EXPECTED_SPECS[ev]
  chk(`${ev} -> exact mapping`, got.mood === exp.mood && got.holdMs === exp.holdMs && got.then === exp.then, { got, exp })
}

console.log('== Reactions')
const EXPECTED_KEYS: ReactionKey[] = ['correct', 'missing', 'knew', 'almost', 'notyet', 'quizPass', 'quizFail']
const actualKeys = Object.keys(REACTIONS) as ReactionKey[]
chk('all 7 reaction keys present', actualKeys.length === EXPECTED_KEYS.length && EXPECTED_KEYS.every(k => k in REACTIONS), actualKeys)

for (const key of EXPECTED_KEYS) {
  const lines = REACTIONS[key]
  chk(`${key} has 2 lines`, lines.length === 2, lines)
  for (const line of lines) {
    const words = line.trim().split(/\s+/).filter(Boolean)
    chk(`${key} line <= 12 words (${words.length})`, words.length > 0 && words.length <= 12, line)
  }
}

console.log('== pickReaction determinism')
for (const key of EXPECTED_KEYS) {
  chk(`${key} deterministic for seed 0`, pickReaction(key, 0) === pickReaction(key, 0))
  chk(`${key} deterministic for seed 7`, pickReaction(key, 7) === pickReaction(key, 7))
  chk(`${key} handles negative seed`, REACTIONS[key].includes(pickReaction(key, -3)))
  chk(`${key} returns distinct lines across 0 and 1`, pickReaction(key, 0) !== pickReaction(key, 1))
}

console.log('== REACTION_LINES completeness & uniqueness')
const expectedAll = EXPECTED_KEYS.flatMap(k => REACTIONS[k])
chk('REACTION_LINES count matches all REACTIONS', REACTION_LINES.length === expectedAll.length, { got: REACTION_LINES.length, exp: expectedAll.length })
chk('REACTION_LINES contains every line', expectedAll.every(l => REACTION_LINES.includes(l)))
chk('REACTION_LINES are all unique', new Set(REACTION_LINES).size === REACTION_LINES.length)

if (fail) {
  console.log(`\n${fail} failed`)
  process.exit(1)
}
console.log('\nAll checks passed.')
