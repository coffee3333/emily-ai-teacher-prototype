import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookOpen, Loader2, Lock, Play, Plus } from 'lucide-react'
import { lock } from '../api/authApi'
import { LOCKED_EVENT } from '../api/client'
import { listLessons, type LessonSummary } from '../api/lessonApi'
import LegacyRedirect from './LegacyRedirect'

/** Home: every saved lesson on the left, "New lesson" on the right (opens the chat at /lessons/new). */
export default function HomePage() {
  const [search] = useSearchParams()
  const legacy = !!search.get('lesson')?.trim()
  const [lessons, setLessons] = useState<LessonSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (legacy) return
    let alive = true
    listLessons()
      .then(list => { if (alive) setLessons(list) })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : 'The Emily backend is not reachable.') })
    return () => { alive = false }
  }, [legacy])

  if (legacy) return <LegacyRedirect />

  return (
    <main className="min-h-dvh bg-field-sand text-ink">
      <div className="max-w-6xl mx-auto px-5 py-8 lg:py-12">
        <div className="flex items-center justify-between gap-4 mb-6 lg:mb-8">
          <h1 className="font-display font-extrabold text-[32px] leading-tight">Emily</h1>
          <button
            type="button"
            onClick={() => {
              void lock()
                .catch(() => {})
                .finally(() => window.dispatchEvent(new Event(LOCKED_EVENT)))
            }}
            className="min-h-[40px] px-3 text-[14px] font-semibold text-ink-2 inline-flex items-center gap-1.5 hover:text-ink hover:bg-ink/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
          >
            <Lock size={15} aria-hidden="true" /> Lock
          </button>
        </div>
        <div className="flex flex-col-reverse gap-6 lg:grid lg:grid-cols-[1fr_320px] lg:gap-10 lg:items-start">
          <section aria-labelledby="lessons-heading" className="min-w-0">
            <h2 id="lessons-heading" className="font-display font-bold text-[20px] mb-3">
              Lessons{lessons ? ` (${lessons.length})` : ''}
            </h2>
            {error && <p role="alert" className="text-[14px] text-bad">{error}</p>}
            {!lessons && !error && (
              <p className="text-[14px] text-ink-2 inline-flex items-center gap-2">
                <Loader2 size={16} className="animate-spin" /> Loading lessons...
              </p>
            )}
            {lessons && lessons.length === 0 && (
              <p className="text-[14px] text-ink-2">No lessons yet. Create the first one.</p>
            )}
            {lessons && lessons.length > 0 && (
              <ul className="space-y-3">
                {lessons.map(lesson => (
                  <li key={lesson.id}>
                    <Link
                      to={`/learn/${encodeURIComponent(lesson.id)}`}
                      className="group flex items-start gap-4 bg-white border border-ink/10 p-4 hover:border-brand-green focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
                    >
                      <span className="shrink-0 mt-0.5 w-10 h-10 rounded-full bg-brand-green/10 text-brand-green flex items-center justify-center">
                        <BookOpen size={18} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-[16px] leading-snug">{lesson.title || lesson.label}</span>
                        {lesson.summary && (
                          <span className="block text-[14px] text-ink-2 mt-1 line-clamp-2">{lesson.summary}</span>
                        )}
                      </span>
                      <span className="shrink-0 self-center inline-flex items-center gap-1 text-[14px] font-semibold text-brand-green group-hover:text-ink">
                        <Play size={16} aria-hidden /> Play
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="bg-white border border-ink/10 p-5 lg:sticky lg:top-8">
            <h2 className="font-display font-bold text-[20px] mb-2">New lesson</h2>
            <p className="text-[14px] text-ink-2 mb-4">
              Chat with Emily: she proposes the slides, you change what you want, then she makes them one by one.
            </p>
            <Link
              to="/lessons/new"
              className="w-full min-h-[48px] px-5 py-3 bg-brand-green text-white hover:bg-ink text-[16px] font-semibold inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green focus-visible:ring-offset-2"
            >
              <Plus size={18} aria-hidden /> Create a new lesson
            </Link>
          </aside>
        </div>
      </div>
    </main>
  )
}
