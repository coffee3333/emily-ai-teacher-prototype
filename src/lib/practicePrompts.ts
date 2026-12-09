// Practice generator (Team 2 prototype, NEW — not on the platform yet).
//
// Generates the practice layer of one lesson from content that already exists in it
// (beats, key_takeaways, misconceptions, quiz feedback): flashcards that sit inside the
// lesson, practice checkpoints with a 3-point checklist and graded hints, a pool of cases
// for the end-of-lesson knowledge check, and two before/after questions.
//
// Same split as the platform's teamMaterialPrompts.ts: tool schemas, prompts and ALL
// coercion live here, WITHOUT a Supabase or SDK import, so the risky part (what happens
// with an incomplete or malformed model answer) is testable without a key:
//   npx tsx tools/course-quality/practicePrompts.test.ts
// The network call is in ai.ts (generatePracticePack / verifyPracticePack), next to
// where generateLessonRubric lives on the platform.
//
// Doctrine (Prof. Emmanuel design principles, stakeholder notes):
//   - Hints and worked steps are written in advance and reviewed by a teacher; the tutor
//     never invents them at runtime. That is why they are generated HERE, as a draft.
//   - Only facts from the lesson. A second pass (verify) flags anything else.
//   - The AI never saves. A person approves item by item and saves with their own click.

// ── Types ────────────────────────────────────────────────────────────────────

export interface PracticeLessonInput {
  key: string
  title: string
  summary: string
  beats: Array<{ title: string; body: string }>
  takeaways: string[]
  misconceptions: string[]
  quiz: Array<{ q: string; opts: string[]; a: number; fb: string }>
  labCaption?: string
}

export type CheckKind = 'explain' | 'decide_why' | 'task' | 'spot_mistake'
export const CHECK_KINDS: CheckKind[] = ['explain', 'decide_why', 'task', 'spot_mistake']

/** One point of a 3-point checklist. `skill` indexes PracticePack.skills. */
export interface CheckPoint {
  id: string
  text: string
  skill: number
  /** General to specific. Never the full answer. */
  hints: string[]
  /** Shown after 3 failed checks on THIS point only. */
  workedStep: string
}

export interface PracticeCheckpoint {
  id: string
  kind: CheckKind
  title: string
  /** What the learner is asked to do. */
  prompt: string
  /** Situation for decide_why / spot_mistake / task. Empty for explain. */
  caseText: string
  /** decide_why only. */
  options: string[]
  /** decide_why only. Server-side on the platform, never sent to the browser. */
  correctOption: number | null
  /** task only: half-finished worked example (completion task). */
  starter: string
  checklist: CheckPoint[]
}

export type FlashSource = 'takeaway' | 'misconception' | 'quiz' | 'beat'

export interface Flashcard {
  id: string
  front: string
  back: string
  /** Words a correct typed answer contains. Used for the overconfidence hint, no AI. */
  keywords: string[]
  skill: number
  source: FlashSource
  /** Shown right after this beat (0-based). */
  afterBeat: number
}

export interface PrePostQuestion {
  id: string
  question: string
  keyPoints: string[]
  skill: number
}

export interface PracticePack {
  lessonKey: string
  /** The lesson's key_takeaways; checklist points and flashcards refer to them by index. */
  skills: string[]
  prePost: PrePostQuestion[]
  flashcards: Flashcard[]
  checkpoints: PracticeCheckpoint[]
  /** Pool for the end-of-lesson check: each learner gets a different draw. */
  finalPool: PracticeCheckpoint[]
}

export type FindingSeverity = 'error' | 'warn'
export type FindingCode =
  | 'structure' | 'missing' | 'range' | 'duplicate' | 'leak' | 'guessable' | 'copyable'
  | 'unsupported' | 'wrong' | 'unclear'

export interface PracticeFinding {
  /** Item id; checklist points use "<checkpoint id>.<point id>". */
  itemId: string
  severity: FindingSeverity
  code: FindingCode
  note: string
  /** 'local' = deterministic check here, 'ai' = second model pass. */
  by: 'local' | 'ai'
}

