import { useEffect, useRef, useState } from 'react'
import { Loader2, Mic, Square } from 'lucide-react'
import { useLang } from '../../contexts/LanguageContext'
import { AUTO_SEND_DELAY_MS } from '../../lib/profTalk'
import { useProfListener } from './useProfListener'

/* Gespraechsleiste von Prof. Emmanuel (2026-09-30), nach Konstantins Demo
 * "Prof. Emmanuel, Mission 03", Ansicht "Talk to him".
 *
 * Uebernommen: Band "Conversation / Your speech becomes editable text", "Ask naturally",
 * die Zone "Ask him · any time, by voice or text" mit Knopf "Talk to him", Feld "or type your
 * question here", Knopf "Ask", die Vorschlagsfragen, die Statuszeile (listening, hearing,
 * heard, thinking) und die Zustandsbeschriftung des Knopfs (Listening, tap to send /
 * Transcribing). Der Ablauf ist der der Demo: Browser-Erkennung zuerst, Wort erscheint live
 * im Feld, danach wird gefragt.
 *
 * Anders als in der Demo: Halten UND Antippen, Wegziehen verwirft; das erkannte Wort bleibt
 * kurz korrigierbar, bevor es abgeschickt wird (Feld antippen haelt es an).
 */

export type TalkPhase = 'idle' | 'thinking' | 'answered'

const CHIPS = ['player.talk.chip1', 'player.talk.chip2', 'player.talk.chip3']

