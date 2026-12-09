// PROTOTYPE (Team 2, NEW): Rive avatar adapter matching the platform's AvatarApi contract
// ({ destroy, whenReady, ready, setMood, setView, blink }). Uses @rive-app/canvas loaded lazily
// so the main bundle stays untouched unless a Rive avatar is chosen.

export interface RiveAvatarApi {
  ready: boolean
  still?: boolean
  setMood: (mood?: string) => void
  setView: () => void
  blink: () => void
  destroy: () => void
  whenReady: Promise<boolean>
}

interface LipSyncLike {
  update?: (dt: number) => { jaw?: number; wide?: number; round?: number; press?: number } | null
  isSpeaking?: boolean
  target?: string
}

interface SmInputLike {
  name: string
  type: number
  value: number | boolean
}

const VISEME_INPUTS = ['100', '101', '102', '103', '104', '105', '107', '108', '109', '110', '112', '113', '114', '115', '116', '118']

const now0 = () => performance.now() / 1000

function clamp(x: number, a: number, b: number) {
  return Math.max(a, Math.min(b, x))
}

const ease = (cur: number, tgt: number, dt: number, speed: number) =>
  cur + (tgt - cur) * (1 - Math.exp(-dt * speed))

// Exact viseme mapping extracted from office-girl.riv & notion-guy.riv:
// 100=silence, 101=A/AI, 102=a, 103=ae, 104=O, 105=i, 107=p/b/m, 108=L, 109=v/f,
// 110=U, 112=o, 113=s/z, 114=ol, 115=sh/ch, 116=th, 118=k/g/n.
function pickVisemeKey(jaw: number, wide: number, round: number, press: number): string {
  if (press > 0.5) return '107' // p, b, m
  if (round > 0.5) return jaw > 0.42 ? '104' : '112' // O / o
  if (wide > 0.42) return jaw > 0.36 ? '103' : '105' // ae / i
  if (jaw > 0.5) return '101' // A, AI (wide open)
  if (jaw > 0.24) return '102' // a (medium open)
  return '108' // L / light open
}

function pickNumber1Viseme(jaw: number, wide: number, round: number, press: number): number {
  if (press > 0.5) return 7 // M / B / P closed press
  if (round > 0.5) return jaw > 0.42 ? 5 : 6 // O / U round
  if (wide > 0.42) return jaw > 0.36 ? 3 : 4 // E / I wide
  if (jaw > 0.5) return 1 // A wide open
  if (jaw > 0.24) return 2 // mid open
  return 8 // light consonant
}

