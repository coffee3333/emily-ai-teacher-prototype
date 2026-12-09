import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Loader2, Maximize2, MessageCircle, Mic, Minimize2, PanelLeftClose, Play, RotateCcw, Send, Square, Turtle } from 'lucide-react'
import { useLang } from '../../contexts/LanguageContext'
import { captionChunks, chunkIndexAt, splitAtWord } from '../../lib/profCaption'
import { AUTO_SEND_DELAY_MS } from '../../lib/profTalk'
import type { LearningAssistantContext } from '../../lib/ai'
import { ChatBody } from '../portal/LearningAssistantChat'
import LearnerProfileButton from '../portal/LearnerProfileButton'
import { ProfessorCard, type ProfFillState } from './ProfessorCard'
import { useProfListener } from './useProfListener'
import type { useProfConversation } from './useProfConversation'

/* Prof. Emmanuel als Seitenleiste neben der Karte (2026-10-07, Variante A der Entwurfsseite
 * https://claude.ai/artifact/RfWdHrMPU7qjR6uwSXtH2E, Freigabe Nils).
 *
 * Das Foto fuellt die ganze Spalte, das Gespraech laeuft unten im Bild: oben Aelteres (blendet
 * aus), unten das Neueste, ganz unten die Eingabe. Spricht er, wird das Wort in seiner Blase
 * markiert. Die Karte rechts bleibt dabei sichtbar; einen eigenen Gespraechsmodus gibt es
 * nicht mehr. Vollbild zeigt denselben Aufbau gross (gleiche Komponente, gleiche Buehne, der
 * Avatar wird nicht neu gebaut), Einklappen blendet die Spalte aus.
 *
 * Zustand (Frage, Antwort, Stimme) kommt aus useProfConversation im Player.
 */

const CHIPS = ['player.talk.chip1', 'player.talk.chip2', 'player.talk.chip3']

type Conv = ReturnType<typeof useProfConversation>

/** Emmanuel leitet (Board AITeacher, 2026-10-19): Abspielleiste unten ueber die ganze Breite.
 *  Die Seitenleiste zeichnet sie per Portal in `target`, weil nur sie den Zustand der Buehne
 *  kennt (spricht er, wie weit, langsamer). Ohne `bar` bleiben die Knoepfe in der Seitenleiste. */
export interface ProfLeadBar {
  target: HTMLElement
  /** z. B. "Learn · Electricity is countable" */
  label: string
  step: number
  total: number
}

export default function ProfSidebar({
  studentId, courseId, context, lang, conv, talkEnabled, focusKey, full, onToggleFull, onCollapse, onSpoken, bar, mood,
}: {
  /** null in der Vorschau (Staff): nur die Buehne, kein Gespraech. */
  studentId: string | null
  courseId: string
  context: LearningAssistantContext
  lang: string
  conv: Conv
  talkEnabled: boolean
  /** Steigt der Wert, springt der Fokus ins Fragefeld. */
  focusKey: number
  full: boolean
  onToggleFull: () => void
  onCollapse: () => void
  /** Emmanuel leitet: gesprochenes Wort fuer die Markierung auf der Tafel. */
  onSpoken?: (s: { before: string; word: string } | null) => void
  bar?: ProfLeadBar
  /** PROTOTYPE (Team 2): active card/interaction mood for Emily; voice conversation states take priority while active. */
  mood?: string
}) {
  const canTalk = talkEnabled && !!studentId
  const [voiceMood, setVoiceMood] = useState<string | null>(null)

  // Escape verlaesst das Vollbild.
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onToggleFull() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full, onToggleFull])

  return (
    <ProfessorCard
      narration={conv.stage ?? { script: '' }}
      lang={lang}
      autoPlayKey={conv.playKey}
      stopKey={conv.stopKey}
      onSpoken={onSpoken}
      mood={voiceMood ?? mood}
      fill={{
        full,
        render: s => (
          <Overlay
            s={s} conv={conv} canTalk={canTalk} full={full} lang={lang}
            studentId={studentId} courseId={courseId} context={context} focusKey={focusKey}
            onToggleFull={onToggleFull} onCollapse={onCollapse}
            bar={bar}
            onVoiceMood={setVoiceMood}
          />
        ),
      }}
    />
  )
}

