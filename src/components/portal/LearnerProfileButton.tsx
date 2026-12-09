// PROTOTYPE version of LE Platform src/components/portal/LearnerProfileButton.tsx.
// Same props and behaviour at the call site (renders nothing without facts). The platform
// shows a full modal (LearnerProfileView) built from the RPC my_learner_profile(); the
// prototype has no database, so the demo learner has no profile and the button stays hidden.
// If facts are passed (e.g. a fixture), a minimal read-only list is shown.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { UserRound, X } from 'lucide-react'
import type { ProfileFacts } from '../../lib/learnerProfile'

export default function LearnerProfileButton({ facts, className }: { facts: ProfileFacts | null | undefined; className: string }) {
  const [open, setOpen] = useState(false)
  if (!facts) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className} aria-label="What Emily knows about me" title="What Emily knows about me">
        <UserRound size={18} />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="bg-white max-w-lg w-full p-5 text-ink" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display font-bold">What Emily knows about me</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <ul className="text-[15px] space-y-1">
              {facts.firstName && <li>Name: {facts.firstName}</li>}
              {facts.center && <li>Centre: {facts.center}</li>}
              {facts.courses.map(c => <li key={c.id}>{c.title}: {c.done}/{c.total ?? '?'} missions</li>)}
            </ul>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
