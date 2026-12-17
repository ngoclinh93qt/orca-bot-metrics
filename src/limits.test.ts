// Limit hits: runs stopped at a 5-hour, weekly or model limit, and what woke up at the reset.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { scan } from './collect'
import { addHit, limitGroups, limitOf, type LimitHit } from './limits'
import { build } from './summary'

const MIN = 60_000
const T = Date.parse('2026-12-04T10:00:00Z')

test('reads a limit from a rejected rate_limit_info record or from the reply the harness writes', () => {
  const rec = { type: 'system', timestamp: '', error: { rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', resetsAt: (T + 3 * 3_600_000) / 1000 } } }
  assert.deepEqual(limitOf(JSON.stringify(rec), rec, T), { t: T, kind: 'week', reset: T + 3 * 3_600_000 })
  // An allowed record is not a hit.
  const ok = { rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' } }
  assert.equal(limitOf(JSON.stringify(ok) + ' "rejected"', ok, T), null)
  const reply = (text: string) => ({ type: 'assistant', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text }] } })
  const r5 = reply("You've hit your 5-hour limit · resets 3pm")
  assert.deepEqual(limitOf(JSON.stringify(r5), r5, T), { t: T, kind: '5h', reset: 0 })
  const rf = reply("You've hit your Fable limit")
  assert.equal(limitOf(JSON.stringify(rf), rf, T)?.kind, 'model')
  // A model reply that only talks about limits is not a hit.
  const talk = { type: 'assistant', message: { model: 'claude-fable-5-2', content: [{ type: 'text', text: "You've hit your weekly limit, says the log" }] } }
  assert.equal(limitOf(JSON.stringify(talk), talk, T), null)
  // The record, its retries and the reply are one hit; the reply's kind fills in, the record's reset stays.
  const list: LimitHit[] = []
  addHit(list, { t: T, kind: 'limit', reset: 0 })
  addHit(list, { t: T + 1000, kind: 'week', reset: T + 3 * 3_600_000 })
  addHit(list, { t: T + 2000, kind: 'week', reset: 0 })
  assert.deepEqual(list, [{ t: T, kind: 'week', reset: T + 3 * 3_600_000 }])
  // After its reset, the same limit again is a new hit.
  addHit(list, { t: T + 4 * 3_600_000, kind: 'week', reset: T + 9 * 3_600_000 })
  assert.equal(list.length, 2)
})

const step = (t: number, ctx: number) => ({ t, ctx, out: 0 })

test('groups runs by the limit they hit: tokens before, resumed after the reset, and new runs that woke with it', () => {
  const reset = T + 2 * 3_600_000
  const runs = [
    { id: 'a', bot: 'gilfoyle', kind: 'station:reviewer', t0: T - 10 * MIN, limits: [{ t: T, kind: 'week', reset }], steps: [step(T - 10 * MIN, 1000), step(T - MIN, 2000), step(reset + MIN, 50_000)] },
    { id: 'b', bot: 'dinesh', kind: 'station:qa', t0: T - 5 * MIN, limits: [{ t: T + MIN, kind: 'week', reset }], steps: [step(T - 5 * MIN, 3000)] },
    { id: 'c', bot: 'monica', kind: 'station:shipper', t0: reset + 5 * MIN, steps: [step(reset + 5 * MIN, 7000)] },
    { id: 'd', bot: 'monica', kind: 'station:shipper', t0: reset + 40 * MIN, steps: [step(reset + 40 * MIN, 9000)] }
  ]
  const g = limitGroups(runs, T - 3_600_000, (r) => [r.bot, r.kind])
  assert.equal(g.length, 1)
  assert.deepEqual({ ...g[0], bots: undefined, stations: undefined }, {
    kind: 'week', at: T, reset, resetSeen: false, runs: 2, before: 6000, resumed: 1, after: 50_000, woke: 1, wokeTokens: 7000, bots: undefined, stations: undefined
  })
  assert.deepEqual(g[0].bots, [['gilfoyle', 50_000]])
  // With no reset recorded, the first call well after the hit is taken as the resume.
  const noReset = [{ ...runs[0], limits: [{ t: T, kind: '5h', reset: 0 }] }]
  const h = limitGroups(noReset, 0, (r) => [r.bot, r.kind])[0]
  assert.equal(h.reset, reset + MIN)
  assert.equal(h.resetSeen, true)
  assert.equal(h.after, 50_000)
  // Hits before the span are left out.
  assert.equal(limitGroups(runs, T + 3_600_000, (r) => [r.bot, r.kind]).length, 0)
})

test('a transcript that stops at the weekly limit and resumes at the reset shows in the summary and in Optimize', async () => {
  const now = Date.now()
  const t = now - 5 * 3_600_000
  const reset = t + 3 * 3_600_000
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-limits-'))
  const iso = (ms: number) => new Date(ms).toISOString()
  const call = (ms: number, id: string, ctx: number) => ({ type: 'assistant', timestamp: iso(ms), sessionId: 's-lim', message: { id, model: 'claude-fable-5-2', usage: { input_tokens: 0, cache_creation_input_tokens: ctx, cache_read_input_tokens: 0, output_tokens: 10 }, content: [{ type: 'text', text: 'ok' }] } })
  const lines = [
    { type: 'user', timestamp: iso(t), sessionId: 's-lim', message: { content: 'Project: demo (/x/demo, GitHub o/demo). Station: reviewer. Follow RUN.md.' } },
    call(t + 1000, 'm1', 20_000),
    { type: 'system', timestamp: iso(t + 2000), sessionId: 's-lim', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', resetsAt: Math.round(reset / 1000) } },
    { type: 'assistant', timestamp: iso(t + 2000), sessionId: 's-lim', isApiErrorMessage: true, message: { id: 'e1', model: '<synthetic>', content: [{ type: 'text', text: "You've hit your weekly limit" }] } },
    call(reset + 60_000, 'm2', 400_000)
  ]
  const dir = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-gilfoyle')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 's-lim.jsonl'), lines.map((x) => JSON.stringify(x)).join('\n') + '\n')
  try {
    const { sessions } = await scan(7, home, undefined, [])
    assert.deepEqual(sessions[0].limits?.map((h) => h.kind), ['week'])
    const s = build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false })
    assert.equal(s.limits.length, 1)
    assert.equal(s.limits[0].resumed, 1)
    assert.equal(s.limits[0].after, 400_010)
    const idea = s.where.insights.find((i) => i.id === 'limit')
    assert.ok(idea && idea.save > 0)
    assert.deepEqual(idea!.stations, [['Review', 400_010]])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
