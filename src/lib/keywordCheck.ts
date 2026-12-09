/* PROTOTYPE (Team 2): keyword check for open flashcard answers.
 *
 * A keyword entry is a group of valid wordings separated by "|": "look|colour|design".
 * The first wording is the name shown to the learner ("Your answer did not mention: look").
 * mode 'any' (default): one group is enough. mode 'all': every group must appear, and every
 * missing one is named (the four parts of a good prompt).
 */
export type KeywordMode = 'any' | 'all'

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

export function keywordGroups(keywords: string[]): string[][] {
  return keywords.map(k => k.split('|').map(norm).filter(Boolean)).filter(g => g.length > 0)
}

/** Names of the groups the answer is missing (empty = the answer passes). */
export function missingKeywords(answer: string, keywords: string[], mode: KeywordMode = 'any'): string[] {
  const groups = keywordGroups(keywords)
  if (!groups.length) return []
  const text = norm(answer)
  const missing = groups.filter(g => !g.some(word => text.includes(word)))
  if (mode === 'all') return missing.map(g => g[0])
  return missing.length === groups.length ? [groups[0][0]] : []
}

/** "look", "for whom and look", "what, for whom and look" */
export function listForSpeech(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
