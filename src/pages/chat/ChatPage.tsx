import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, ExternalLink, Loader2, Mic, Play, Send, Square } from 'lucide-react'
import {
  finishLesson,
  getSession,
  patchDraft,
  sendMessage,
  waitForJob,
  type DraftOp,
  type Job,
  type Phase,
  type Session,
} from '../../api/builderApi'
import SlidePanel from './SlidePanel'
import { useDictation } from './useDictation'

const JOB_TEXT: Record<Job['kind'], string> = {
  plan: 'Emily is planning the slides...',
  slide: 'Emily is making the slide...',
  scene: 'Emily is drawing the animation (about a minute)...',
  resources: 'Emily is searching the web and checking the links (about a minute)...',
  game: 'Emily is writing the quiz game...',
  finish: "Saving the lesson and recording Emily's voice (1-3 min)...",
  record: 'Emily is working...',
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

function chatPlaceholder(phase: Phase): string {
  if (phase === 'intake' || phase === 'planning') return 'Answer Emily…'
  if (phase === 'list') return 'Adjust the slide list, or say go…'
  return 'Ask Emily to change or add a slide…'
}

function quickChipsFor(phase: Phase): string[] {
  if (phase === 'list') return ['Looks good, go', 'Next slide', 'Make all the rest']
  if (phase === 'slides') return ['Next slide', 'Make all the rest']
  return []
}

interface ChatColumnProps {
  session: Session
  working: boolean
  statusText: string | null
  chatError: string | null
  selectedSlide: number | null
  onClearSlide: () => void
  onSend: (text: string) => void
}

function ChatColumn({
  session,
  working,
  statusText,
  chatError,
  selectedSlide,
  onClearSlide,
  onSend,
}: ChatColumnProps) {
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // Voice input: the spoken text is added to the message box, to check before sending.
  const dictation = useDictation(spoken => {
    setText(prev => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken).slice(0, 2000))
    inputRef.current?.focus()
  })
  const recording = dictation.state === 'recording'
  const transcribing = dictation.state === 'transcribing'

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [session.chat.length, working, statusText, chatError])

  const submit = () => {
    const trimmed = text.trim()
    if (!trimmed || working) return
    onSend(trimmed.slice(0, 2000))
    setText('')
  }

  const chips = quickChipsFor(session.phase)

  return (
    <div className="bg-white flex flex-col h-[calc(100dvh-180px)] min-h-[420px] lg:h-[calc(100dvh-120px)]">
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {session.chat.map((m, i) =>
          m.role === 'teacher' ? (
            <div
              key={i}
              className={`ms-auto w-fit max-w-[88%] px-3.5 py-2.5 text-[15px] whitespace-pre-wrap break-words ${
                m.failed ? 'bg-warn/15 text-warn' : 'bg-brand-green text-white'
              }`}
            >
              <div className="[&_ol]:list-decimal [&_ol]:ps-5 [&_ol]:whitespace-normal [&_ul]:list-disc [&_ul]:ps-5 [&_ul]:whitespace-normal [&_li]:whitespace-pre-wrap">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown>
              </div>
            </div>
          ) : (
            <div key={i} className="flex items-start gap-2.5 max-w-[92%]">
              <span
                aria-hidden="true"
                className="w-7 h-7 rounded-full bg-brand-green text-white text-[13px] font-bold flex items-center justify-center shrink-0 mt-0.5"
              >
                E
              </span>
              <div
                className={`px-3.5 py-2.5 text-[15px] whitespace-pre-wrap break-words min-w-0 ${
                  m.failed ? 'bg-warn/15 text-warn' : 'bg-ink/5 text-ink'
                }`}
              >
                <div className="[&_ol]:list-decimal [&_ol]:ps-5 [&_ol]:whitespace-normal [&_ul]:list-disc [&_ul]:ps-5 [&_ul]:whitespace-normal [&_li]:whitespace-pre-wrap">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown>
                </div>
                {Boolean(m.changes) && (
                  <span className="block text-[12px] text-ink-3 mt-1">
                    {m.changes} change{m.changes === 1 ? '' : 's'} made
                  </span>
                )}
              </div>
            </div>
          ),
        )}

        {statusText && (
          <div role="status" className="flex items-center gap-2 text-[14px] text-ink-2 px-3.5 py-2.5 bg-ink/5 w-fit">
            <Loader2 size={15} className="animate-spin text-brand-green shrink-0" />
            <span>{statusText}</span>
          </div>
        )}

        {chatError && (
          <div role="alert" className="px-3.5 py-2.5 bg-warn/15 text-warn text-[14px]">
            {chatError}
          </div>
        )}

        <div ref={endRef} />
      </div>

      <form
        className="p-3 bg-ink/5 space-y-2 border-t border-ink/10"
        onSubmit={e => {
          e.preventDefault()
          submit()
        }}
      >
        {selectedSlide !== null && (
          <div className="flex items-center">
            <span className="px-2.5 py-1 bg-brand-green/15 text-brand-green text-[13px] font-semibold inline-flex items-center gap-1.5">
              <span>About slide {selectedSlide + 1}</span>
              <button
                type="button"
                onClick={onClearSlide}
                aria-label={`Clear slide ${selectedSlide + 1} focus`}
                className="px-1 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
              >
                ×
              </button>
            </span>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            maxLength={2000}
            value={text}
            disabled={working || transcribing}
            aria-label="Message to Emily"
            placeholder={recording ? 'Listening... tap the square when you are done.' : transcribing ? 'Turning your voice into text...' : chatPlaceholder(session.phase)}
            onChange={e => setText(e.target.value.slice(0, 2000))}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            className="block flex-1 resize-none bg-white border border-ink/15 px-3 py-2 text-[15px] text-ink disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
          />
          {dictation.supported && (
            <button
              type="button"
              disabled={working || transcribing}
              onClick={() => (recording ? dictation.stop() : void dictation.start())}
              aria-label={recording ? 'Stop recording' : 'Speak your message'}
              aria-pressed={recording}
              title={recording ? 'Stop recording' : 'Speak your message'}
              className={`min-h-[44px] min-w-[44px] px-3 py-2 font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green ${
                recording ? 'bg-bad text-white' : 'bg-white border border-ink/15 text-ink hover:bg-ink/5'
              }`}
            >
              {transcribing ? <Loader2 size={16} className="animate-spin" />
                : recording ? <><Square size={14} fill="currentColor" /><span className="text-[13px] tabular-nums">{dictation.seconds}s</span></>
                : <Mic size={16} />}
            </button>
          )}
          <button
            type="submit"
            disabled={working || recording || transcribing || !text.trim()}
            aria-label="Send message"
            className="min-h-[44px] min-w-[44px] px-3 py-2 bg-brand-green text-white hover:bg-ink font-semibold inline-flex items-center justify-center disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
          >
            <Send size={16} />
          </button>
        </div>

        {dictation.error && (
          <p role="alert" className="text-[13px] text-warn">{dictation.error}</p>
        )}

        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map(chip => (
              <button
                key={chip}
                type="button"
                disabled={working}
                onClick={() => onSend(chip)}
                className="px-2.5 py-1 text-[13px] font-semibold bg-white border border-ink/15 text-ink hover:bg-ink/5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
              >
                {chip}
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}

export default function ChatPage() {
  const { sessionId = '' } = useParams()
  return <ChatSessionView key={sessionId} sessionId={sessionId} />
}

function ChatSessionView({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [chatError, setChatError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [startingFinish, setStartingFinish] = useState(false)
  const [pollingJob, setPollingJob] = useState(false)
  const [activeJob, setActiveJob] = useState<Job | null>(null)
  const [selectedSlide, setSelectedSlide] = useState<number | null>(null)
  const [mobileTab, setMobileTab] = useState<'chat' | 'slides'>('chat')

  const abortRef = useRef<AbortController | null>(null)
  const handledJobsRef = useRef<Set<string>>(new Set())
  const prevMadeCountRef = useRef<number | null>(null)

  const followSessionJobs = useCallback(
    async (first: Session, signal: AbortSignal, isInitialLoad: boolean): Promise<void> => {
      let initial = isInitialLoad
      for (let next = first; ;) {
        if (signal.aborted) return

        const madeCount = next.draft?.items.filter(it => it.slide !== null).length ?? 0
        if (prevMadeCountRef.current !== null && madeCount > prevMadeCountRef.current) {
          setMobileTab('slides')
        }
        prevMadeCountRef.current = madeCount
        setSession(next)

        const lastMsg = next.chat[next.chat.length - 1]
        const jobId = lastMsg?.job_id
        if (!jobId || handledJobsRef.current.has(jobId)) return

        handledJobsRef.current.add(jobId)
        if (!initial) setPollingJob(true)

        try {
          let sawRunning = !initial
          const finished = await waitForJob(
            jobId,
            j => {
              if (j.status === 'queued' || j.status === 'running') {
                sawRunning = true
                setPollingJob(true)
                setActiveJob(j)
              }
            },
            signal,
          )
          if (signal.aborted) return
          setActiveJob(null)
          setPollingJob(false)

          if (!sawRunning) {
            return
          }

          if (finished.status === 'error') {
            setChatError(finished.error ?? 'Emily could not finish this step.')
          }

          next = await getSession(sessionId)
          initial = false
        } catch (err) {
          if (!signal.aborted) {
            setActiveJob(null)
            setPollingJob(false)
            setChatError(errText(err))
          }
          return
        }
      }
    },
    [sessionId],
  )

  useEffect(() => {
    const controller = new AbortController()
    abortRef.current = controller
    handledJobsRef.current = new Set()
    prevMadeCountRef.current = null

    getSession(sessionId)
      .then(s => followSessionJobs(s, controller.signal, true))
      .catch(err => {
        if (!controller.signal.aborted) setLoadError(errText(err))
      })

    return () => {
      controller.abort()
    }
  }, [sessionId, followSessionJobs])

  if (!session) {
    return (
      <div className="min-h-dvh bg-field-sand text-ink flex items-center justify-center p-6">
        {loadError ? (
          <div className="max-w-md text-center space-y-3">
            <p role="alert" className="text-[15px] text-bad">
              {loadError}
            </p>
            <Link to="/" className="inline-block text-[14px] font-semibold text-brand-green underline">
              Emily
            </Link>
          </div>
        ) : (
          <Loader2 className="animate-spin text-brand-green" />
        )}
      </div>
    )
  }

  const items = session.draft?.items ?? []
  const effectiveSelected =
    selectedSlide !== null && selectedSlide >= 0 && selectedSlide < items.length ? selectedSlide : null
  const allSlidesMade = items.length > 0 && items.every(it => it.slide !== null)
  const finishRunning = startingFinish || activeJob?.kind === 'finish'
  const working = sending || pollingJob || finishRunning || activeJob !== null

  const statusText = finishRunning
    ? JOB_TEXT.finish
    : activeJob
      ? JOB_TEXT[activeJob.kind]
      : sending || pollingJob
        ? 'Emily is working...'
        : null

  const lastMsg = session.chat[session.chat.length - 1]
  const slideJobRunning =
    activeJob?.kind === 'slide' ||
    (pollingJob && Boolean(lastMsg?.job_id) && (session.phase === 'list' || session.phase === 'slides'))

  const showDoneButton =
    !finishRunning && (session.phase === 'slides' || (session.phase === 'done' && allSlidesMade))
  const doneDisabled = !allSlidesMade || working
  const changedSinceDone = Boolean(session.lesson_id) && session.phase === 'slides'

  const handleSend = async (text: string, focusOverride?: number) => {
    const signal = abortRef.current?.signal
    const focus = focusOverride ?? effectiveSelected ?? undefined
    setSending(true)
    setChatError(null)
    try {
      const updated = await sendMessage(sessionId, text, focus)
      setSelectedSlide(null)
      setSending(false)
      if (signal && !signal.aborted) {
        await followSessionJobs(updated, signal, false)
      } else if (!signal?.aborted) {
        setSession(updated)
      }
    } catch (err) {
      if (!signal?.aborted) {
        setSending(false)
        setChatError(errText(err))
      }
    }
  }

  const handlePatch = async (ops: DraftOp[]): Promise<void> => {
    const updated = await patchDraft(sessionId, ops)
    setSession(updated)
  }

  const handleFinish = async () => {
    if (!allSlidesMade || working) return
    const signal = abortRef.current?.signal
    setStartingFinish(true)
    setChatError(null)
    try {
      const job = await finishLesson(sessionId)
      if (signal?.aborted) return
      handledJobsRef.current.add(job.id)
      setActiveJob(job)
      setStartingFinish(false)

      const finished = await waitForJob(
        job.id,
        j => {
          if (j.status === 'queued' || j.status === 'running') {
            setActiveJob(j)
          }
        },
        signal,
      )
      if (signal?.aborted) return
      setActiveJob(null)

      if (finished.status === 'error') {
        setChatError(finished.error ?? 'Emily could not finish saving the lesson.')
      }

      const fresh = await getSession(sessionId)
      if (signal && !signal.aborted) {
        await followSessionJobs(fresh, signal, false)
      } else if (!signal?.aborted) {
        setSession(fresh)
      }
    } catch (err) {
      if (!signal?.aborted) {
        setStartingFinish(false)
        setActiveJob(null)
        setChatError(errText(err))
      }
    }
  }

  const lessonTitle = session.draft?.title?.trim() || 'New lesson'

  return (
    <div className="min-h-dvh bg-field-sand text-ink">
      <div className="max-w-7xl mx-auto px-4 py-4 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link to="/" className="text-[12px] font-bold uppercase tracking-wide text-brand-green hover:underline">
              Emily
            </Link>
            <h1 className="font-display font-extrabold text-[22px] text-ink leading-tight truncate">{lessonTitle}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {changedSinceDone && (
              <span className="text-[12px] font-semibold text-warn">Changed since the last Done</span>
            )}

            {session.lesson_id && (
              <Link
                to={`/learn/${encodeURIComponent(session.lesson_id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 py-2 bg-white border border-ink/15 text-ink hover:bg-ink/5 text-[14px] font-semibold inline-flex items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
              >
                <Play size={15} />
                <span>Play the lesson</span>
                <ExternalLink size={13} className="text-ink-3" />
              </Link>
            )}

            {showDoneButton && (
              <button
                type="button"
                disabled={doneDisabled}
                title={!allSlidesMade ? 'Make all slides first' : undefined}
                onClick={() => void handleFinish()}
                className="min-h-[40px] px-4 py-2 bg-brand-green text-white hover:bg-ink text-[14px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
              >
                <Check size={16} />
                <span>Done</span>
              </button>
            )}
          </div>
        </header>

        <div role="tablist" aria-label="Chat and slides view" className="flex border-b border-ink/15 bg-white lg:hidden">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'chat'}
            onClick={() => setMobileTab('chat')}
            className={`flex-1 min-h-[44px] px-4 py-2 text-[14px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green ${
              mobileTab === 'chat' ? 'text-brand-green border-b-2 border-brand-green' : 'text-ink-2'
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'slides'}
            onClick={() => setMobileTab('slides')}
            className={`flex-1 min-h-[44px] px-4 py-2 text-[14px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green ${
              mobileTab === 'slides' ? 'text-brand-green border-b-2 border-brand-green' : 'text-ink-2'
            }`}
          >
            Slides
          </button>
        </div>

        <div className="lg:grid lg:grid-cols-[40fr_60fr] lg:gap-6 lg:items-start">
          <div className={`${mobileTab === 'chat' ? 'block' : 'hidden'} lg:block lg:sticky lg:top-4`}>
            <ChatColumn
              session={session}
              working={working}
              statusText={statusText}
              chatError={chatError}
              selectedSlide={effectiveSelected}
              onClearSlide={() => setSelectedSlide(null)}
              onSend={t => void handleSend(t)}
            />
          </div>

          <div className={`${mobileTab === 'slides' ? 'block' : 'hidden'} lg:block min-w-0`}>
            <SlidePanel
              draft={session.draft}
              phase={session.phase}
              findings={session.findings}
              selected={effectiveSelected}
              slideJobRunning={slideJobRunning}
              busy={working}
              onSelect={setSelectedSlide}
              onPatch={handlePatch}
              sceneJobSlide={activeJob?.kind === 'scene' ? effectiveSelected : null}
              onAsk={(text, index) => {
                setSelectedSlide(index)
                void handleSend(text, index)
              }}
              onSay={text => void handleSend(text)}
              extrasJob={activeJob?.kind === 'resources' || activeJob?.kind === 'game' ? activeJob.kind : null}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
