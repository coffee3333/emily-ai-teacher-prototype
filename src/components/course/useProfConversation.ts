import { useCallback, useEffect, useRef, useState } from 'react'
import { PROF_TALK_TTS } from '../../lib/features'
import { clampForSpeech, plainForSpeech, speechLang, unlockSpeech } from '../../lib/profTalk'
import { speakOnServer, type SpokenAudio } from '../../lib/profVoice'
import type { ProfessorNarration } from './ProfessorCard'
import type { TalkPhase } from './ProfTalkPanel'
import type { ReplyMeta } from '../portal/LearningAssistantChat'

/* Gespraechszustand von Prof. Emmanuel (2026-10-07, aus ProfTalkColumn herausgeloest).
 *
 * Warum ein Hook: im zweispaltigen Player steht die Buehne (Avatar) links und das
 * Gespraechsfeld rechts, beide muessen denselben Zustand sehen (die Antwort spricht der
 * Avatar links, gefragt wird rechts). Das Hilfe-Sheet nutzt denselben Hook ueber
 * ProfTalkColumn, damit es nur EINE Logik fuer Frage, Antwort und Stimme gibt.
 *
 * Die Buehne zeigt der Reihe nach: (1) seine Antwort auf die letzte Frage, solange sie zur
 * aktuellen Karte gehoert; (2) auf Wunsch die Frage bzw. das Ergebnis der Quiz-Karte
 * (`speakable`, nur was course-content ohnehin ausliefert, nie eine Loesung); (3) den
 * Sprechtext der Karte (`narration`); (4) sonst nichts (Ruhefoto). Der Ton startet nie von
 * selbst, ausser als Antwort auf eine gesprochene oder getippte Frage.
 */

export interface Speakable {
  /** Wechselt mit dem Inhalt (Frage 2 statt 1, Ergebnis statt Frage). */
  key: string
  kind: 'question' | 'result'
  script: string
}

