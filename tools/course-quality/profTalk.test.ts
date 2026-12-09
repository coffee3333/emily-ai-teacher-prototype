/**
 * Test fuer die Logik des Sprechens mit Prof. Emmanuel.
 * Lauf: npx tsx tools/course-quality/profTalk.test.ts
 */
import {
  recognitionLang, speechLang, speechTag, pickSpeechVoice, pickTranscribeEngine, voiceBlockedKey, recognitionErrorKey,
  micReduce, releaseAction, levelFromRms, checkRecording, plainForSpeech, clampForSpeech,
  HOLD_THRESHOLD_MS, MAX_SPEAK_CHARS, MAX_AUDIO_BYTES, MIN_AUDIO_BYTES, SPOKEN_ANSWER_HINT,
} from '../../src/lib/profTalk'

let fehler = 0
function pruefe(name: string, ist: unknown, soll: unknown) {
  const a = JSON.stringify(ist), b = JSON.stringify(soll)
  if (a !== b) { console.error(`FEHLER ${name}\n  ist:  ${a}\n  soll: ${b}`); fehler++ }
  else console.log(`ok   ${name}`)
}

// Sprachwahl
pruefe('en -> en-KE', recognitionLang('en'), 'en-KE')
pruefe('fr -> fr-FR', recognitionLang('fr'), 'fr-FR')
pruefe('Kirundi faellt auf Franzoesisch', recognitionLang('rn'), 'fr-FR')
pruefe('ar -> ar-IQ', recognitionLang('ar'), 'ar-IQ')
pruefe('leer -> en-KE', recognitionLang(''), 'en-KE')
pruefe('Stimme rn -> fr', speechLang('rn'), 'fr')
pruefe('Stimme de -> de', speechLang('de'), 'de')

// Stimme der Browser-Ausgabe (Befund 2026-09-30: Englisch las Franzoesisch/Arabisch vor)
const stimmen = [
  { name: 'Google UK English', lang: 'en-GB' },
  { name: 'Amelie', lang: 'fr_CA' },
  { name: 'Thomas', lang: 'fr-FR' },
  { name: 'Maged', lang: 'ar-SA' },
]
pruefe('Tag rn -> fr-FR', speechTag('rn'), 'fr-FR')
pruefe('Tag ar -> ar', speechTag('ar'), 'ar')
pruefe('en: Engine waehlt selbst', pickSpeechVoice(stimmen, 'en'), { mode: 'engine' })
pruefe('de: Engine waehlt selbst', pickSpeechVoice(stimmen, 'de'), { mode: 'engine' })
pruefe('fr: exakte Region zuerst', pickSpeechVoice(stimmen, 'fr'), { mode: 'voice', name: 'Thomas' })
pruefe('rn: franzoesische Stimme', pickSpeechVoice(stimmen, 'rn'), { mode: 'voice', name: 'Thomas' })
pruefe('ar: irgendeine arabische Stimme', pickSpeechVoice(stimmen, 'ar'), { mode: 'voice', name: 'Maged' })
pruefe('ar ohne arabische Stimme: keine fremde Stimme', pickSpeechVoice(stimmen.slice(0, 3), 'ar'), { mode: 'none' })
pruefe('Liste noch leer: unbekannt', pickSpeechVoice([], 'fr'), { mode: 'unknown' })
pruefe('Unterstrich im Tag', pickSpeechVoice([{ name: 'Amelie', lang: 'fr_CA' }], 'fr'), { mode: 'voice', name: 'Amelie' })

// Erkennung: Browser zuerst
pruefe('Server (Whisper) gewinnt', pickTranscribeEngine({ hasSpeechRecognition: true, canRecord: true, serverConfigured: true }), 'server')
pruefe('Browser, wenn der Server nicht kann', pickTranscribeEngine({ hasSpeechRecognition: true, canRecord: true, serverConfigured: false }), 'browser')
pruefe('Server nur mit Aufnahme UND Konfiguration', pickTranscribeEngine({ hasSpeechRecognition: false, canRecord: true, serverConfigured: true }), 'server')
pruefe('Server nicht konfiguriert -> none', pickTranscribeEngine({ hasSpeechRecognition: false, canRecord: true, serverConfigured: false }), 'none')
pruefe('Keine Aufnahme -> none', pickTranscribeEngine({ hasSpeechRecognition: false, canRecord: false, serverConfigured: true }), 'none')