export interface Prompt { system: string; user: string }

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Arrays sometimes arrive as a JSON string (documented platform case, Burundi course). */
export function coerceList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v)
      if (Array.isArray(parsed)) return parsed
    } catch { /* falls through */ }
  }
  return []
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function asObject(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

function asInt(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : NaN
  return Number.isInteger(n) ? n : null
}

function asTextList(v: unknown): string[] {
  return coerceList(v).map(asText).filter(Boolean)
}

function clampIndex(n: number | null, length: number): number {
  if (n == null || length <= 0) return 0
  return Math.min(Math.max(n, 0), length - 1)
}

/** Ids from the model are kept when usable, otherwise replaced; always unique. */
function uniqueId(raw: string, fallback: string, used: Set<string>): string {
  const base = /^[A-Za-z0-9_-]{1,40}$/.test(raw) ? raw : fallback
  let id = base
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`
  used.add(id)
  return id
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9°]+/g, ' ').trim()
}

// ── Lesson material ──────────────────────────────────────────────────────────

/** Lesson material as the model sees it. Numbered so ids in the answer can point back. */
export function lessonMaterial(lesson: PracticeLessonInput): string {
  const beats = lesson.beats.map((b, i) => `[beat ${i}] ${b.title}\n${b.body}`).join('\n\n')
  const skills = lesson.takeaways.map((t, i) => `[skill ${i}] ${t}`).join('\n')
  const mis = lesson.misconceptions.map(m => `- ${m}`).join('\n')
  const quiz = lesson.quiz
    .map((q, i) => `Q${i + 1}. ${q.q}\n   correct: ${q.opts[q.a] ?? '?'}\n   why: ${q.fb}`)
    .join('\n')
  return [
    `LESSON "${lesson.title}" (key ${lesson.key})`,
    lesson.summary,
    `\nLESSON TEXT (the only source of facts):\n${beats}`,
    `\nSKILLS (key takeaways, refer to them by number):\n${skills}`,
    mis ? `\nTYPICAL MISCONCEPTIONS:\n${mis}` : '',
    quiz ? `\nEXISTING QUIZ (do not copy these questions, but you may reuse the facts):\n${quiz}` : '',
    lesson.labCaption ? `\nLAB OF THIS LESSON: ${lesson.labCaption}` : '',
  ].filter(Boolean).join('\n')
}

// ── Generation ───────────────────────────────────────────────────────────────

const checkPointSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'p1, p2, p3' },
    text: { type: 'string', description: 'What a good answer must contain, as a checkable statement.' },
    skill: { type: 'integer', description: 'Number of the skill this point trains.' },
    hints: { type: 'array', items: { type: 'string' }, description: '2-3 hints, general to specific. Never the answer.' },
    workedStep: { type: 'string', description: 'This ONE point worked out, in 1-2 sentences.' },
  },
  required: ['id', 'text', 'skill', 'hints', 'workedStep'],
}

const checkpointSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    kind: { type: 'string', enum: CHECK_KINDS },
    title: { type: 'string' },
    prompt: { type: 'string' },
    caseText: { type: 'string', description: 'Situation; empty string for explain.' },
    options: { type: 'array', items: { type: 'string' }, description: 'decide_why only, else empty.' },
    correctOption: { type: 'integer', description: 'decide_why only: 0-based index; -1 otherwise.' },
    starter: { type: 'string', description: 'task only: half-finished example to complete; else empty.' },
    checklist: { type: 'array', items: checkPointSchema, description: 'Exactly 3 points.' },
  },
  required: ['id', 'kind', 'title', 'prompt', 'caseText', 'options', 'correctOption', 'starter', 'checklist'],
}

export const PRACTICE_TOOL = {
  name: 'submit_practice_pack',
  description: 'Submit the practice layer for one lesson.',
  input_schema: {
    type: 'object',
    properties: {
      prePost: {
        type: 'array',
        description: 'Exactly 2 short open questions, asked before AND after the lesson.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            question: { type: 'string' },
            keyPoints: { type: 'array', items: { type: 'string' } },
            skill: { type: 'integer' },
          },
          required: ['id', 'question', 'keyPoints', 'skill'],
        },
      },
      flashcards: {
        type: 'array',
        description: '6-10 recall cards.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            front: { type: 'string', description: 'A question the learner answers by typing a few words.' },
            back: { type: 'string', description: 'The answer in one short sentence.' },
            keywords: { type: 'array', items: { type: 'string' }, description: '1-3 words or numbers a correct answer must contain.' },
            skill: { type: 'integer' },
            source: { type: 'string', enum: ['takeaway', 'misconception', 'quiz', 'beat'] },
            afterBeat: { type: 'integer', description: 'Number of the beat after which the card appears.' },
          },
          required: ['id', 'front', 'back', 'keywords', 'skill', 'source', 'afterBeat'],
        },
      },
      checkpoints: {
        type: 'array',
        description: 'Exactly 4 practice checkpoints, one of each kind, in this order: explain, decide_why, task, spot_mistake.',
        items: checkpointSchema,
      },
      finalPool: {
        type: 'array',
        description: '5 cases for the end-of-lesson check (kind decide_why or explain), all different from the practice cases.',
        items: checkpointSchema,
      },
    },
    required: ['prePost', 'flashcards', 'checkpoints', 'finalPool'],
  },
}

// Stable across lessons: nothing lesson-specific in here, so a series over many lessons
// reads it from the prompt cache (platform rule: what changes goes to the back).
const PRACTICE_SYSTEM = `You write the practice layer for one lesson of Liberating Education, an NGO that runs learning centres in Kenya and other countries. Learners are 18 to 25, new to the subject, often on shared PCs or phones. English is their second language.

Your output is a DRAFT. A local teacher reviews every item before learners see it.

Rules that are never broken:
1. Use ONLY facts from the lesson text. If a fact is not there, do not use it. No new numbers, prices, laws or brand names.
2. Simple English: short sentences, everyday words, one idea per sentence.
3. Every checkpoint has a checklist of exactly 3 points. Each point is one checkable statement about the learner's answer ("Says that 45 °C is inside the danger zone").
4. Hints go from general to specific (2-3 per point). A hint points the learner to where to look or what to think about. A hint NEVER contains the answer itself.
5. The worked step shows only that one point worked out, so a stuck learner can continue. It is shown after 3 failed checks.
6. Cases are short, concrete scenes from the learners' world (a hotel kitchen, a buffet, a market stall, a school canteen in Kenya). Use local names. Do not invent rules or prices for them.
7. decide_why: 3 options, exactly one correct, the wrong ones are real mistakes from the misconceptions. The checklist checks the REASON, so guessing the option is not enough. Vary the position of the correct option across items.
8. explain: the learner explains WHY in their own words. No options.
9. task: the starter is a half-finished worked example; the learner completes it.
10. spot_mistake: the case contains exactly one wrong action taken from the misconceptions; the learner names it and fixes it.
11. Flashcards: a question on the front that is answered by typing a few words, the answer on the back. Cover every skill at least once. Place each card after the beat that teaches it.
12. The final pool has 5 cases that are all different from each other and from the practice cases, so two learners sitting next to each other get different cases.
13. Refer to skills and beats by their numbers. Ids: pre1/pre2, f1..f10, c1..c4, x1..x5; checklist points p1, p2, p3.`

export function buildPracticePrompt(lesson: PracticeLessonInput): Prompt {
  return {
    system: PRACTICE_SYSTEM,
    user: `${lessonMaterial(lesson)}\n\nWrite the practice layer for this lesson and call ${PRACTICE_TOOL.name}.`,
  }
}

function coerceSkill(v: unknown, skillCount: number): number {
  return clampIndex(asInt(v), skillCount)
}

function coerceCheckpoint(raw: unknown, fallbackId: string, used: Set<string>, lesson: PracticeLessonInput): PracticeCheckpoint | null {
  const o = asObject(raw)
  const kindRaw = asText(o.kind)
  const kind = (CHECK_KINDS as string[]).includes(kindRaw) ? kindRaw as CheckKind : null
  const prompt = asText(o.prompt)
  if (!kind || !prompt) return null
  const id = uniqueId(asText(o.id), fallbackId, used)
  const pointIds = new Set<string>()
  const checklist = coerceList(o.checklist).map((p, i): CheckPoint | null => {
    const po = asObject(p)
    const text = asText(po.text)
    if (!text) return null
    return {
      id: uniqueId(asText(po.id), `p${i + 1}`, pointIds),
      text,
      skill: coerceSkill(po.skill, lesson.takeaways.length),
      hints: asTextList(po.hints),
      workedStep: asText(po.workedStep),
    }
  }).filter((p): p is CheckPoint => p !== null)
  const options = kind === 'decide_why' ? asTextList(o.options) : []
  const correct = asInt(o.correctOption)
  return {
    id,
    kind,
    title: asText(o.title) || prompt.slice(0, 60),
    prompt,
    caseText: asText(o.caseText),
    options,
    correctOption: kind === 'decide_why' && correct != null && correct >= 0 && correct < options.length ? correct : null,
    starter: kind === 'task' ? asText(o.starter) : '',
    checklist,
  }
}

/**
 * Model answer -> PracticePack. Never throws: what cannot be used is dropped and named in
 * `dropped`, so the reviewer sees that something was lost instead of a silently short list.
 */
export function coercePracticePack(
  input: Record<string, unknown> | null,
  lesson: PracticeLessonInput,
): { pack: PracticePack; dropped: string[] } {
  const o = asObject(input)
  const dropped: string[] = []
  const used = new Set<string>()
  const skillCount = lesson.takeaways.length

  const prePost = coerceList(o.prePost).map((r, i): PrePostQuestion | null => {
    const q = asObject(r)
    const question = asText(q.question)
    if (!question) { dropped.push(`prePost #${i + 1}: no question`); return null }
    return {
      id: uniqueId(asText(q.id), `pre${i + 1}`, used),
      question,
      keyPoints: asTextList(q.keyPoints),
      skill: coerceSkill(q.skill, skillCount),
    }
  }).filter((x): x is PrePostQuestion => x !== null)

  const flashcards = coerceList(o.flashcards).map((r, i): Flashcard | null => {
    const f = asObject(r)
    const front = asText(f.front)
    const back = asText(f.back)
    if (!front || !back) { dropped.push(`flashcard #${i + 1}: front or back missing`); return null }
    const src = asText(f.source)
    return {
      id: uniqueId(asText(f.id), `f${i + 1}`, used),
      front,
      back,
      keywords: asTextList(f.keywords),
      skill: coerceSkill(f.skill, skillCount),
      source: (['takeaway', 'misconception', 'quiz', 'beat'] as string[]).includes(src) ? src as FlashSource : 'beat',
      afterBeat: clampIndex(asInt(f.afterBeat), lesson.beats.length),
    }
  }).filter((x): x is Flashcard => x !== null)

  const cps = (list: unknown, prefix: string, label: string) =>
    coerceList(list).map((r, i) => {
      const c = coerceCheckpoint(r, `${prefix}${i + 1}`, used, lesson)
      if (!c) dropped.push(`${label} #${i + 1}: unknown kind or no prompt`)
      return c
    }).filter((x): x is PracticeCheckpoint => x !== null)

  return {
    pack: {
      lessonKey: lesson.key,
      skills: [...lesson.takeaways],
      prePost,
      flashcards,
      checkpoints: cps(o.checkpoints, 'c', 'checkpoint'),
      finalPool: cps(o.finalPool, 'x', 'final case'),
    },
    dropped,
  }
}

