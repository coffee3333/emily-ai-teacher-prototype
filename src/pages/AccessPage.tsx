/* The landing page: the app opens only with the access code. The backend checks the code and keeps the
 * unlock in a session cookie (ends when the browser closes); every endpoint checks that cookie. */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, Loader2, LockKeyhole } from 'lucide-react'
import { unlock } from '../api/authApi'
import { ApiError } from '../api/client'

function message(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'wrong_code') return 'That code is not right.'
    if (err.code === 'too_many_tries') return 'Too many tries. Wait a few minutes.'
    if (err.code === 'access_unconfigured') return 'The access code is not set up on the server yet.'
    if (err.code === 'offline') return 'Emily cannot be reached. Check the connection and try again.'
    return err.message
  }
  return 'Something went wrong. Please try again.'
}

export default function AccessPage({ configured, onOpen }: { configured: boolean; onOpen: () => void }) {
  const [code, setCode] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    input.current?.focus()
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await unlock(code)
      onOpen()
    } catch (err) {
      setError(message(err))
      setCode('')
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-dvh grid place-items-center bg-field-sand text-ink px-5 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto w-14 h-14 grid place-items-center bg-brand-green text-white">
            <LockKeyhole size={26} aria-hidden="true" />
          </div>
          <h1 className="font-display font-extrabold text-[34px] leading-tight">Emily</h1>
          <p className="text-[15px] text-ink-2">Your AI teacher. Enter the access code to open the app.</p>
        </div>

        {!configured && (
          <p role="alert" className="bg-bad/10 text-bad text-[14px] p-3">
            The access code is not set up on the server yet.
          </p>
        )}

        <form onSubmit={submit} className="bg-white p-5 space-y-3" noValidate>
          <label htmlFor="access-code" className="block text-[14px] font-semibold text-ink">
            Access code
          </label>
          <div className="flex items-stretch border border-ink/20 focus-within:ring-2 focus-within:ring-brand-green">
            <input
              id="access-code"
              ref={input}
              type={show ? 'text' : 'password'}
              value={code}
              onChange={e => setCode(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={200}
              disabled={busy || !configured}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'access-error' : undefined}
              className="flex-1 min-w-0 min-h-[48px] px-3 text-[17px] bg-transparent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShow(s => !s)}
              aria-label={show ? 'Hide the code' : 'Show the code'}
              aria-pressed={show}
              className="px-3 text-ink-3 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
            >
              {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
          {error && (
            <p id="access-error" role="alert" className="text-[14px] text-bad">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || !configured || !code.trim()}
            className="w-full min-h-[48px] bg-brand-green text-white text-[17px] font-bold inline-flex items-center justify-center gap-2 hover:bg-ink disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green focus-visible:ring-offset-2"
          >
            {busy && <Loader2 size={18} className="animate-spin" aria-hidden="true" />} Open
          </button>
        </form>
        <p className="text-center text-[13px] text-ink-3">The app stays open until you close the browser.</p>
      </div>
    </main>
  )
}
