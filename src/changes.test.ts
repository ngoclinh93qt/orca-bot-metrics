// Change notes read from a factory's changelog (spec/bot-changes).
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { parseChange, readChanges } from './changes'

test('a changelog line becomes a short note on its day, with its issue numbers', () => {
  const full = parseChange('2026-12-17-budget.md', '2026-12-17 · owner (#3: limits reset and work wakes up) · nothing stopped it · optional weekly token budget: `FACTORY_BUDGET` in `config.sh` · measured by skip-budget lines · result after 5 runs: none yet', 'demo')
  assert.deepEqual(full, { day: '2026-12-17', label: '#3: optional weekly token budget: FACTORY_BUDGET in config.sh', src: 'factory', project: 'demo', ref: '#3' })
  // The older four-field form with a leading dash: the third field is the change; no issue, so the file's slug.
  const old = parseChange('2026-11-30-owner-ws.md', '- 2026-11-30 · owner (Bot Metrics plugin) · log_run also writes `ws` · measure: no more ~ in the PR tab', 'demo')
  assert.equal(old?.label, 'owner-ws: log_run also writes ws')
  // No "why" field: the fourth tells how it is tested, so the third is the change.
  assert.equal(parseChange('2026-12-17-budget.md', '2026-12-17 · owner (#3: limits reset) · optional weekly budget · tested by budget-test.sh · measured by skip-budget lines · result: none yet', 'demo')?.label, '#3: optional weekly budget')
  // A number-only slug is an issue.
  assert.equal(parseChange('2026-12-04-128.md', '2026-12-04 · improver · why · what · how', 'demo')?.ref, '#128')
  // No date in the line: the file name's.
  assert.equal(parseChange('2026-12-01-x.md', 'owner · why · what · how', 'demo')?.day, '2026-12-01')
  // Not the format: no note.
  assert.equal(parseChange('2026-12-01-x.md', 'just a sentence', 'demo'), null)
  // A long change is cut at a word, to 120 characters.
  const long = parseChange('2026-12-02-9.md', '2026-12-02 · a (#9) · b · ' + 'word '.repeat(60) + '· c', 'demo')!
  assert.ok(long.label.length <= 120 && long.label.endsWith('…'))
})

test('reads factory/changelog of a repo from a day on, and nothing when there is none', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-changes-'))
  try {
    assert.deepEqual(readChanges(repo, 'demo'), [])
    const dir = path.join(repo, 'factory', 'changelog')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '2026-11-01-1.md'), '2026-11-01 · a (#1) · b · old change · d\n')
    fs.writeFileSync(path.join(dir, '2026-12-05-2.md'), '\n2026-12-05 · a (#2, #5) · b · new change · d\nmore text that is ignored\n')
    fs.writeFileSync(path.join(dir, 'README.md'), 'not an entry')
    const got = readChanges(repo, 'demo', '2026-11-20')
    assert.deepEqual(got.map((c) => [c.day, c.label]), [['2026-12-05', '#2 #5: new change']])
    assert.equal(readChanges(repo, 'demo').length, 2)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})