function Highlighted({ s }: { s: ProfFillState }) {
  if (!s.spoken) return null
  return <>{s.spoken.before}<span className="text-brand-gold">{s.spoken.word}</span>{s.spoken.after}</>
}

function Overlay({
  s, conv, canTalk, full, lang, studentId, courseId, context, focusKey, onToggleFull, onCollapse, bar, onVoiceMood,
}: {
  s: ProfFillState
  conv: Conv
  canTalk: boolean
  full: boolean
  lang: string
  studentId: string | null
  courseId: string
  context: LearningAssistantContext
  focusKey: number
  onToggleFull: () => void
  onCollapse: () => void
  bar?: ProfLeadBar
  onVoiceMood: (mood: string | null) => void
}) {
  const { t } = useLang()
  // Gefuehrt (bar gesetzt): standardmaessig die Unterrichtsansicht wie im Board AITeacher, sein
  // Satz als Zitat unten im Foto. "Ask Emmanuel" (Leiste oder Werkzeugleiste) schaltet in den
  // Chat, "Zurueck zur Stunde" wieder zurueck. Ohne bar (begleitet) gibt es nur den Chat.
  const [chat, setChat] = useState(false)
  const [askKey, setAskKey] = useState(0)
  const firstFocus = useRef(focusKey)
  useEffect(() => { if (focusKey !== firstFocus.current) setChat(true) }, [focusKey])
  const openChat = () => { setChat(true); setAskKey(k => k + 1) }
  const teaching = !!bar && !chat
  // Spricht er gerade die Antwort, wird SIE markiert; sonst (Karte, Quizfrage) eine eigene Blase.
  const liveAnswer = s.spoken && conv.answering ? <Highlighted s={s} /> : null
  const speakingBubble = s.spoken && !conv.answering ? (
    <div className="self-start max-w-[92%] flex flex-col gap-2 px-4 py-3 rounded-[18px_18px_18px_6px] bg-[rgba(19,24,22,0.72)] backdrop-blur-md">
      <span className="text-[13px] font-bold text-brand-gold">{t('player.prof.side.speaking')}</span>
      <p className="text-[17px] leading-relaxed text-white"><Highlighted s={s} /></p>
    </div>
  ) : null
  const iconBtn = 'w-11 h-11 rounded-full flex items-center justify-center bg-white/80 text-brand-green hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold'
  const pillBase = 'shrink-0 min-h-[40px] px-4 rounded-full inline-flex items-center gap-2 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold disabled:opacity-50'
  const pill = `${pillBase} bg-white/15 text-white hover:bg-white/25`

  return (
    <div className="absolute inset-0 flex flex-col">
      {/* Dunkler Verlauf unten, damit Blasen und Eingabe lesbar bleiben */}
      {/* PROTOTYPE (Team 2): shade only behind the caption, not half of Emily's column. */}
      {!s.textOnly && <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 ${teaching ? 'h-[30%] min-h-[190px] bg-linear-to-b from-transparent via-[rgba(0,49,42,0.82)] via-35% to-[rgba(0,49,42,0.95)]' : 'h-[40%] min-h-[220px] bg-linear-to-b from-transparent via-[rgba(19,24,22,0.65)] via-35% to-[rgba(19,24,22,0.9)]'}`} />}

      {/* Kopf: Name links, Vollbild und Einklappen rechts */}
      <div className="relative flex items-start justify-between gap-2 p-3">
        {teaching ? (
          <span className="inline-flex items-center gap-2 h-8 px-3 rounded-full bg-[rgba(0,49,42,0.72)] backdrop-blur-md text-white text-[13px] font-semibold">
            <span aria-hidden="true" className="flex items-end gap-0.5 h-3">
              <span className={`w-[3px] bg-brand-gold ${s.speaking ? 'h-2 motion-safe:animate-pulse' : 'h-1'}`} />
              <span className={`w-[3px] bg-brand-gold ${s.speaking ? 'h-3 motion-safe:animate-pulse' : 'h-1'}`} />
              <span className={`w-[3px] bg-brand-gold ${s.speaking ? 'h-2 motion-safe:animate-pulse' : 'h-1'}`} />
            </span>
            {s.speaking ? t('player.prof.side.speaking') : t('player.prof.says')}
          </span>
        ) : bar ? (
          <button type="button" onClick={() => setChat(false)}
            className="inline-flex items-center gap-2 min-h-11 px-4 rounded-full bg-white/90 text-brand-green text-[15px] font-semibold hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold">
            <ArrowLeft size={16} className="rtl:-scale-x-100" aria-hidden="true" />{t('player.prof.lead.backToLesson')}
          </button>
        ) : (
          <span className="inline-flex items-center gap-2 bg-brand-green text-white text-[13px] font-bold px-3 py-2">
            <span aria-hidden="true" className={`block w-2 h-2 ${s.speaking ? 'bg-brand-gold' : 'bg-white/50'}`} />
            {t('player.prof.says')}
          </span>
        )}
        <div className="flex gap-2">
          <LearnerProfileButton facts={context.profileFacts} className={iconBtn} />
          <button type="button" onClick={onToggleFull} className={iconBtn}
            aria-label={t(full ? 'player.prof.side.exitFull' : 'player.prof.side.full')} title={t(full ? 'player.prof.side.exitFull' : 'player.prof.side.full')}>
            {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          {!full && (
            <button type="button" onClick={onCollapse} className={iconBtn}
              aria-label={t('player.prof.side.collapse')} title={t('player.prof.side.collapse')}>
              <PanelLeftClose size={18} className="rtl:-scale-x-100" />
            </button>
          )}
        </div>
      </div>
      {(s.loading || s.failed) && (
        <p className="relative mx-3 bg-ink/70 px-3 py-1 text-[13px] text-white">{t(s.failed ? 'player.prof.error' : 'player.prof.loading')}</p>
      )}

      {/* Gespraech: im Vollbild schmal und mittig, sonst ueber die ganze Spalte */}
      {/* Das Gespraech belegt hoechstens den unteren Teil: sein Gesicht bleibt frei, laengere
          Verlaeufe scrollen in sich. */}
      {teaching ? (
        <TeachingQuote s={s} script={conv.stage?.script ?? ''} canTalk={canTalk} onAsk={openChat} />
      ) : (
      <div className={`relative mt-auto min-h-0 flex flex-col ${full ? 'w-full max-w-[780px] mx-auto max-h-[58%]' : 'max-h-[64%]'}`}>
        {canTalk && studentId ? (
          <ChatBody
            studentId={studentId}
            courseId={courseId}
            context={context}
            heightClassName="flex-1 min-h-0"
            spoken
            hideComposer
            variant="overlay"
            liveLast={liveAnswer}
            tail={speakingBubble}
            emptyHint={t('player.prof.col.idle')}
            {...conv.chat}
          />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col justify-end px-4">{speakingBubble}</div>
        )}

        {/* Abspielen, Langsamer, Quizfrage vorlesen, Vorschlaege: eine Zeile, seitlich wischbar */}
        <div className="flex gap-2 overflow-x-auto px-4 pt-3 pb-1 [scrollbar-width:none]" data-no-swipe>
          {!bar && !s.empty && (s.speaking ? (
            <button type="button" onClick={s.stop} className={pill}><Square size={14} /> {t('player.prof.stop')}</button>
          ) : (
            <button type="button" onClick={s.play} disabled={s.loading} className={pill}>
              {s.played ? <RotateCcw size={14} /> : <Play size={14} />}
              {conv.answering ? t('player.prof.replay') : t('player.prof.side.listenCard')}
            </button>
          ))}
          {!bar && !s.empty && (
            <button type="button" onClick={s.toggleSlow} aria-pressed={s.slow} aria-label={t('player.prof.slower')} title={t('player.prof.slower')}
              className={s.slow ? `${pillBase} bg-brand-green text-white` : pill}>
              <Turtle size={16} />
            </button>
          )}
          {conv.readable && (
            <button type="button" onClick={conv.read} className={pill}>
              {t(conv.readable.kind === 'result' ? 'player.prof.col.readResult' : 'player.prof.col.readQuestion')}
            </button>
          )}
          {canTalk && CHIPS.map(k => (
            <button key={k} type="button" disabled={conv.panel.busy} onClick={() => conv.panel.onAsk(t(k))} className={pill}>{t(k)}</button>
          ))}
          <button type="button" onClick={s.toggleTextOnly} className={pill}>
            {t(s.textOnly ? 'player.prof.showAvatar' : 'player.prof.textOnly')}
          </button>
        </div>
        {s.hint && <p className="px-4 pb-1 text-[13px] text-on-green-2">{s.hint}</p>}

        {canTalk ? <TalkBar lang={lang} conv={conv} focusKey={focusKey + askKey} onVoiceMood={onVoiceMood} /> : <div className="h-4" />}
      </div>
      )}
      {bar && createPortal(<LeadBar s={s} bar={bar} canTalk={canTalk} chat={chat} onAsk={openChat} />, bar.target)}
    </div>
  )
}

/** Unterrichtsansicht (Board AITeacher): sein Satz gross unten im Foto, das gerade gesprochene
 *  Wort gold. Wie ein Untertitel immer nur der aktuelle Abschnitt (hoechstens ~140 Zeichen):
 *  der ganze Sprechtext lag sonst ueber dem Gesicht. Steht er still, der erste Abschnitt. */
function TeachingQuote({ s, script, canTalk, onAsk }: { s: ProfFillState; script: string; canTalk: boolean; onAsk: () => void }) {
  const { t } = useLang()
  return (
    <div className="relative mt-auto px-6 pb-6">
      <p className="text-[13px] font-semibold text-on-green-2">{t('player.prof.says')}</p>
      <p className="mt-2 text-[20px] leading-snug font-medium text-white" aria-live="off">
        {script ? <Caption s={s} script={script} /> : t('player.prof.col.idle')}
      </p>
      {s.hint && <p className="mt-3 text-[13px] text-on-green-2">{s.hint}</p>}
      {canTalk && (
        <button type="button" onClick={onAsk}
          className="mt-4 inline-flex items-center gap-2 min-h-11 px-4 rounded-full bg-white/15 text-white text-[15px] font-semibold hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold">
          <Mic size={16} aria-hidden="true" />{t('player.prof.lead.askHint')}
        </button>
      )}
    </div>
  )
}

function Caption({ s, script }: { s: ProfFillState; script: string }) {
  const chunks = captionChunks(script, 140)
  if (!chunks.length) return null
  const at = s.spoken ? s.spoken.before.length : 0
  const chunk = chunks[chunkIndexAt(chunks, at)] ?? chunks[0]
  if (!s.spoken) return <>{chunk.text}</>
  const part = splitAtWord(chunk, at)
  return <>{part.before}<span className="text-brand-gold">{part.word}</span>{part.after}</>
}

/** Abspielleiste im Fuehrungsmodus: von vorn, Abspielen/Stopp, Fortschritt, Langsamer, Fragen.
 *  Die Fortschrittslinie folgt dem gesprochenen Text der Karte (nicht der Zeit), damit sie bei
 *  Aufnahme UND Browser-Stimme stimmt. Stoppen statt Pausieren: die Browser-Stimme kann nicht
 *  zuverlaessig an derselben Stelle weitermachen, deshalb sagt der Knopf, was er tut. */
function LeadBar({ s, bar, canTalk, chat, onAsk }: { s: ProfFillState; bar: ProfLeadBar; canTalk: boolean; chat: boolean; onAsk: () => void }) {
  const { t } = useLang()
  const total = s.spoken ? s.spoken.before.length + s.spoken.word.length + s.spoken.after.length : 0
  const pct = s.spoken && total ? Math.min(100, Math.round(((s.spoken.before.length + s.spoken.word.length) / total) * 100))
    : s.played && !s.speaking ? 100 : 0
  const round = 'shrink-0 rounded-full flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green disabled:opacity-50'
  return (
    <div className="flex items-center gap-3 min-w-0 flex-1">
      <button type="button" onClick={s.play} disabled={s.empty || s.loading}
        aria-label={t('player.prof.replay')} title={t('player.prof.replay')}
        className={`${round} w-12 h-12 text-ink hover:bg-ink/5`}>
        <RotateCcw size={22} aria-hidden="true" />
      </button>
      <button type="button" onClick={s.speaking ? s.stop : s.play} disabled={s.empty || s.loading}
        aria-label={t(s.speaking ? 'player.prof.stop' : 'player.prof.side.listenCard')}
        title={t(s.speaking ? 'player.prof.stop' : 'player.prof.side.listenCard')}
        className={`${round} w-[60px] h-[60px] bg-brand-green text-white hover:bg-ink`}>
        {s.loading ? <Loader2 size={22} className="animate-spin" aria-hidden="true" />
          : s.speaking ? <Square size={20} fill="currentColor" aria-hidden="true" />
          : <Play size={22} fill="currentColor" className="rtl:-scale-x-100" aria-hidden="true" />}
      </button>
      <div className="flex-1 min-w-0 flex flex-col gap-2 px-2">
        <div className="flex items-center justify-between gap-3 text-[13px] text-ink-3">
          <span className="truncate">{bar.label}</span>
          <span className="shrink-0 font-mono tabular-nums">{bar.step} / {bar.total}</span>
        </div>
        <div className="h-2 bg-ink/10" role="progressbar" aria-label={t('player.prof.lead.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="h-2 bg-brand-green transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {!s.empty && (
        <button type="button" onClick={s.toggleSlow} aria-pressed={s.slow}
          className={`shrink-0 h-11 px-4 rounded-full inline-flex items-center gap-2 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green ${s.slow ? 'bg-brand-green text-white' : 'bg-ink/5 text-ink hover:bg-ink/10'}`}>
          <Turtle size={18} aria-hidden="true" />{t('player.prof.slower')}
        </button>
      )}
      {canTalk && (
        <button type="button" onClick={onAsk} aria-pressed={chat}
          className={`shrink-0 h-11 px-4 rounded-full inline-flex items-center gap-2 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green ${chat ? 'bg-brand-green text-white' : 'bg-brand-green/10 text-brand-green hover:bg-brand-green hover:text-white'}`}>
          <MessageCircle size={18} aria-hidden="true" />{t('player.prof.lead.ask')}
        </button>
      )}
    </div>
  )
}

/** Mikrofon, Eingabe, Senden: kompakte Fassung von ProfTalkPanel fuer die Seitenleiste. */
function TalkBar({ lang, conv, focusKey, onVoiceMood }: { lang: string; conv: Conv; focusKey: number; onVoiceMood: (mood: string | null) => void }) {
  const { t } = useLang()
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<{ key: string; vars?: Record<string, string | number> } | null>(null)
  const sendTimer = useRef(0)
  const btnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { busy, onAsk, onStartTalking, phase, replyMood, asksBack } = conv.panel

  const clearPending = () => { window.clearTimeout(sendTimer.current); sendTimer.current = 0 }
  useEffect(() => clearPending, [])
  useEffect(() => { if (focusKey) inputRef.current?.focus({ preventScroll: true }) }, [focusKey])

  const ask = (raw: string) => {
    const text = raw.trim()
    clearPending()
    if (!text) { setStatus({ key: 'player.talk.needText' }); inputRef.current?.focus(); return }
    if (busy) return
    setInput('')
    setStatus(null)
    onAsk(text)
  }

  const mic = useProfListener({
    lang,
    onStart: () => { clearPending(); onStartTalking() },
    onStatus: (key, vars) => setStatus({ key, vars }),
    onDraft: text => setInput(text),
    onFinal: text => {
      setInput(text)
      setStatus({ key: 'player.talk.heard', vars: { text: text.slice(0, 90) } })
      clearPending()
      sendTimer.current = window.setTimeout(() => { sendTimer.current = 0; ask(text) }, AUTO_SEND_DELAY_MS)
    },
  })

  const listening = mic.state === 'listening'
  const working = mic.state === 'transcribing'

  // PROTOTYPE (Team 2): drive Emily's Rive emotions from voice conversation state.
  useEffect(() => {
    if (listening) onVoiceMood('Curious')
    else if (working || phase === 'thinking') onVoiceMood('Idea')
    else if (conv.answering && phase === 'answered') onVoiceMood(replyMood ?? 'Happy')
    else onVoiceMood(null)
  }, [listening, working, phase, conv.answering, replyMood, onVoiceMood])
  useEffect(() => () => onVoiceMood(null), [onVoiceMood])
  const micLabel = working ? t('player.talk.transcribing')
    : listening ? t(mic.holding ? 'player.talk.releaseToSend' : 'player.talk.tapToSend')
    : t('player.talk.mic')
  function overButton(e: React.PointerEvent) {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return true
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.repeat) return
    if (e.key === ' ') { e.preventDefault(); mic.pressStart() }
    else if (e.key === 'Enter') { e.preventDefault(); if (mic.state === 'idle') { mic.pressStart(); mic.pressEnd(true) } else mic.pressEnd(true) }
  }
  function onKeyUp(e: React.KeyboardEvent) { if (e.key === ' ') { e.preventDefault(); mic.pressEnd(true) } }
  // "er denkt nach" nur, solange er wirklich nachdenkt.
  const shownStatus = status && status.key === 'player.talk.thinking' && phase !== 'thinking' ? null : status

  if (mic.state === 'notice') {
    return (
      <div className="m-4 mt-2 bg-white p-4 space-y-3">
        <p className="text-[15px] text-ink-2">{t('player.talk.notice')}</p>
        <div className="flex gap-2">
          <button type="button" onClick={mic.confirmNotice} className="min-h-[44px] px-5 bg-brand-green text-white font-bold text-[15px]">{t('player.talk.noticeOk')}</button>
          <button type="button" onClick={mic.dismissNotice} className="min-h-[44px] px-4 bg-ink/5 text-ink-2 font-semibold text-[15px]">{t('player.talk.noticeNo')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="px-4 pt-2 pb-4">
      <p role="status" aria-live="polite" className="min-h-[20px] px-1 pb-1 text-[13px] text-on-green-2">
        {phase === 'thinking' ? t('player.talk.thinking') : shownStatus ? t(shownStatus.key, shownStatus.vars)
          : asksBack && phase === 'answered' && !listening ? <span className="font-bold text-brand-gold">{t('player.talk.yourTurn')}</span> : ''}
      </p>
      <div className="flex items-center gap-2 h-14 px-2 bg-white/95 rounded-full shadow-[0_10px_30px_rgba(0,0,0,0.25)]">
        <button
          ref={btnRef}
          type="button"
          aria-pressed={listening}
          aria-label={micLabel}
          title={micLabel}
          disabled={working}
          onPointerDown={e => { if (e.button !== 0 || working) return; e.currentTarget.setPointerCapture(e.pointerId); mic.pressStart() }}
          onPointerUp={e => { if (working) return; mic.pressEnd(overButton(e)) }}
          onPointerCancel={() => mic.pressEnd(false)}
          onContextMenu={e => e.preventDefault()}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onClick={e => { if (e.detail === 0 && !working) { if (mic.state === 'idle') { mic.pressStart(); mic.pressEnd(true) } else mic.pressEnd(true) } }}
          className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center text-white select-none touch-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-gold disabled:opacity-60 ${listening ? 'bg-bad' : 'bg-brand-green hover:bg-ink'}`}
        >
          {working ? <Loader2 size={18} className="animate-spin" /> : listening ? <Square size={16} fill="currentColor" /> : <Mic size={20} strokeWidth={2.4} />}
        </button>
        <input
          ref={inputRef}
          value={input}
          onChange={e => { clearPending(); setInput(e.target.value) }}
          onFocus={clearPending}
          onKeyDown={e => { if (e.key === 'Enter') ask(input) }}
          placeholder={t('player.prof.side.placeholder')}
          aria-label={t('player.prof.side.placeholder')}
          className="flex-1 min-w-0 h-11 px-2 bg-transparent text-[15px] text-ink placeholder:text-ink-3 focus:outline-none"
        />
        <button type="button" onClick={() => ask(input)} disabled={busy || !input.trim()} aria-label={t('player.talk.send')} title={t('player.talk.send')}
          className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center bg-field-sand text-brand-green disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green">
          <Send size={18} className="rtl:-scale-x-100" />
        </button>
      </div>
    </div>
  )
}
