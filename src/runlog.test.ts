// The bot run log standard: the words here match the published schema, the fixtures read as the
// spec says, and version 0 lines of Orca Bot Factory get the same words a version 1 writer gives.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { problems } from '../spec/bot-run-log/check.mjs'
import { isTask, legacyWords, OUTCOMES, PLACES, readLine, readLog, ROLES, SCHEMA } from './runlog'

const SPEC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'spec', 'bot-run-log')
const fixture = (n: string) => fs.readFileSync(path.join(SPEC, 'fixtures', n), 'utf8')

test('uses exactly the words of the published schema', () => {
  const s = JSON.parse(fs.readFileSync(path.join(SPEC, 'v1.schema.json'), 'utf8'))
  assert.equal(s.properties.schema.const, SCHEMA)
  assert.deepEqual(s.properties.role.enum, [...ROLES])
  assert.deepEqual(s.properties.outcome.enum, [...OUTCOMES])
  assert.deepEqual(s.properties.place.enum, [...PLACES])
})

test('reads version 1 lines as written', () => {
  const { runs, otherVersion } = readLog(fixture('v1.jsonl'))
  assert.equal(runs.length, 11)
  assert.equal(otherVersion, 0)
  assert.ok(runs.every((r) => r.v === 1))
  assert.deepEqual(runs.filter((r) => r.ref === 'pr#12').map((r) => r.place).join('>'), 'review>build>qa>human>ship>done')
})

test('skips junk, keeps unknown fields out, counts later versions', () => {
  const { runs, otherVersion } = readLog(fixture('tolerant.jsonl'))
  assert.deepEqual(runs.map((r) => [r.ref, r.outcome, r.place]), [['pr#5', 'pass', 'qa']])
  assert.equal(otherVersion, 1)
  const odd = readLine({ schema: SCHEMA, time: 't', station: 's', ref: 'pr#1', result: 'x', role: 'wizard', outcome: 'teleported', place: 'moon' })
  assert.deepEqual(odd && odd !== 'other' && [odd.role, odd.outcome, odd.place], ['ops', 'info', null])
})

test('a Jira-style issue key is a task: its place is kept, and the checker agrees', () => {
  const line = { schema: SCHEMA, time: '2026-12-10T09:00:00Z', station: 'review', ref: 'issue#ABC-123', result: 'pass', role: 'review', outcome: 'pass', place: 'qa' }
  const r = readLine(line)
  assert.deepEqual(r && r !== 'other' && [r.ref, r.place], ['issue#ABC-123', 'qa'])
  assert.deepEqual(problems(line), [])
  const refs = ['pr#7', 'issue#215', 'issue#ABC-123', 'issue#A_1-9', 'pr#ABC-1', 'issue#abc-1', 'issue#ABC-', 'issue#-1', 'lane', '-']
  assert.deepEqual(refs.filter(isTask), ['pr#7', 'issue#215', 'issue#ABC-123', 'issue#A_1-9'])
  assert.deepEqual(refs.filter((ref) => !problems({ ...line, ref }).length), refs.filter(isTask))
})

test('works out the words for version 0 lines of Orca Bot Factory', () => {
  const w = (st: string, res: string, ref = 'pr#1') => Object.values(legacyWords(st, res, ref)).join(' ')
  assert.equal(w('stage', 'ready', 'issue#1'), 'board moved ready')
  assert.equal(w('stage', 'needs-human', 'issue#1'), 'board needs-human human')
  assert.equal(w('builder-opus', 'claimed-rework'), 'build claimed build')
  assert.equal(w('builder-sonnet', 'opened'), 'build opened review')
  assert.equal(w('builder-sonnet', 'escalated', 'issue#1'), 'build handed-off build')
  assert.equal(w('builder-opus', 'wip-full', '-'), 'build skipped ')
  assert.equal(w('gate', 'fail:verify', '0123456789abcdef0123456789abcdef01234567'), 'gate failed ')
  assert.equal(w('review', 'changes'), 'review changes build')
  assert.equal(w('review', 'pass'), 'review pass qa')
  assert.equal(w('qa', 'needs-mouse'), 'qa needs-human human')
  assert.equal(w('qa-mouse', 'released'), 'qa released ')
  assert.equal(w('shipper', 'merged'), 'ship merged done')
  assert.equal(w('shipper', 'blocked:merge'), 'ship blocked ship')
  assert.equal(w('nhip', 'lease-skipped', 'review'), 'schedule skipped ')
  assert.equal(w('jared', 'posted', 'issue#3'), 'ops info ')
  const { runs } = readLog(fixture('legacy-v0.jsonl'))
  assert.equal(runs.length, 7)
  assert.ok(runs.every((r) => r.v === 0))
})