// ── Deterministic checks (no AI) ─────────────────────────────────────────────

function allCheckpoints(pack: PracticePack): PracticeCheckpoint[] {
  return [...pack.checkpoints, ...pack.finalPool]
}

/** Every reviewable item id, in display order. Checklist points are part of their checkpoint. */
export function itemIds(pack: PracticePack): string[] {
  return [
    ...pack.prePost.map(p => p.id),
    ...pack.flashcards.map(f => f.id),
    ...pack.checkpoints.map(c => c.id),
    ...pack.finalPool.map(c => c.id),
  ]
}

/** "c2.p1" -> "c2". Findings on a checklist point belong to their checkpoint. */
export function parentItemId(itemId: string): string {
  return itemId.split('.')[0]
}

export function localChecks(pack: PracticePack, lesson: PracticeLessonInput): PracticeFinding[] {
  const out: PracticeFinding[] = []
  const add = (itemId: string, severity: FindingSeverity, code: FindingCode, note: string) =>
    out.push({ itemId, severity, code, note, by: 'local' })
  const skillCount = pack.skills.length

  const seen = new Set<string>()
  for (const id of itemIds(pack)) {
    if (seen.has(id)) add(id, 'error', 'duplicate', `Id "${id}" is used twice.`)
    seen.add(id)
  }

  if (pack.prePost.length !== 2) add('pack', 'warn', 'structure', `Expected 2 before/after questions, got ${pack.prePost.length}.`)
  for (const q of pack.prePost) {
    if (q.keyPoints.length === 0) add(q.id, 'error', 'missing', 'No key points: the answer cannot be checked.')
  }

  if (pack.flashcards.length < 6) add('pack', 'warn', 'structure', `Only ${pack.flashcards.length} flashcards (6-10 expected).`)
  const covered = new Set(pack.flashcards.map(f => f.skill))
  for (let s = 0; s < skillCount; s++) {
    if (!covered.has(s)) add('pack', 'warn', 'missing', `No flashcard trains skill ${s + 1}: "${pack.skills[s]}".`)
  }
  for (const f of pack.flashcards) {
    if (f.keywords.length === 0) add(f.id, 'warn', 'missing', 'No keywords: the "you said you knew it" check cannot run.')
    else if (!f.keywords.some(k => k.split('|').some(w => norm(f.back).includes(norm(w))))) {
      add(f.id, 'warn', 'structure', 'None of the keywords appears in the answer on the back.')
    }
  }

  const kinds = pack.checkpoints.map(c => c.kind)
  for (const k of CHECK_KINDS) {
    if (!kinds.includes(k)) add('pack', 'warn', 'structure', `No practice checkpoint of kind "${k}".`)
  }
  if (pack.finalPool.length < 3) add('pack', 'warn', 'structure', `Final pool has ${pack.finalPool.length} cases; 3 or more are needed so neighbours get different cases.`)

  for (const c of allCheckpoints(pack)) {
    if (c.checklist.length !== 3) add(c.id, 'error', 'structure', `Checklist has ${c.checklist.length} points, not 3.`)
    if (c.kind !== 'explain' && !c.caseText) add(c.id, 'error', 'missing', 'No case text.')
    if (c.kind === 'task' && !c.starter) add(c.id, 'warn', 'missing', 'Task without a half-finished starter (completion task).')
    if (c.kind === 'decide_why') {
      if (c.options.length < 2) add(c.id, 'error', 'structure', 'Needs at least 2 options.')
      if (c.correctOption == null) add(c.id, 'error', 'range', 'No valid correct option.')
    }
    for (const p of c.checklist) {
      const pid = `${c.id}.${p.id}`
      if (p.skill < 0 || p.skill >= skillCount) add(pid, 'error', 'range', 'Skill number out of range.')
      if (p.hints.length < 2) add(pid, 'error', 'missing', `Only ${p.hints.length} hint(s); 2-3 needed.`)
      if (p.hints.length > 3) add(pid, 'warn', 'structure', `${p.hints.length} hints; 3 is the maximum.`)
      if (!p.workedStep) add(pid, 'error', 'missing', 'No worked step.')
      const n = norm(p.workedStep)
      p.hints.forEach((h, i) => {
        if (n && norm(h) === n) add(pid, 'warn', 'leak', `Hint ${i + 1} is the worked step itself.`)
        else if (norm(p.text).length > 12 && norm(h).includes(norm(p.text))) add(pid, 'warn', 'leak', `Hint ${i + 1} repeats the expected answer.`)
      })
    }
  }

  // Answer positions: if the correct option always sits in the same place, it can be guessed
  // (the platform found 73 % on position 2 in one course and balanced it before publish).
  const positions = allCheckpoints(pack).filter(c => c.kind === 'decide_why' && c.correctOption != null).map(c => c.correctOption)
  if (positions.length >= 3 && new Set(positions).size === 1) {
    add('pack', 'warn', 'guessable', `The correct option is always number ${(positions[0] ?? 0) + 1}.`)
  }

  const practiceCases = new Set(pack.checkpoints.map(c => norm(c.caseText)).filter(Boolean))
  for (const x of pack.finalPool) {
    if (x.caseText && practiceCases.has(norm(x.caseText))) add(x.id, 'warn', 'copyable', 'Same case as a practice checkpoint.')
  }

  // Unknown beat for a flashcard (coercion clamps, but an empty lesson has none).
  if (lesson.beats.length === 0 && pack.flashcards.length) add('pack', 'error', 'range', 'Lesson has no beats to place flashcards after.')
  return out
}