export function createRiveAvatar(
  host: HTMLElement,
  opts: {
    src: string
    artboard?: string
    stateMachine?: string
    background?: string
    zoom?: number
    zoomOrigin?: string
    preset?: Record<string, number | boolean>
  },
): RiveAvatarApi {
  let alive = true
  let raf = 0
  let ro: ResizeObserver | null = null
  let riveInstance: { cleanup: () => void; resizeDrawingSurfaceToCanvas: () => void } | null = null

  const zoom = opts.zoom ?? 1
  const zoomOrigin = opts.zoomOrigin ?? '50% 36%'

  const wrap = document.createElement('div')
  wrap.style.cssText = 'position:absolute;inset:0;opacity:0;transition:opacity .25s ease;overflow:hidden'
  if (opts.background) wrap.style.background = opts.background

  const canvas = document.createElement('canvas')
  canvas.style.cssText = `width:100%;height:100%;display:block;transform-origin:${zoomOrigin};transform:scale(${zoom})`
  wrap.appendChild(canvas)
  host.appendChild(wrap)

  // Rive web runtime attaches mouseover/mousemove listeners (not pointermove) directly to <canvas>.
  // Map viewport pointer position smoothly onto the canvas bounds so characters follow anywhere on screen.
  let entered = false
  const forwardMouse = (clientX: number, clientY: number) => {
    if (!alive) return
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = clamp(clientX / Math.max(1, window.innerWidth), 0, 1)
    const ny = clamp(clientY / Math.max(1, window.innerHeight), 0, 1)
    const mappedX = rect.left + nx * rect.width
    const mappedY = rect.top + ny * rect.height
    if (!entered) {
      entered = true
      canvas.dispatchEvent(new MouseEvent('mouseover', { clientX: mappedX, clientY: mappedY, bubbles: false }))
    }
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: mappedX, clientY: mappedY, bubbles: false }))
  }

  const onPointerMove = (e: PointerEvent) => forwardMouse(e.clientX, e.clientY)
  const onMouseMove = (e: MouseEvent) => {
    if (e.target === canvas) return
    forwardMouse(e.clientX, e.clientY)
  }
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('mousemove', onMouseMove, { passive: true })

  // PROTOTYPE (Team 2): track the requested Emily emotion so voice and interactive actions drive EANI's Rive state.
  let desiredMood = 'Idle'
  let removeAccentListener: (() => void) | null = null
  const api: RiveAvatarApi = {
    ready: false,
    still: false,
    setMood(mood?: string) {
      desiredMood = mood || 'Idle'
    },
    setView() {},
    blink() {},
    destroy() {
      alive = false
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('mousemove', onMouseMove)
      removeAccentListener?.()
      ro?.disconnect()
      riveInstance?.cleanup()
      riveInstance = null
      wrap.remove()
    },
    whenReady: Promise.resolve(false),
  }

  api.whenReady = import('@rive-app/canvas')
    .then(({ Rive, Layout, Fit, Alignment }) => {
      if (!alive) return false
      return new Promise<boolean>((resolve) => {
        let settled = false
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          resolve(ok)
        }

        const r = new Rive({
          src: opts.src,
          canvas,
          artboard: opts.artboard,
          stateMachines: opts.stateMachine,
          autoplay: true,
          autoBind: true,
          layout: new Layout({
            fit: Fit.Contain,
            alignment: Alignment.TopCenter,
          }),
          onLoad: () => {
            if (!alive) {
              r.cleanup()
              finish(false)
              return
            }
            r.resizeDrawingSurfaceToCanvas()
            if (typeof ResizeObserver !== 'undefined') {
              ro = new ResizeObserver(() => {
                if (alive) r.resizeDrawingSurfaceToCanvas()
              })
              ro.observe(wrap)
            }

            const sm = opts.stateMachine || r.stateMachineNames[0]
            const inputs = (sm ? r.stateMachineInputs(sm) : []) as SmInputLike[] | undefined
            const byName = new Map<string, SmInputLike>()
            for (const inp of inputs ?? []) {
              byName.set(inp.name, inp)
              if (opts.preset && inp.name in opts.preset) {
                inp.value = opts.preset[inp.name]
              }
            }

            const isSpeakingInp = byName.get('is_speaking') ?? byName.get('isSpeaking') ?? byName.get('talking')
            const num1Inp = byName.get('Number 1')
            const emotionEnum = r.viewModelInstance?.enum('emotion') ?? null
            const visemeMap = new Map<string, SmInputLike>()
            const smoothWeights = new Map<string, number>()
            for (const key of VISEME_INPUTS) {
              const inp = byName.get(key)
              if (inp) {
                visemeMap.set(key, inp)
                smoothWeights.set(key, key === '100' ? 100 : 0)
              }
            }
            const hasNativeLipSync = visemeMap.size > 0 || !!isSpeakingInp || !!num1Inp || !!emotionEnum

            let last = performance.now() / 1000
            let talkScale = 0
            let sJaw = 0, sWide = 0, sRound = 0, sPress = 0
            let heldKey = '100'
            let lastSoundAt = -10
            // PROTOTYPE (Team 2): idle life. While she is silent and resting (Idle), Emily now and then
            // shows a short gesture instead of standing still or looking like she still talks.
            const IDLE_GESTURES = ['Wink', 'Curious', 'Happy', 'Idea']
            let nextGestureAt = now0() + 10 + Math.random() * 6
            let gesture: string | null = null
            let gestureUntil = 0
            // PROTOTYPE (Team 2): emotion accents bound to the voice (emilyAccent.ts).
            let accent: string | null = null
            let accentUntil = 0
            const onAccent = (e: Event) => {
              const d = (e as CustomEvent<{ mood?: string; ms?: number }>).detail
              if (!d?.mood) return
              accent = d.mood
              accentUntil = performance.now() / 1000 + (d.ms ?? 1800) / 1000
            }
            window.addEventListener('emily-accent', onAccent)
            removeAccentListener = () => window.removeEventListener('emily-accent', onAccent)
            let lastKeyChange = 0
            const tick = () => {
              if (!alive) return
              const now = performance.now() / 1000
              const dt = Math.min(0.05, now - last)
              last = now
              const ls = (window as unknown as { LipSync?: LipSyncLike }).LipSync
              const p = ls?.update ? ls.update(dt) : null
              // PROTOTYPE (Team 2): LipSync.isSpeaking stays true after a recording ends (its last 0.3 s
              // silence segment is timed past the end of the audio, and the audio clock stops there).
              // Keep speaking active over ~1.1 s inter-sentence pauses so Emily doesn't twitch into Idle/Curious mid-question.
              const sounding = !!ls && ls.isSpeaking === true && ls.target !== undefined && ls.target !== 'sil'
              if (sounding) lastSoundAt = now
              const speaking = now - lastSoundAt < 1.1
              const rawJaw = speaking && p?.jaw ? p.jaw : 0
              const rawWide = speaking && p?.wide ? p.wide : 0
              const rawRound = speaking && p?.round ? p.round : 0
              const rawPress = speaking && p?.press ? p.press : 0

              // Smooth lip parameters first so mouth shapes glide smoothly instead of snapping frame-to-frame.
              sJaw = ease(sJaw, rawJaw, dt, 20)
              sWide = ease(sWide, rawWide, dt, 18)
              sRound = ease(sRound, rawRound, dt, 18)
              sPress = ease(sPress, rawPress, dt, 24)

              if (hasNativeLipSync) {
                if (isSpeakingInp) isSpeakingInp.value = speaking
                if (visemeMap.size > 0) {
                  const openAmt = speaking ? clamp((sJaw - sPress * 0.75) * 1.45, 0, 1) : 0
                  const cand = openAmt > 0.06 ? pickVisemeKey(sJaw, sWide, sRound, sPress) : '100'
                  const resolvedCand = visemeMap.has(cand) ? cand : (visemeMap.has('101') ? '101' : '100')
                  // Hold non-silent visemes briefly (~65 ms) to avoid 1-frame flicker between adjacent phonemes.
                  if (resolvedCand !== heldKey && (resolvedCand === '100' || heldKey === '100' || now - lastKeyChange >= 0.065)) {
                    heldKey = resolvedCand
                    lastKeyChange = now
                  }

                  const targetOpen = openAmt * 100
                  const targetClosed = 100 - targetOpen
                  for (const [k, inp] of visemeMap) {
                    const tgt = k === '100'
                      ? (heldKey === '100' ? 100 : targetClosed)
                      : (k === heldKey ? targetOpen : 0)
                    const next = ease(smoothWeights.get(k) ?? 0, tgt, dt, 24)
                    smoothWeights.set(k, next)
                    inp.value = next
                  }
                } else if (num1Inp) {
                  const openMouth = speaking && sJaw - sPress > 0.04
                  const cand = openMouth ? String(pickNumber1Viseme(sJaw, sWide, sRound, sPress)) : '0'
                  if (cand !== heldKey && (cand === '0' || heldKey === '0' || heldKey === '100' || now - lastKeyChange >= 0.075)) {
                    heldKey = cand
                    lastKeyChange = now
                  }
                  num1Inp.value = Number(heldKey) || 0
                } else if (emotionEnum) {
                  if (speaking || (desiredMood !== 'Idle' && desiredMood !== 'Confident')) { gesture = null; nextGestureAt = now + 10 + Math.random() * 6 }
                  else if (gesture && now > gestureUntil) { gesture = null; nextGestureAt = now + 10 + Math.random() * 6 }
                  else if (!gesture && now > nextGestureAt) {
                    gesture = IDLE_GESTURES[Math.floor(Math.random() * IDLE_GESTURES.length)]
                    gestureUntil = now + 2.5
                  }
                  if (accent && now > accentUntil) accent = null
                  const targetEmotion = accent ?? (speaking ? 'Talking' : (gesture ?? desiredMood))
                  if (emotionEnum.value !== targetEmotion) {
                    try { emotionEnum.value = targetEmotion } catch { emotionEnum.value = 'Idle' }
                    host.dataset.emotion = String(emotionEnum.value) // PROTOTYPE: visible for tests and debugging
                  }
                }
              } else {
                talkScale += ((speaking ? 1 : 0) - talkScale) * (1 - Math.exp(-dt * 6))
                const bob = talkScale * (Math.sin(now * 8) * 1.5 - sJaw * 3)
                canvas.style.transform = bob !== 0
                  ? `scale(${zoom}) translateY(${bob.toFixed(2)}px)`
                  : `scale(${zoom})`
              }
              raf = requestAnimationFrame(tick)
            }
            raf = requestAnimationFrame(tick)

            api.ready = true
            wrap.style.opacity = '1'
            host.classList.add('ready')
            finish(true)
          },
          onLoadError: () => {
            finish(false)
          },
        })
        riveInstance = r
      })
    })
    .catch(() => false)

  return api
}
