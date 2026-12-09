// Tests for the practice generator's pure part (src/lib/practicePrompts.ts).
// Run:  npx tsx tools/course-quality/practicePrompts.test.ts
// No key, no network: this covers what happens with incomplete or malformed model answers.
import {
  coercePracticePack, coerceVerification, localChecks, buildPracticePrompt, buildVerifyPrompt,
  approvedPack, blockingItems, findingsByItem, parentItemId, itemIds, parseSavedPack,
  PRACTICE_TOOL, type PracticeLessonInput, type PracticePack,
} from '../../src/lib/practicePrompts'

let fail = 0
function chk(name: string, ok: boolean, info?: unknown) {
  if (!ok) fail++
  console.log((ok ? '  OK   ' : '  BAD  ') + name + (ok ? '' : ' ' + JSON.stringify(info)))
}

const lesson: PracticeLessonInput = {
  key: 'm1l1',
  title: 'Invisible guests',
  summary: 'Temperature and time.',
  beats: [
    { title: 'Intro', body: 'Bacteria are invisible.' },
    { title: 'Needs', body: 'Bacteria need food, moisture, warmth and time.' },
    { title: 'Danger zone', body: 'Between **5 °C and 60 °C** bacteria multiply fast.' },
  ],
  takeaways: ['Bacteria need food, moisture, warmth and time.', 'The danger zone is 5 °C to 60 °C.', 'Cold does not kill bacteria.'],
  misconceptions: ['The fridge kills bacteria.'],
  quiz: [{ q: 'Danger zone?', opts: ['5-60', '0-20'], a: 0, fb: 'Between 5 and 60.' }],
}

const point = (id: string, skill = 1) => ({
  id, text: `Point ${id} about the zone`, skill, hints: ['Look at the temperature.', 'Which zone is it in?'], workedStep: `Worked ${id}.`,
})
const cp = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id, kind, title: `T ${id}`, prompt: `Do ${id}`, caseText: kind === 'explain' ? '' : `Case ${id}`,
  options: [], correctOption: -1, starter: '', checklist: [point('p1'), point('p2'), point('p3', 2)], ...extra,
})
const good = {
  prePost: [
    { id: 'pre1', question: 'What is the danger zone?', keyPoints: ['5 to 60 °C'], skill: 1 },
    { id: 'pre2', question: 'Does cold kill bacteria?', keyPoints: ['no, slows'], skill: 2 },
  ],
  flashcards: Array.from({ length: 6 }, (_, i) => ({
    id: `f${i + 1}`, front: `Q${i}`, back: `Answer with 60 °C ${i}`, keywords: ['60'], skill: i % 3, source: 'takeaway', afterBeat: 2,
  })),
  checkpoints: [
    cp('c1', 'explain'),
    cp('c2', 'decide_why', { options: ['Serve', 'Reheat', 'Throw away'], correctOption: 2 }),
    cp('c3', 'task', { starter: 'Log: rice 40 °C, ...' }),
    cp('c4', 'spot_mistake'),
  ],
  finalPool: [
    cp('x1', 'decide_why', { options: ['A', 'B', 'C'], correctOption: 0 }),
    cp('x2', 'decide_why', { options: ['A', 'B', 'C'], correctOption: 1 }),
    cp('x3', 'explain'),
  ],
}

console.log('== Prompt')
const pr = buildPracticePrompt(lesson)
chk('system prompt has no lesson content (cacheable across lessons)', !pr.system.includes('Invisible guests') && !pr.system.includes('m1l1'))
chk('user prompt carries the lesson text', pr.user.includes('Between **5 °C and 60 °C**'))
chk('beats and skills are numbered', pr.user.includes('[beat 2]') && pr.user.includes('[skill 1]'))
chk('quiz answer is given as fact, not as a question to copy', pr.user.includes('correct: 5-60'))
chk('tool name is in the instruction', pr.user.includes(PRACTICE_TOOL.name))

