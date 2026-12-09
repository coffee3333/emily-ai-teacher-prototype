// PROTOTYPE COPY of LE Platform src/components/portal/LearningAssistantChat.tsx (origin/staging),
// lines 1-265 (ChatBody only; the Drawer and Modal wrappers are not needed). Changes are marked
// PROTOTYPE; everything else is verbatim.
// Brief 12.3: AI Learning Assistant — lernbegleitender KI-Chat, immer sichtbar
// im eigenen Player (LMS-Konzept Abschnitt 5+9: erste Hilfestufe, lokale
// Sprachbruecke). Persistiert je Student+Kurs in student_ai_chat. Grounding
// kommt AUSSCHLIESSLICH aus dem bereits geladenen Kontext (course-content-
// Antwort bzw. Kurs-Metadaten) — kein eigener Query auf course_builder_project.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MessageCircle, Send, Loader2 } from 'lucide-react'
// PROTOTYPE: history in localStorage (lib/chatStore.ts) instead of the table student_ai_chat.
import { loadChat, saveChat, type StudentAiChatMessage } from '../../lib/chatStore'
import { useLang } from '../../contexts/LanguageContext'
import { chatWithLearningAssistant, type LearningAssistantContext } from '../../lib/ai'
// PROTOTYPE (Team 2): answers come from the Emily backend (LangGraph + Claude) when it is there.
import { askEmily } from '../../api/tutorApi'
import { ApiError } from '../../api/client'

/** PROTOTYPE (Team 2): how Emily answered (face and whether she asked something back). */
export interface ReplyMeta { mood?: string; asksBack?: boolean }

/** PROTOTYPE (Team 2): backend first; the old browser path only when the backend has no AI or is not running. */
async function answer(
  context: LearningAssistantContext,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  aiLang: Parameters<typeof chatWithLearningAssistant>[2],
  spoken: boolean,
): Promise<{ reply: string; meta?: ReplyMeta }> {
  const tutor = context.tutor
  if (tutor) {
    try {
      const card = tutor.cardRef ? { ref: tutor.cardRef, revealed: tutor.revealed } : null
      const r = await askEmily(tutor.lessonId, history[history.length - 1].text, card, spoken)
      return { reply: r.reply, meta: { mood: r.mood, asksBack: r.asks_back } }
    } catch (err) {
      if (!(err instanceof ApiError && (err.code === 'ai_unconfigured' || err.code === 'offline'))) throw err
    }
  }
  return { reply: await chatWithLearningAssistant(context, history, aiLang, spoken ? { spoken: true } : undefined) }
}

interface ChatBodyProps {
  studentId: string
  courseId: string | null
  context: LearningAssistantContext
  /** Feste Hoehe fuer die Nachrichtenliste (Drawer vs. Modal unterschiedlich). */
  heightClassName: string
  /** Prof.-Sheet (2026-09-30): Antwort wird vorgelesen, daher kurz halten. */
  spoken?: boolean
  /** Prof.-Sheet: Frage von aussen (Sprache/Eingabefeld des Sheets). Neue `id` = neue Frage. */
  externalSend?: { id: number; text: string } | null
  /** Prof.-Sheet: die eigene Eingabezeile entfaellt, das Sheet hat sein eigenes Feld. */
  hideComposer?: boolean
  /** Antwort liegt vor (nie leer: eine leere Antwort gilt als Fehler, dann kommt onFail). */
  onReply?: (reply: string, meta?: ReplyMeta) => void
  /** 'limit' = Nutzungslimit erreicht (429), sonst ein anderer Fehler. */
  onFail?: (reason: 'limit' | 'error') => void
  onBusyChange?: (busy: boolean) => void
  /**
   * 'overlay' (2026-10-07): Sprechblasen ueber dem Foto von Prof. Emmanuel in der Seitenleiste.
   * Der Verlauf ist unten verankert (das Neueste steht direkt ueber der Eingabe), Aelteres
   * blendet nach oben aus. Standard ist die bisherige Darstellung (Drawer, Modal, Sheet).
   */
  variant?: 'default' | 'overlay'
  /** overlay: ersetzt waehrend er spricht den Text der letzten Antwort (Wort fuer Wort markiert). */
  liveLast?: ReactNode | null
  /** overlay: Text, solange noch nichts gefragt wurde. */
  emptyHint?: string
  /** overlay: zusaetzliche Blase ganz unten (etwa der Sprechtext der Karte, waehrend er laeuft). */
  tail?: ReactNode | null
  /** Von aussen gestellte Frage (z. B. "Warum wurde meine Abgabe zurueckgegeben?"); neue id = neue Frage. */
  autoAsk?: AssistantAsk | null
  /** Meldet, dass autoAsk gesendet wurde (der Drawer vergisst sie dann). */
  onAutoAskSent?: (id: number) => void
}

