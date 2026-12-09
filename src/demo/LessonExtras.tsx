/* PROTOTYPE (Team 2, NEW): the parts of the learning loop the platform player does not have yet.
 *
 *   SlideBoard    visual cards that appear while Emily speaks (beats[].cues in the lesson JSON)
 *   PracticeCard  Explain / Try / Check: own answer -> 3-point checklist -> graded hints ->
 *                 worked step -> "Call your teacher" (design principles: hints never give the answer)
 *   (the final exam is FinalExam.tsx, graded by the backend)
 *   SkillMap      what the learner did on their own, with help, or not yet (on the badge card)
 *
 * No backend: the learner checks their own answer against the checklist. On the platform the
 * same checklist would be graded server-side (a `practice-check` Edge Function like exam-feedback).
 */
import { useState } from 'react'
import {
  BadgeCheck, Bot, CircleAlert, Clapperboard, Eye, File, Lightbulb, List, ListChecks, MessageCircleQuestion,
  MessageSquare, MonitorSmartphone, MousePointerClick, Palette, Pencil, RefreshCw, Save, Shield, Smartphone,
  Sparkles, Store, Target, ThumbsDown, ThumbsUp, UserCheck, Users, Hand, Check,
} from 'lucide-react'
import type { CheckPoint, PracticeCheckpoint } from '../lib/practicePrompts'

// ── Slides ────────────────────────────────────────────────────────────────────

export interface SlideShow { type: 'point' | 'example' | 'compare' | 'image' | 'highlight'; n?: number; title: string; text: string; icon?: string; tone?: 'good' | 'bad' }
export interface SlideCue { at: number; show: SlideShow }

const ICONS: Record<string, typeof Sparkles> = {
  store: Store, 'message-circle-question': MessageCircleQuestion, sparkles: Sparkles, pencil: Pencil, bot: Bot,
  eye: Eye, 'refresh-cw': RefreshCw, clapperboard: Clapperboard, 'thumbs-down': ThumbsDown, 'thumbs-up': ThumbsUp,
  file: File, users: Users, list: List, palette: Palette, 'message-square': MessageSquare,
  'monitor-smartphone': MonitorSmartphone, 'circle-alert': CircleAlert, 'list-checks': ListChecks, target: Target,
  save: Save, 'badge-check': BadgeCheck, smartphone: Smartphone, 'mouse-pointer-click': MousePointerClick,
  shield: Shield, 'user-check': UserCheck,
}

/** PROTOTYPE (Team 2): render one active slide at a time; each newly spoken cue swaps the slide cleanly instead of stacking boxes downward. */
export function SlideBoard({ cues, revealUpTo }: { cues: SlideCue[]; revealUpTo: number }) {
  const shown = cues.filter(c => c.at <= revealUpTo)
  const [picked, setPicked] = useState<{ count: number; index: number } | null>(null)
  if (!shown.length) return null

  const count = shown.length
  const activeIdx = picked && picked.count === count ? Math.min(picked.index, count - 1) : count - 1
  const current = shown[activeIdx]
  const Icon = ICONS[current.show.icon ?? ''] ?? Sparkles
  const tone = current.show.tone === 'bad'
    ? 'border-bad bg-bad/5'
    : current.show.tone === 'good'
      ? 'border-good bg-good/5'
      : current.show.type === 'highlight'
        ? 'border-brand-gold bg-brand-gold/15'
        : 'border-brand-green/25 bg-field-sand/50'

  return (
    <div className="mt-6 space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lesson key points">
        {cues.map((c, i) => {
          const unlocked = i < count
          const active = i === activeIdx
          return (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={!unlocked}
              onClick={() => setPicked({ count, index: i })}
              className={`min-h-[34px] px-3 rounded-full text-[13px] font-semibold transition-colors inline-flex items-center gap-1.5 ${
                active
                  ? 'bg-brand-green text-white'
                  : unlocked
                    ? 'bg-field-sand text-ink hover:bg-ink/10'
                    : 'bg-ink/5 text-ink-3 opacity-45 cursor-not-allowed'
              }`}
            >
              <span className="font-mono text-[12px]">{c.show.n ?? i + 1}</span>
              <span className="truncate max-w-[140px]">{c.show.title}</span>
            </button>
          )
        })}
      </div>

      <div key={activeIdx} className={`le-slide flex gap-3.5 items-start border-2 p-4 sm:p-5 ${tone}`}>
        {current.show.n != null
          ? <span className="shrink-0 w-9 h-9 rounded-full bg-brand-green text-white font-display font-extrabold flex items-center justify-center">{current.show.n}</span>
          : <span className="shrink-0 w-9 h-9 rounded-full bg-brand-green/10 text-brand-green flex items-center justify-center"><Icon size={18} aria-hidden="true" /></span>}
        <div className="min-w-0">
          <p className="font-display font-bold text-[17px] text-ink">{current.show.title}</p>
          <p className={`mt-0.5 text-[15px] leading-relaxed text-ink-2 ${current.show.type === 'example' || current.show.type === 'compare' ? 'font-mono text-[14px]' : ''}`}>
            {current.show.text}
          </p>
        </div>
      </div>
    </div>
  )
}

