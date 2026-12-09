/* PROTOTYPE (Team 2): the quiz game at the end of a chat-built lesson (quizMode "game").
 *
 * A timed solo round: one question at a time, a time bar, big A-D answer tiles, points for right answers
 * (500 + up to 500 for speed), a streak, Emily's one-line feedback after each question and a personal best
 * stored in this browser. The 60 % gate of the lesson still counts right answers, not points.
 * "Extra time" doubles every time limit (WCAG 2.2.1: learners can adjust time limits). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Clock, Flame, RotateCcw, Trophy, X } from 'lucide-react'
import type { DemoQuestion } from './mission'

export interface GameResult { correct: number; total: number; score: number; wrong: number[]; points: number }

const LETTERS = ['A', 'B', 'C', 'D']
const TILE = [
  'bg-brand-green text-white',
  'bg-ink text-white',
  'bg-brand-gold text-ink',
  'bg-white text-ink border-2 border-ink/20',
]
const BASE = 500
const SPEED = 500
const TICK_MS = 100

type Phase = 'start' | 'question' | 'feedback' | 'done'

function bestKey(lessonKey: string) {
  return `emily-game-best:${lessonKey}`
}

function readBest(lessonKey: string): number {
  try {
    return Number(window.localStorage.getItem(bestKey(lessonKey))) || 0
  } catch {
    return 0
  }
}

export default function QuizGame({
  questions,
  lessonKey,
  passMin,
  onFinish,
}: {
  questions: DemoQuestion[]
  lessonKey: string
  passMin: number
  onFinish: (result: GameResult) => void
}) {
  const [phase, setPhase] = useState<Phase>('start')
  const [extraTime, setExtraTime] = useState(false)
  const [i, setI] = useState(0)
  const [left, setLeft] = useState(0) // ms left on this question
  const [pick, setPick] = useState<number | null>(null) // -1 = time ran out
  const [gained, setGained] = useState(0)
  const [points, setPoints] = useState(0)
  const [streak, setStreak] = useState(0)
  const [wrong, setWrong] = useState<number[]>([])
  const [best, setBest] = useState(() => readBest(lessonKey))
  const [newBest, setNewBest] = useState(false)
  const nextRef = useRef<HTMLButtonElement | null>(null)
  const deadline = useRef(0)

  const q = questions[Math.min(i, questions.length - 1)]
  const limit = (q?.seconds ?? 20) * 1000 * (extraTime ? 2 : 1)

  const begin = (index: number) => {
    setI(index)
    setPick(null)
    setGained(0)
    const ms = (questions[index]?.seconds ?? 20) * 1000 * (extraTime ? 2 : 1)
    deadline.current = Date.now() + ms
    setLeft(ms)
    setPhase('question')
  }

  const start = () => {
    setPoints(0)
    setStreak(0)
    setWrong([])
    setNewBest(false)
    begin(0)
  }

  const answer = useCallback((k: number) => {
    if (phase !== 'question') return
    const right = k === q.correct
    const remaining = Math.max(0, deadline.current - Date.now())
    const earned = right ? BASE + Math.round(SPEED * remaining / limit) : 0
    setPick(k)
    setGained(earned)
    setPoints(p => p + earned)
    setStreak(s => (right ? s + 1 : 0))
    if (!right) setWrong(w => [...w, i])
    setPhase('feedback')
  }, [phase, q, limit, i])
  const answerRef = useRef(answer)
  useEffect(() => { answerRef.current = answer })

  // The clock: runs only while a question is open; time out = a wrong answer with no points.
  useEffect(() => {
    if (phase !== 'question') return
    const tick = window.setInterval(() => setLeft(Math.max(0, deadline.current - Date.now())), TICK_MS)
    const out = window.setTimeout(() => answerRef.current(-1), Math.max(0, deadline.current - Date.now()))
    return () => { window.clearInterval(tick); window.clearTimeout(out) }
  }, [phase, i])

  // Keys 1-4 or A-D answer; Enter goes on after the feedback.
  useEffect(() => {
    if (phase !== 'question') return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const k = '1234'.indexOf(e.key) >= 0 ? '1234'.indexOf(e.key) : 'abcd'.indexOf(e.key.toLowerCase())
      if (k >= 0 && k < q.opts.length) answer(k)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, q, answer])

  useEffect(() => {
    if (phase === 'feedback') nextRef.current?.focus()
  }, [phase])

  const next = () => {
    if (i + 1 < questions.length) {
      begin(i + 1)
      return
    }
    const total = questions.length
    const correct = total - wrong.length
    const score = Math.round((correct / total) * 100)
    if (points > best) {
      setBest(points)
      setNewBest(true)
      try {
        window.localStorage.setItem(bestKey(lessonKey), String(points))
      } catch {
        // private mode: no personal best, the game still works
      }
    }
    setPhase('done')
    onFinish({ correct, total, score, wrong, points })
  }

  if (!questions.length) return null

  if (phase === 'start') {
    const secs = questions.map(x => x.seconds ?? 20)
    const same = secs.every(s => s === secs[0])
    return (
      <div className="bg-field-sand/60 p-5 sm:p-7 text-center space-y-4">
        <Trophy size={40} className="mx-auto text-brand-green" aria-hidden="true" />
        <p className="font-display font-extrabold text-[22px] text-ink">
          {questions.length} questions{same ? `, ${secs[0] * (extraTime ? 2 : 1)} seconds each` : ''}
        </p>
        <p className="text-[15px] text-ink-2 max-w-md mx-auto">
          Pick the right answer before the time runs out. Faster answers win more points. You need {passMin} % right
          answers to go on.
        </p>
        {best > 0 && <p className="text-[14px] text-ink-3">Your best: {best} points</p>}
        <label className="inline-flex items-center gap-2 text-[14px] text-ink-2 cursor-pointer">
          <input type="checkbox" checked={extraTime} onChange={e => setExtraTime(e.target.checked)} className="w-4 h-4" />
          Extra time (twice as long)
        </label>
        <div>
          <button
            type="button"
            onClick={start}
            className="min-h-[52px] px-8 bg-brand-green text-white text-[18px] font-bold hover:bg-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green focus-visible:ring-offset-2"
          >
            Start the game
          </button>
        </div>
      </div>
    )
  }

  if (phase === 'done') {
    const total = questions.length
    const correct = total - wrong.length
    const score = Math.round((correct / total) * 100)
    const passed = score >= passMin
    return (
      <div className="bg-field-sand/60 p-5 sm:p-7 text-center space-y-3" aria-live="polite">
        <Trophy size={40} className={`mx-auto ${passed ? 'text-brand-green' : 'text-ink-3'}`} aria-hidden="true" />
        <p className="font-display font-extrabold text-[34px] leading-none text-ink">{points} points</p>
        <p className="text-[16px] text-ink-2">
          {correct} of {total} right ({score} %)
        </p>
        {newBest && <p className="text-[15px] font-bold text-brand-green">New personal best!</p>}
        {!newBest && best > 0 && <p className="text-[14px] text-ink-3">Your best: {best} points</p>}
        <p className={`text-[15px] font-semibold ${passed ? 'text-good' : 'text-bad'}`}>
          {passed ? 'Well done! You can go on.' : `You need ${passMin} % to go on. Play again!`}
        </p>
        <button
          type="button"
          onClick={start}
          className="min-h-[46px] px-5 bg-white border border-ink/15 text-ink font-semibold inline-flex items-center gap-2 hover:bg-ink/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
        >
          <RotateCcw size={16} aria-hidden="true" /> Play again
        </button>
      </div>
    )
  }

  const shown = phase === 'feedback'
  const pct = Math.max(0, Math.min(100, (left / limit) * 100))
  const right = pick === q.correct
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 text-[14px] font-semibold text-ink-2">
        <span>
          Question {i + 1} / {questions.length}
        </span>
        <span className="inline-flex items-center gap-3">
          {streak >= 2 && (
            <span className="inline-flex items-center gap-1 text-brand-green">
              <Flame size={15} aria-hidden="true" /> {streak} in a row
            </span>
          )}
          <span className="text-ink">{points} points</span>
        </span>
      </div>

      <div className="flex items-center gap-2" aria-hidden={shown}>
        <Clock size={16} className="text-ink-3 shrink-0" aria-hidden="true" />
        <div
          className="h-3 flex-1 bg-ink/10 overflow-hidden"
          role="progressbar"
          aria-label="Time left"
          aria-valuemin={0}
          aria-valuemax={Math.round(limit / 1000)}
          aria-valuenow={Math.max(0, Math.ceil(left / 1000))}
        >
          <div
            className={`h-full ${pct < 25 ? 'bg-bad' : 'bg-brand-green'}`}
            style={{ width: `${shown ? 0 : pct}%`, transition: `width ${TICK_MS}ms linear` }}
          />
        </div>
        <span className="w-8 text-end text-[14px] font-bold tabular-nums text-ink">{shown ? '' : Math.max(0, Math.ceil(left / 1000))}</span>
      </div>

      <p className="font-display font-bold text-[20px] sm:text-[24px] leading-snug text-ink">{q.q}</p>

      <div className="grid gap-2.5 sm:grid-cols-2">
        {q.opts.map((o, k) => {
          const isRight = shown && k === q.correct
          const isWrongPick = shown && k === pick && !right
          const dim = shown && !isRight && !isWrongPick
          return (
            <button
              key={k}
              type="button"
              disabled={shown}
              onClick={() => answer(k)}
              aria-label={`${LETTERS[k]}: ${o}`}
              className={`min-h-[64px] px-4 py-3 text-start flex items-center gap-3 text-[16px] sm:text-[17px] font-semibold transition-opacity focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-gold ${
                isRight ? 'bg-good text-white' : isWrongPick ? 'bg-bad text-white' : TILE[k % TILE.length]
              } ${dim ? 'opacity-35' : ''} ${shown ? 'cursor-default' : 'hover:brightness-110 active:scale-[0.99]'}`}
            >
              <span className="w-8 h-8 shrink-0 flex items-center justify-center bg-black/15 text-[15px] font-extrabold">
                {isRight ? <Check size={18} aria-hidden="true" /> : isWrongPick ? <X size={18} aria-hidden="true" /> : LETTERS[k]}
              </span>
              <span className="flex-1">{o}</span>
            </button>
          )
        })}
      </div>

      {shown && (
        <div aria-live="polite" className={`p-4 ${right ? 'bg-good/15' : 'bg-bad/10'} space-y-2`}>
          <p className={`font-bold text-[16px] ${right ? 'text-good' : 'text-bad'}`}>
            {right ? `Right! +${gained} points` : pick === -1 ? 'Time is up!' : 'Not this one.'}
          </p>
          {q.fb && <p className="text-[15px] text-ink-2">{q.fb}</p>}
          <button
            ref={nextRef}
            type="button"
            onClick={next}
            className="min-h-[46px] px-5 bg-brand-green text-white font-semibold inline-flex items-center gap-2 hover:bg-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green focus-visible:ring-offset-2"
          >
            {i + 1 < questions.length ? 'Next question' : 'See my result'} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