/** Eine Frage, die der Player im Namen der Person stellt (Knopf an der Karte). */
export interface AssistantAsk { id: number; text: string }

/** Lokale Fehlermeldung im Verlauf: nur angezeigt, nie gespeichert, nie ans Modell geschickt. */
type ChatMsg = StudentAiChatMessage & { failed?: true }
const keep = (m: ChatMsg) => !m.failed && m.content.trim().length > 0
const strip = (list: ChatMsg[]): StudentAiChatMessage[] => list.filter(keep).map(({ role, content, ts }) => ({ role, content, ts }))

/** Gemeinsame Chat-Logik + -Anzeige, wird von der Drawer- und der Modal-Variante genutzt. */
export function ChatBody({ studentId, courseId, context, heightClassName, spoken, externalSend, hideComposer, onReply, onFail, onBusyChange, variant = 'default', liveLast, emptyHint, tail, autoAsk, onAutoAskSent }: ChatBodyProps) {
  const { t, aiLang } = useLang()
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [messages, setMessages] = useState<ChatMsg[]>([])
  // Verlauf liess sich nicht laden: dann wird NICHT gespeichert. Der Upsert schreibt die
  // ganze Liste, er haette die bisherige Konversation durch die zwei neuen Nachrichten ersetzt.
  const [historyFailed, setHistoryFailed] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- verbatim platform code (rule class is in the platform lint baseline)
    setLoadingHistory(true)
    async function loadHistory() {
      const { data, error } = await loadChat(studentId, courseId)
      if (cancelled) return
      if (error) {
        console.error('student_ai_chat load:', error)
        setHistoryFailed(true)
      } else {
        setHistoryFailed(false)
        setMessages(data ?? [])
      }
      setLoadingHistory(false)
    }
    loadHistory().catch(err => {
      console.error('student_ai_chat load:', err)
      if (!cancelled) { setHistoryFailed(true); setLoadingHistory(false) }
    })
    return () => { cancelled = true }
  }, [studentId, courseId])

  useEffect(() => {
    // block:'nearest' — im Sheet darf das Nachrichtenende nur die Liste
    // scrollen, nicht die Seite dahinter (sonst springt die Karte weg).
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy, tail])

  async function persist(next: ChatMsg[]) {
    if (historyFailed) return
    const { error } = await saveChat(studentId, courseId, strip(next))
    if (error) console.error('student_ai_chat save:', error)
  }

  // Von aussen gestellte Frage: erst nach dem Laden des Verlaufs senden, sonst
  // ueberschreibt der geladene Verlauf die neue Nachricht. Jede id nur einmal.
  const askedRef = useRef<number | null>(null)
  useEffect(() => {
    if (!autoAsk || loadingHistory || busy || askedRef.current === autoAsk.id) return
    askedRef.current = autoAsk.id
    onAutoAskSent?.(autoAsk.id)
    void sendText(autoAsk.text)
  }, [autoAsk, loadingHistory, busy]) // eslint-disable-line react-hooks/exhaustive-deps

  async function sendText(raw: string) {
    const text = raw.trim()
    if (!text || busy) return
    const userMsg: ChatMsg = { role: 'user', content: text, ts: new Date().toISOString() }
    const next: ChatMsg[] = [...messages, userMsg]
    setMessages(next)
    setInput('')
    setBusy(true)
    onBusyChange?.(true)
    try {
      const { reply, meta } = await answer(context, next.filter(keep).map(m => ({ role: m.role, text: m.content })), aiLang, !!spoken)
      const assistantMsg: ChatMsg = { role: 'assistant', content: reply, ts: new Date().toISOString() }
      const withReply = [...next, assistantMsg]
      setMessages(withReply)
      onReply?.(reply, meta)
      await persist(withReply)
    } catch (err) {
      console.error('chatWithLearningAssistant:', err)
      // Nutzungslimit (429 vom eigenen Proxy): eigene Meldung mit Wartehinweis statt
      // "versuch es erneut", das ermuntert nur zum sofortigen Wiederholen.
      const limited = (err as { status?: number } | null)?.status === 429 || (err instanceof ApiError && err.code === 'ai_busy')
      const errMsg: ChatMsg = { role: 'assistant', content: t(limited ? 'assistant.limit' : 'assistant.error'), ts: new Date().toISOString(), failed: true }
      setMessages([...next, errMsg])
      onFail?.(limited ? 'limit' : 'error')
    } finally {
      setBusy(false)
      onBusyChange?.(false)
    }
  }
  const send = () => sendText(input)

  // Frage von aussen (Prof.-Sheet): genau einmal je id abschicken.
  const lastExternal = useRef(0)
  useEffect(() => {
    if (!externalSend || externalSend.id === lastExternal.current || loadingHistory) return
    lastExternal.current = externalSend.id
    void sendText(externalSend.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSend, loadingHistory])

  if (variant === 'overlay') {
    const lastAssistant = messages.reduce((acc, m, i) => (m.role === 'assistant' && !m.failed ? i : acc), -1)
    return (
      <div
        className={`overflow-y-auto overscroll-contain [scrollbar-width:none] flex flex-col gap-3 px-4 pt-10 ${heightClassName}`}
        // Aelteres blendet nach oben aus, statt hart abgeschnitten zu werden.
        style={{ WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 48px)', maskImage: 'linear-gradient(to bottom, transparent 0, #000 48px)' }}
      >
        {/* Abstandshalter: haelt kurze Verlaeufe unten, laesst lange normal scrollen. */}
        <div className="flex-1" aria-hidden="true" />
        {loadingHistory ? (
          <Loader2 size={18} className="animate-spin text-white self-center" />
        ) : messages.length === 0 && !tail && emptyHint ? (
          <p className="self-start max-w-[92%] px-4 py-3 rounded-[18px_18px_18px_6px] bg-[rgba(19,24,22,0.72)] backdrop-blur-md text-[15px] leading-snug text-white">{emptyHint}</p>
        ) : null}
        {!loadingHistory && messages.map((m, i) => (
          m.role === 'user' ? (
            <div key={i} className="self-end max-w-[85%] px-4 py-3 rounded-[18px_18px_6px_18px] bg-white text-[15px] leading-snug text-ink whitespace-pre-wrap">{m.content}</div>
          ) : (
            <div key={i} className={`self-start max-w-[92%] px-4 py-3 rounded-[18px_18px_18px_6px] backdrop-blur-md text-white whitespace-pre-wrap ${m.failed ? 'bg-bad' : 'bg-[rgba(19,24,22,0.72)]'} ${i === lastAssistant ? 'text-[17px] leading-relaxed' : 'text-[15px] leading-snug'}`}>
              {i === lastAssistant && liveLast ? liveLast : m.content}
            </div>
          )
        ))}
        {busy && (
          <div className="self-start bg-[rgba(19,24,22,0.72)] backdrop-blur-md px-4 py-3 rounded-[18px_18px_18px_6px] flex gap-1" role="status" aria-label={t('player.talk.thinking')}>
            {[0, 150, 300].map(d => <div key={d} className="w-2 h-2 rounded-full bg-white/70 animate-bounce" style={{ animationDelay: `${d}ms` }} />)}
          </div>
        )}
        {tail}
        <div ref={endRef} />
      </div>
    )
  }

  // Brief 16.6: Liquid Glass/Flaechen-Design — keine Rahmen/Radien/Schatten,
  // Trennung ueber Flaechenwechsel (eigene Nachricht = Gruen, Assistent = Ink/5).
  return (
    <>
      <div className={`overflow-y-auto p-4 space-y-3 ${heightClassName}`}>
        {loadingHistory ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 size={20} className="animate-spin text-ink-3" />
          </div>
        ) : messages.length === 0 ? (
          hideComposer ? null : <div className="h-full flex flex-col items-center justify-center text-center gap-2 select-none">
            <div className="w-12 h-12 bg-ink/5 flex items-center justify-center">
              <MessageCircle size={22} className="text-brand-green" />
            </div>
            <p className="text-[15px] font-semibold text-ink">{t('assistant.emptyTitle')}</p>
            <p className="text-[13px] text-ink-3 max-w-[260px]">{t('assistant.emptyDesc')}</p>
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] px-4 py-3 text-[15px] whitespace-pre-wrap ${
                m.role === 'user' ? 'bg-brand-green text-white' : 'bg-ink/5 text-ink-2'
              }`}>{m.content}</div>
            </div>
          ))
        )}
        {busy && (
          <div className="flex justify-start">
            <div className="bg-ink/5 px-4 py-3 flex gap-1">
              {[0, 150, 300].map(d => <div key={d} className="w-2 h-2 bg-ink/30 animate-bounce" style={{ animationDelay: `${d}ms` }} />)}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {!hideComposer && <div className="p-3 flex gap-2 shrink-0 bg-ink/5">
        <input
          className="flex-1 px-3 py-2 bg-white text-[15px] text-ink placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-brand-green"
          placeholder={t('assistant.inputPlaceholder')}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
          disabled={busy}
        />
        <button
          onClick={() => void send()}
          disabled={!input.trim() || busy}
          className="shrink-0 w-10 h-10 bg-brand-green flex items-center justify-center text-white hover:bg-ink disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          aria-label={t('assistant.send')}
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
        </button>
      </div>}
    </>
  )
}

