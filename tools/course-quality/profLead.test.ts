// Test: npx tsx tools/course-quality/profLead.test.ts
import assert from 'node:assert/strict'
import { boardKeywords, isYourTurnKind, leadPhaseFor, normalizeTerm, profRoleFrom, sameTerm, spokenKeyword } from '../../src/lib/profLead'

let n = 0
function t(name: string, fn: () => void) { fn(); n++; void name }

t('Rolle', () => {
  assert.equal(profRoleFrom('lead'), 'lead')
  assert.equal(profRoleFrom(null), 'off')
  assert.equal(profRoleFrom('LEAD'), 'off')
  assert.equal(profRoleFrom('assist'), 'assist')
})

t('Phasen', () => {
  assert.equal(leadPhaseFor('text'), 'learn')
  assert.equal(leadPhaseFor('media'), 'learn')
  assert.equal(leadPhaseFor('lab'), 'try')
  assert.equal(leadPhaseFor('quiz'), 'check')
  assert.equal(leadPhaseFor('badge'), 'done')
  assert.equal(isYourTurnKind('lab'), true)
  assert.equal(isYourTurnKind('quiz'), true)
  assert.equal(isYourTurnKind('text'), false)
  assert.equal(isYourTurnKind(undefined), false)
})

const body = 'A galvanic cell needs two electrodes of **different** material, an **electrolyte** that lets ions move, and an **external conductor**.\n\n**Your task:** remove each part.\n\n**Hint for the check:** think. Again the **electrolyte**.'

t('Begriffe der Tafel', () => {
  assert.deepEqual(boardKeywords(body), ['different', 'electrolyte', 'external conductor'])
  assert.deepEqual(boardKeywords(null), [])
  assert.deepEqual(boardKeywords('no bold'), [])
})

t('Normalisierung', () => {
  assert.equal(normalizeTerm('Electrolytes,'), 'electrolyte')
  assert.equal(normalizeTerm('ions'), normalizeTerm('ion'))
  assert.equal(normalizeTerm('glass'), 'glass')
  assert.equal(normalizeTerm('Électrons'), 'electron')
  assert.ok(sameTerm('Electrolyte', 'electrolytes.'))
  assert.ok(!sameTerm('electrolyte', null))
})

t('Gesprochenes Wort trifft den Begriff', () => {
  const kw = boardKeywords(body)
  assert.equal(spokenKeyword('two electrodes of different material, an ', 'electrolyte', kw), 'electrolyte')
  assert.equal(spokenKeyword('and an external ', 'conductor.', kw), 'external conductor')
  assert.equal(spokenKeyword('the wire is a ', 'conductor', kw), null)
  assert.equal(spokenKeyword('', 'different', kw), 'different')
  assert.equal(spokenKeyword('hello ', 'world', kw), null)
  assert.equal(spokenKeyword('x', '', kw), null)
  assert.equal(spokenKeyword('x', 'electrolyte', []), null)
})

console.log(`profLead: ${n} Faelle gruen`)
