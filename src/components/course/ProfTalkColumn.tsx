import { useEffect, useRef, useState } from 'react'
import { useLang } from '../../contexts/LanguageContext'
import type { LearningAssistantContext } from '../../lib/ai'
import { ChatBody } from '../portal/LearningAssistantChat'
import { ProfessorCard, type ProfessorNarration } from './ProfessorCard'
import ProfTalkPanel from './ProfTalkPanel'
import { useProfConversation, type Speakable } from './useProfConversation'

export type { Speakable }

/* Buehne + Gespraech von Prof. Emmanuel untereinander (2026-09-30).
 *
 * Seit 2026-10-07 nur noch im Hilfe-Sheet (Handy, Tablet, Missionen ohne Prof-Spalte).
 * Im zweispaltigen Player ab lg stehen Buehne und Gespraech getrennt (ProfStage links,
 * ProfTalkPane rechts), beide ueber denselben Hook useProfConversation. Vorher lag hier
 * alles in einer schmalen Spalte mit eigenem Scrollbalken, das Foto war angeschnitten
 * und das Fragefeld nur durch Scrollen erreichbar.
 */
export default function ProfTalkColumn({
  studentId, courseId, context, narration, speakable, cardKey, caption, lang, talkEnabled = true, focusKey,
}: {
  /** null in der Vorschau (Staff): dann nur die Buehne, ohne Gespraech. */
  studentId: string | null
  courseId: string
  context: LearningAssistantContext
  /** Sprechtext der aktuellen Karte (oder null). */
  narration: ProfessorNarration | null
  /** Quiz-Karte: Frage bzw. Ergebnis zum Vorlesen. */
  speakable?: Speakable | null
  /** Aendert sich mit der Karte: seine letzte Antwort gehoert dann nicht mehr auf die Buehne. */
  cardKey: string
  /** Zeile ueber der Buehne. */
  caption?: string | null
  lang: string
  /** Ohne Gespraech (Vorschau, Testpruefung): nur die Buehne. */
  talkEnabled?: boolean
  /** Steigt der Wert, springt der Fokus in das Fragefeld. */
  focusKey?: number
}) {
  const { t } = useLang()
  const conv = useProfConversation({ cardKey, lang, narration, speakable })
  const rootRef = useRef<HTMLDivElement>(null)
  const [voiceMood, setVoiceMood] = useState<string | null>(null)

  useEffect(() => {
    if (!focusKey) return
    const el = rootRef.current?.querySelector<HTMLInputElement>('input')
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  }, [focusKey])

  return (
    <div ref={rootRef}>
      <div className="px-4 pb-4">
        {!conv.answering && (caption || narration) && (
          <p className="text-[13px] font-semibold text-ink-2 mb-2">{caption ?? t('player.prof.thisCard')}</p>
        )}
        <ProfessorCard
          narration={conv.stage ?? { script: '' }}
          lang={lang}
          compact
          autoPlayKey={conv.playKey}
          stopKey={conv.stopKey}
          mood={voiceMood ?? undefined}
        />
        {!conv.stage && <p className="mt-3 text-[13px] text-ink-2">{t('player.prof.col.idle')}</p>}
        {conv.readable && (
          <button
            type="button"
            onClick={conv.read}
            className="mt-3 min-h-[44px] px-4 bg-ink/5 text-ink-2 text-[13px] font-semibold hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green"
          >
            {t(conv.readable.kind === 'result' ? 'player.prof.col.readResult' : 'player.prof.col.readQuestion')}
          </button>
        )}
      </div>

      {talkEnabled && studentId && (
        <>
          <ProfTalkPanel lang={lang} {...conv.panel} onVoiceMood={setVoiceMood} />
          <div className="bg-field-sand/60 shrink-0">
            <ChatBody
              studentId={studentId}
              courseId={courseId}
              context={context}
              heightClassName="max-h-[280px]"
              spoken
              hideComposer
              {...conv.chat}
            />
          </div>
        </>
      )}
    </div>
  )
}
