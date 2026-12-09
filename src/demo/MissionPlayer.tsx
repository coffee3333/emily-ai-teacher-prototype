/* Demo mission player.
 *
 * A compact re-build of the Emmanuel wiring in LE Platform src/pages/portal/StudentCoursePlayer.tsx
 * (origin/staging, 3,435 lines, needs the database). It uses the copied Emmanuel components
 * unchanged and reproduces the platform's decisions:
 *   - courses.prof_role: 'lead' (he speaks each card on open, bold board terms light up when he
 *     says them, Learn/Try/Check/Done phases, play bar at the bottom) or 'assist' (he waits).
 *   - Continue is click-only, never automatic (Nils, 2026-10-19).
 *   - Gating: the lab must report a result, the quiz needs gating_quiz_min (60 %).
 *   - Wide screens: Prof. Emmanuel in a sticky sidebar (38 %, 32 % on lab/quiz). Below lg: a
 *     compact stage on the card and the same sidebar component as full screen.
 * Not rebuilt: card_pos persistence, item exposure timing, help request, submissions/workbook.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowLeft, ArrowRight, Check, FlaskConical, HelpCircle, BookOpen, Trophy, MessageCircle, Layers, RotateCcw, PenLine, ClipboardCheck, Library, ExternalLink, PlayCircle, FileText, GraduationCap } from 'lucide-react'
import { useLang } from '../contexts/LanguageContext'
import { useMediaQuery } from '../lib/useMediaQuery'
import { boardKeywords, isYourTurnKind, leadPhaseFor, sameTerm, spokenKeyword, type ProfRole } from '../lib/profLead'
// PROTOTYPE (Team 2): Emily mood state machine and pre-recorded reaction voice.
import { moodForEvent, pickReaction, type Emotion, type LessonEvent } from '../lib/emilyMoods'
import { sayReaction, stopReaction } from '../lib/reactionVoice'
import { dueCues, emitAccent } from '../lib/emilyAccent'
import { PracticeCard, SkillMap, SlideBoard, type PracticeEvent, type PracticeResult } from './LessonExtras'
// PROTOTYPE (Team 2): combined final exam (choice + choose-and-explain + written), graded by the backend.
import { FinalExam } from './FinalExam'
import { learnerSeed, mergeSkill, type SkillState } from './lessonState'
import { buildLearningAssistantContext } from '../lib/ai'
import { useProfConversation, type Speakable } from '../components/course/useProfConversation'
import ProfSidebar from '../components/course/ProfSidebar'
import { ProfessorCard } from '../components/course/ProfessorCard'
import ProfFace from '../components/course/ProfFace'
import SceneFrame from '../components/SceneFrame'
import QuizGame, { type GameResult } from './QuizGame'
import { listForSpeech, missingKeywords } from '../lib/keywordCheck'
import type { DemoCard, DemoNarration } from './mission'
import { useLesson } from './lessonContext'

const STUDENT_ID = 'demo-student'

function nodeText(n: React.ReactNode): string {
  if (n == null || typeof n === 'boolean') return ''
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(nodeText).join('')
  if (typeof n === 'object' && 'props' in n) return nodeText((n as { props: { children?: React.ReactNode } }).props.children)
  return ''
}
/** Same as LeadTerm in the platform player: the bold term he said last lights up gold. */
function LeadTerm({ active, children }: { active: string | null; children?: React.ReactNode }) {
  const on = sameTerm(active, nodeText(children))
  return <strong className={`transition-colors duration-300 ${on ? 'bg-brand-gold text-on-gold px-1 -mx-1' : ''}`}>{children}</strong>
}

// PROTOTYPE (Team 2): added Layers icon for in-lesson question ("flash") cards.
const KIND_ICON = { text: BookOpen, flash: Layers, lab: FlaskConical, quiz: HelpCircle, badge: Trophy, practice: PenLine, final: ClipboardCheck, resources: Library } as const
const RESOURCE_ICON = { video: PlayCircle, article: FileText, book: BookOpen, course: GraduationCap } as const
const RESOURCE_LABEL = { video: 'Video', article: 'Reading', book: 'Book', course: 'Course' } as const

// PROTOTYPE (Team 2): runtime queue entries and per-instance state for question ("flash") cards.
type FlashRating = 'knew' | 'almost' | 'not_yet'
interface FlashState {
  answer: string
  choice: number | null
  checked: boolean
  rating: FlashRating | null
  requeued: boolean
}
interface QueueItem {
  uid: string
  originId: number
  attempt: number
  card: DemoCard
}
const EMPTY_FLASH: FlashState = { answer: '', choice: null, checked: false, rating: null, requeued: false }
function initialQueue(cards: DemoCard[]): QueueItem[] {
  return cards.map((card, i) => ({ uid: `c${i}`, originId: i, attempt: 1, card }))
}

// PROTOTYPE (Team 2): map card type (and explain-again jump) to Emily's entry lesson event.
function entryEventForCard(card: DemoCard, explainingAgain: boolean): LessonEvent {
  if (card.kind === 'text' || card.kind === 'resources') return explainingAgain ? 'explain-again' : 'card-learn'
  if (card.kind === 'flash') return 'flash-open'
  if (card.kind === 'quiz' || card.kind === 'final') return 'quiz-open'
  if (card.kind === 'practice') return 'flash-open'
  if (card.kind === 'badge') return 'badge'
  return 'lab-open'
}

