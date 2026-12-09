// Sprach-Grundlagen (ohne React) — wird sowohl vom LanguageContext als auch von
// ai.ts genutzt. Bewusst dependency-frei gehalten, damit kein Import-Zyklus
// (ai.ts <-> contexts) entsteht.

export type Lang = 'de' | 'fr' | 'en' | 'rn' | 'ar'

// Sprachen mit vollstaendigem Woerterbuch. Kirundi (rn, 2026-09-29) deckt nur
// die Studierenden-Seite ab; alles andere faellt auf Franzoesisch zurueck
// (in Burundi lesen mehr Menschen Franzoesisch als Englisch, Entscheidung Nils).
export type BaseLang = 'de' | 'fr' | 'en'

/** Sprache fuer Texte, die es nur in den drei Basissprachen gibt. */
export function baseLang(lang: Lang): BaseLang {
  if (lang === 'rn') return 'fr'
  // Arabisch (2026-09-29) ist fuer den Irak gedacht: dort ist Englisch die
  // naehere Zweitsprache, nicht Franzoesisch.
  if (lang === 'ar') return 'en'
  return lang
}

/** Sprachen, die von rechts nach links laufen. Setzt dir="rtl" am <html>. */
export function isRtl(lang: Lang): boolean {
  return lang === 'ar'
}

export const LANGS: Lang[] = ['de', 'fr', 'en', 'rn', 'ar']

export const LANG_LABELS: Record<Lang, string> = {
  de: 'Deutsch',
  fr: 'Français',
  en: 'English',
  rn: 'Ikirundi',
  ar: 'العربية',
}

export const LANG_SHORT: Record<Lang, string> = {
  de: 'DE',
  fr: 'FR',
  en: 'EN',
  rn: 'RN',
  ar: 'AR',
}

// Rollen, deren KI-Ausgaben IMMER auf Englisch erfolgen — das Management-Portal
// bleibt auf Deutsch, aber generierte KI-Texte sollen dort durchgehend Englisch
// sein (Vorgabe). Alle anderen Rollen bekommen die gewählte UI-Sprache.
const ENGLISH_ONLY_ROLES = new Set(['founder', 'management', 'volunteer'])

export function resolveAiLang(role: string | null | undefined, uiLang: Lang): Lang {
  if (role && ENGLISH_ONLY_ROLES.has(role)) return 'en'
  return uiLang
}

export function langName(lang: Lang): string {
  return { de: 'German (Deutsch)', fr: 'French (français)', en: 'English', rn: 'Kirundi (Ikirundi, the language of Burundi)', ar: 'Modern Standard Arabic' }[lang]
}

// An KI-System-Prompts angehängt, damit generierte Prosa in der Nutzersprache
// erscheint. Daten/Fakten bleiben unverändert — nur die Ausgabesprache wird gesteuert.
export function langDirective(lang: Lang): string {
  return `IMPORTANT: Write your entire response in ${langName(lang)}. Keep any names, numbers and facts unchanged, but the prose must be in ${langName(lang)}.`
}
