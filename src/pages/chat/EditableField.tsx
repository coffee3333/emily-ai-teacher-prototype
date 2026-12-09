/* Click-to-edit text used in the builder's slide panel: saves one JSON Patch `replace` on blur or Ctrl+Enter. */
import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import type { DraftOp } from '../../api/builderApi'

export const inputClass =
  'block w-full bg-white border border-ink/15 px-3 py-2 text-[15px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green'

export interface EditableFieldProps {
  value: string
  path: string
  label: string
  busy: boolean
  multiline?: boolean
  warnAbove?: number
  displayClassName?: string
  renderDisplay?: (value: string) => ReactNode
  onPatch: (ops: DraftOp[]) => Promise<void>
}

export default function EditableField({
  value,
  path,
  label,
  busy,
  multiline = false,
  warnAbove,
  displayClassName = '',
  renderDisplay,
  onPatch,
}: EditableFieldProps) {
  const [editing, setEditing] = useState(false)
  const [draftValue, setDraftValue] = useState(value)
  const [saving, setSaving] = useState(false)
  const skipBlurRef = useRef(false)

  const charCount = editing ? draftValue.length : value.length
  const overLimit = warnAbove !== undefined && charCount > warnAbove

  const startEditing = (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation()
    if (busy || saving) return
    skipBlurRef.current = false
    setDraftValue(value)
    setEditing(true)
  }

  const commit = async () => {
    skipBlurRef.current = true
    const next = multiline ? (draftValue.trim() ? draftValue : '') : draftValue.trim()
    if (!next || next === value) {
      setDraftValue(value)
      setEditing(false)
      return
    }
    setSaving(true)
    try {
      await onPatch([{ op: 'replace', path, value: next }])
      setEditing(false)
    } catch {
      // Revert to old text on PATCH failure; error message is shown under the slide.
      setDraftValue(value)
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      skipBlurRef.current = true
      setDraftValue(value)
      setEditing(false)
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void commit()
      return
    }
    if (!multiline && e.key === 'Enter') {
      e.preventDefault()
      void commit()
    }
  }

  return (
    <div onClick={e => e.stopPropagation()}>
      {editing ? (
        <div className="space-y-1">
          {multiline ? (
            <textarea
              autoFocus
              rows={4}
              value={draftValue}
              disabled={saving}
              aria-label={label}
              onChange={e => setDraftValue(e.target.value)}
              onBlur={() => {
                if (!skipBlurRef.current) void commit()
              }}
              onKeyDown={handleKeyDown}
              className={inputClass}
            />
          ) : (
            <input
              autoFocus
              value={draftValue}
              disabled={saving}
              aria-label={label}
              onChange={e => setDraftValue(e.target.value)}
              onBlur={() => {
                if (!skipBlurRef.current) void commit()
              }}
              onKeyDown={handleKeyDown}
              className={`${inputClass} ${displayClassName}`}
            />
          )}
          <p className="text-[12px] text-ink-3">
            {saving ? 'Saving…' : 'Click outside or press Ctrl+Enter to save · Esc to cancel'}
          </p>
        </div>
      ) : (
        <div
          onClick={startEditing}
          className={`group flex items-start justify-between gap-2 px-2 -mx-2 py-1 hover:bg-ink/5 cursor-text ${
            busy ? 'opacity-60 pointer-events-none' : ''
          }`}
        >
          <div className={`flex-1 min-w-0 ${displayClassName}`}>
            {renderDisplay ? (
              renderDisplay(value)
            ) : (
              <span className="whitespace-pre-wrap">{value || 'Click to edit'}</span>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label={label}
            title={label}
            onClick={startEditing}
            className="p-1.5 text-ink-3 opacity-70 group-hover:opacity-100 hover:text-ink focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green shrink-0"
          >
            <Pencil size={14} />
          </button>
        </div>
      )}
      {warnAbove !== undefined && (
        <p className={`text-[12px] mt-1 ${overLimit ? 'text-warn font-semibold' : 'text-ink-3'}`}>
          {charCount} characters{overLimit ? ` — over ${warnAbove}, shorter is easier to hear` : ''}
        </p>
      )}
    </div>
  )
}
