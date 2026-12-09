// PROTOTYPE (Team 2): Emily Rive character configuration and Kokoro voice mapping.

export type AvatarChoice = 'rive-eani'

export function currentAvatar(): AvatarChoice {
  return 'rive-eani'
}

export function riveOptionsFor(): {
  src: string
  artboard: string
  stateMachine: string
  background: string
  zoom: number
  zoomOrigin: string
} {
  return {
    src: '/avatar/rive/eani.riv',
    artboard: 'Eani_Interactive_Showcase',
    stateMachine: 'Emotion_Buttons_SM',
    background: '#FFFFFF',
    zoom: 1.86,
    zoomOrigin: '96% 18%',
  }
}

/** Kokoro voice for Emily ("Heart", US English, female). */
export function voiceForAvatar(id: AvatarChoice = 'rive-eani'): string {
  void id
  return 'af_heart'
}