// Blockiergruende
pruefe('Alles gut', voiceBlockedKey({ secure: true, electron: false, micAllowedByPolicy: true }), '')
pruefe('App', voiceBlockedKey({ secure: true, electron: true, micAllowedByPolicy: true }), 'player.talk.err.app')
pruefe('Eingebettet', voiceBlockedKey({ secure: true, electron: false, micAllowedByPolicy: false }), 'player.talk.err.embedded')
pruefe('Unsicher', voiceBlockedKey({ secure: false, electron: false, micAllowedByPolicy: true }), 'player.talk.err.insecure')
pruefe('not-allowed fatal', recognitionErrorKey('not-allowed'), { key: 'player.talk.err.blocked', fatal: true })
pruefe('no-speech nicht fatal', recognitionErrorKey('no-speech'), { key: 'player.talk.err.noSpeech', fatal: false })
pruefe('aborted stumm', recognitionErrorKey('aborted'), { key: null, fatal: false })

// Zustandsautomat
pruefe('idle + press ohne Zustimmung -> starting', micReduce('idle', 'press', false), 'starting')
pruefe('idle + press mit Hinweispflicht -> notice', micReduce('idle', 'press', true), 'notice')
pruefe('notice + consent -> starting', micReduce('notice', 'consent'), 'starting')
pruefe('notice + dismiss -> idle', micReduce('notice', 'dismiss'), 'idle')
pruefe('starting + ready -> listening', micReduce('starting', 'ready'), 'listening')
pruefe('starting + cancel -> idle', micReduce('starting', 'cancel'), 'idle')
pruefe('listening + recorded -> transcribing', micReduce('listening', 'recorded'), 'transcribing')
pruefe('listening + stop -> idle (Browser-Weg)', micReduce('listening', 'stop'), 'idle')
pruefe('transcribing + done -> idle', micReduce('transcribing', 'done'), 'idle')
pruefe('transcribing ignoriert press', micReduce('transcribing', 'press'), 'transcribing')
pruefe('listening ignoriert press (kein Doppelstart)', micReduce('listening', 'press'), 'listening')
pruefe('idle ignoriert stop', micReduce('idle', 'stop'), 'idle')

// Loslassen
pruefe('Kurz getippt: weiter aufnehmen', releaseAction(120, true), 'keep')
pruefe('Lang gehalten, ueber dem Knopf: senden', releaseAction(HOLD_THRESHOLD_MS, true), 'send')
pruefe('Lang gehalten, weggezogen: verwerfen', releaseAction(2000, false), 'cancel')
pruefe('Kurz und weggezogen: nichts entscheiden', releaseAction(100, false), 'keep')
pruefe('Umschalt-Modus, Tipp auf Knopf: senden', releaseAction(90, true, true), 'send')
pruefe('Umschalt-Modus, Tipp daneben: weiter', releaseAction(90, false, true), 'keep')

// Pegel
pruefe('Stille = 0', levelFromRms(0), 0)
pruefe('NaN = 0', levelFromRms(NaN), 0)
pruefe('laut gedeckelt bei 1', levelFromRms(1), 1)
pruefe('Sprechen sichtbar (0.02 rms > 0.2)', levelFromRms(0.02) > 0.2, true)

// Aufnahmegroessen
pruefe('zu klein', checkRecording(MIN_AUDIO_BYTES - 1), 'tooSmall')
pruefe('ok', checkRecording(50_000), 'ok')
pruefe('genau 2 MB ok', checkRecording(MAX_AUDIO_BYTES), 'ok')
pruefe('zu gross', checkRecording(MAX_AUDIO_BYTES + 1), 'tooBig')

// Text fuers Sprechen
pruefe('Markdown raus', plainForSpeech('## Titel\n\n**Fett** und `code` und [Link](http://x.y)\n- eins\n- zwei\n1. drei'), 'Titel Fett und code und Link eins zwei drei')
pruefe('Codeblock weg', plainForSpeech('Vorher ```a=b``` nachher'), 'Vorher nachher')
const lang = 'Das ist ein Satz. '.repeat(60)
const kurz = clampForSpeech(lang)
pruefe('Kuerzen haelt Grenze', kurz.length <= MAX_SPEAK_CHARS, true)
pruefe('Kuerzen endet an Satzgrenze', /\.$/.test(kurz), true)
pruefe('Kurzer Text unveraendert', clampForSpeech('Hallo Welt.'), 'Hallo Welt.')
const ohnePunkt = 'wort '.repeat(300)
pruefe('Ohne Satzgrenze an Wortgrenze', clampForSpeech(ohnePunkt).length <= MAX_SPEAK_CHARS + 1, true)
pruefe('Prompt-Zusatz nennt die Grenze', /3 to 4 short sentences/.test(SPOKEN_ANSWER_HINT), true)

if (fehler > 0) { console.error(`\n${fehler} Fehler`); process.exit(1) }
console.log('\nalle Pruefungen bestanden')
