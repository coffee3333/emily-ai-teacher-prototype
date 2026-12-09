/* The parts of a lesson after the slides: resources for learners (found by web search, links checked by the
 * server) and the quiz game (played as a timed round at the end of the lesson). */
import { useState } from 'react'
import {
  BookOpen, Check, ExternalLink, FileText, GraduationCap, Loader2, PlayCircle, Search, Trophy, X,
} from 'lucide-react'
import { type DraftOp, type GameQuestion, type Resource, type ResourceKind } from '../../api/builderApi'
import EditableField from './EditableField'

const btn =
  'min-h-[40px] px-3 py-2 text-[14px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green'
const primary = `${btn} bg-brand-gold text-ink hover:bg-ink hover:text-white`
const secondary = `${btn} bg-white border border-ink/15 text-ink hover:bg-ink/5`

const KIND_ICON: Record<ResourceKind, typeof BookOpen> = {
  video: PlayCircle,
  article: FileText,
  book: BookOpen,
  course: GraduationCap,
}

const KIND_LABEL: Record<ResourceKind, string> = { video: 'Video', article: 'Reading', book: 'Book', course: 'Course' }

function usePatch(onPatch: (ops: DraftOp[]) => Promise<void>) {
  const [error, setError] = useState<string | null>(null)
  const patch = async (ops: DraftOp[]) => {
    setError(null)
    try {
      await onPatch(ops)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      throw err
    }
  }
  return { error, patch }
}

function Working({ text }: { text: string }) {
  return (
    <p role="status" className="text-[13px] text-ink-2 inline-flex items-center gap-2">
      <Loader2 size={14} className="animate-spin text-brand-green" /> {text}
    </p>
  )
}