console.log('== Coercion: clean answer')
const { pack, dropped } = coercePracticePack(good, lesson)
chk('nothing dropped', dropped.length === 0, dropped)
chk('4 checkpoints, 3 final cases, 6 cards, 2 pre/post', pack.checkpoints.length === 4 && pack.finalPool.length === 3 && pack.flashcards.length === 6 && pack.prePost.length === 2)
chk('skills are the takeaways', pack.skills.length === 3 && pack.skills[1].includes('5 °C'))
chk('correct option kept for decide_why', pack.checkpoints[1].correctOption === 2)
chk('correct option null for explain (-1 in)', pack.checkpoints[0].correctOption === null)
chk('clean pack has no local errors', !localChecks(pack, lesson).some(f => f.severity === 'error'), localChecks(pack, lesson))

console.log('== Coercion: messy answer')
const messy = coercePracticePack({
  prePost: JSON.stringify([{ question: 'Q?', keyPoints: 'not a list', skill: '7' }]),
  flashcards: [
    { id: 'f1', front: 'A', back: 'B', keywords: ['B'], skill: 0, source: 'nonsense', afterBeat: 99 },
    { id: 'f1', front: 'dup id', back: 'x', keywords: [] },
    { front: '', back: 'no front' },
    { front: { obj: 1 }, back: 'object front' },
  ],
  checkpoints: [
    { kind: 'quiz', prompt: 'unknown kind' },
    { kind: 'decide_why', prompt: 'P', options: ['a', 'b'], correctOption: 5, checklist: [{ text: 'only one', hints: 'x' }] },
    { kind: 'task', prompt: '', checklist: [] },
  ],
  finalPool: 'garbage',
}, lesson)
chk('JSON-string list is parsed (prePost)', messy.pack.prePost.length === 1)
chk('skill "7" clamped into range', messy.pack.prePost[0].skill === 2)
chk('non-list keyPoints become []', messy.pack.prePost[0].keyPoints.length === 0)
chk('unknown source falls back to beat', messy.pack.flashcards[0].source === 'beat')
chk('afterBeat clamped to last beat', messy.pack.flashcards[0].afterBeat === 2)
chk('duplicate id made unique', messy.pack.flashcards[1].id !== messy.pack.flashcards[0].id, messy.pack.flashcards.map(f => f.id))
chk('cards without front or back are dropped and named', messy.pack.flashcards.length === 2 && messy.dropped.filter(d => d.startsWith('flashcard')).length === 2, messy.dropped)
chk('unknown kind and empty prompt dropped and named', messy.pack.checkpoints.length === 1 && messy.dropped.filter(d => d.startsWith('checkpoint')).length === 2, messy.dropped)
chk('out-of-range correct option becomes null', messy.pack.checkpoints[0].correctOption === null)
chk('garbage final pool becomes []', messy.pack.finalPool.length === 0)
chk('null input gives an empty pack, no throw', coercePracticePack(null, lesson).pack.flashcards.length === 0)

console.log('== Local checks')
const lc = localChecks(messy.pack, lesson)
const has = (itemId: string, code: string) => lc.some(f => f.itemId === itemId && f.code === code)
const cId = messy.pack.checkpoints[0].id
chk('checklist with 1 point is an error', lc.some(f => f.itemId === cId && f.code === 'structure' && f.severity === 'error'))
chk('missing correct option is an error', has(cId, 'range'))
chk('point with 1 hint is an error', has(`${cId}.p1`, 'missing'))
chk('missing kinds are reported on the pack', lc.filter(f => f.itemId === 'pack' && f.note.includes('No practice checkpoint')).length === 3)
chk('empty final pool is reported', lc.some(f => f.itemId === 'pack' && f.note.includes('Final pool')))
chk('pre/post without key points is an error', lc.some(f => f.code === 'missing' && f.itemId === messy.pack.prePost[0].id && f.severity === 'error'))

