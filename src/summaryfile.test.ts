// summary.json, written by the worker after each scan, read back from a made-up home folder.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeHome } from './fixture'

// The worker fixes its state folder when it is first imported, so import it only in the tests, after this.
const { home } = makeHome(Date.now())
process.env.BOT_METRICS_HOME = home
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }))
const state = path.join(home, '.orca', 'state', 'bot-metrics')
const summaryPath = path.join(state, 'summary.json')
const readSummary = () => JSON.parse(fs.readFileSync(summaryPath, 'utf8'))

test('a scan in progress never writes summary.json', async () => {
  const main = await import('./worker')
  const worker = await mountWorker(main, { host: mockHost() })
  // The scan reports progress once a second. A clock that jumps makes it report before every file, so the first
  // answer comes from a partial scan.
  const realNow = Date.now
  let jump = 0
  Date.now = () => realNow() + (jump += 1000)
  const seen: number[] = []
  let done = false
  try {
    const first = worker.request('metrics.get', { days: 7, refresh: true }).finally(() => { done = true })
    while (!done) {
      if (fs.existsSync(summaryPath)) seen.push(readSummary().totals.sessions)
      await new Promise((resolve) => setImmediate(resolve))
    }
    await first
  } finally {
    Date.now = realNow
  }
  assert.ok(seen.every((n) => n === 2), `a partial scan was written: ${seen}`)
  assert.equal(readSummary().totals.sessions, 2)
  await worker.deactivate()
})

test('writes summary.json after a scan: the 7-day view without a filter', async () => {
  const main = await import('./worker')
  const worker = await mountWorker(main, { host: mockHost() })
  const before = Date.now()
  // The panel asks for another span and a filter; the file stays the default view.
  await worker.request('metrics.get', { days: 14, filter: { bot: 'Gilfoyle' }, refresh: true })
  const s = await worker.request('metrics.get', { days: 7 })
  const f = readSummary()
  assert.equal(f.v, 1)
  assert.ok(f.generatedAt >= before && f.generatedAt <= Date.now())
  assert.equal(f.days, 7)
  assert.deepEqual(f.filter, {})
  assert.deepEqual(f.totals, {
    tokens: s.where.total, calls: s.where.calls, sessions: s.where.sessions, rereadShare: s.where.rereadShare, startupAvg: s.where.startupAvg
  })
  // By hand from the fixture: Claude 6010+90 and 6200+100, Codex 1000+2000+50 and 500+3000+20; the runs start at 6010 and 3000.
  assert.equal(f.totals.tokens, 18970)
  assert.equal(f.totals.calls, 4)
  assert.equal(f.totals.sessions, 2)
  assert.equal(f.totals.startupAvg, 4505)
  assert.ok(f.totals.rereadShare > 0 && f.totals.rereadShare < 1)
  // Per station, keyed as the prompt names it (Bot Factory's budget.sh reads it): the Claude reviewer run and the Codex QA run.
  assert.deepEqual(f.byStation, { reviewer: 12400, qa: 6570 })
  assert.deepEqual(f.optimize.map((i: any) => i.id), s.where.insights.map((i: any) => i.id))
  for (const [i, want] of f.optimize.map((x: any, n: number) => [x, s.where.insights[n]])) {
    assert.deepEqual(i, {
      id: want.id, title: want.title, category: want.cat, now: want.now, save: want.save, effort: want.effort,
      steps: want.steps, bots: want.bots, stations: want.stations
    })
  }
  // The Codex QA run found no work: all of its tokens, 6570, and 90% of them as the saving.
  const noreply = f.optimize.find((i: any) => i.id === 'noreply')
  assert.equal(noreply.now, 6570)
  assert.equal(noreply.save, 5913)
  assert.equal(noreply.effort, 'quick')
  assert.deepEqual(noreply.stations, [['QA', 6570]])
  assert.ok(noreply.steps.length > 0)
  assert.ok(!fs.readdirSync(state).some((n) => n.endsWith('.tmp')))
  await worker.deactivate()
})

test('a summary.json that cannot be written does not fail the scan or the panel', async () => {
  const main = await import('./worker')
  const worker = await mountWorker(main, { host: mockHost() })
  // A non-empty folder in its place: the rename fails, as it does on Windows while a reader has the file open.
  fs.rmSync(summaryPath, { force: true })
  fs.mkdirSync(path.join(summaryPath, 'blocker'), { recursive: true })
  const s = await worker.request('metrics.get', { days: 7, refresh: true })
  assert.equal(s.totals.sessions, 2)
  assert.ok(fs.statSync(path.join(summaryPath, 'blocker')).isDirectory())
  fs.rmSync(summaryPath, { recursive: true })
  await worker.request('metrics.get', { days: 7, refresh: true })
  assert.equal(readSummary().totals.sessions, 2)
  assert.ok(!fs.readdirSync(state).some((n) => n.endsWith('.tmp')))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
