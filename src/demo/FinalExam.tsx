/* PROTOTYPE (Team 2): the final exam. One card with four questions from the backend: two multiple
 * choice, one "choose and explain why", one written task. The learner answers everything, sends it,
 * Emily checks it on the server (Claude reads the written answers against their checklists) and
 * speaks her verdict. Without AI the choices are still graded and the learner checks the written
 * answers against the checklist, as in the old final check.
 */
import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Volume2, X } from 'lucide-react'
import {
  getExam, gradeExam, selfCheckedScore,
  type Exam, type ExamGrade, type ExamItemResult, type ExamQuestion,
} from '../api/examApi'
import { speakOnServer, type SpokenAudio } from '../lib/profVoice'
import type { PracticeResult } from './LessonExtras'

type Narration = { script: string; audio_url?: string | null; alignment_url?: string | null }
type Draft = { choice: number | null; text: string }

const KIND_LABEL: Record<ExamQuestion['kind'], string> = {
  choice: 'Choose one answer',
  choose_explain: 'Choose, then explain why',
  write: 'Write your answer',
}
const MIN_TEXT = 8

function complete(q: ExamQuestion, d: Draft | undefined): boolean {
  if (!d) return false
  const needsChoice = q.kind !== 'write'
  const needsText = q.kind !== 'choice'
  return (!needsChoice || d.choice !== null) && (!needsText || d.text.trim().length >= MIN_TEXT)
}