// ── Practice ──────────────────────────────────────────────────────────────────

export type PracticeEvent = 'hint' | 'worked' | 'teacher' | 'done-own' | 'done-help'
export interface PracticeResult { skills: Array<{ skill: number; own: boolean }> }

const KIND_LABEL: Record<PracticeCheckpoint['kind'], string> = {
  explain: 'Explain it', decide_why: 'Decide and say why', task: 'Try it', spot_mistake: 'Spot the mistake',
}

function CaseBox({ cp }: { cp: PracticeCheckpoint }) {
  if (!cp.caseText) return null
  return <div className="mt-3 bg-field-sand px-4 py-3 text-[15px] text-ink-2"><span className="font-semibold text-ink">Case: </span>{cp.caseText}</div>
}

function Answer({ value, onChange, locked, rows = 5 }: { value: string; onChange: (v: string) => void; locked: boolean; rows?: number }) {
  return (
    <label className="block mt-4">
      <span className="text-[13px] font-semibold text-ink-3">Your answer</span>
      <textarea rows={rows} value={value} readOnly={locked} onChange={e => onChange(e.target.value)}
        placeholder="Write in your own words…" className="mt-1 block w-full bg-white border border-ink/15 px-3 py-2 text-[16px] text-ink" />
    </label>
  )
}

/** One practice task. Hints come one at a time per checklist point; after the last hint the worked
 *  step appears; still stuck -> "Call your teacher" with the failed point (H4, design principle 2). */
