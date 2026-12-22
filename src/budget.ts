// A weekly token budget: set in the panel, kept in the plugin's own storage. The week's spend so far, a
// straight-line forecast to its end, and the same per station when the owner gives station budgets.
// Tokens only: Bot Metrics cannot read the account's weekly limit, so the budget is the owner's own number.
import { dayOf, total, type Session } from './collect'
import { kindLabel } from './summary'

/** What the owner set. `startDay`: the day the week starts, 0 Sunday … 6 Saturday (Monday by default). */
export type BudgetSettings = { total: number; startDay: number; stations: Record<string, number> }
export type BudgetLine = { key: string; budget: number; spent: number; forecast: number }
export type BudgetView = {
  settings: BudgetSettings
  /** Start and end of this week (local midnight). */
  from: number
  to: number
  /** Share of the week gone, 0 … 1. */
  elapsed: number
  spent: number
  forecast: number
  /** Forecast minus budget: what the rest of the week has to save to end on budget (0 when under). */
  over: number
  /** Before 12 hours of the week have passed the forecast is too rough to act on. */
  early: boolean
  stations: BudgetLine[]
}

const DAY = 86_400_000
const MAX = 1e15

/** "50M", "1.5B", "800k" or a plain number of tokens; NaN when it is none of these. */
export function parseTokens(text: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kmb])?\s*$/i.exec(text)
  if (!m) return NaN
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase() as 'k' | 'm' | 'b'] ?? 1
  return Math.round(Number(m[1]) * mult)
}

/** Settings from storage or the panel, cleaned: a bad value is dropped, not trusted. */
export function cleanBudget(v: unknown): BudgetSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(MAX, Math.round(x)) : 0)
  const day = typeof o.startDay === 'number' && Number.isInteger(o.startDay) && o.startDay >= 0 && o.startDay <= 6 ? o.startDay : 1
  const stations: Record<string, number> = {}
  if (o.stations && typeof o.stations === 'object') {
    for (const [k, x] of Object.entries(o.stations as Record<string, unknown>).slice(0, 30)) {
      const key = k.trim().slice(0, 40)
      if (key && num(x)) stations[key] = num(x)
    }
  }
  return { total: num(o.total), startDay: day, stations }
}

/** Local midnight of the latest `startDay` at or before `now`. */
export function weekStart(now: number, startDay: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() - startDay + 7) % 7))
  return d.getTime()
}

/** This week against the budget, or null when no budget is set. Tokens are counted as in Usage, per day of a run. */
export function budgetOf(sessions: Session[], settings: BudgetSettings, now: number): BudgetView | null {
  const names = Object.keys(settings.stations)
  if (!settings.total && !names.length) return null
  const from = weekStart(now, settings.startDay)
  const end = new Date(from)
  end.setDate(end.getDate() + 7)
  const to = end.getTime()
  const fromDay = dayOf(from)
  let spent = 0
  const byStation = new Map<string, number>()
  for (const s of sessions) {
    let mine = 0
    for (const r of s.rows) if (r.day >= fromDay) mine += total(r)
    if (!mine) continue
    spent += mine
    // A station budget names the station as Usage shows it (Review) or as the factory does (reviewer).
    const label = kindLabel(s.kind).toLowerCase()
    const raw = s.kind.replace(/^station:/, '').toLowerCase()
    for (const k of names) if (k.toLowerCase() === label || k.toLowerCase() === raw) byStation.set(k, (byStation.get(k) ?? 0) + mine)
  }
  const elapsed = Math.min(1, Math.max(0, (now - from) / (to - from)))
  const ahead = (x: number) => (elapsed > 0 ? Math.round(x / elapsed) : x)
  const forecast = ahead(spent)
  return {
    settings, from, to, elapsed, spent, forecast,
    over: settings.total ? Math.max(0, forecast - settings.total) : 0,
    early: now - from < DAY / 2,
    stations: names.map((key) => ({ key, budget: settings.stations[key], spent: byStation.get(key) ?? 0, forecast: ahead(byStation.get(key) ?? 0) }))
  }
}

export type OverLine = { key: string; name: string; budget: number; forecast: number }

/** The budgets this week's forecast goes over: the total first, then stations. Empty while the forecast is too early. */
export function overBudget(v: BudgetView | null): OverLine[] {
  if (!v || v.early) return []
  // The budget is part of the key: raising it and going over again is news.
  const line = (name: string, budget: number, forecast: number): OverLine => ({ key: `${name}=${budget}`, name, budget, forecast })
  const out = v.over > 0 ? [line('All bots', v.settings.total, v.forecast)] : []
  for (const s of v.stations) if (s.forecast > s.budget) out.push(line(s.key, s.budget, s.forecast))
  return out
}

/** "1.2B", "85M", "800k": short enough for a notification. */
export function shortTokens(n: number): string {
  for (const [mult, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']] as const) if (n >= mult) return `${Number((n / mult).toFixed(n / mult < 10 ? 1 : 0))}${unit}`
  return String(n)
}

/** This week in one line: what the status bar shows, from the total or else the station furthest over. */
export function budgetText(v: BudgetView): string {
  const lines = v.settings.total ? [{ budget: v.settings.total, spent: v.spent, forecast: v.forecast }] : v.stations
  const pct = (pick: 'spent' | 'forecast') => Math.max(...lines.map((l) => Math.round((l[pick] / l.budget) * 100)))
  return v.early ? `Tokens: ${pct('spent')}% used` : `Tokens: heading for ${pct('forecast')}%`
}
