// Tests der Untertitel-Logik von Prof. Emmanuel (src/lib/profCaption.ts).
// Ausfuehren:  npx tsx tools/course-quality/profCaption.test.ts
import {
  captionChunks, chunkIndexAt, splitAtWord, charIndexFromAlignment, estimateCharIndex, CAPTION_MAX_CHARS,
} from '../../src/lib/profCaption'

let fail = 0
function chk(name: string, ok: boolean, info?: unknown) {
  if (!ok) fail++
  console.log((ok ? '  OK   ' : '  BAD  ') + name + (ok ? '' : ' ' + JSON.stringify(info)))
}

const script = 'Over twelve weeks you will build a venture. Not on paper, and not as an exercise. You will find a problem worth solving, talk to the people who have it, and test whether anyone will pay you.'

console.log('== Bloecke')
const ch = captionChunks(script)
chk('kein Block zu lang', ch.every(c => c.text.length <= CAPTION_MAX_CHARS), ch.map(c => c.text.length))
chk('Bloecke decken den Text lueckenlos (bis auf Leerraum)', ch.map(c => c.text).join(' ') === script, ch)
chk('Positionen stimmen', ch.every(c => script.slice(c.start, c.end) === c.text))
chk('erster Block endet am Satzende', /\.$/.test(ch[0].text), ch[0].text)
chk('leerer Text gibt keine Bloecke', captionChunks('   ').length === 0)
const longWord = 'x'.repeat(150)
const lw = captionChunks(`kurz ${longWord} ende`)
chk('ueberlanges Wort wird nicht zerschnitten', lw.some(c => c.text === longWord), lw)
chk('kurzer Text ist ein Block', captionChunks('Hello there.').length === 1)

console.log('== Block zu Position')
chk('Anfang -> Block 0', chunkIndexAt(ch, 0) === 0)
chk('Ende -> letzter Block', chunkIndexAt(ch, script.length + 5) === ch.length - 1)
chk('Leerraum zwischen Bloecken -> folgender Block', chunkIndexAt(ch, ch[0].end) === 1)
chk('keine Bloecke -> -1', chunkIndexAt([], 3) === -1)

console.log('== Wort markieren')
const c0 = ch[0]
let w = splitAtWord(c0, script.indexOf('weeks') + 2)
chk('mitten im Wort', w.word === 'weeks' && w.before + w.word + w.after === c0.text, w)
w = splitAtWord(c0, script.indexOf(' you'))
chk('auf Leerraum -> naechstes Wort', w.word === 'you', w)
w = splitAtWord(c0, 0)
chk('erstes Wort', w.word === 'Over' && w.before === '', w)

console.log('== Zeitstempel')
const starts = [0, 0.1, 0.2, 0.5, 0.9]
chk('vor Beginn -> 0', charIndexFromAlignment(starts, -1) === 0)
chk('genau getroffen', charIndexFromAlignment(starts, 0.5) === 3)
chk('dazwischen -> letztes erreichtes', charIndexFromAlignment(starts, 0.7) === 3)
chk('nach Ende -> letztes', charIndexFromAlignment(starts, 9) === 4)
chk('leer -> 0', charIndexFromAlignment([], 1) === 0)

console.log('== Schaetzung Browser-Stimme')
chk('Start bei 0', estimateCharIndex(0, 1, 100) === 0)
chk('nie ueber das Ende', estimateCharIndex(999, 1, 100) === 99)
chk('langsamer = weniger weit', estimateCharIndex(2, 0.78, 1000) < estimateCharIndex(2, 0.92, 1000))

if (fail) { console.log(`\n${fail} Fehler`); process.exit(1) }
console.log('\nAlle Pruefungen bestanden.')
