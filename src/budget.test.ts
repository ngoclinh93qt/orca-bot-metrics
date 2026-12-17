// The weekly token budget: the week's spend, a straight-line forecast, and station budgets.
import { assert, test } from 'orca/testing'
import { budgetOf, cleanBudget, parseTokens, weekStart } from './budget'
import { dayOf, type Session } from './collect'

const H = 3_600_000

function run(kind: string, day: string, tokens: number): Session {
  return {
    id: kind + day, bot: 'gilfoyle', prov: 'claude', kind, project: 'demo', projectPath: '/x', noreply: false, t0: 0, t1: 0, ws: '', pr: 0, sub: false,
    rows: [{ day, model: 'm', inp: 0, cw: 0, cr: tokens, out: 0, calls: 1 }], bd: {}, steps: [], startup: 0, compactions: 0
  }
}

test('reads token amounts the way the factory writes them', () => {
  assert.equal(parseTokens('50M'), 50_000_000)
  assert.equal(parseTokens(' 1.5b '), 1_500_000_000)
  assert.equal(parseTokens('800k'), 800_000)
  assert.equal(parseTokens('1200'), 1200)
  assert.ok(Number.isNaN(parseTokens('lots')))
})

test('cleans what the panel sends: bad numbers and days are dropped', () => {
  assert.deepEqual(cleanBudget({ total: 5e8, startDay: 3, stations: { ' Review ': 1e8, QA: -4, Ship: 'x' } }), { total: 5e8, startDay: 3, stations: { Review: 1e8 } })
  assert.deepEqual(cleanBudget(null), { total: 0, startDay: 1, stations: {} })
  assert.deepEqual(cleanBudget({ total: Infinity, startDay: 9 }), { total: 0, startDay: 1, stations: {} })
})

test('the week starts at local midnight of the chosen day', () => {
  const wed = new Date(2026, 11, 16, 15, 30).getTime() // a Wednesday
  assert.equal(weekStart(wed, 1), new Date(2026, 11, 14).getTime()) // Monday
  assert.equal(weekStart(wed, 3), new Date(2026, 11, 16).getTime()) // that same Wednesday
  assert.equal(weekStart(wed, 4), new Date(2026, 11, 10).getTime()) // last Thursday
})

test('spend so far, a straight-line forecast to the end of the week, and stations by their name in Usage or in the factory', () => {
  const mon = new Date(2026, 11, 14).getTime()
  const now = mon + 3.5 * 24 * H // half the week gone
  const sessions = [
    run('station:reviewer', dayOf(mon + H), 100), run('station:qa', dayOf(mon + 26 * H), 50),
    run('station:reviewer', dayOf(mon - 20 * H), 999) // last week: not counted
  ]
  assert.equal(budgetOf(sessions, cleanBudget({}), now), null)
  const b = budgetOf(sessions, cleanBudget({ total: 200, stations: { Review: 150, qa: 10 } }), now)!
  assert.equal(b.spent, 150)
  assert.equal(b.forecast, 300)
  assert.equal(b.over, 100)
  assert.equal(b.early, false)
  assert.deepEqual(b.stations, [{ key: 'Review', budget: 150, spent: 100, forecast: 200 }, { key: 'qa', budget: 10, spent: 50, forecast: 100 }])
  // In the first hours the forecast is marked as too early to act on.
  assert.equal(budgetOf(sessions, cleanBudget({ total: 200 }), mon + 2 * H)!.early, true)
})
