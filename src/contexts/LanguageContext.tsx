import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { Lang } from '../lib/i18n/lang'
import { LANGS, isRtl } from '../lib/i18n/lang'
import { translate } from '../lib/i18n/dictionary'

/* Prototype version of LE Platform src/contexts/LanguageContext.tsx.
 * Same value shape ({ lang, setLang, t, aiLang }) so the copied Emmanuel components work
 * unchanged. Differences: no AuthContext (aiLang = UI language, as for students on the
 * platform) and no date-locale side effect.
 */
const STORAGE_KEY = 'le_lang'

function readStored(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v && (LANGS as string[]).includes(v) ? (v as Lang) : null
  } catch {
    return null
  }
}

interface LanguageContextValue {
  lang: Lang
  setLang: (l: Lang) => void
  t: (key: string, vars?: Record<string, string | number>) => string
  aiLang: Lang
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  setLang: () => {},
  t: (key) => key,
  aiLang: 'en',
})

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<Lang | null>(() => readStored())
  const lang = stored ?? 'en'

  const setLang = useCallback((l: Lang) => {
    setStored(l)
    try { localStorage.setItem(STORAGE_KEY, l) } catch { /* session only */ }
  }, [])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  )

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = isRtl(lang) ? 'rtl' : 'ltr'
  }, [lang])

  return (
    <LanguageContext.Provider value={{ lang, setLang, t, aiLang: lang }}>
      {children}
    </LanguageContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useLang() {
  return useContext(LanguageContext)
}
