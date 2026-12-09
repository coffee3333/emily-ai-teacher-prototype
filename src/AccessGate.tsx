/* Shows the access page until this browser is unlocked, then the app at the URL that was opened.
 * The backend is the real lock (every endpoint checks the cookie); this only decides what to show. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { accessStatus } from './api/authApi'
import { LOCKED_EVENT } from './api/client'
import AccessPage from './pages/AccessPage'

type State = { kind: 'checking' } | { kind: 'locked'; configured: boolean } | { kind: 'open' } | { kind: 'offline' }

export default function AccessGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: 'checking' })

  const check = useCallback(() => {
    accessStatus()
      .then(s => setState(s.unlocked ? { kind: 'open' } : { kind: 'locked', configured: s.configured }))
      .catch(() => setState({ kind: 'offline' }))
  }, [])

  useEffect(() => {
    check()
    const onLocked = () => setState({ kind: 'locked', configured: true })
    window.addEventListener(LOCKED_EVENT, onLocked)
    return () => window.removeEventListener(LOCKED_EVENT, onLocked)
  }, [check])

  if (state.kind === 'open') return <>{children}</>
  if (state.kind === 'locked') return <AccessPage configured={state.configured} onOpen={() => setState({ kind: 'open' })} />
  return (
    <div className="min-h-dvh grid place-items-center bg-field-sand text-ink p-6 text-center">
      {state.kind === 'checking' ? (
        <p className="text-[15px] text-ink-3">Opening Emily…</p>
      ) : (
        <div className="max-w-md space-y-3">
          <p className="font-display font-extrabold text-[20px]">Emily cannot be reached</p>
          <p className="text-[15px] text-ink-2">Check the connection, or start the backend (backend/, port 8890).</p>
          <button
            className="px-4 py-2 bg-brand-green text-white font-semibold"
            onClick={() => {
              setState({ kind: 'checking' })
              check()
            }}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  )
}
