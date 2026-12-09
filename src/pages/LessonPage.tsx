/* Lesson player at /learn/:lessonId. Loads the lesson from the backend and provides it via LessonContext. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { RotateCcw } from 'lucide-react'
import { useLang } from '../contexts/LanguageContext'
import { BACKEND } from '../lib/supabase'
import { voiceStatus } from '../lib/profVoice'
import type { ProfRole } from '../lib/profLead'
import type { Lang } from '../lib/i18n/lang'
import { clearChat } from '../lib/chatStore'
import MissionPlayer from '../demo/MissionPlayer'
import { lessonFromApi } from '../demo/mission'
import { LessonContext } from '../demo/lessonContext'
import { setCurrentLesson } from '../demo/lessonStore'
import { getLesson, type LessonDetail } from '../api/lessonApi'
import { forgetConversation } from '../api/tutorApi'
import { BootError, BootLoading } from '../BootScreen'

function Badge({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`px-2 py-0.5 rounded-full text-[12px] font-semibold ${ok ? 'bg-good/15 text-good' : 'bg-warn/15 text-warn'}`}>
      {children}
    </span>
  )
}

export default function LessonPage() {
  const { lessonId = '' } = useParams()
  const [search] = useSearchParams()
  const dev = search.get('dev') === '1'
  const { t, lang, setLang } = useLang()
  const [detail, setDetail] = useState<LessonDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [role, setRole] = useState<ProfRole>('lead')
  const [voice, setVoice] = useState<{ configured: boolean; speak: boolean; engine?: string } | null>(null)
  const [resetKey, setResetKey] = useState(0)

  useEffect(() => {
    void voiceStatus().then(setVoice)
  }, [])

  useEffect(() => {
    let gone = false
    getLesson(lessonId)
      .then(d => {
        if (gone) return
        setCurrentLesson(d)
        setDetail(d)
        setError(null)
      })
      .catch(err => {
        if (!gone) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      gone = true
    }
  }, [lessonId, attempt])

  useEffect(() => () => setCurrentLesson(null), [])

  const lesson = useMemo(() => (detail ? lessonFromApi(detail) : null), [detail])
  if (error) return <BootError message={error} onRetry={() => setAttempt(n => n + 1)} />
  if (!lesson) return <BootLoading />
  const m = lesson.mission

  return (
    <LessonContext.Provider value={lesson}>
      <div className="min-h-dvh bg-field-sand text-ink">
        <header className="sticky top-0 z-40 bg-field-sand/90 backdrop-blur border-b border-ink/10">
          <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1">
              <Link to="/" className="text-[12px] font-bold uppercase tracking-wide text-brand-green hover:underline">
                Emily
              </Link>
              <h1 className="font-display font-extrabold text-[17px] leading-tight line-clamp-2">{m.title}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 ms-auto">
              {/* Developer controls only with ?dev=1, learners see the lesson. */}
              {dev && <Badge ok={BACKEND === 'supabase'}>{t(`demo.backend.${BACKEND}`)}</Badge>}
              {dev && (
                <Badge ok={!!voice?.speak}>
                  Voice: {voice?.speak ? (voice.engine === 'kokoro' ? 'Kokoro' : 'ElevenLabs') : 'browser'}
                </Badge>
              )}
              {dev && (
                <label className="text-[13px] flex items-center gap-1">
                  Emily
                  <select
                    value={role}
                    onChange={e => setRole(e.target.value as ProfRole)}
                    className="bg-white px-1 py-0.5"
                  >
                    <option value="lead">leads (lead)</option>
                    <option value="assist">accompanies (assist)</option>
                    <option value="off">off</option>
                  </select>
                </label>
              )}
              <select
                aria-label="Language"
                value={lang}
                onChange={e => setLang(e.target.value as Lang)}
                className="bg-white px-1 py-0.5 text-[13px]"
              >
                <option value="en">EN</option>
                <option value="de">DE</option>
                <option value="fr">FR</option>
              </select>
              <button
                type="button"
                title={t('demo.restart')}
                aria-label={t('demo.restart')}
                onClick={() => {
                  clearChat('demo-student', m.courseId)
                  void forgetConversation(m.id)
                  setResetKey(k => k + 1)
                }}
                className="w-8 h-8 flex items-center justify-center bg-white hover:bg-ink/5"
              >
                <RotateCcw size={16} />
              </button>
            </div>
          </div>
        </header>
        <MissionPlayer key={`${m.id}:${resetKey}`} profRole={role} resetKey={resetKey} />
      </div>
    </LessonContext.Provider>
  )
}
