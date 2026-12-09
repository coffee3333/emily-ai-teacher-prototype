// PROTOTYPE (Team 2): keyword groups for open flashcard answers (src/lib/keywordCheck.ts).
import { keywordGroups, listForSpeech, missingKeywords } from '../../src/lib/keywordCheck'

let bad = 0
function check(name: string, got: unknown, want: unknown) {
  const a = JSON.stringify(got), b = JSON.stringify(want)
  if (a !== b) { console.error(`BAD ${name}\n  got:  ${a}\n  want: ${b}`); bad++ } else console.log(`ok   ${name}`)
}

const FOUR = ['what|make|build|website|page', 'for whom|whom|who|customer|audience|people', 'content|price|info|details|hours|text', 'look|colour|color|design|style|readable|easy to read']

check('groups split and lower-cased', keywordGroups(['Look|Colour ', '']), [['look', 'colour']])
check('all four parts named', missingKeywords('What, for whom, content and look', FOUR, 'all'), [])
check('other wordings count', missingKeywords('Build a page for my customers with prices, nice colours', FOUR, 'all'), [])
check('missing part is named', missingKeywords('what, for whom and content', FOUR, 'all'), ['look'])
check('every missing part is named', missingKeywords('a website', FOUR, 'all'), ['for whom', 'content', 'look'])
check('any mode: one group is enough', missingKeywords('the AI writes it', ['describe', 'ai', 'code']), [])
check('any mode: first name when nothing matches', missingKeywords('no idea', ['describe', 'ai|assistant']), ['describe'])
check('no keywords: nothing missing', missingKeywords('anything', []), [])
check('spoken list', listForSpeech(['what', 'for whom', 'look']), 'what, for whom and look')

if (bad) { console.error(`\n${bad} check(s) failed`); process.exit(1) }
console.log('\nall keyword checks passed')