export default function MissionPlayer({ profRole, resetKey }: { profRole: ProfRole; resetKey: number }) {
  const { t, lang } = useLang()
  // PROTOTYPE (Team 2): the lesson comes from the route (LessonContext) instead of module globals.
  const { mission: MISSION, body: LESSON_BODY, narrationFor } = useLesson()
  // PROTOTYPE (Team 2): keep card queue in state so "Not yet" can re-queue a card later in the lesson.
  const [queue, setQueue] = useState<QueueItem[]>(() => initialQueue(MISSION.cards))
  const [idx, setIdx] = useState(0)
  const [flashStates, setFlashStates] = useState<Record<string, FlashState>>({})
  const [requeueCounts, setRequeueCounts] = useState<Record<number, number>>({})
  const [returnToFlashIdx, setReturnToFlashIdx] = useState<number | null>(null)
  const [replayNonce, setReplayNonce] = useState(0)
  const [labReported, setLabReported] = useState(false)
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const [quizIdx, setQuizIdx] = useState(0)
  const [quizResult, setQuizResult] = useState<{ correct: number; total: number; score: number; wrong: number[] } | null>(null)
  const [quizSpeak, setQuizSpeak] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [full, setFull] = useState(false)
  const [focusKey] = useState(0)
  const [spokenTerm, setSpokenTerm] = useState<{ card: string; term: string } | null>(null)
  const [leadBarEl, setLeadBarEl] = useState<HTMLDivElement | null>(null)
  const wide = useMediaQuery('(min-width: 1024px)')
  // PROTOTYPE (Team 2): single mood state driven by moodForEvent with optional timed follow-up mood.
  const [mood, setMood] = useState<Emotion>(() => moodForEvent(entryEventForCard(MISSION.cards[0], false)).mood)
  const [moodHold, setMoodHold] = useState<{ ms: number; then: Emotion } | null>(() => {
    const spec = moodForEvent(entryEventForCard(MISSION.cards[0], false))
    return spec.holdMs !== null && spec.then ? { ms: spec.holdMs, then: spec.then } : null
  })
  const [seenMoodSig, setSeenMoodSig] = useState(() => `${resetKey}:${MISSION.key}:c0`)
  const spokenCardRef = useRef<string | null>(null)
  const firedMoodsRef = useRef<Set<number>>(new Set())
  // PROTOTYPE (Team 2): practice / final check / skill map / slide reveal state.
  const [practiceDone, setPracticeDone] = useState<Record<string, boolean>>({})
  const [finalScore, setFinalScore] = useState<number | null>(null)
  const [finalNarration, setFinalNarration] = useState<DemoNarration | null>(null)
  const [skillStates, setSkillStates] = useState<Record<number, SkillState>>({})
  const [reveal, setReveal] = useState<{ key: string; chars: number; done: boolean }>({ key: '', chars: 0, done: false })
  const [seed] = useState(learnerSeed)

  const fireMood = useCallback((event: LessonEvent) => {
    const spec = moodForEvent(event)
    setMood(spec.mood)
    setMoodHold(spec.holdMs !== null && spec.then ? { ms: spec.holdMs, then: spec.then } : null)
  }, [])

  // "Start the mission again" from the header.
  const [seenReset, setSeenReset] = useState(resetKey)
  if (seenReset !== resetKey) {
    setSeenReset(resetKey)
    setIdx(0); setLabReported(false); setAnswers({}); setQuizIdx(0); setQuizResult(null); setFull(false); setCollapsed(false)
    // PROTOTYPE (Team 2): reset runtime queue, flashcard state, and Emily's mood on restart.
    setQueue(initialQueue(MISSION.cards)); setFlashStates({}); setRequeueCounts({}); setReturnToFlashIdx(null); setReplayNonce(0)
    setPracticeDone({}); setFinalScore(null); setFinalNarration(null); setSkillStates({}); setReveal({ key: '', chars: 0, done: false })
    const firstSpec = moodForEvent(entryEventForCard(MISSION.cards[0], false))
    setSeenMoodSig(`${resetKey}:${MISSION.key}:c0`)
    setMood(firstSpec.mood)
    setMoodHold(firstSpec.holdMs !== null && firstSpec.then ? { ms: firstSpec.holdMs, then: firstSpec.then } : null)
  }

  const cards = useMemo(() => queue.map(q => q.card), [queue])
  const item = queue[idx]
  const card = item.card
  const flashState = card.kind === 'flash' ? (flashStates[item.uid] ?? EMPTY_FLASH) : EMPTY_FLASH
  const isFlashChecked = card.kind === 'flash' && flashState.checked
  const slideKey = `${MISSION.key}:${item.uid}`
  const cardKey = `${slideKey}${isFlashChecked ? ':back' : ''}:${replayNonce}`
  // PROTOTYPE (Team 2): update Emily's mood when entering a new card (and reset hold timer).
  const moodSig = `${resetKey}:${slideKey}`
  if (seenReset === resetKey && seenMoodSig !== moodSig) {
    setSeenMoodSig(moodSig)
    setFinalNarration(null)
    const spec = moodForEvent(entryEventForCard(card, card.kind === 'text' && returnToFlashIdx !== null))
    setMood(spec.mood)
    setMoodHold(spec.holdMs !== null && spec.then ? { ms: spec.holdMs, then: spec.then } : null)
  }
  useEffect(() => {
    if (!moodHold) return
    const id = window.setTimeout(() => {
      setMood(moodHold.then)
      setMoodHold(null)
    }, moodHold.ms)
    return () => window.clearTimeout(id)
  }, [moodHold])
  useEffect(() => {
    stopReaction()
    return () => { stopReaction() }
  }, [moodSig])
  const profOn = profRole !== 'off'
  const profColumn = profOn && wide
  const profLead = profRole === 'lead' && profColumn
  const leadBarOn = profLead && !collapsed && !full

  // PROTOTYPE (Team 2): on a flash card, switch narration from front to back after Check;
  // on Quiz, speak only the short intro until submitted; on Final check, play Emily's AI feedback once generated.
  const narration = card.kind === 'flash'
    ? narrationFor(isFlashChecked ? card.back : card.front)
    : card.kind === 'quiz'
      ? (quizResult ? null : card.narration ?? null)
      : card.kind === 'final' && finalNarration
        ? finalNarration
        : 'narration' in card ? card.narration : null
  // Quiz: before grading, button can read the visible active question; afterwards, auto-speak short result.
  const speakable: Speakable | null = card.kind === 'quiz'
    ? quizResult
      ? {
          key: `result:${quizResult.score}`, kind: 'result',
          script: [
            `Your score: ${quizResult.score} percent, ${quizResult.correct} of ${quizResult.total}.`,
            ...quizResult.wrong.slice(0, 2).map(i => `Question ${i + 1}: ${card.questions[i].fb}`),
          ].join(' '),
        }
      : card.mode === 'game' ? null : (() => {
          const i = Math.max(0, Math.min(card.questions.length - 1, quizIdx))
          const q = card.questions[i]
          return { key: `q:${i}:${quizSpeak}`, kind: 'question' as const, script: `Question ${i + 1}. ${q.q} ${q.opts.map((o, k) => `Option ${k + 1}: ${o}.`).join(' ')}` }
        })()
    : null

  const conv = useProfConversation({ cardKey, lang, narration, speakable, autoPlay: profLead && !collapsed })

  const keywords = useMemo(() => (profRole === 'lead' && card.kind === 'text' ? boardKeywords(card.body) : []), [profRole, card])
  const activeTerm = spokenTerm && spokenTerm.card === cardKey ? spokenTerm.term : null
  // PROTOTYPE (Team 2): track card narration start/end so finishing a text card triggers card-learn-done.
  const spokenKey = `${resetKey}:${cardKey}`
  const handleSpoken = (sp: { before: string; word: string } | null) => {
    if (sp) {
      const freshCard = spokenCardRef.current !== spokenKey
      if (freshCard) {
        spokenCardRef.current = spokenKey
        stopReaction()
        firedMoodsRef.current = new Set() // PROTOTYPE (Team 2): a replay fires the mood cues again
      }
      if (!conv.answering) {
        // PROTOTYPE (Team 2): reset reveal progress when narration starts/replays so slides always advance in sync with speech.
        setReveal(r => (freshCard || r.key !== slideKey
          ? { key: slideKey, chars: sp.before.length, done: false }
          : (sp.before.length > r.chars ? { ...r, chars: sp.before.length } : r)))
      }
      // PROTOTYPE (Team 2): emotions bound to the voice. When the spoken text reaches a word marked
      // in the lesson JSON (beats[].moods / cues[].mood), Emily shows that emotion for a moment.
      const moodCues = narration?.moods
      if (moodCues?.length && !conv.answering) {
        for (const i of dueCues(moodCues, sp.before.length, firedMoodsRef.current)) {
          firedMoodsRef.current.add(i)
          emitAccent(moodCues[i].mood, moodCues[i].ms)
        }
      }
      if (!keywords.length) return
      const k = spokenKeyword(sp.before, sp.word, keywords)
      if (k && !(spokenTerm?.card === cardKey && sameTerm(spokenTerm.term, k))) setSpokenTerm({ card: cardKey, term: k })
      return
    }
    if (spokenCardRef.current === spokenKey) {
      spokenCardRef.current = null
      setReveal(r => (r.key === slideKey ? { ...r, done: true } : r))
      if (card.kind === 'text' && !conv.answering) {
        fireMood('card-learn-done')
      }
    }
  }

  const labCard = cards.find((c): c is Extract<DemoCard, { kind: 'lab' }> => c.kind === 'lab')
  const context = useMemo(() => buildLearningAssistantContext({
    courseTitle: MISSION.courseTitle,
    moduleTitle: MISSION.moduleTitle,
    lesson: { title: MISSION.title, body: LESSON_BODY, activity: labCard?.caption ?? null, key_takeaways: MISSION.takeaways },
    progress: { completed: 0, total: 9 },
    // PROTOTYPE (Team 2): lesson and card for the Emily backend; it reads the card text from its own copy.
    tutor: { lessonId: MISSION.id, cardRef: card.ref ?? null, revealed: isFlashChecked },
    card: {
      position: idx + 1, total: cards.length, kind: card.kind, title: card.title,
      // Quiz: deliberately no text (platform rule), so he cannot be asked for the answer key.
      // PROTOTYPE (Team 2): flash card sends only front before Check (never back); after Check the back may be included.
      text: card.kind === 'text' ? card.body
        : card.kind === 'lab' ? card.caption
        : card.kind === 'flash' ? (isFlashChecked ? `Question: ${card.front}\nAnswer: ${card.back}` : card.front)
        // PROTOTYPE (Team 2): practice = task and case only (hints come from the prepared ladder, never the
        // worked step); final check = she must not help, so the assistant only knows it is the final check.
        : card.kind === 'practice' ? `Practice task: ${card.cp.prompt}${card.cp.caseText ? `\nCase: ${card.cp.caseText}` : ''}\nGive only a small hint, never the answer.`
        : card.kind === 'final' ? 'This is the final exam. The learner must work alone: do not help with the answers, only encourage.'
        : card.kind === 'resources' ? `Optional links for after the lesson:\n${card.items.map(r => `- ${r.title} (${r.kind})`).join('\n')}`
        : null,
    },
    status: {
      openRequirements: [
        // PROTOTYPE: only lessons that have a lab require one (the pilot lesson has none yet).
        ...(labCard && !labReported ? [`finish the lab "${labCard.title}" and let it report your result`] : []),
        ...(!quizResult || quizResult.score < MISSION.quizMin ? [`reach at least ${MISSION.quizMin} % in the quiz`] : []),
      ],
      submission: null,
      rework: [],
    },
  }), [MISSION, LESSON_BODY, card, idx, cards, labCard, labReported, quizResult, isFlashChecked])

  // Lab contract: the lab reports its result via postMessage({source:'le-lab', event:'result'}).
  const labFrame = useRef<HTMLIFrameElement>(null)
  const [labHtml, setLabHtml] = useState<string | null>(null)
  const [labHeight, setLabHeight] = useState<number | null>(null)
  const labUrl = card.kind === 'lab' ? card.url : null
  useEffect(() => {
    if (!labUrl) return
    let gone = false
    fetch(labUrl).then(r => r.text()).then(h => { if (!gone) setLabHtml(h) }).catch(() => { if (!gone) setLabHtml('<p>Lab could not be loaded.</p>') })
    return () => { gone = true }
  }, [labUrl])
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== labFrame.current?.contentWindow) return
      const d = e.data as { source?: string; event?: string; height?: number }
      if (d?.source !== 'le-lab') return
      if (d.event === 'result') setLabReported(true)
      if (d.event === 'resize' && typeof d.height === 'number') setLabHeight(Math.max(200, Math.min(2400, d.height)))
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  // ?preview=1 = the platform's author preview: gating off (useful for walk-throughs and tests).
  const preview = new URLSearchParams(window.location.search).get('preview') === '1'
  // PROTOTYPE (Team 2): block Continue on a flash card until it has been rated (unless preview mode).
  const blocked = preview ? false
    : card.kind === 'lab' ? !labReported
    : card.kind === 'flash' ? !flashState.rating
    : card.kind === 'practice' ? !practiceDone[item.uid]
    : card.kind === 'final' ? finalScore === null
    : card.kind === 'quiz' ? !quizResult || quizResult.score < MISSION.quizMin
    : false
  const isLast = idx === cards.length - 1
  const go = (n: number) => { setReturnToFlashIdx(null); setIdx(Math.max(0, Math.min(cards.length - 1, n))); window.scrollTo({ top: 0 }) }

  // PROTOTYPE (Team 2): flashcard answer check, keyword hint, self-rating, re-queuing (max 2), and "Explain again".
  // PROTOTYPE (Team 2): keyword groups with several valid wordings; every missing part is named (keywordCheck.ts).
  const missingKeyword = useMemo(() => {
    if (card.kind !== 'flash' || !flashState.checked || !card.keywords.length) return null
    const missing = missingKeywords(flashState.answer, card.keywords, card.keywordsAll ? 'all' : 'any')
    return missing.length ? listForSpeech(missing) : null
  }, [card, flashState.checked, flashState.answer])

  const updateFlashAnswer = (uid: string, answer: string) => {
    setFlashStates(prev => ({ ...prev, [uid]: { ...(prev[uid] ?? EMPTY_FLASH), answer } }))
  }
  const updateFlashChoice = (uid: string, choice: number) => {
    setFlashStates(prev => ({ ...prev, [uid]: { ...(prev[uid] ?? EMPTY_FLASH), choice } }))
  }
  const rateFlash = (currentItem: QueueItem, rating: FlashRating, markChecked = false) => {
    const prevState = flashStates[currentItem.uid] ?? EMPTY_FLASH
    const usedRequeues = requeueCounts[currentItem.originId] ?? 0
    const shouldRequeue = rating === 'not_yet' && !prevState.requeued && usedRequeues < 2

    setFlashStates(prev => ({
      ...prev,
      [currentItem.uid]: {
        ...(prev[currentItem.uid] ?? EMPTY_FLASH),
        checked: (prev[currentItem.uid]?.checked ?? false) || markChecked,
        rating,
        requeued: prevState.requeued || shouldRequeue,
      },
    }))
    // PROTOTYPE (Team 2): trigger Emily's mood and spoken reaction on flashcard self-rating.
    const moodEv: LessonEvent = rating === 'knew' ? 'rate-knew' : rating === 'almost' ? 'rate-almost' : 'rate-notyet'
    const reactionKey = rating === 'knew' ? 'knew' : rating === 'almost' ? 'almost' : 'notyet'
    fireMood(moodEv)
    if (profOn) void sayReaction(pickReaction(reactionKey, idx))

    if (shouldRequeue && currentItem.card.kind === 'flash') {
      const flashCard = currentItem.card
      const nextCount = usedRequeues + 1
      setRequeueCounts(prev => ({ ...prev, [currentItem.originId]: nextCount }))
      setQueue(prev => {
        let nextFlashIdx = -1
        for (let i = idx + 1; i < prev.length; i++) {
          if (prev[i].card.kind === 'flash') { nextFlashIdx = i; break }
        }
        let insertAt: number
        if (nextFlashIdx >= 0) {
          insertAt = nextFlashIdx + 1
        } else {
          const quizIdx = prev.findIndex((q, i) => i > idx && q.card.kind === 'quiz')
          insertAt = quizIdx >= 0 ? quizIdx : prev.length
        }
        const copy: QueueItem = {
          uid: `c${currentItem.originId}-r${nextCount}`,
          originId: currentItem.originId,
          attempt: nextCount + 1,
          card: { ...flashCard, narration: narrationFor(flashCard.front) },
        }
        const next = [...prev.slice(0, insertAt), copy, ...prev.slice(insertAt)]
        return next.map(q =>
          q.card.kind === 'flash' && q.card.beatCard >= insertAt
            ? { ...q, card: { ...q.card, beatCard: q.card.beatCard + 1 } }
            : q,
        )
      })
    }
  }
  const checkFlash = (currentItem: QueueItem) => {
    if (currentItem.card.kind !== 'flash') return
    const current = flashStates[currentItem.uid] ?? EMPTY_FLASH
    if (currentItem.card.options?.length) {
      const right = current.choice === currentItem.card.correct
      rateFlash(currentItem, right ? 'knew' : 'not_yet', true)
      return
    }
    setFlashStates(prev => ({ ...prev, [currentItem.uid]: { ...(prev[currentItem.uid] ?? EMPTY_FLASH), checked: true } }))
    // PROTOTYPE (Team 2): trigger Emily's mood and spoken reaction on flashcard Check.
    const matched = missingKeywords(current.answer, currentItem.card.keywords, currentItem.card.keywordsAll ? 'all' : 'any').length === 0
    fireMood(matched ? 'flash-correct' : 'flash-missing-keyword')
    if (profOn) void sayReaction(pickReaction(matched ? 'correct' : 'missing', idx))
  }
  const jumpExplainAgain = (beatCardIdx: number) => {
    setReturnToFlashIdx(idx)
    setReplayNonce(n => n + 1)
    setIdx(Math.max(0, Math.min(cards.length - 1, beatCardIdx)))
    window.scrollTo({ top: 0 })
  }
  const backToQuestion = () => {
    if (returnToFlashIdx === null) return
    const target = returnToFlashIdx
    setReturnToFlashIdx(null)
    setIdx(Math.max(0, Math.min(cards.length - 1, target)))
    window.scrollTo({ top: 0 })
  }

  const submitQuiz = () => {
    if (card.kind !== 'quiz') return
    const wrong: number[] = []
    card.questions.forEach((q, i) => { if (answers[i] !== q.correct) wrong.push(i) })
    const correct = card.questions.length - wrong.length
    const score = Math.round((correct / card.questions.length) * 100)
    setQuizResult({ correct, total: card.questions.length, score, wrong })
    // PROTOTYPE (Team 2): trigger Emily's mood and spoken reaction on quiz submit.
    const passed = score >= MISSION.quizMin
    fireMood(passed ? 'quiz-pass' : 'quiz-fail')
    if (profOn) void sayReaction(pickReaction(passed ? 'quizPass' : 'quizFail', idx))
  }

  // The quiz game reports each finished round; the best round counts for the 60 % gate.
  const finishGame = (r: GameResult) => {
    if (card.kind !== 'quiz') return
    setQuizResult(prev => (prev && prev.score >= r.score ? prev : { correct: r.correct, total: r.total, score: r.score, wrong: r.wrong }))
    const passed = r.score >= MISSION.quizMin
    fireMood(passed ? 'quiz-pass' : 'quiz-fail')
    if (profOn) void sayReaction(pickReaction(passed ? 'quizPass' : 'quizFail', idx))
  }

  const Icon = KIND_ICON[card.kind]
  // PROTOTYPE (Team 2): in the phase strip, question cards count as "Try".
  const phase = card.kind === 'flash' || card.kind === 'practice' ? 'try' : card.kind === 'final' ? 'check' : leadPhaseFor(card.kind)

  // PROTOTYPE (Team 2): slides appear as the voice reaches them; without voice all appear after 5 s.
  useEffect(() => {
    const key = slideKey
    const id = window.setTimeout(() => setReveal(r => (r.key === key && r.chars > 0 ? r : { key, chars: 0, done: true })), 5000)
    return () => window.clearTimeout(id)
  }, [slideKey])
  const revealUpTo = reveal.key === slideKey ? (reveal.done ? Number.POSITIVE_INFINITY : reveal.chars) : 0

  const addSkills = (r: PracticeResult, helped: boolean) => setSkillStates(prev => {
    const next = { ...prev }
    for (const s of r.skills) next[s.skill] = mergeSkill(next[s.skill], s.own ? (helped ? 'help' : 'own') : 'none')
    return next
  })
  const onPracticeEvent = (e: PracticeEvent) => {
    if (e === 'hint' || e === 'teacher') fireMood('flash-missing-keyword')
    else if (e === 'worked') fireMood('rate-notyet')
    else if (e === 'done-own') { fireMood('flash-correct'); if (profOn) void sayReaction(pickReaction('correct', idx)) }
    else if (e === 'done-help') { fireMood('rate-almost'); if (profOn) void sayReaction(pickReaction('almost', idx)) }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 pb-40 pt-4 lg:pb-32">
      <div className={!profColumn ? '' : `lg:grid lg:items-start ${collapsed ? 'lg:grid-cols-[0%_minmax(0,1fr)] lg:gap-x-0' : card.kind === 'lab' || card.kind === 'quiz' ? 'lg:grid-cols-[32%_minmax(0,1fr)] lg:gap-x-6' : 'lg:grid-cols-[38%_minmax(0,1fr)] lg:gap-x-6'}`}>
        {profColumn && !collapsed && (
          <aside aria-label={t('player.prof.sheetTitle')} className={full ? 'fixed inset-0 z-[60]' : 'lg:sticky lg:top-[88px] lg:h-[min(calc(100dvh-216px),695px)]'}>
            <ProfSidebar
              studentId={STUDENT_ID}
              courseId={MISSION.courseId}
              context={context}
              lang={lang}
              conv={conv}
              talkEnabled
              focusKey={focusKey}
              full={full}
              onToggleFull={() => setFull(f => !f)}
              onCollapse={() => setCollapsed(true)}
              onSpoken={handleSpoken}
              mood={mood}
              bar={leadBarOn && leadBarEl ? { target: leadBarEl, label: [t(`player.lead.phase.${phase}`), card.title].join(' · '), step: idx + 1, total: cards.length } : undefined}
            />
          </aside>
        )}

        <div className={`le-card-slide ${profColumn ? 'lg:col-start-2' : ''}`} key={slideKey}>
          {/* Phase strip (Learn -> Try -> Check -> Done) */}
          <ol className="flex flex-wrap gap-2 mb-3" aria-label="Mission phases">
            {(['learn', 'try', 'check', 'done'] as const).map(p => (
              <li key={p} className={`px-3 py-1 rounded-full text-[13px] font-semibold ${p === phase ? 'bg-brand-green text-white' : 'bg-white/70 text-ink-3'}`}>{t(`player.lead.phase.${p}`)}</li>
            ))}
          </ol>

          <article className="bg-white p-5 sm:p-7">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-ink-3">
              <Icon size={16} aria-hidden="true" />
              {t(`player.lead.phase.${phase}`)} · {t('player.lead.beatOf', { current: idx + 1, total: cards.length })}
            </p>
            <h2 className="mt-2 mb-4 font-display text-[22px] sm:text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em] text-ink">{card.title}</h2>

            {/* Below lg: compact stage on the card (lead) or a button that opens him full screen. */}
            {!profColumn && profOn && narration && (
              profRole === 'lead'
                ? <div className="mb-5"><ProfessorCard narration={narration} lang={lang} compact autoPlayKey={1 + (isFlashChecked ? 1 : 0) + replayNonce} onSpoken={handleSpoken} mood={mood} /></div>
                : <button type="button" onClick={() => setFull(true)} className="mb-5 w-full min-h-[64px] flex items-center gap-3 px-3 py-2 bg-field-sand text-start hover:bg-ink/5">
                    <ProfFace size={44} /><span className="font-semibold text-ink">{t('player.prof.side.openCard')}</span>
                  </button>
            )}

            {/* PROTOTYPE (Team 2): when jumping here via "Explain again", offer a direct button back to the question card. */}
            {card.kind === 'text' && returnToFlashIdx !== null && (
              <div className="mb-5 p-3 bg-brand-gold/30 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[14px] font-semibold text-ink">Reviewing the explanation for your question.</span>
                <button
                  type="button"
                  onClick={backToQuestion}
                  className="min-h-[44px] px-4 py-2 bg-brand-green text-white font-semibold inline-flex items-center gap-2 hover:bg-ink transition-colors"
                >
                  <span>Back to the question</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            )}

            {/* PROTOTYPE (Team 2): the slide's animation from the lesson builder (HTML/CSS, sandboxed). */}
            {card.kind === 'text' && card.scene && (
              <SceneFrame key={cardKey} html={card.scene} note={card.sceneNote} className="mb-5 max-w-[720px]" />
            )}
            {card.kind === 'text' && (
              <div className="prose prose-lg max-w-none text-ink-2">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={profRole === 'lead' ? { strong: ({ children }) => <LeadTerm active={activeTerm}>{children}</LeadTerm> } : undefined}>
                  {card.body}
                </ReactMarkdown>
              </div>
            )}
            {card.kind === 'text' && card.cues && <SlideBoard cues={card.cues} revealUpTo={revealUpTo} />}

            {/* PROTOTYPE (Team 2): Explain / Try / Check and the final check (LessonExtras.tsx). */}
            {card.kind === 'practice' && (
              <PracticeCard key={item.uid} cp={card.cp} onEvent={onPracticeEvent}
                onDone={r => { setPracticeDone(d => ({ ...d, [item.uid]: true })); addSkills(r, r.skills.some(s => !s.own) ? true : false) }} />
            )}
            {card.kind === 'final' && (
              <FinalExam
                key={item.uid}
                lessonId={MISSION.id}
                seed={seed}
                onFeedbackAudio={(fb, passed) => {
                  setFinalNarration(fb)
                  setReplayNonce(n => n + 1)
                  fireMood(passed ? 'quiz-pass' : 'flash-missing-keyword')
                }}
                onDone={r => {
                  setFinalScore(r.score); addSkills(r, false)
                  const passed = r.passed
                  fireMood(passed ? 'quiz-pass' : 'quiz-fail')
                  if (profOn) void sayReaction(pickReaction(passed ? 'quizPass' : 'quizFail', idx))
                }}
              />
            )}

            {/* PROTOTYPE (Team 2): question card ("flashcard") supporting open answer OR option/Yes-No quiz choices. */}
            {card.kind === 'flash' && (
              <div>
                {item.attempt > 1 && (
                  <p className="mb-2 inline-block px-2.5 py-0.5 bg-field-sand text-[12px] font-semibold uppercase tracking-wide text-ink-3">
                    Practice again
                  </p>
                )}
                <p className="text-[18px] sm:text-[20px] font-semibold leading-snug text-ink">{card.front}</p>

                {card.options?.length ? (
                  <div className="mt-5 grid gap-2" role="radiogroup" aria-label={card.front}>
                    {card.options.map((opt, k) => {
                      const picked = flashState.choice === k
                      const graded = flashState.checked
                      const isCorrect = k === card.correct
                      const style = graded
                        ? isCorrect
                          ? 'bg-good/15 border-good text-ink'
                          : picked
                            ? 'bg-bad/15 border-bad text-ink'
                            : 'bg-field-sand/40 border-transparent text-ink-3'
                        : picked
                          ? 'bg-brand-green/10 border-brand-green text-ink font-semibold'
                          : 'bg-field-sand/60 border-transparent text-ink hover:bg-field-sand'
                      return (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={picked}
                          disabled={graded}
                          onClick={() => updateFlashChoice(item.uid, k)}
                          className={`min-h-[48px] w-full px-4 py-3 text-start border-2 flex items-center justify-between gap-3 transition-colors ${style}`}
                        >
                          <span className="text-[16px] leading-snug">{opt}</span>
                          {graded && isCorrect && <Check size={18} className="shrink-0 text-good" aria-hidden="true" />}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <label className="block mt-5">
                    <span className="block text-[13px] font-semibold text-ink-3 mb-2">Your answer</span>
                    <textarea
                      rows={3}
                      value={flashState.answer}
                      disabled={flashState.checked}
                      onChange={e => updateFlashAnswer(item.uid, e.target.value)}
                      placeholder="Type a short answer in your own words…"
                      className="w-full p-3 bg-field-sand/60 text-[16px] text-ink placeholder:text-ink-3 focus:outline-2 focus:outline-brand-green disabled:opacity-75 resize-y"
                    />
                  </label>
                )}

                {!flashState.checked ? (
                  <div className="mt-4">
                    <button
                      type="button"
                      disabled={card.options?.length ? flashState.choice === null : flashState.answer.trim().length < 2}
                      onClick={() => checkFlash(item)}
                      className="min-h-[44px] px-5 py-3 bg-brand-green text-white font-semibold disabled:opacity-40 hover:bg-ink transition-colors"
                    >
                      Check
                    </button>
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div className={`p-4 ${card.options?.length ? (flashState.choice === card.correct ? 'bg-good/10' : 'bg-bad/10') : 'bg-field-sand/70'}`}>
                      <p className={`text-[12px] font-bold uppercase tracking-wide ${card.options?.length ? (flashState.choice === card.correct ? 'text-good' : 'text-bad') : 'text-brand-green'}`}>
                        {card.options?.length ? (flashState.choice === card.correct ? 'Correct' : 'Not quite') : 'Answer'}
                      </p>
                      <p className="mt-1 text-[16px] leading-relaxed text-ink">{card.back}</p>
                    </div>

                    {!card.options?.length && missingKeyword && (
                      <p role="status" className="px-4 py-2.5 bg-brand-gold/25 text-[14px] text-ink">
                        Your answer did not mention: <strong>{missingKeyword}</strong>
                      </p>
                    )}

                    {!card.options?.length && (
                      <div>
                        <p className="text-[13px] font-semibold text-ink-3 mb-2">How did you do?</p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            aria-pressed={flashState.rating === 'knew'}
                            onClick={() => rateFlash(item, 'knew')}
                            className={`min-h-[44px] px-4 py-2 font-semibold transition-colors ${flashState.rating === 'knew' ? 'bg-good text-white' : 'bg-ink/5 text-ink hover:bg-ink/10'}`}
                          >
                            I knew it
                          </button>
                          <button
                            type="button"
                            aria-pressed={flashState.rating === 'almost'}
                            onClick={() => rateFlash(item, 'almost')}
                            className={`min-h-[44px] px-4 py-2 font-semibold transition-colors ${flashState.rating === 'almost' ? 'bg-brand-gold text-on-gold' : 'bg-ink/5 text-ink hover:bg-ink/10'}`}
                          >
                            Almost
                          </button>
                          <button
                            type="button"
                            aria-pressed={flashState.rating === 'not_yet'}
                            onClick={() => rateFlash(item, 'not_yet')}
                            className={`min-h-[44px] px-4 py-2 font-semibold transition-colors ${flashState.rating === 'not_yet' ? 'bg-bad text-white' : 'bg-ink/5 text-ink hover:bg-ink/10'}`}
                          >
                            Not yet
                          </button>
                        </div>
                      </div>
                    )}

                    {flashState.rating === 'not_yet' && (
                      <div className="p-4 bg-field-sand/60 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-[14px] text-ink-2">
                          {flashState.requeued
                            ? 'This question is queued again later in the lesson.'
                            : 'You can review the explanation before you continue.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => jumpExplainAgain(card.beatCard)}
                          className="min-h-[44px] px-4 py-2 bg-brand-green text-white font-semibold inline-flex items-center gap-2 hover:bg-ink transition-colors"
                        >
                          <RotateCcw size={16} aria-hidden="true" />
                          <span>Explain again</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {card.kind === 'lab' && (
              <div>
                <p className="text-[12px] font-bold uppercase tracking-wide text-brand-green">{t('demo.instrument')}</p>
                <p className={`mt-2 mb-3 px-4 py-2 text-[14px] font-semibold ${labReported ? 'bg-good text-white' : 'bg-brand-gold text-on-gold'}`}>
                  {labReported ? <><Check size={14} className="inline -mt-0.5" /> {t('demo.labDone')}</> : t('player.lead.yourTurn')}
                </p>
                <p className="mb-3 text-[15px] text-ink-2">{card.caption}</p>
                {labHtml && (
                  <iframe ref={labFrame} title={card.title} sandbox="allow-scripts" srcDoc={labHtml}
                    className="w-full border-0 bg-white" style={{ height: labHeight ?? 'clamp(420px,72vh,720px)' }} />
                )}
              </div>
            )}

            {card.kind === 'quiz' && card.mode === 'game' && (
              <QuizGame key={cardKey} questions={card.questions} lessonKey={MISSION.key} passMin={MISSION.quizMin} onFinish={finishGame} />
            )}

            {card.kind === 'resources' && (
              <div className="space-y-3">
                <p className="text-[15px] text-ink-2">Optional, for after the lesson. You need the internet to open these links.</p>
                <ul className="space-y-2.5">
                  {card.items.map(r => {
                    const RIcon = RESOURCE_ICON[r.kind] ?? FileText
                    return (
                      <li key={r.url}>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex items-start gap-3 bg-field-sand/60 p-4 hover:bg-field-sand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
                        >
                          <RIcon size={24} className="shrink-0 mt-0.5 text-brand-green" aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-start gap-1.5 font-semibold text-[16px] text-ink group-hover:underline underline-offset-2">
                              <span className="break-words">{r.title}</span>
                              <ExternalLink size={14} className="shrink-0 mt-1" aria-hidden="true" />
                              <span className="sr-only">(opens in a new tab)</span>
                            </span>
                            <span className="block text-[13px] text-ink-3">
                              {RESOURCE_LABEL[r.kind] ?? r.kind}{r.source ? ` · ${r.source}` : ''}{r.minutes ? ` · about ${r.minutes} min` : ''}
                            </span>
                            {r.why && <span className="block text-[14px] text-ink-2 mt-1">{r.why}</span>}
                          </span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {card.kind === 'quiz' && card.mode !== 'game' && (() => {
              const totalQ = card.questions.length
              const activeQIdx = Math.max(0, Math.min(totalQ - 1, quizIdx))
              const q = card.questions[activeQIdx]
              const graded = !!quizResult
              const answeredCount = Object.keys(answers).length
              return (
                <div className="space-y-4">
                  {/* Question stepper pills (1..N) */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Quiz questions">
                      {card.questions.map((_, i) => {
                        const active = i === activeQIdx
                        const wrong = graded && quizResult.wrong.includes(i)
                        const ok = graded && !wrong
                        const answered = answers[i] !== undefined
                        return (
                          <button
                            key={i}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setQuizIdx(i)}
                            className={`min-w-[40px] h-9 px-3 rounded-full text-[14px] font-bold transition-colors inline-flex items-center justify-center gap-1.5 ${
                              active
                                ? 'bg-brand-green text-white ring-2 ring-brand-green/30'
                                : ok
                                  ? 'bg-good/15 text-good hover:bg-good/25'
                                  : wrong
                                    ? 'bg-bad/15 text-bad hover:bg-bad/25'
                                    : answered
                                      ? 'bg-brand-green/15 text-brand-green hover:bg-brand-green/25'
                                      : 'bg-field-sand text-ink-3 hover:bg-ink/10'
                            }`}
                          >
                            <span>{i + 1}</span>
                            {ok && <Check size={13} aria-hidden="true" />}
                          </button>
                        )
                      })}
                    </div>
                    <span className="text-[13px] font-semibold text-ink-3">
                      {activeQIdx + 1} / {totalQ}
                    </span>
                  </div>

                  {/* Single question card (scroll-free) */}
                  <fieldset key={activeQIdx} className="le-slide bg-field-sand/60 p-4 sm:p-5">
                    <legend className="font-semibold text-[17px] sm:text-[18px] text-ink leading-snug">
                      {activeQIdx + 1}. {q.q}
                    </legend>
                    <div className="mt-3 grid gap-2">
                      {q.opts.map((o, k) => {
                        const picked = answers[activeQIdx] === k
                        const showRight = graded && k === q.correct
                        const wrongPick = graded && picked && k !== q.correct
                        return (
                          <label
                            key={k}
                            className={`min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 border-2 cursor-pointer transition-colors ${
                              showRight
                                ? 'bg-good/15 border-good text-ink'
                                : wrongPick
                                  ? 'bg-bad/15 border-bad text-ink'
                                  : picked
                                    ? 'bg-white border-brand-green text-ink font-semibold'
                                    : 'bg-white border-transparent text-ink hover:border-ink/15'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`q${activeQIdx}`}
                              disabled={graded}
                              checked={picked}
                              onChange={() => setAnswers(a => ({ ...a, [activeQIdx]: k }))}
                              className="shrink-0"
                            />
                            <span className="text-[15px] leading-snug flex-1">{o}</span>
                            {showRight && <Check size={16} className="shrink-0 text-good" aria-hidden="true" />}
                          </label>
                        )
                      })}
                    </div>
                    {graded && quizResult.wrong.includes(activeQIdx) && (
                      <p className="mt-3 text-[14px] text-ink-2 bg-white/80 px-3 py-2">{q.fb}</p>
                    )}
                  </fieldset>

                  {/* Navigation & submit bar */}
                  {!graded ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={activeQIdx === 0}
                          onClick={() => setQuizIdx(i => Math.max(0, i - 1))}
                          className="min-h-[42px] px-3.5 bg-ink/5 text-ink font-semibold text-[14px] disabled:opacity-40 inline-flex items-center gap-1.5"
                        >
                          <ArrowLeft size={15} aria-hidden="true" /> Previous
                        </button>
                        {activeQIdx < totalQ - 1 && (
                          <button
                            type="button"
                            onClick={() => setQuizIdx(i => Math.min(totalQ - 1, i + 1))}
                            className="min-h-[42px] px-4 bg-field-sand text-brand-green font-semibold text-[14px] inline-flex items-center gap-1.5 hover:bg-ink/10"
                          >
                            Next <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => { setQuizSpeak(n => n + 1); conv.read() }}
                          className="min-h-[42px] px-3.5 bg-ink/5 text-brand-green text-[14px] font-semibold"
                        >
                          {t('player.prof.col.readQuestion')}
                        </button>
                        <button
                          type="button"
                          onClick={submitQuiz}
                          disabled={answeredCount < totalQ}
                          className="min-h-[42px] px-5 bg-brand-green text-white font-semibold disabled:opacity-40 hover:bg-ink transition-colors"
                        >
                          {t('demo.submit')} ({answeredCount}/{totalQ})
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <p className="font-semibold text-ink">{t('demo.score', { right: quizResult.correct, total: quizResult.total, pct: quizResult.score, min: MISSION.quizMin })}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={() => conv.read()} className="px-4 py-2 bg-ink/5 text-brand-green font-semibold">{t('player.prof.col.readResult')}</button>
                        {quizResult.score < MISSION.quizMin && (
                          <button type="button" onClick={() => { setQuizResult(null); setAnswers({}); setQuizIdx(0); fireMood('quiz-open') }} className="px-4 py-2 bg-brand-green text-white font-semibold">{t('demo.retry')}</button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {card.kind === 'badge' && (
              <div>
                <h3 className="font-display font-bold text-brand-green mb-2">{t('demo.takeaways')}</h3>
                <ul className="list-disc ps-5 space-y-1 text-ink-2">{card.takeaways.map(k => <li key={k}>{k}</li>)}</ul>
                {Object.keys(skillStates).length > 0 && <SkillMap skills={card.takeaways} states={skillStates} />}
              </div>
            )}

            {/* PROTOTYPE (Team 2): include flash cards in the lead-mode "Your turn" prompt while gated. */}
            {profRole === 'lead' && (isYourTurnKind(card.kind) || card.kind === 'flash' || card.kind === 'practice' || card.kind === 'final') && blocked && (
              <div role="status" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 bg-brand-gold text-on-gold px-5 py-3">
                <strong className="text-[12px]">{t('player.lead.yourTurn')}</strong>
                <span className="text-[15px]">{t(card.kind === 'lab' ? 'player.lead.turnLab' : card.kind === 'flash' || card.kind === 'practice' ? 'player.lead.turnTask' : 'player.lead.turnQuiz')}</span>
              </div>
            )}
          </article>
        </div>
      </div>

      {/* Collapsed: round face bottom left brings him back (as on the platform). */}
      {profColumn && collapsed && (
        <button type="button" onClick={() => setCollapsed(false)} aria-label={t('player.prof.side.show')} className="fixed bottom-28 start-6 z-40 rounded-full shadow-lg">
          <ProfFace size={64} />
        </button>
      )}

      {/* Below lg: the same sidebar component full screen (platform: profMobileFull). */}
      {!profColumn && profOn && full && (
        <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={t('player.prof.sheetTitle')}>
          <ProfSidebar studentId={STUDENT_ID} courseId={MISSION.courseId} context={context} lang={lang} conv={conv} talkEnabled focusKey={focusKey} full onSpoken={handleSpoken} mood={mood} onToggleFull={() => setFull(false)} onCollapse={() => setFull(false)} />
        </div>
      )}

      {/* Bottom rail: lead play bar (portal target) + back + the ONE gold Continue. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-[120px] bg-linear-to-t from-field-sand via-field-sand/95 to-transparent" />
      <div className={`pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-4 ${leadBarOn ? 'lg:px-6 lg:pb-5' : 'sm:pb-8'}`}>
        <div className={leadBarOn ? 'max-w-7xl mx-auto pointer-events-auto le-rail rounded-[42px] min-h-[84px] flex items-center gap-3 px-3' : 'max-w-[820px] mx-auto flex items-center justify-between gap-2 sm:gap-3'}>
          {leadBarOn && <div ref={setLeadBarEl} className="flex-1 min-w-0 flex" />}
          <button type="button" onClick={() => go(idx - 1)} disabled={idx === 0} aria-label={t('demo.back')} title={t('demo.back')}
            className="pointer-events-auto shrink-0 w-12 h-12 rounded-full flex items-center justify-center text-brand-green bg-white/80 hover:bg-white disabled:opacity-40">
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          {/* PROTOTYPE (Team 2): on phones Ask Emily sits in the rail instead of floating over the lesson text. */}
          {!profColumn && profOn && !full && (
            <button type="button" onClick={() => setFull(true)} aria-label={t('player.prof.ask')}
              className="pointer-events-auto min-w-0 min-h-12 flex items-center gap-2 bg-brand-green text-white ps-1 pe-3 sm:pe-4 py-1 rounded-full shadow-lg">
              <ProfFace size={36} /><MessageCircle size={16} aria-hidden="true" className="hidden sm:block" /><span className="text-[14px] font-semibold truncate">{t('player.prof.lead.ask')}</span>
            </button>
          )}
          <button type="button" disabled={blocked || isLast} onClick={() => go(idx + 1)}
            className={`pointer-events-auto shrink-0 min-h-14 py-2 px-4 sm:px-8 bg-brand-gold text-on-gold font-display font-extrabold text-[16px] sm:text-[17px] flex items-center gap-2 sm:gap-3 disabled:opacity-50 disabled:cursor-not-allowed hover:brightness-95 ${leadBarOn ? 'shrink-0 rounded-full min-h-[60px]' : ''}`}>
            <span>{t('demo.continue')}</span><ArrowRight size={18} strokeWidth={2.6} />
          </button>
        </div>
      </div>
    </div>
  )
}