export function PracticeCard({ cp, onEvent, onDone }: { cp: PracticeCheckpoint; onEvent: (e: PracticeEvent) => void; onDone: (r: PracticeResult) => void }) {
  const [answer, setAnswer] = useState(cp.starter)
  const [checked, setChecked] = useState(false)
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [hints, setHints] = useState<Record<string, number>>({})
  const [worked, setWorked] = useState<Record<string, boolean>>({})
  const [called, setCalled] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const allTicked = cp.checklist.every(p => ticks[p.id])

  const finish = () => {
    if (done) return
    setDone(true)
    const helped = (p: CheckPoint) => (hints[p.id] ?? 0) > 0 || worked[p.id]
    onEvent(cp.checklist.some(helped) ? 'done-help' : 'done-own')
    onDone({ skills: cp.checklist.map(p => ({ skill: p.skill, own: !helped(p) })) })
  }

  return (
    <div>
      <p className="text-[13px] font-bold uppercase tracking-wide text-brand-green">{KIND_LABEL[cp.kind]}</p>
      <p className="mt-1 text-[18px] font-semibold text-ink">{cp.prompt}</p>
      <CaseBox cp={cp} />
      {cp.kind === 'decide_why' && cp.options.length > 0 && (
        <ul className="mt-3 list-disc ps-5 text-[15px] text-ink-2">{cp.options.map(o => <li key={o}>{o}</li>)}</ul>
      )}
      <Answer value={answer} onChange={setAnswer} locked={done} />
      {!checked && (
        <button type="button" disabled={answer.trim().length < 8} onClick={() => setChecked(true)}
          className="mt-3 px-5 py-2 bg-brand-green text-white font-semibold disabled:opacity-40">Check my answer</button>
      )}

      {checked && (
        <div className="mt-5">
          <p className="font-semibold text-ink">Does your answer do these three things? Tick what is true.</p>
          <ul className="mt-2 space-y-3">
            {cp.checklist.map(p => {
              const used = hints[p.id] ?? 0
              return (
                <li key={p.id} className={`border-2 p-3 ${ticks[p.id] ? 'border-good bg-good/5' : 'border-ink/10 bg-white'}`}>
                  <label className="flex gap-3 items-start cursor-pointer">
                    <input type="checkbox" className="mt-1 w-5 h-5 accent-[#004438]" checked={!!ticks[p.id]} disabled={done}
                      onChange={e => setTicks(s => ({ ...s, [p.id]: e.target.checked }))} />
                    <span className="text-[15px] text-ink">{p.text}</span>
                  </label>
                  {!ticks[p.id] && !done && (
                    <div className="mt-2 ps-8 space-y-2">
                      {p.hints.slice(0, used).map((h, i) => (
                        <p key={i} className="text-[14px] text-ink-2 flex gap-2"><Lightbulb size={16} className="shrink-0 text-brand-gold mt-0.5" aria-hidden="true" /> {h}</p>
                      ))}
                      {worked[p.id] && <p className="text-[14px] bg-brand-gold/15 px-3 py-2 text-ink"><strong>Worked step: </strong>{p.workedStep}</p>}
                      <div className="flex flex-wrap gap-2">
                        {used < p.hints.length && (
                          <button type="button" className="px-3 py-1.5 bg-white border border-brand-green text-brand-green text-[14px] font-semibold"
                            onClick={() => { setHints(s => ({ ...s, [p.id]: used + 1 })); onEvent('hint') }}>
                            {used === 0 ? 'Get a hint' : 'Another hint'}
                          </button>
                        )}
                        {used >= p.hints.length && !worked[p.id] && p.workedStep && (
                          <button type="button" className="px-3 py-1.5 bg-white border border-brand-green text-brand-green text-[14px] font-semibold"
                            onClick={() => { setWorked(s => ({ ...s, [p.id]: true })); onEvent('worked') }}>Show me this step</button>
                        )}
                        {worked[p.id] && called !== p.id && (
                          <button type="button" className="px-3 py-1.5 bg-ink/5 text-ink text-[14px] font-semibold flex items-center gap-1"
                            onClick={() => { setCalled(p.id); onEvent('teacher') }}><Hand size={15} aria-hidden="true" /> Call your teacher</button>
                        )}
                      </div>
                      {called === p.id && (
                        <p role="status" className="text-[14px] text-brand-green font-semibold">{/* PROTOTYPE (Team 2): honest text, the prototype has no teacher alert yet. */}Demo: no alert is sent yet. Please raise your hand and call your teacher. You are stuck on: “{p.text}”</p>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {!done && (
            <p className="mt-3 text-[14px] text-ink-3">Change your answer above, then tick the point when your answer does it.</p>
          )}
          {allTicked && !done && (
            <button type="button" onClick={finish} className="mt-4 px-5 py-2 bg-brand-gold text-on-gold font-semibold flex items-center gap-2"><Check size={16} aria-hidden="true" /> Done</button>
          )}
          {done && <p className="mt-4 font-semibold text-good">Well done. You can continue.</p>}
        </div>
      )}
    </div>
  )
}

// ── Skill map ─────────────────────────────────────────────────────────────────

import type { SkillState } from './lessonState'

export function SkillMap({ skills, states }: { skills: string[]; states: Record<number, SkillState> }) {
  const label: Record<SkillState, string> = { own: 'On your own', help: 'With help', none: 'Not yet' }
  const style: Record<SkillState, string> = { own: 'bg-good text-white', help: 'bg-brand-gold text-on-gold', none: 'bg-ink/10 text-ink-2' }
  return (
    <div className="mt-6">
      <h3 className="font-display font-bold text-brand-green mb-2">Your skills</h3>
      <ul className="space-y-2">
        {skills.map((s, i) => {
          const st = states[i] ?? 'none'
          return (
            <li key={i} className="flex gap-3 items-start bg-white border border-ink/10 p-3">
              <span className={`shrink-0 px-2 py-0.5 text-[12px] font-bold ${style[st]}`}>{label[st]}</span>
              <span className="text-[15px] text-ink-2">{s}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
