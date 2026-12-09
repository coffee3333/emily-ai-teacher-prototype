import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { startChat } from '../api/builderApi'

/** /lessons/new: starts a chat with Emily and goes straight to it (/chat/<id>). */
export default function NewLessonPage() {
  const navigate = useNavigate()
  const started = useRef(false) // StrictMode runs effects twice in dev; start only one chat
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (started.current) return
    started.current = true
    startChat()
      .then(session => navigate(`/chat/${encodeURIComponent(session.id)}`, { replace: true }))
      .catch(err => setError(err instanceof Error ? err.message : 'The Emily backend is not reachable.'))
  }, [navigate])

  return (
    <main className="min-h-dvh bg-field-sand text-ink flex items-center justify-center p-6">
      {error ? (
        <div className="text-center space-y-3">
          <p role="alert" className="text-[15px] text-bad">{error}</p>
          <Link to="/" className="text-[14px] font-semibold text-brand-green hover:text-ink">Back to the lessons</Link>
        </div>
      ) : (
        <p className="text-[15px] text-ink-2 inline-flex items-center gap-2">
          <Loader2 size={18} className="animate-spin" /> Starting a chat with Emily...
        </p>
      )}
    </main>
  )
}
