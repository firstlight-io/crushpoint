import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Engine, replay } from '../src/engine'
import { limit, version } from '../src/venue'
import type { Trial } from '../src/analysis'
const filepath = process.argv[2] || 'dist-check/reproduction.json'
const data = JSON.parse(readFileSync(filepath, 'utf8')) as {
  version: string
  source: Trial
  tick: number
  proof: string
  results: Array<{ trial: Trial; hash: string }>
}
assert.equal(data.version, version, 'Use the engine version from the exported report')
function verify(t: Trial, tick: number, expected: string) {
  assert.ok(Number.isInteger(tick) && tick >= 0 && tick <= limit)
  assert.ok(t.events.every((e) => Number.isInteger(e.tick) && e.tick >= 0 && e.tick <= limit))
  const e = replay(new Engine(t.scenario), t.events, tick)
  assert.equal(e.stateHash(), expected, t.name + ' does not match its recorded hash')
  console.log('Verified', t.name, expected)
}
verify(data.source, data.tick, data.proof)
for (const result of data.results)
  if (result.hash && process.argv.includes('--all')) verify(result.trial, limit, result.hash)