export function FinalExam({ lessonId, seed, onFeedbackAudio, onDone }: {
  lessonId: string
  seed: number
  onFeedbackAudio?: (narration: Narration, passed: boolean) => void
  onDone: (r: PracticeResult & { score: number; passed: boolean }) => void
}) {
  const [exam, setExam] = useState<Exam | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [step, setStep] = useState<'answer' | 'grading' | 'voice' | 'graded' | 'done'>('answer')
  const [grade, setGrade] = useState<ExamGrade | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [ticks, setTicks] = useState<Record<string, Record<string, boolean>>>({})
  const [feedback, setFeedback] = useState<Narration | null>(null)
  const spokenRef = useRef<SpokenAudio | null>(null)

  useEffect(() => {
    let gone = false
    getExam(lessonId, seed)
      .then(e => { if (!gone) setExam(e) })
      .catch(err => { if (!gone) setLoadError(err instanceof Error ? err.message : 'The exam could not be loaded.') })
    return () => { gone = true; spokenRef.current?.revoke(); spokenRef.current = null }
  }, [lessonId, seed])

  if (loadError) return <p role="alert" className="text-[15px] text-bad">{loadError}</p>
  if (!exam) return <p className="flex items-center gap-2 text-[15px] text-ink-3"><Loader2 size={16} className="animate-spin" /> Loading the exam…</p>

  const locked = step !== 'answer'
  const ready = exam.questions.every(q => complete(q, drafts[q.id]))
  const answered = exam.questions.filter(q => complete(q, drafts[q.id])).length
  const setDraft = (id: string, patch: Partial<Draft>) =>
    setDrafts(d => ({ ...d, [id]: { ...(d[id] ?? { choice: null, text: '' }), ...patch } }))

  const finish = (g: ExamGrade, score: number) => {
    const passed = score >= g.pass_percent
    setStep('done')
    onDone({
      score,
      passed,
      skills: g.items.flatMap(i => i.checklist.map(c => ({
        skill: c.skill,
        own: i.met !== null ? i.met.includes(c.id) : !!ticks[i.id]?.[c.id],
      }))),
    })
  }

  const send = async () => {
    setStep('grading')
    setSendError(null)
    let g: ExamGrade
    try {
      g = await gradeExam(lessonId, seed, exam.questions.map(q => ({
        id: q.id, choice: drafts[q.id]?.choice ?? null, text: drafts[q.id]?.text.trim() ?? '',
      })))
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Emily could not check the exam. Try again.')
      setStep('answer')
      return
    }
    setGrade(g)
    setStep('voice')
    const spoken = await speakOnServer(g.summary)
    spokenRef.current?.revoke()
    spokenRef.current = spoken
    const narration = { script: g.summary, audio_url: spoken?.audioUrl ?? null, alignment_url: spoken?.alignmentUrl ?? null }
    setFeedback(narration)
    onFeedbackAudio?.(narration, g.passed ?? false)
    setStep('graded')
    if (g.score !== null) finish(g, g.score)
  }

  const selfScore = grade && grade.score === null ? selfCheckedScore(grade.items, ticks) : null
  const score = grade?.score ?? (step === 'done' ? selfScore : null)

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[13px] font-bold uppercase tracking-wide text-brand-green">Final exam · on your own, no hints</p>
        <p className="mt-1 text-[15px] text-ink-2">
          {exam.questions.length} questions. Choose the right answers and write your own. Emily checks everything
          when you send it. You pass with {exam.pass_percent} %.
        </p>
      </div>

      {exam.questions.map((q, n) => (
        <QuestionBlock key={q.id} n={n + 1} total={exam.questions.length} q={q} draft={drafts[q.id]} locked={locked}
          result={grade?.items.find(i => i.id === q.id) ?? null}
          ticks={ticks[q.id] ?? {}} canTick={step === 'graded'}
          onChoice={c => setDraft(q.id, { choice: c })} onText={t => setDraft(q.id, { text: t })}
          onTick={(cid, v) => setTicks(s => ({ ...s, [q.id]: { ...s[q.id], [cid]: v } }))} />
      ))}

      {step === 'answer' && (
        <div className="space-y-2">
          {sendError && <p role="alert" className="text-[14px] text-bad">{sendError}</p>}
          <button type="button" disabled={!ready} onClick={() => void send()}
            className="px-5 py-2.5 bg-brand-green text-white font-semibold disabled:opacity-40">
            Send my exam to Emily
          </button>
          {!ready && <p className="text-[13px] text-ink-3">{answered} of {exam.questions.length} answered. Written answers need at least a short sentence.</p>}
        </div>
      )}

      {(step === 'grading' || step === 'voice') && (
        <div role="status" className="p-4 bg-field-sand/70 border border-brand-green/20 flex items-center gap-3 text-[15px] text-ink">
          <Loader2 size={18} className="animate-spin text-brand-green shrink-0" aria-hidden="true" />
          <span>{step === 'grading' ? 'Emily is reading your answers…' : 'Emily is getting ready to tell you…'}</span>
        </div>
      )}

      {grade && (step === 'graded' || step === 'done') && (
        <div className="p-4 bg-brand-green/5 border-2 border-brand-green/25 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] font-bold uppercase tracking-wide text-brand-green">
              {grade.graded_by === 'ai' ? 'Checked by Emily (AI)' : 'Choices checked · written answers: check them yourself'}
            </p>
            {feedback && (
              <button type="button" onClick={() => onFeedbackAudio?.({ ...feedback }, grade.passed ?? false)}
                className="px-3 py-1 bg-white border border-brand-green/30 text-brand-green text-[13px] font-semibold inline-flex items-center gap-1.5 hover:bg-brand-green hover:text-white transition-colors">
                <Volume2 size={14} aria-hidden="true" /> Replay Emily
              </button>
            )}
          </div>
          <p className="text-[15px] leading-relaxed text-ink">{grade.summary}</p>
          {score !== null && (
            <p className={`font-display font-extrabold text-[20px] ${score >= grade.pass_percent ? 'text-good' : 'text-bad'}`}>
              {score} % · {score >= grade.pass_percent ? 'Passed' : `Not yet passed (you need ${grade.pass_percent} %)`}
            </p>
          )}
          {step === 'graded' && grade.score === null && (
            <button type="button" onClick={() => finish(grade, selfCheckedScore(grade.items, ticks))}
              className="mt-2 px-5 py-2 bg-brand-gold text-on-gold font-semibold">
              Finish the exam ({selfScore} %)
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function QuestionBlock({ n, total, q, draft, locked, result, ticks, canTick, onChoice, onText, onTick }: {
  n: number
  total: number
  q: ExamQuestion
  draft: Draft | undefined
  locked: boolean
  result: ExamItemResult | null
  ticks: Record<string, boolean>
  canTick: boolean
  onChoice: (c: number) => void
  onText: (t: string) => void
  onTick: (checkId: string, value: boolean) => void
}) {
  const chosen = draft?.choice ?? null
  return (
    <section className="border-2 border-ink/10 bg-white p-4 space-y-3" aria-label={`Question ${n} of ${total}`}>
      <p className="text-[12px] font-bold uppercase tracking-wide text-ink-3">Question {n} of {total} · {KIND_LABEL[q.kind]}</p>
      <p className="text-[17px] font-semibold text-ink">{q.prompt}</p>
      {q.case_text && (
        <div className="bg-field-sand px-4 py-3 text-[15px] text-ink-2"><span className="font-semibold text-ink">Case: </span>{q.case_text}</div>
      )}

      {q.options.length > 0 && (
        <div role="radiogroup" aria-label={`Options for question ${n}`} className="space-y-2">
          {q.options.map((o, i) => {
            const right = result?.correct_option === i
            const wrongPick = !!result && chosen === i && !right
            return (
              <label key={o} className={`flex gap-3 items-start border-2 p-3 ${locked ? '' : 'cursor-pointer'} ${
                right ? 'border-good bg-good/5' : wrongPick ? 'border-bad bg-bad/5' : chosen === i ? 'border-brand-green bg-brand-green/5' : 'border-ink/10'}`}>
                <input type="radio" name={q.id} aria-label={o} className="mt-1 w-5 h-5 accent-[#004438]" checked={chosen === i} disabled={locked}
                  onChange={() => onChoice(i)} />
                <span className="flex-1 text-[15px] text-ink">{o}</span>
                {right && <Check size={18} className="text-good shrink-0" aria-label="Right answer" />}
                {wrongPick && <X size={18} className="text-bad shrink-0" aria-label="Your answer, not right" />}
              </label>
            )
          })}
        </div>
      )}

      {q.kind !== 'choice' && (
        <label className="block">
          <span className="text-[13px] font-semibold text-ink-3">{q.kind === 'choose_explain' ? 'Why? Explain in your own words' : 'Your answer'}</span>
          <textarea rows={locked ? 3 : 4} value={draft?.text ?? ''} readOnly={locked} onChange={e => onText(e.target.value)}
            placeholder="Write in your own words…" className="mt-1 block w-full bg-white border border-ink/15 px-3 py-2 text-[16px] text-ink" />
        </label>
      )}

      {result && result.feedback && (
        <p className="text-[15px] text-ink-2 border-s-4 border-brand-green ps-3">{result.feedback}</p>
      )}

      {result && result.checklist.length > 0 && (
        <div>
          <p className="text-[13px] font-semibold text-ink">
            {result.met !== null ? 'What Emily found in your answer:' : 'Compare honestly: which points does your answer cover?'}
          </p>
          <ul className="mt-2 space-y-2">
            {result.checklist.map(c => {
              const ok = result.met !== null ? result.met.includes(c.id) : !!ticks[c.id]
              return (
                <li key={c.id}>
                  {result.met !== null ? (
                    <div className={`flex gap-3 items-start border-2 p-3 ${ok ? 'border-good bg-good/5' : 'border-ink/10 bg-white'}`}>
                      {ok ? <Check size={18} className="mt-0.5 text-good shrink-0" aria-label="Covered" /> : <X size={18} className="mt-0.5 text-ink-3 shrink-0" aria-label="Missing" />}
                      <span className="text-[15px] text-ink">{c.text}</span>
                    </div>
                  ) : (
                    <label className={`flex gap-3 items-start border-2 p-3 cursor-pointer ${ok ? 'border-good bg-good/5' : 'border-ink/10 bg-white'}`}>
                      <input type="checkbox" className="mt-1 w-5 h-5 accent-[#004438]" checked={ok} disabled={!canTick}
                        onChange={e => onTick(c.id, e.target.checked)} />
                      <span className="text-[15px] text-ink">{c.text}</span>
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