export function useProfConversation({ cardKey, lang, narration, speakable, autoPlay }: {
  cardKey: string
  lang: string
  narration: ProfessorNarration | null
  speakable?: Speakable | null
  /** Emmanuel leitet (2026-10-19): beim Oeffnen einer Karte spricht er ihren Text von selbst,
   *  auf der Quiz-Karte liest er Frage bzw. Ergebnis vor. Weiter geht es trotzdem nur per Klick. */
  autoPlay?: boolean
}) {
  // Phase und Frage gehoeren zu der Karte, auf der gefragt wurde. Beim Kartenwechsel
  // steht sonst weiter "Deine Frage / Er antwortet" samt alter Frage auf der neuen Karte.
  const [talk, setTalk] = useState<{ cardKey: string; phase: TalkPhase; question: string | null }>({ cardKey, phase: 'idle', question: null })
  const phase: TalkPhase = talk.cardKey === cardKey ? talk.phase : 'idle'
  const question = talk.cardKey === cardKey ? talk.question : null
  const [busy, setBusy] = useState(false)
  // Steigt der Wert, verstummt er (Mikrofon gedrueckt, neue Frage getippt): sonst hoert
  // die Erkennung seine eigene Stimme aus dem Lautsprecher mit.
  const [stopKey, setStopKey] = useState(0)
  const [signal, setSignal] = useState<{ id: number; text: string } | null>(null)
  const [answerState, setAnswerState] = useState<{ cardKey: string; narration: ProfessorNarration; meta?: ReplyMeta } | null>(null)
  const [showSpeakable, setShowSpeakable] = useState<string | null>(null)
  const [playKey, setPlayKey] = useState(0)
  const audioRef = useRef<SpokenAudio | null>(null)
  const goneRef = useRef(false)
  // Aktuelle Karte und die Karte der laufenden Frage: trifft die Antwort erst nach einem
  // Kartenwechsel ein, darf sie nicht mehr sprechen (sonst startete der Sprechtext der
  // NEUEN Karte von selbst, und die eigentliche Antwort ginge auf der Buehne verloren).
  const cardKeyRef = useRef(cardKey)
  const askedKeyRef = useRef<string | null>(null)
  useEffect(() => { cardKeyRef.current = cardKey }, [cardKey])

  useEffect(() => {
    goneRef.current = false
    return () => { goneRef.current = true; audioRef.current?.revoke(); audioRef.current = null }
  }, [])

  const onAsk = useCallback((text: string) => {
    unlockSpeech()
    setStopKey(k => k + 1)
    askedKeyRef.current = cardKeyRef.current
    setTalk({ cardKey: cardKeyRef.current, phase: 'thinking', question: text })
    setSignal(s => ({ id: (s?.id ?? 0) + 1, text }))
  }, [])

  const onStartTalking = useCallback(() => { setStopKey(k => k + 1); unlockSpeech() }, [])

  const onReply = useCallback(async (reply: string, meta?: ReplyMeta) => {
    const askedKey = askedKeyRef.current
    const moved = () => askedKey !== cardKeyRef.current
    // Karte inzwischen gewechselt: die Antwort steht im Verlauf, gesprochen wird nichts
    // (und die kostenpflichtige Stimme wird gar nicht erst erzeugt).
    if (moved()) { setTalk(s => ({ ...s, phase: 'idle' })); return }
    const plain = plainForSpeech(reply)
    let spoken: SpokenAudio | null = null
    // Kostenpflichtige Stimme nur, wenn features.ts sie ausdruecklich einschaltet; jeder Ausfall = Browser-Stimme.
    if (PROF_TALK_TTS === 'elevenlabs') spoken = await speakOnServer(plain)
    if (goneRef.current) { spoken?.revoke(); return }
    if (moved()) { spoken?.revoke(); setTalk(s => ({ ...s, phase: 'idle' })); return }
    audioRef.current?.revoke()
    audioRef.current = spoken
    setAnswerState({
      cardKey: askedKey ?? cardKeyRef.current,
      narration: {
        // Mit ElevenLabs-Audio steht genau der Text da, der gesprochen wird (auf 600 Zeichen gekuerzt)
        script: spoken ? clampForSpeech(plain) : plain,
        audio_url: spoken?.audioUrl ?? null,
        alignment_url: spoken?.alignmentUrl ?? null,
        script_lang: speechLang(lang),
      },
      meta,
    })
    setShowSpeakable(null)
    setTalk(s => ({ ...s, phase: 'answered' }))
    setPlayKey(k => k + 1)
  }, [lang])

  // Leitet er, beginnt er von selbst: neuer Text der Karte -> sprechen. Nicht, solange auf
  // dieser Karte eine Antwort auf eine Frage steht (die hat Vorrang).
  // Quiz-Karte ohne eigenen Sprechtext: er liest die sichtbare Frage vor, nach der Abgabe das Ergebnis.
  // Zustand waehrend des Renderns angleichen (React-Muster "Zustand bei geaenderten Props"),
  // statt ihn in einem Effekt zu setzen: ein Signal je Karte bzw. Frage, gesprochen wird einmal.
  const narrationScript = narration?.script ?? ''
  const speakableKey = speakable?.key ?? null
  const autoSig = !autoPlay ? null
    : narrationScript.trim() ? `n|${cardKey}|${narrationScript}`
    : speakableKey ? `q|${cardKey}|${speakableKey}`
    : null
  const [lastAutoSig, setLastAutoSig] = useState<string | null>(null)
  if (autoSig !== lastAutoSig) {
    setLastAutoSig(autoSig)
    const answerHere = answerState && answerState.cardKey === cardKey
    if (autoSig && !answerHere) {
      setShowSpeakable(narrationScript.trim() ? null : speakableKey)
      setPlayKey(k => k + 1)
    }
  }

  const onFail = useCallback(() => setTalk(s => ({ ...s, phase: 'idle' })), [])

  // Antwort nur, solange sie zur aktuellen Karte gehoert.
  const answer = answerState && answerState.cardKey === cardKey ? answerState.narration : null
  // PROTOTYPE (Team 2): Emily's face for this answer, and whether she asked the learner something.
  const answerMeta = answer ? answerState?.meta : undefined
  const speakNow = speakable && showSpeakable === speakable.key ? speakable : null
  const stage: ProfessorNarration | null = answer
    ?? (speakNow ? { script: speakNow.script, script_lang: speechLang(lang) } : null)
    ?? narration
  // Quiz-Karte: Frage bzw. Ergebnis vorlesen lassen, mit oder ohne eigenen Sprechtext der Karte.
  const readable = !answer && speakable ? speakable : null
  const read = useCallback(() => {
    if (!speakable) return
    unlockSpeech()
    setShowSpeakable(speakable.key)
    setPlayKey(k => k + 1)
  }, [speakable])

  return {
    /** Was die Buehne gerade spricht bzw. sprechen kann. */
    stage,
    /** true, wenn die Buehne gerade seine Antwort zeigt (dann keine Kartenzeile darueber). */
    answering: !!answer,
    playKey,
    stopKey,
    /** Quiz-Karte: Frage bzw. Ergebnis, das vorgelesen werden kann (oder null). */
    readable,
    read,
    /** Props fuer ProfTalkPanel. */
    panel: { phase, question, busy, onAsk, onStartTalking, replyMood: answerMeta?.mood ?? null, asksBack: !!answerMeta?.asksBack },
    /** Props fuer ChatBody (Verlauf des Lernassistenten). */
    chat: { externalSend: signal, onReply: (r: string, m?: ReplyMeta) => { void onReply(r, m) }, onFail, onBusyChange: setBusy },
  }
}
