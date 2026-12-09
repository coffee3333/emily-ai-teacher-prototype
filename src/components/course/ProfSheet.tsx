import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useLang } from '../../contexts/LanguageContext'
import { useMediaQuery } from '../../lib/useMediaQuery'
import type { LearningAssistantContext } from '../../lib/ai'
import type { ProfessorNarration } from './ProfessorCard'
import ProfFace from './ProfFace'
import ProfTalkColumn, { type Speakable } from './ProfTalkColumn'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'

/** Sichtbare, per Tab erreichbare Elemente im Dialog, in Dokumentreihenfolge. */
function focusablesIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.getClientRects().length > 0)
}

/* Hilfe-Sheet "Prof. Emmanuel fragen" (2026-09-30), mit Sprechen.
 *
 * Auf dem Handy ein Sheet von unten, ab sm ein Panel rechts (Glas, abgerundet:
 * funktionale Schicht). Der Inhalt ist ProfTalkColumn (Buehne, Gespraechsleiste, Verlauf des
 * Lernassistenten), derselbe Baustein wie die linke Spalte des Missions-Players ab lg. Das
 * Sheet gilt fuer Handy/Tablet und fuer Missionen ohne Prof; steht die Spalte, wird das
 * Sheet gar nicht gerendert (nur EIN Avatar zugleich).
 *
 * Nicht erreichbar in der Vorschau und waehrend einer Testpruefung (profAvailable im
 * Player): dort gibt es weder Verlauf noch Limit-Verbrauch, also auch kein Sprechen.
 *
 * Wird nur gerendert, solange es offen ist: das beendet Ton, Mikrofon und WebGL-Buehne
 * beim Schliessen von selbst.
 */
export default function ProfSheet({
  studentId, courseId, context, narration, speakable, cardKey, lang, onClose,
}: {
  studentId: string
  courseId: string
  context: LearningAssistantContext
  narration: ProfessorNarration | null
  speakable?: Speakable | null
  cardKey: string
  lang: string
  onClose: () => void
}) {
  const { t } = useLang()
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  // Auf dem Handy ist das Sheet modal (Hintergrund abgedunkelt), ab sm ein Seitenpanel,
  // neben dem die Karte bedienbar bleibt.
  const modal = !useMediaQuery('(min-width: 640px)')
  // onClose kommt vom Player als neue Funktion je Render. Haengt der Effekt daran, lief er
  // bei JEDEM Render des Players neu und nahm dem Fragefeld den Fokus (auf dem Handy
  // klappte dabei die Tastatur zu). Deshalb ueber einen Ref, der Effekt laeuft einmal.
  const onCloseRef = useRef(onClose)
  // modal wechselt mit der Breite; der Tastatur-Handler liest den aktuellen Wert ueber den Ref.
  const modalRef = useRef(modal)
  useEffect(() => { onCloseRef.current = onClose; modalRef.current = modal })

  useEffect(() => {
    // Fokus einmal beim Oeffnen setzen und beim Schliessen dorthin zurueckgeben, wo er war
    // (der Knopf "Prof. Emmanuel fragen"), sonst faellt er auf <body>.
    const before = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { onCloseRef.current(); return }
      // Fokusfalle (#63): solange das Sheet modal ist (Handy, aria-modal), bleiben Tab und
      // Shift+Tab im Dialog. Der Hintergrund ist dann zwar abgedunkelt, aber weiter
      // bedienbar; ohne Falle landete der Fokus unsichtbar auf der Karte dahinter.
      // Ab sm ist es ein Seitenpanel neben der bedienbaren Karte, dort keine Falle.
      if (e.key !== 'Tab' || !modalRef.current) return
      const root = dialogRef.current
      if (!root) return
      const items = focusablesIn(root)
      if (items.length === 0) { e.preventDefault(); return }
      const first = items[0], last = items[items.length - 1]
      const active = document.activeElement
      if (!(active instanceof Node) || !root.contains(active)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus(); return
      }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (before && document.contains(before)) before.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div className="fixed inset-0 z-50 sm:pointer-events-none">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-ink/30 sm:hidden"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal={modal || undefined}
        aria-label={t('player.prof.sheetTitle')}
        className="pointer-events-auto absolute inset-x-0 bottom-0 h-[85vh] rounded-t-[28px] sm:inset-x-auto sm:end-4 sm:top-[76px] sm:bottom-4 sm:h-auto sm:w-[420px] sm:rounded-[28px] le-glass-panel shadow-[0_20px_60px_rgba(0,40,32,0.25)] flex flex-col overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 pt-4 pb-3 shrink-0">
          <ProfFace size={44} />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-display font-extrabold text-[17px] text-ink">{t('player.prof.says')}</p>
            <p className="text-[13px] text-ink-3 truncate">{context.lesson?.title ?? context.courseTitle}</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('player.prof.sheetClose')}
            className="w-11 h-11 rounded-full flex items-center justify-center text-ink hover:bg-ink/5 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <ProfTalkColumn
            studentId={studentId}
            courseId={courseId}
            context={context}
            narration={narration}
            speakable={speakable}
            cardKey={cardKey}
            lang={lang}
          />
        </div>
      </div>
    </div>
  )
}
