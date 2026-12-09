import { useState, type SyntheticEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { BookOpen, Check, ListChecks, Loader2, PenLine, Sparkles, Trash2 } from 'lucide-react'
import type {
  ChoiceSlide,
  Cue,
  Deck,
  DeckItem,
  DraftOp,
  ExplainSlide,
  Finding,
  OpenSlide,
  Phase,
  SlideKind,
  SlideShow,
} from '../../api/builderApi'
import { SlideBoard, type SlideCue } from '../../demo/LessonExtras'
import EditableField from './EditableField'
import { GameSection, ResourcesSection } from './ExtrasPanel'
import SceneFrame from '../../components/SceneFrame'

const KIND_META: Record<SlideKind, { label: string; Icon: typeof BookOpen }> = {
  explain: { label: 'Explain', Icon: BookOpen },
  choice: { label: 'Choice', Icon: ListChecks },
  open: { label: 'Open question', Icon: PenLine },
}

export interface SlidePanelProps {
  draft: Deck | null
  phase: Phase
  findings: Finding[]
  selected: number | null
  slideJobRunning: boolean
  busy: boolean
  onSelect: (index: number | null) => void
  onPatch: (ops: DraftOp[]) => Promise<void>
  /** Index of the slide whose animation Emily is drawing right now. */
  sceneJobSlide?: number | null
  /** Sends a chat message about one slide (e.g. "Add an animation to this slide."). */
  onAsk?: (text: string, index: number) => void
  /** Sends a chat message about the whole lesson (e.g. "Find resources for learners."). */
  onSay?: (text: string) => void
  /** Which lesson-level job runs right now, if any. */
  extrasJob?: 'resources' | 'game' | null
}

function SceneControls({
  index,
  slide,
  busy,
  drawing,
  onPatch,
  onAsk,
}: {
  index: number
  slide: ExplainSlide
  busy: boolean
  drawing: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
  onAsk?: (text: string, index: number) => void
}) {
  const btn =
    'min-h-[36px] px-3 py-1.5 text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green'
  // Clicks here must not toggle the slide selection of the card around them.
  const stop = (e: SyntheticEvent) => e.stopPropagation()
  return (
    <div className="space-y-2" onClick={stop} onKeyDown={stop}>
      {drawing && (
        <p role="status" className="text-[13px] text-ink-2 inline-flex items-center gap-2">
          <Loader2 size={14} className="animate-spin text-brand-green" /> Emily is drawing the animation...
        </p>
      )}
      {slide.scene && <SceneFrame html={slide.scene} note={slide.scene_note} />}
      {slide.scene_note && <p className="text-[12px] text-ink-3">{slide.scene_note}</p>}
      {onAsk && !drawing && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onAsk(slide.scene ? 'Make a new animation for this slide.' : 'Add an animation to this slide.', index)}
            className={`${btn} ${slide.scene ? 'bg-white border border-ink/15 text-ink hover:bg-ink/5' : 'bg-brand-gold text-ink hover:bg-ink hover:text-white'}`}
          >
            <Sparkles size={14} aria-hidden="true" /> {slide.scene ? 'New animation' : 'Add animation'}
          </button>
          {slide.scene && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void onPatch([
                  { op: 'replace', path: `/items/${index}/slide/scene`, value: null },
                  { op: 'replace', path: `/items/${index}/slide/scene_note`, value: '' },
                ]).catch(() => {})
              }
              className={`${btn} bg-white border border-ink/15 text-ink-2 hover:bg-ink/5`}
            >
              <Trash2 size={14} aria-hidden="true" /> Remove
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ExplainSlideView({
  index,
  slide,
  busy,
  drawing,
  onPatch,
  onAsk,
}: {
  index: number
  slide: ExplainSlide
  busy: boolean
  drawing: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
  onAsk?: (text: string, index: number) => void
}) {
  const slideCues: SlideCue[] = (slide.cues ?? [])
    .filter((c): c is Cue & { show: SlideShow } => Boolean(c.show))
    .map(c => ({ at: 0, show: c.show as SlideCue['show'] }))

  return (
    <div className="space-y-4">
      <EditableField
        value={slide.title}
        path={`/items/${index}/slide/title`}
        label={`Edit slide ${index + 1} title`}
        busy={busy}
        displayClassName="font-display font-bold text-[18px] text-ink"
        onPatch={onPatch}
      />

      <SceneControls index={index} slide={slide} busy={busy} drawing={drawing} onPatch={onPatch} onAsk={onAsk} />

      <EditableField
        value={slide.body}
        path={`/items/${index}/slide/body`}
        label={`Edit slide ${index + 1} body`}
        busy={busy}
        multiline
        renderDisplay={val =>
          val ? (
            <div className="prose max-w-none text-[15px] text-ink">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{val}</ReactMarkdown>
            </div>
          ) : (
            <span className="text-[14px] text-ink-3">Click to edit slide text</span>
          )
        }
        onPatch={onPatch}
      />

      <SlideBoard cues={slideCues} revealUpTo={Number.POSITIVE_INFINITY} />

      <div className="border-s-4 border-brand-green bg-field-sand/40 ps-3 pe-2 py-2 space-y-1">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-ink-2">Emily says:</p>
        <EditableField
          value={slide.say}
          path={`/items/${index}/slide/say`}
          label={`Edit what Emily says on slide ${index + 1}`}
          busy={busy}
          multiline
          warnAbove={550}
          displayClassName="text-[15px] text-ink"
          onPatch={onPatch}
        />
      </div>
    </div>
  )
}

function ChoiceSlideView({
  index,
  itemTitle,
  slide,
  busy,
  onPatch,
}: {
  index: number
  itemTitle: string
  slide: ChoiceSlide
  busy: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
}) {
  return (
    <div className="space-y-3">
      {itemTitle && <h3 className="font-display font-bold text-[18px] text-ink">{itemTitle}</h3>}

      <EditableField
        value={slide.question}
        path={`/items/${index}/slide/question`}
        label={`Edit slide ${index + 1} question`}
        busy={busy}
        displayClassName="font-semibold text-[16px] text-ink"
        onPatch={onPatch}
      />

      <ul className="space-y-2">
        {slide.options.map((opt, optIndex) => {
          const isRight = optIndex === slide.correct
          return (
            <li
              key={optIndex}
              onClick={e => e.stopPropagation()}
              className={`px-3 py-2 flex items-start gap-2 ${
                isRight ? 'bg-good/15 border border-good/30 text-good' : 'bg-ink/5 text-ink'
              }`}
            >
              <span className="mt-2 w-4 shrink-0 flex items-center justify-center">
                {isRight && <Check size={15} className="text-good" />}
              </span>
              <div className="flex-1 min-w-0">
                <EditableField
                  value={opt}
                  path={`/items/${index}/slide/options/${optIndex}`}
                  label={`Edit slide ${index + 1} option ${optIndex + 1}`}
                  busy={busy}
                  displayClassName={`text-[15px] ${isRight ? 'text-good font-semibold' : 'text-ink'}`}
                  onPatch={onPatch}
                />
              </div>
              {isRight ? (
                <span className="mt-1.5 px-2 py-0.5 text-[12px] font-semibold text-good shrink-0">Right</span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Mark option ${optIndex + 1} right on slide ${index + 1}`}
                  onClick={e => {
                    e.stopPropagation()
                    void onPatch([{ op: 'replace', path: `/items/${index}/slide/correct`, value: optIndex }]).catch(
                      () => undefined,
                    )
                  }}
                  className="mt-1 px-2 py-1 text-[12px] font-semibold bg-white border border-ink/15 text-ink-2 hover:text-ink hover:bg-ink/5 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green shrink-0"
                >
                  Mark right
                </button>
              )}
            </li>
          )
        })}
      </ul>

      <div className="border-s-4 border-ink/20 bg-ink/5 ps-3 pe-2 py-2 space-y-1">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-ink-2">Explanation</p>
        <EditableField
          value={slide.explain}
          path={`/items/${index}/slide/explain`}
          label={`Edit slide ${index + 1} explanation`}
          busy={busy}
          multiline
          displayClassName="text-[14px] text-ink-2"
          onPatch={onPatch}
        />
      </div>
    </div>
  )
}

function OpenSlideView({
  index,
  itemTitle,
  slide,
  busy,
  onPatch,
}: {
  index: number
  itemTitle: string
  slide: OpenSlide
  busy: boolean
  onPatch: (ops: DraftOp[]) => Promise<void>
}) {
  return (
    <div className="space-y-3">
      {itemTitle && <h3 className="font-display font-bold text-[18px] text-ink">{itemTitle}</h3>}

      <EditableField
        value={slide.question}
        path={`/items/${index}/slide/question`}
        label={`Edit slide ${index + 1} question`}
        busy={busy}
        displayClassName="font-semibold text-[16px] text-ink"
        onPatch={onPatch}
      />

      <div className="border-s-4 border-brand-green bg-field-sand/40 ps-3 pe-2 py-2 space-y-1">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-ink-2">Model answer:</p>
        <EditableField
          value={slide.answer}
          path={`/items/${index}/slide/answer`}
          label={`Edit slide ${index + 1} model answer`}
          busy={busy}
          multiline
          displayClassName="text-[15px] text-ink"
          onPatch={onPatch}
        />
      </div>

      {slide.keywords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {slide.keywords.map((kw, ki) => (
            <span
              key={`${kw}-${ki}`}
              className="px-2.5 py-0.5 rounded-full bg-ink/5 text-ink-2 text-[12px] font-semibold"
            >
              {kw}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function FindingsList({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null
  return (
    <ul className="space-y-2" aria-label="Lesson findings">
      {findings.map((f, i) => (
        <li
          key={`${f.code}-${f.item}-${i}`}
          className={`p-3 text-[14px] border-s-4 ${
            f.severity === 'error'
              ? 'bg-bad/10 border-bad text-bad'
              : 'bg-warn/15 border-warn text-warn'
          }`}
        >
          <b>
            {f.severity === 'error' ? 'Error' : 'Warning'} · {f.item}
          </b>{' '}
          · {f.message}
        </li>
      ))}
    </ul>
  )
}

function itemDisplayTitle(item: DeckItem): string {
  if (item.slide?.type === 'explain' && item.slide.title) return item.slide.title
  return item.title
}

export default function SlidePanel({
  draft,
  phase,
  findings,
  selected,
  slideJobRunning,
  busy,
  onSelect,
  onPatch,
  sceneJobSlide = null,
  onAsk,
  onSay,
  extrasJob = null,
}: SlidePanelProps) {
  const [slideErrors, setSlideErrors] = useState<Record<number, string>>({})

  if (!draft) {
    return (
      <div className="bg-white p-8 text-center text-[15px] text-ink-3">
        Answer Emily's questions. The slides will appear here.
      </div>
    )
  }

  const firstMissingIndex = draft.items.findIndex(it => it.slide === null)

  const patchForSlide = (index: number) => async (ops: DraftOp[]): Promise<void> => {
    setSlideErrors(prev => {
      if (!(index in prev)) return prev
      const next = { ...prev }
      delete next[index]
      return next
    })
    try {
      await onPatch(ops)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setSlideErrors(prev => ({ ...prev, [index]: msg }))
      throw err
    }
  }

  return (
    <div className="space-y-4">
      {draft.goal && (
        <p className="text-[13px] text-ink-2">
          <span className="font-semibold text-ink">Goal:</span> {draft.goal}
        </p>
      )}

      <div className="space-y-3">
        {draft.items.map((item, i) => {
          const isSelected = selected === i
          const { label, Icon } = KIND_META[item.kind]
          const slide = item.slide
          const isMakingThis = slide === null && slideJobRunning && i === firstMissingIndex
          const slideError = slideErrors[i]

          return (
            <div
              key={i}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`Slide ${i + 1} (${label}): ${itemDisplayTitle(item)}`}
              onClick={() => onSelect(isSelected ? null : i)}
              onKeyDown={e => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(isSelected ? null : i)
                }
              }}
              className={`p-5 space-y-3 cursor-pointer transition-shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-green ${
                slide ? 'bg-white' : 'bg-white/75 opacity-65'
              } ${isSelected ? 'ring-2 ring-brand-green' : 'hover:ring-1 hover:ring-ink/20'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide text-brand-green">
                  <span>{i + 1}.</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon size={14} aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                </div>
                {slide === null ? (
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-3">
                    {isMakingThis && <Loader2 size={14} className="animate-spin text-brand-green" />}
                    <span>not made yet</span>
                  </span>
                ) : (
                  isSelected && <span className="text-[12px] font-semibold text-brand-green">Selected</span>
                )}
              </div>

              {slide === null ? (
                <div className="space-y-1">
                  <h3 className="font-display font-bold text-[17px] text-ink">{item.title}</h3>
                  {item.about && <p className="text-[14px] text-ink-2">{item.about}</p>}
                </div>
              ) : slide.type === 'explain' ? (
                <ExplainSlideView
                  index={i}
                  slide={slide}
                  busy={busy}
                  drawing={sceneJobSlide === i}
                  onPatch={patchForSlide(i)}
                  onAsk={onAsk}
                />
              ) : slide.type === 'choice' ? (
                <ChoiceSlideView
                  index={i}
                  itemTitle={item.title}
                  slide={slide}
                  busy={busy}
                  onPatch={patchForSlide(i)}
                />
              ) : (
                <OpenSlideView
                  index={i}
                  itemTitle={item.title}
                  slide={slide}
                  busy={busy}
                  onPatch={patchForSlide(i)}
                />
              )}

              {slideError && (
                <p role="alert" className="text-[13px] text-bad pt-1">
                  {slideError}
                </p>
              )}
            </div>
          )
        })}
      </div>

      {draft.items.some(it => it.slide !== null) && (
        <>
          <ResourcesSection
            resources={draft.resources ?? []}
            busy={busy}
            working={extrasJob === 'resources'}
            onPatch={onPatch}
            onSay={onSay}
          />
          <GameSection
            game={draft.game ?? []}
            intro={draft.game_intro}
            busy={busy}
            working={extrasJob === 'game'}
            onPatch={onPatch}
            onSay={onSay}
          />
        </>
      )}

      {phase === 'done' && <FindingsList findings={findings} />}
    </div>
  )
}
