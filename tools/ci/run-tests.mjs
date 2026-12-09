// Runs every pure-logic test in tools/course-quality with `npx tsx`.
//
// The project deliberately has no test runner: each *.test.ts is a plain script that
// prints OK/BAD lines and exits non-zero on failure (see gating.test.ts for the pattern).
// This file only discovers and runs them so that `npm test` and CI have one entry point.
//
// Usage:  npm test            (all tests)
//         npm test -- gating  (only files whose name contains "gating")

import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const DIR = 'tools/course-quality'
const filter = process.argv[2]

const tests = readdirSync(DIR)
  .filter((f) => f.endsWith('.test.ts'))
  .filter((f) => !filter || f.includes(filter))
  .sort()
  .map((f) => [`${DIR}/${f}`])

// Consistency checks that behave like tests (exit code) but are not named *.test.ts.
// (genVentureStepsShared check removed: not part of the Emmanuel extract)

if (tests.length === 0) {
  console.error(`No tests found in ${DIR}` + (filter ? ` matching "${filter}"` : ''))
  process.exit(1)
}

const failed = []
for (const args of tests) {
  const label = args.join(' ')
  console.log(`\n=== ${label}`)
  const r = spawnSync(`npx tsx ${args.join(' ')}`, { stdio: 'inherit', shell: true })
  if (r.status !== 0) failed.push(label)
}

console.log('\n' + '='.repeat(60))
console.log(`${tests.length - failed.length} of ${tests.length} test scripts passed`)
if (failed.length) {
  console.log('FAILED:\n  ' + failed.join('\n  '))
  process.exit(1)
}