export default function ProfTalkPanel({
  lang, phase, question, busy, onAsk, onStartTalking, onVoiceMood, replyMood, asksBack,
}: {
  lang: string
  phase: TalkPhase
  question: string | null
  busy: boolean
  onAsk: (text: string) => void
  /** Vor dem Zuhoeren: Prof. verstummt, Sprachausgabe wird fuer iOS im Tipp freigeschaltet. */
  onStartTalking: () => void
  /** PROTOTYPE (Team 2): report active voice state so Emily can mirror listening/thinking/answered emotions. */
  onVoiceMood?: (mood: string | null) => void
  /** PROTOTYPE (Team 2): Emily's face for her answer, and whether she asked something back. */
  replyMood?: string | null
  asksBack?: boolean
}) {
  const { t } = useLang()
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<{ key: string; vars?: Record<string, string | number> } | null>(null)
  const sendTimer = useRef(0)
  const btnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const clearPending = () => { window.clearTimeout(sendTimer.current); sendTimer.current = 0 }
  useEffect(() => clearPending, [])

  const ask = (raw: string) => {
    const text = raw.trim()
    clearPending()
    if (!text) { setStatus({ key: 'player.talk.needText' }); inputRef.current?.focus(); return }
    if (busy) return
    setInput('')
    setStatus({ key: 'player.talk.thinking' })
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
      // Kurz korrigierbar: Feld antippen oder tippen haelt das Abschicken an.
      clearPending()
      sendTimer.current = window.setTimeout(() => { sendTimer.current = 0; ask(text) }, AUTO_SEND_DELAY_MS)
    },
  })

  const listening = mic.state === 'listening'
  const working = mic.state === 'transcribing'

  useEffect(() => {
    if (!onVoiceMood) return
    if (listening) onVoiceMood('Curious')
    else if (working || phase === 'thinking') onVoiceMood('Idea')
    else if (phase === 'answered') onVoiceMood(replyMood ?? 'Happy')
    else onVoiceMood(null)
  }, [listening, working, phase, replyMood, onVoiceMood])
  useEffect(() => () => onVoiceMood?.(null), [onVoiceMood])
  const label = working ? t('player.talk.transcribing')
    : listening ? t(mic.holding ? 'player.talk.releaseToSend' : 'player.talk.tapToSend')
    : t('player.talk.mic')

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.repeat) return
    if (e.key === ' ') { e.preventDefault(); mic.pressStart() }
    else if (e.key === 'Enter') {
      e.preventDefault()
      // Enter schaltet um: erster Druck startet, naechster sendet
      if (mic.state === 'idle') { mic.pressStart(); mic.pressEnd(true) } else mic.pressEnd(true)
    }
  }
  function onKeyUp(e: React.KeyboardEvent) {
    if (e.key === ' ') { e.preventDefault(); mic.pressEnd(true) }
  }
  function overButton(e: React.PointerEvent) {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return true
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
  }

  const bars = [0.35, 0.6, 1, 0.6, 0.35]
  // "er denkt nach" gilt nur, solange er wirklich nachdenkt. Nach Antwort oder Fehler
  // stand die Zeile sonst dauerhaft da, neben einem Band, das schon "antwortet" zeigte.
  const shownStatus = status && status.key === 'player.talk.thinking' && phase !== 'thinking' ? null : status

  return (
    <div>
      {/* Band wie in der Demo: was gerade passiert */}
      <div className="bg-brand-green text-white px-4 py-3 flex items-baseline justify-between gap-3 text-[13px]">
        <b className="font-bold">{t(phase === 'idle' ? 'player.talk.kindbar' : 'player.talk.kindbarQuestion')}</b>
        <span className="text-[#CFE0DB] text-end">
          {t(phase === 'idle' ? 'player.talk.kindbarSub' : phase === 'thinking' ? 'player.talk.kindbarThinking' : asksBack ? 'player.talk.yourTurn' : 'player.talk.kindbarAnswers')}
        </span>
      </div>
      {question && (
        <p className="px-4 pt-3 text-[15px] text-ink-2">{question}</p>
      )}
      {phase === 'idle' && (
        <div className="px-4 pt-3">
          <h4 className="font-display font-extrabold text-[17px] text-ink">{t('player.talk.naturally')}</h4>
          <p className="text-[13px] text-ink-2 mt-1">{t('player.talk.naturallyNote')}</p>
        </div>
      )}

      {/* Zone: Fragen, jederzeit, per Stimme oder Text */}
      <div className="mt-4 bg-field-sand px-4 py-4 space-y-3">
        <h5 className="text-[13px] font-semibold text-ink-2">{t('player.talk.zone')}</h5>

        {mic.state === 'notice' ? (
          <div className="bg-white p-4 space-y-3">
            <p className="text-[15px] text-ink-2">{t('player.talk.notice')}</p>
            <div className="flex gap-2">
              <button type="button" onClick={mic.confirmNotice}
                className="min-h-[44px] px-5 bg-brand-green text-white font-bold text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green">
                {t('player.talk.noticeOk')}
              </button>
              <button type="button" onClick={mic.dismissNotice}
                className="min-h-[44px] px-4 bg-ink/5 text-ink-2 font-semibold text-[15px]">
                {t('player.talk.noticeNo')}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <button
              ref={btnRef}
              type="button"
              aria-pressed={listening}
              disabled={working}
              onPointerDown={e => { if (e.button !== 0 || working) return; e.currentTarget.setPointerCapture(e.pointerId); mic.pressStart() }}
              onPointerUp={e => { if (working) return; mic.pressEnd(overButton(e)) }}
              onPointerCancel={() => mic.pressEnd(false)}
              onContextMenu={e => e.preventDefault()}
              onKeyDown={onKeyDown}
              onKeyUp={onKeyUp}
              onClick={e => { if (e.detail === 0 && !working) { if (mic.state === 'idle') { mic.pressStart(); mic.pressEnd(true) } else mic.pressEnd(true) } }}
              className={`min-h-[56px] flex-1 px-5 flex items-center justify-center gap-3 font-display font-extrabold text-[17px] select-none touch-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green disabled:opacity-60 ${
                // Gruen statt Gold: im Missions-Screen ist das EINE Gold der Weiter-Knopf
                // (le-design Regel 3, LessonPlayer-Vorlage: "Ask teacher" nicht gold).
                listening ? 'bg-bad text-white' : 'bg-brand-green text-white hover:bg-ink'
              }`}
            >
              {working ? <Loader2 size={20} className="animate-spin" />
                : listening ? <Square size={18} fill="currentColor" />
                : <Mic size={20} strokeWidth={2.4} />}
              {label}
            </button>
            {/* Pegel: nur auf dem Aufnahme-Weg (Firefox, ohne Browser-Erkennung); sonst ruhig pulsierend */}
            {listening && (
              <div role="meter" aria-label={t('player.talk.level')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mic.level * 100)}
                className="flex items-center gap-1 h-10 shrink-0">
                {bars.map((k, i) => (
                  <span key={i}
                    className={`w-1.5 bg-bad ${mic.engine === 'server' ? '' : 'le-talk-pulse'}`}
                    style={mic.engine === 'server'
                      ? { height: `${Math.max(8, Math.round(mic.level * k * 40))}px`, transition: 'height 80ms linear' }
                      : { height: `${Math.round(40 * k)}px`, animationDelay: `${i * 90}ms` }} />
                ))}
              </div>
            )}
          </div>
        )}
        <p className="text-[13px] text-ink-3">{t('player.talk.micHint')}</p>

        <div className="flex gap-2">
          <input
            ref={inputRef}
            value={input}
            onChange={e => { clearPending(); setInput(e.target.value) }}
            onFocus={clearPending}
            onKeyDown={e => { if (e.key === 'Enter') ask(input) }}
            placeholder={t('player.talk.placeholder')}
            aria-label={t('player.talk.placeholder')}
            className="flex-1 min-w-0 min-h-[48px] px-4 bg-white text-[17px] text-ink placeholder:text-ink-3 border border-ink/15 focus:outline-none focus:border-brand-green"
          />
          <button type="button" onClick={() => ask(input)} disabled={busy || !input.trim()}
            className="min-h-[48px] px-5 bg-brand-green text-white font-bold text-[15px] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green">
            {t('player.talk.send')}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {CHIPS.map(k => (
            <button key={k} type="button" disabled={busy} onClick={() => ask(t(k))}
              className="min-h-[44px] px-4 bg-white text-[13px] font-semibold text-ink-2 hover:bg-ink/5 disabled:opacity-40">
              {t(k)}
            </button>
          ))}
        </div>

        <p role="status" aria-live="polite" className="min-h-[20px] text-[13px] text-ink-2">
          {shownStatus ? t(shownStatus.key, shownStatus.vars) : ''}
        </p>
      </div>
    </div>
  )
}
