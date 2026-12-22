// The weekly budget check of src/worker.ts: one notification per budget and week, none for what the owner just set.
import * as fs from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeHome } from './fixture'

test('tells a forecast over the budget once a week, and not what the owner just set', async () => {
  const { home } = makeHome(Date.now())
  process.env.BOT_METRICS_HOME = home
  try {
    const main = await import('./worker')
    // A week that began two days ago: past the first 12 hours, with the fixture's runs in it.
    const startDay = new Date(Date.now() - 2 * 86_400_000).getDay()
    const budget = { total: 10, startDay, stations: {} }
    type Host = ReturnType<typeof mockHost>
    const shown = (host: Host) => host.callsOf('notifications.show') as { title: string; body: string }[]
    const bar = (host: Host) => host.callsOf('statusBar.update').at(-1) as { visible: boolean; tone?: string }
    /** Runs the check twice, as two hours would, on a worker of its own. */
    const twice = async (host: Host) => {
      const worker = await mountWorker(main, { host })
      await worker.command('bot-metrics.budget')
      const said = String(await worker.command('bot-metrics.budget'))
      assert.deepEqual(worker.refusals, [])
      await worker.deactivate()
      return said
    }

    const none = mockHost()
    assert.match(await twice(none), /No weekly token budget/)
    assert.deepEqual([bar(none).visible, shown(none).length], [false, 0])

    // Reached while nobody looks: told once, also after a restart.
    const host = mockHost({ storage: { budget } })
    assert.match(await twice(host), /^All bots: .* of 10$/)
    await twice(host)
    assert.equal(shown(host).length, 1)
    assert.match(shown(host)[0].body, /^All bots: heading for \S+ of 10\n/)
    assert.deepEqual([bar(host).visible, bar(host).tone], [true, 'warning'])

    // Last week's note does not silence this week.
    const later = mockHost({ storage: { budget, budgetTold: { week: 1, keys: ['All bots=10'] } } })
    await twice(later)
    assert.equal(shown(later).length, 1)

    // Set in the panel, where the owner sees that it is over: not told.
    const set = mockHost()
    const worker = await mountWorker(main, { host: set })
    await worker.request('budget.set', budget)
    await worker.command('bot-metrics.budget')
    assert.deepEqual([bar(set).tone, shown(set).length], ['warning', 0])
    await worker.request('budget.set', { ...budget, total: 1e12 })
    await worker.command('bot-metrics.budget')
    assert.deepEqual([bar(set).tone, shown(set).length], ['neutral', 0])
    await worker.deactivate()
  } finally {
    delete process.env.BOT_METRICS_HOME
    fs.rmSync(home, { recursive: true, force: true })
  }
})
