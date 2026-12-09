// PROTOTYPE (Team 2, NEW): short emotion "accents" while Emily speaks.
//
// A lesson can mark words in a narration with an emotion (beats[].moods or cues[].mood in the
// lesson JSON). When the voice reaches that word, the player calls emitAccent(); the Rive adapter
// (riveAvatar.ts) shows the emotion for `ms` and then returns to Talking (her mouth only moves in
// Talking). A window event keeps the adapter independent of React and of which stage is showing her.

export const ACCENT_EVENT = 'emily-accent'

export interface AccentDetail { mood: string; ms: number }

export function emitAccent(mood: string, ms = 1800): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<AccentDetail>(ACCENT_EVENT, { detail: { mood, ms: Math.max(300, Math.min(6000, ms)) } }))
}

/** A mood cue resolved to a character position in the narration script. */
export interface MoodCue { at: number; mood: string; ms: number }

/** Phrase-based cues ({ at: "phrase" }) -> character positions; phrases not found are dropped. */
export function resolveMoodCues(script: string, cues: Array<{ at: string; mood?: string; ms?: number }> | undefined): MoodCue[] {
  const out: MoodCue[] = []
  for (const c of cues ?? []) {
    if (!c.mood) continue
    const at = script.indexOf(c.at)
    if (at >= 0) out.push({ at, mood: c.mood, ms: c.ms ?? 1800 })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Cues whose position the voice has reached and that have not fired yet (indices into cues). */
export function dueCues(cues: MoodCue[], spokenChars: number, fired: Set<number>): number[] {
  const due: number[] = []
  cues.forEach((c, i) => { if (c.at <= spokenChars && !fired.has(i)) due.push(i) })
  return due
}
