/* PROTOTYPE (Team 2): what shows while the lesson loads from the backend, or when it cannot. */
export function BootLoading() {
  return (
    <div className="min-h-dvh grid place-items-center bg-field-sand text-ink p-6 text-center">
      <p className="text-[15px] text-ink-3">Loading the lesson…</p>
    </div>
  )
}

export function BootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="min-h-dvh grid place-items-center bg-field-sand text-ink p-6 text-center">
      <div className="max-w-md space-y-3">
        <p className="font-display font-extrabold text-[20px]">Emily cannot load the lesson</p>
        <p className="text-[15px] text-ink-2">{message}</p>
        <p className="text-[13px] text-ink-3">Start the backend (backend/, port 8890) and reload this page.</p>
        <button className="px-4 py-2 bg-brand-green text-white font-semibold" onClick={onRetry}>Try again</button>
      </div>
    </div>
  )
}