// ── Verification (second model pass) ─────────────────────────────────────────

export const VERIFY_TOOL = {
  name: 'submit_review',
  description: 'Report problems in a practice draft. List only items with a problem.',
  input_schema: {
    type: 'object',
    properties: {
      findings: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            itemId: { type: 'string', description: 'Item id, or "<checkpoint id>.<point id>" for a checklist point.' },
            code: { type: 'string', enum: ['unsupported', 'wrong', 'leak', 'unclear'] },
            severity: { type: 'string', enum: ['error', 'warn'] },
            note: { type: 'string', description: 'One short sentence for the teacher.' },
          },
          required: ['itemId', 'code', 'severity', 'note'],
        },
      },
    },
    required: ['findings'],
  },
}

const VERIFY_SYSTEM = `You check a draft of practice items for one lesson before a teacher reviews it. Learners are beginners in Kenya with English as a second language.

Report an item ONLY if it has one of these problems:
- unsupported: it states a fact, number, rule or price that is not in the lesson text (severity error).
- wrong: the answer, the correct option, a key point or a worked step is wrong according to the lesson text (severity error).
- leak: the prompt, the case or a hint already gives away what the learner is supposed to produce (severity warn; error if a hint states the full answer).
- unclear: a beginner would not understand what to do (severity warn).

Do not report style preferences. Do not rewrite items. If nothing is wrong, return an empty list.`