export function ResourcesSection({
  resources,
  busy,
  working,
  onPatch,
  onSay,
}: {
  resources: Resource[]
  busy: boolean
  working: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
  onSay?: (text: string) => void
}) {
  const { error, patch } = usePatch(onPatch)
  return (
    <section aria-labelledby="resources-heading" className="bg-white p-5 space-y-3">
      <div>
        <h3 id="resources-heading" className="font-display font-bold text-[18px] text-ink inline-flex items-center gap-2">
          <Search size={18} className="text-brand-green" aria-hidden="true" /> Resources for learners
        </h3>
        <p className="text-[13px] text-ink-2 mt-1">
          Videos and reading for after the lesson. Emily searches the web and opens every link before she shows it.
        </p>
      </div>

      {working && <Working text="Emily is searching and checking the links..." />}

      {resources.length > 0 && (
        <ul className="space-y-2">
          {resources.map((r, i) => {
            const Icon = KIND_ICON[r.kind]
            return (
              <li key={`${r.url}-${i}`} className="flex items-start gap-3 bg-ink/5 px-3 py-2.5">
                <Icon size={20} className="mt-0.5 shrink-0 text-brand-green" aria-label={KIND_LABEL[r.kind]} />
                <div className="min-w-0 flex-1">
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[15px] text-ink hover:text-brand-green underline-offset-2 hover:underline inline-flex items-start gap-1"
                  >
                    <span className="break-words">{r.title}</span>
                    <ExternalLink size={13} className="mt-1 shrink-0" aria-hidden="true" />
                  </a>
                  <p className="text-[12px] text-ink-3">
                    {KIND_LABEL[r.kind]}
                    {r.source ? ` · ${r.source}` : ''}
                    {r.minutes ? ` · about ${r.minutes} min` : ''}
                  </p>
                  {r.why && <p className="text-[13px] text-ink-2 mt-0.5">{r.why}</p>}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${r.title}`}
                  title="Remove"
                  onClick={() => void patch([{ op: 'remove', path: `/resources/${i}` }]).catch(() => {})}
                  className="p-1.5 text-ink-3 hover:text-bad disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
                >
                  <X size={16} />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {onSay && !working && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onSay(resources.length ? 'Find other resources for learners.' : 'Find resources for learners.')}
          className={resources.length ? secondary : primary}
        >
          <Search size={15} aria-hidden="true" /> {resources.length ? 'Find other resources' : 'Find resources'}
        </button>
      )}
      {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
    </section>
  )
}

export function GameSection({
  game,
  intro,
  busy,
  working,
  onPatch,
  onSay,
}: {
  game: GameQuestion[]
  intro?: string
  busy: boolean
  working: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
  onSay?: (text: string) => void
}) {
  const { error, patch } = usePatch(onPatch)
  return (
    <section aria-labelledby="game-heading" className="bg-white p-5 space-y-3">
      <div>
        <h3 id="game-heading" className="font-display font-bold text-[18px] text-ink inline-flex items-center gap-2">
          <Trophy size={18} className="text-brand-green" aria-hidden="true" /> Quiz game
        </h3>
        <p className="text-[13px] text-ink-2 mt-1">
          Learners play it at the end of the lesson: a timed round with points.
        </p>
      </div>

      {working && <Working text="Emily is writing the quiz game..." />}

      {game.length === 0 && !working && (
        <p className="text-[14px] text-ink-2">No game yet. Emily writes one when you press Done, or make it now.</p>
      )}

      {intro && game.length > 0 && <p className="text-[13px] text-ink-2 italic">Emily: “{intro}”</p>}

      {game.length > 0 && (
        <ol className="space-y-3">
          {game.map((g, i) => (
            <li key={i} className="border border-ink/10 p-3 space-y-2">
              <div className="flex items-start gap-2">
                <span className="mt-1 text-[13px] font-bold text-brand-green shrink-0">{i + 1}.</span>
                <div className="flex-1 min-w-0">
                  <EditableField
                    value={g.q}
                    path={`/game/${i}/q`}
                    label={`Edit game question ${i + 1}`}
                    busy={busy}
                    displayClassName="font-semibold text-[15px] text-ink"
                    onPatch={patch}
                  />
                </div>
                <label className="shrink-0 text-[12px] text-ink-3 inline-flex items-center gap-1">
                  <span className="sr-only">Time for question {i + 1}</span>
                  <select
                    value={g.seconds}
                    disabled={busy}
                    onChange={e => void patch([{ op: 'replace', path: `/game/${i}/seconds`, value: Number(e.target.value) }]).catch(() => {})}
                    className="bg-white border border-ink/15 px-1.5 py-1 text-[13px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
                  >
                    {[10, 20, 30].map(s => (
                      <option key={s} value={s}>{s} s</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove game question ${i + 1}`}
                  title="Remove"
                  onClick={() => void patch([{ op: 'remove', path: `/game/${i}` }]).catch(() => {})}
                  className="p-1.5 text-ink-3 hover:text-bad disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green"
                >
                  <X size={16} />
                </button>
              </div>
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {g.options.map((opt, j) => (
                  <li
                    key={j}
                    className={`px-2 py-1 flex items-start gap-1.5 ${j === 0 ? 'bg-good/15 text-good' : 'bg-ink/5 text-ink'}`}
                  >
                    <span className="mt-2 w-4 shrink-0">{j === 0 && <Check size={14} aria-label="Right answer" />}</span>
                    <div className="flex-1 min-w-0">
                      <EditableField
                        value={opt}
                        path={`/game/${i}/options/${j}`}
                        label={`Edit answer ${j + 1} of game question ${i + 1}`}
                        busy={busy}
                        displayClassName={`text-[14px] ${j === 0 ? 'font-semibold' : ''}`}
                        onPatch={patch}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <EditableField
                value={g.fb}
                path={`/game/${i}/fb`}
                label={`Edit Emily's feedback for game question ${i + 1}`}
                busy={busy}
                displayClassName="text-[13px] text-ink-2"
                onPatch={patch}
              />
            </li>
          ))}
        </ol>
      )}

      {onSay && !working && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onSay(game.length ? 'Write a new quiz game.' : 'Make the quiz game.')}
          className={game.length ? secondary : primary}
        >
          <Trophy size={15} aria-hidden="true" /> {game.length ? 'New game' : 'Make the game'}
        </button>
      )}
      {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
    </section>
  )
}
