// PROTOTYPE (Team 2): pre-recorded spoken reaction player for Emily.
// Plays clips from reactions.<voice>.json through window.LipSync when present so Emily shows Talking.
import { currentAvatar, voiceForAvatar } from './avatarStyle'
import { currentLesson } from '../demo/lessonStore'

interface ReactionEntry {
  audio: string
  alignment: string
}

type ReactionManifest = Record<string, ReactionEntry>

interface AlignmentData {
  characters: string[]
  character_start_times_seconds: number[]
  character_end_times_seconds: number[]
}

// PROTOTYPE (Team 2): reaction recordings come with the lesson from the backend (voice -> manifest).
function reactionManifest(voice: string): ReactionManifest | undefined {
  return currentLesson()?.reactions[voice]
}

let activeAudio: HTMLAudioElement | null = null
let activeUsingLipSync = false
let playToken = 0

function isCardNarrationPlaying(): boolean {
  if (typeof window === 'undefined') return false
  // Our own active reaction is not a card narration; it will be stopped before a new reaction plays.
  if (activeAudio) return false
  // LipSync.isSpeaking stays true after a recording ended (see riveAvatar.ts), so also require a
  // real speech sound right now.
  const ls = window.LipSync as (typeof window.LipSync & { target?: string }) | undefined
  if (ls?.isSpeaking && ls.target !== undefined && ls.target !== 'sil') return true
  if ('speechSynthesis' in window && window.speechSynthesis.speaking) return true
  return false
}

export function stopReaction(): void {
  playToken++
  const audio = activeAudio
  const usedLipSync = activeUsingLipSync
  activeAudio = null
  activeUsingLipSync = false
  if (audio) {
    audio.onended = null
    audio.onerror = null
    try { audio.pause() } catch { /* ignore */ }
  }
  if (usedLipSync) {
    try { window.LipSync?.stop() } catch { /* ignore */ }
  }
}

export async function sayReaction(text: string): Promise<boolean> {
  let audio: HTMLAudioElement | null = null
  try {
    const voice = voiceForAvatar(currentAvatar())
    const entry = reactionManifest(voice)?.[text]
    if (!entry?.audio || !entry?.alignment) return false
    if (isCardNarrationPlaying()) return false

    stopReaction()
    const my = playToken

    const res = await fetch(entry.alignment)
    if (!res.ok) return false
    const raw = (await res.json()) as {
      normalized_alignment?: AlignmentData
      alignment?: AlignmentData
    } & Partial<AlignmentData>
    if (my !== playToken || isCardNarrationPlaying()) return false

    const alignment = (raw.normalized_alignment ?? raw.alignment ?? raw) as AlignmentData
    audio = new Audio(entry.audio)
    const currentAudio = audio
    activeAudio = currentAudio

    const finish = () => {
      if (activeAudio !== currentAudio) return
      const usedLipSync = activeUsingLipSync
      activeAudio = null
      activeUsingLipSync = false
      if (usedLipSync) {
        try { window.LipSync?.stop() } catch { /* ignore */ }
      }
    }
    currentAudio.onended = finish
    currentAudio.onerror = finish

    await currentAudio.play()
    if (my !== playToken || activeAudio !== currentAudio) {
      try { currentAudio.pause() } catch { /* ignore */ }
      return false
    }

    const ls = typeof window !== 'undefined' ? window.LipSync : undefined
    if (ls) {
      activeUsingLipSync = true
      ls.playCharAlignment(currentAudio, alignment, 'en')
    }
    return true
  } catch {
    if (audio) {
      audio.onended = null
      audio.onerror = null
      try { audio.pause() } catch { /* ignore */ }
      if (activeAudio === audio) {
        activeAudio = null
        activeUsingLipSync = false
      }
    }
    return false
  }
}