const leaky: PracticePack = structuredClone(pack)
leaky.checkpoints[0].checklist[0].hints = ['Worked p1.', 'Point p1 about the zone, think again']
const lk = localChecks(leaky, lesson)
chk('hint equal to the worked step is a leak', lk.some(f => f.itemId === 'c1.p1' && f.code === 'leak' && f.note.includes('Hint 1')))
chk('hint repeating the expected answer is a leak', lk.some(f => f.itemId === 'c1.p1' && f.code === 'leak' && f.note.includes('Hint 2')))

const same: PracticePack = structuredClone(pack)
for (const c of [...same.checkpoints, ...same.finalPool]) if (c.kind === 'decide_why') c.correctOption = 0
chk('correct option always in the same place is guessable', localChecks(same, lesson).some(f => f.code === 'guessable'))
const copy: PracticePack = structuredClone(pack)
copy.finalPool[0].caseText = copy.checkpoints[1].caseText
chk('final case equal to a practice case is copyable', localChecks(copy, lesson).some(f => f.itemId === 'x1' && f.code === 'copyable'))
const noKw: PracticePack = structuredClone(pack)
noKw.flashcards[0].keywords = ['banana']
chk('keyword missing from the back is reported', localChecks(noKw, lesson).some(f => f.itemId === 'f1' && f.code === 'structure'))
const uncovered: PracticePack = structuredClone(pack)
uncovered.flashcards.forEach(f => { f.skill = 0 })
chk('skill without a flashcard is reported', localChecks(uncovered, lesson).some(f => f.itemId === 'pack' && f.note.includes('skill 2')))

console.log('== Verification')
const vp = buildVerifyPrompt(lesson, pack)
chk('verify prompt carries lesson and draft', vp.user.includes('Danger zone') && vp.user.includes('"c2"'))
chk('verify prompt leaves flashcard keywords out', !vp.user.includes('"keywords"'))
const ver = coerceVerification({
  findings: [
    { itemId: 'c2.p1', code: 'unsupported', severity: 'error', note: 'Says 70 °C, not in the lesson.' },
    { itemId: 'zz9', code: 'wrong', severity: 'error', note: 'unknown item' },
    { itemId: 'f2', code: 'style', severity: 'warn', note: 'unknown code' },
    { itemId: 'f3', code: 'unclear', severity: 'loud', note: '' },
  ],
}, pack)
chk('valid finding kept, marked ai', ver.length === 2 && ver[0].by === 'ai' && ver[0].code === 'unsupported')
chk('finding on unknown item dropped', !ver.some(f => f.itemId === 'zz9'))
chk('unknown severity becomes warn, empty note filled', ver[1].severity === 'warn' && ver[1].note === 'unclear')
chk('string findings list parsed', coerceVerification({ findings: JSON.stringify([{ itemId: 'f1', code: 'leak', severity: 'warn', note: 'n' }]) }, pack).length === 1)

console.log('== Review and save')
chk('point finding belongs to its checkpoint', parentItemId('c2.p1') === 'c2' && findingsByItem(ver).get('c2')?.length === 1)
const decisions = Object.fromEntries(itemIds(pack).map(id => [id, 'approved' as const]))
chk('approved item with an error blocks saving', blockingItems(pack, decisions, ver).join() === 'c2')
const withC2Rejected = { ...decisions, c2: 'rejected' as const, f1: 'pending' as const }
chk('rejected item no longer blocks', blockingItems(pack, withC2Rejected, ver).length === 0)
const saved = approvedPack(pack, withC2Rejected)
chk('only approved items are saved', !saved.checkpoints.some(c => c.id === 'c2') && !saved.flashcards.some(f => f.id === 'f1') && saved.checkpoints.length === 3)
chk('saved pack keeps lesson key and skills', saved.lessonKey === 'm1l1' && saved.skills.length === 3)
chk('saved file for another lesson is rejected', parseSavedPack({ version: 1, reviewedAt: 'x', pack: saved }, 'm1l2') === null)
chk('saved file for this lesson is accepted', parseSavedPack({ version: 1, reviewedAt: 'x', pack: saved }, 'm1l1') !== null)

console.log(fail ? `\n${fail} FAILED` : '\nall OK')
process.exit(fail ? 1 : 0)
