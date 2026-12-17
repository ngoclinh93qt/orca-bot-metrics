// Runs src/worker.ts's activate(orca) over a mock host, reading a made-up home folder.
import * as fs from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeHome } from './fixture'

test('answers the panel with a summary and keeps dated notes in storage', async () => {
  const { home, project } = makeHome(Date.now())
  process.env.BOT_METRICS_HOME = home
  try {
    const main = await import('./worker')
    const host = mockHost()
    const worker = await mountWorker(main, { host })
    const s = await worker.request('metrics.get', { days: 7 })
    assert.equal(s.totals.sessions, 2)
    assert.equal(s.flows.length, 1)
    // Saving ideas name concrete steps and who pays: the Codex QA run found no work.
    const noreply = s.where.insights.find((i: any) => i.id === 'noreply')
    assert.ok(noreply && noreply.steps.length > 0 && noreply.effort === 'quick')
    assert.deepEqual(noreply.stations.map((x: [string, number]) => x[0]), ['QA'])
    const startup = s.where.insights.find((i: any) => i.id === 'startup')
    assert.ok(startup && startup.bots.length === 2)
    const one = await worker.request('session.get', { id: 's-claude' })
    assert.equal(one?.steps.length, 2)
    assert.equal(one?.bot, 'Gilfoyle')
    const dir = `${home}/.orca/bots/gilfoyle`
    fs.mkdirSync(dir, { recursive: true })
    for (const [json, label] of [['{"name":"New name"}', 'New name'], ['{"name":" "}', 'Gilfoyle'], ['{', 'Gilfoyle']]) {
      fs.writeFileSync(`${dir}/bot.json`, json)
      const refreshed = await worker.request('metrics.get', { days: 7, refresh: true })
      assert.equal(refreshed.scan.reused, 2)
      assert.equal(refreshed.botLabels.gilfoyle, label)
      assert.equal(refreshed.totals.total, s.totals.total)
      assert.equal((await worker.request('session.get', { id: 's-claude' })).bot, label)
      const track = (await worker.request('canvas.get', { hours: 24 })).bots[0]
      assert.equal(track.bot, label)
      assert.equal(track.factoryName, 'Gilfoyle')
    }
    assert.equal(await worker.request('session.get', { id: 'nope' }), null)
    const cv = await worker.request('canvas.get', { hours: 24 })
    assert.equal(cv.tasks.length, 1)
    // Bot Factory: the bot is passed on in the project's factory folder; with no Orca to ask, it says so.
    process.env.ORCA = '/no/such/orca'
    const fo = await worker.request('factory.open', { project: 'demo', bot: 'Gilfoyle' })
    delete process.env.ORCA
    assert.equal(fo.opened, false)
    assert.equal(fo.focused, true)
    assert.ok(s.series.tokens.reduce((a: number, b: number) => a + b, 0) > 0)
    const only = await worker.request('metrics.get', { days: 7, filter: { bot: 'Gilfoyle' } })
    assert.equal(only.where.sessions, 1)
    await worker.request('markers.add', { label: '  QA moved to Sol  ', day: '2026-11-30' })
    const again = await worker.request('metrics.get', { days: 7 })
    assert.deepEqual(again.markers, [{ day: '2026-11-30', label: 'QA moved to Sol' }])
    await worker.request('markers.remove', { day: '2026-11-30', label: 'QA moved to Sol' })
    assert.deepEqual((await worker.request('metrics.get', { days: 7 })).markers, [])
    // A factory changelog entry shows as a note of its own, which the panel cannot remove.
    const today = new Date().toISOString().slice(0, 10)
    fs.mkdirSync(`${project}/factory/changelog`, { recursive: true })
    fs.writeFileSync(`${project}/factory/changelog/${today}-12.md`, `${today} · owner (#12) · why · QA reads less · measure\n`)
    const fac = (await worker.request('metrics.get', { days: 7, refresh: true })).markers
    assert.deepEqual(fac, [{ day: today, label: '#12: QA reads less', src: 'factory', project: 'demo', ref: '#12' }])
    await worker.request('markers.remove', { day: today, label: '#12: QA reads less' })
    assert.equal((await worker.request('metrics.get', { days: 7 })).markers.length, 1)
    assert.equal((await worker.request('metrics.get', { days: 7, filter: { project: 'other' } })).markers.length, 0)
    // The weekly budget: off until set, then this week's spend and forecast come with the numbers.
    assert.equal(s.budget, null)
    const day = new Date(Date.now() - 2 * 3_600_000).getDay() // a week that started before the fixture's runs
    assert.deepEqual(await worker.request('budget.set', { total: 1e9, startDay: day, stations: { QA: 5e8 } }), { total: 1e9, startDay: day, stations: { QA: 5e8 } })
    const b = (await worker.request('metrics.get', { days: 7 })).budget
    assert.ok(b && b.spent > 0 && b.settings.total === 1e9 && b.stations[0].key === 'QA')
    await worker.request('budget.set', { total: 0, startDay: 1, stations: {} })
    assert.equal((await worker.request('metrics.get', { days: 7 })).budget, null)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    delete process.env.BOT_METRICS_HOME
    fs.rmSync(home, { recursive: true, force: true })
  }
})