/** The draft as compact JSON without fields that do not need checking. */
function draftForReview(pack: PracticePack): string {
  return JSON.stringify({
    prePost: pack.prePost,
    flashcards: pack.flashcards.map(({ id, front, back }) => ({ id, front, back })),
    checkpoints: pack.checkpoints,
    finalPool: pack.finalPool,
  })
}

export function buildVerifyPrompt(lesson: PracticeLessonInput, pack: PracticePack): Prompt {
  return {
    system: VERIFY_SYSTEM,
    user: `${lessonMaterial(lesson)}\n\nDRAFT TO CHECK:\n${draftForReview(pack)}\n\nCall ${VERIFY_TOOL.name}.`,
  }
}

export function coerceVerification(input: Record<string, unknown> | null, pack: PracticePack): PracticeFinding[] {
  const known = new Set(itemIds(pack))
  const codes: FindingCode[] = ['unsupported', 'wrong', 'leak', 'unclear']
  return coerceList(asObject(input).findings).map((r): PracticeFinding | null => {
    const f = asObject(r)
    const itemId = asText(f.itemId)
    const code = asText(f.code) as FindingCode
    // A finding on an id the draft does not have cannot be shown next to anything.
    if (!itemId || !known.has(parentItemId(itemId)) || !codes.includes(code)) return null
    return {
      itemId,
      code,
      severity: asText(f.severity) === 'error' ? 'error' : 'warn',
      note: asText(f.note) || code,
      by: 'ai',
    }
  }).filter((x): x is PracticeFinding => x !== null)
}

