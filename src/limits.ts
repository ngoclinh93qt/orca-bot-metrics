// Limit hits: when a run stopped at a 5-hour, weekly or model limit, the tokens it spent before, and what woke up
// at the reset: the stopped runs resumed by the harness, and new runs that started in the first minutes after it.
// Claude Code only for now: its transcripts record a rejected `rate_limit_info` (with the reset time) and a
// "You've hit your … limit" reply. Only times, the kind of limit and token counts are kept.

/** One limit a run hit: when, which (`5h`, `week`, `model` or `limit` when the record does not say), and when it resets (0: unknown). */
export type LimitHit = { t: number; kind: string; reset: number }

/** A new run that starts this soon after a reset counts as woken by it. */
export const WAKE_MS = 15 * 60_000
/** With no reset time recorded, a stopped run's first call this long after the hit is taken as its resume. */
const RESUME_GAP_MS = 10 * 60_000

const TYPE_KIND: Record<string, string> = { five_hour: '5h', seven_day: 'week', seven_day_opus: 'model', seven_day_sonnet: 'model', seven_day_overage_included: 'model' }
const HIT_RE = /\bhit your (5-hour |weekly |[A-Z][\w.-]* )?(?:usage )?limit/i

function kindOfText(text: string): string | null {
  const m = HIT_RE.exec(text)
  if (!m) return null
  const w = (m[1] ?? '').trim().toLowerCase()
  return w === '5-hour' ? '5h' : w === 'weekly' ? 'week' : w ? 'model' : 'limit'
}

function findRli(o: unknown, depth = 0): Record<string, unknown> | null {
  if (!o || typeof o !== 'object' || depth > 6) return null
  const r = (o as Record<string, unknown>).rate_limit_info
  if (r && typeof r === 'object') return r as Record<string, unknown>
  for (const v of Object.values(o as Record<string, unknown>)) {
    const f = findRli(v, depth + 1)
    if (f) return f
  }
  return null
}

/**
 * The limit hit a parsed transcript line records, or null. `line` is the raw text (checked first, cheaply);
 * `d` the parsed line; `ms` its time.
 */
export function limitOf(line: string, d: any, ms: number): LimitHit | null {
  if (!ms) return null
  if (line.includes('"rate_limit_info"') && line.includes('"rejected"')) {
    const r = findRli(d)
    if (r && r.status === 'rejected') {
      const type = typeof r.rateLimitType === 'string' ? r.rateLimitType : ''
      const at = Number(r.resetsAt) || 0
      const reset = at > 1e12 ? at : at * 1000
      return { t: ms, kind: TYPE_KIND[type] ?? kindOfText(line) ?? 'limit', reset: reset > ms ? reset : 0 }
    }
  }
  // The reply the harness writes in the model's place when a call is refused for a limit.
  if (d?.type === 'assistant' && (d.isApiErrorMessage || d.message?.model === '<synthetic>') && line.includes('limit')) {
    const text = Array.isArray(d.message?.content) ? d.message.content.map((b: any) => (typeof b?.text === 'string' ? b.text : '')).join(' ') : ''
    const kind = kindOfText(text.slice(0, 400))
    if (kind) return { t: ms, kind, reset: 0 }
  }
  return null
}

/** Adds a hit to a run's list: repeats of the same limit (retries, the error and the reply) count once. */
export function addHit(list: LimitHit[], h: LimitHit): void {
  const same = list.find((x) => (x.kind === h.kind || x.kind === 'limit' || h.kind === 'limit') && h.t - x.t < 6 * 3_600_000 && (!x.reset || !h.reset || x.reset === h.reset) && (!x.reset || h.t < x.reset))
  if (!same) {
    if (list.length < 20) list.push(h)
    return
  }
  if (same.kind === 'limit') same.kind = h.kind
  if (!same.reset) same.reset = h.reset
}

type Run = { id: string; bot: string; kind: string; t0: number; limits?: LimitHit[]; steps: { t: number; ctx: number; out: number }[] }

/** One limit as several runs hit it. Tokens are context plus output of the calls, as in the timeline. */
export type LimitGroup = {
  kind: string
  /** The first hit. */
  at: number
  /** The reset time, recorded or (`resetSeen`) taken from the first resumed call; 0 when neither is known. */
  reset: number
  resetSeen: boolean
  /** Runs that stopped at it, and the tokens they had spent before. */
  runs: number
  before: number
  /** Stopped runs that went on after the reset, and the tokens they spent then. */
  resumed: number
  after: number
  /** New runs that started within WAKE_MS after the reset, and their tokens. */
  woke: number
  wokeTokens: number
  /** Bots and stations of the stopped runs, largest spend after the reset first. */
  bots: [string, number][]
  stations: [string, number][]
}

const sum = (steps: Run['steps'], from: number, to: number) => steps.reduce((a, s) => (s.t >= from && s.t < to ? a + s.ctx + s.out : a), 0)

/** Groups the hits of `runs` from `fromMs` on, newest first. `who` names a run's bot and station. */
export function limitGroups(runs: Run[], fromMs: number, who: (r: Run) => [string, string]): LimitGroup[] {
  type G = { kind: string; at: number; reset: number; hits: [Run, LimitHit][] }
  const groups: G[] = []
  for (const r of runs) {
    for (const h of r.limits ?? []) {
      if (h.t < fromMs) continue
      // Runs stopped by one limit share its reset; with no reset recorded, hits of one kind within an hour do.
      let g = groups.find((x) => x.kind === h.kind && (h.reset && x.reset ? x.reset === h.reset : Math.abs(x.at - h.t) < 3_600_000))
      if (!g) groups.push((g = { kind: h.kind, at: h.t, reset: h.reset, hits: [] }))
      g.at = Math.min(g.at, h.t)
      if (!g.reset) g.reset = h.reset
      g.hits.push([r, h])
    }
  }
  const out: LimitGroup[] = []
  for (const g of groups) {
    let reset = g.reset
    let seen = false
    if (!reset) {
      // No reset recorded: the first call of a stopped run well after its hit.
      for (const [r, h] of g.hits) {
        const next = r.steps.find((s) => s.t >= h.t + RESUME_GAP_MS)
        if (next && (!reset || next.t < reset)) reset = next.t
      }
      seen = reset > 0
    }
    const ids = new Set(g.hits.map(([r]) => r.id))
    const bots = new Map<string, number>()
    const stations = new Map<string, number>()
    let before = 0
    let after = 0
    let resumed = 0
    for (const [r, h] of g.hits) {
      before += sum(r.steps, 0, h.t)
      const a = reset ? sum(r.steps, reset, Infinity) : 0
      if (a) resumed++
      after += a
      const [b, st] = who(r)
      bots.set(b, (bots.get(b) ?? 0) + a)
      stations.set(st, (stations.get(st) ?? 0) + a)
    }
    let woke = 0
    let wokeTokens = 0
    if (reset) {
      for (const r of runs) {
        if (ids.has(r.id) || r.t0 < reset || r.t0 >= reset + WAKE_MS) continue
        woke++
        wokeTokens += sum(r.steps, 0, Infinity)
      }
    }
    const top = (m: Map<string, number>) => [...m].filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).slice(0, 4)
    out.push({ kind: g.kind, at: g.at, reset, resetSeen: seen, runs: ids.size, before, resumed, after, woke, wokeTokens, bots: top(bots), stations: top(stations) })
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 20)
}
