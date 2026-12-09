import { useSyncExternalStore } from 'react'

/** Live-Wert einer Media Query (z. B. '(min-width: 1024px)'). Serverseitig/ohne matchMedia: false. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    cb => {
      if (typeof matchMedia !== 'function') return () => {}
      const mq = matchMedia(query)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => (typeof matchMedia === 'function' ? matchMedia(query).matches : false),
    () => false,
  )
}