// ── Review ───────────────────────────────────────────────────────────────────

export type ReviewDecision = 'pending' | 'approved' | 'rejected'

/** Findings grouped by the item they are shown next to. */
export function findingsByItem(findings: PracticeFinding[]): Map<string, PracticeFinding[]> {
  const m = new Map<string, PracticeFinding[]>()
  for (const f of findings) {
    const key = parentItemId(f.itemId)
    m.set(key, [...(m.get(key) ?? []), f])
  }
  return m
}

/** Approved items that still carry an error: these block saving. */
export function blockingItems(pack: PracticePack, decisions: Record<string, ReviewDecision>, findings: PracticeFinding[]): string[] {
  const byItem = findingsByItem(findings)
  return itemIds(pack).filter(id => decisions[id] === 'approved' && (byItem.get(id) ?? []).some(f => f.severity === 'error'))
}

/** What gets saved: only items a person approved. */
export function approvedPack(pack: PracticePack, decisions: Record<string, ReviewDecision>): PracticePack {
  const ok = (id: string) => decisions[id] === 'approved'
  return {
    lessonKey: pack.lessonKey,
    skills: pack.skills,
    prePost: pack.prePost.filter(x => ok(x.id)),
    flashcards: pack.flashcards.filter(x => ok(x.id)),
    checkpoints: pack.checkpoints.filter(x => ok(x.id)),
    finalPool: pack.finalPool.filter(x => ok(x.id)),
  }
}

/** Saved file shape. `reviewedAt` comes from the caller (no clock in this module). */
export interface SavedPracticePack {
  version: 1
  reviewedAt: string
  pack: PracticePack
}

export function parseSavedPack(raw: unknown, lessonKey: string): SavedPracticePack | null {
  const o = asObject(raw)
  const p = asObject(o.pack)
  if (o.version !== 1 || asText(p.lessonKey) !== lessonKey) return null
  return o as unknown as SavedPracticePack
}
