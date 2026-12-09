// Feature switches of the prototype. Subset of LE Platform src/lib/features.ts (staging):
// only the switch Prof. Emmanuel reads is kept, with the same value and comment.

// Stimme von Prof. Emmanuel, wenn er im Hilfe-Sheet auf eine gesprochene Frage antwortet
// (2026-09-30). 'browser' = kostenlose Browser-Stimme mit Lippensync aus dem Text (Standard).
// 'elevenlabs' = ElevenLabs ueber die Edge Function prof-voice (Aktion speak): das verbraucht
// Credits (Kontingent 600.000 pro Monat) UND zaehlt gegen das KI-Nutzungslimit. Deshalb bewusst
// hier und nicht als Nutzereinstellung: wer umstellt, entscheidet ueber das Budget.
// Ist prof-voice nicht konfiguriert oder faellt aus, spricht immer die Browser-Stimme.
// 2026-10-07 auf 'elevenlabs' umgestellt (Entscheidung Nils, Stimme Keith Muoki, Secrets gesetzt).
export const PROF_TALK_TTS: 'browser' | 'elevenlabs' = 'elevenlabs'
