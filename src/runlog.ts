// The bot run log standard, version 1 (spec/bot-run-log/README.md): the shared words a run-log line
// uses, how to read a line, and how to work out those words for a version 0 line from Orca Bot
// Factory's own station and result names. The rest of the plugin reads only role, outcome and place.

export const SCHEMA = 'bot-run-log/1'
export const ROLES = ['plan', 'board', 'build', 'gate', 'review', 'qa', 'ship', 'schedule', 'ops'] as const
export const OUTCOMES = [
  'claimed', 'opened', 'moved', 'pass', 'changes', 'failed', 'blocked', 'merged',
  'dispatched', 'skipped', 'stale', 'released', 'dropped', 'handed-off', 'needs-human', 'info'
] as const
export const PLACES = ['plan', 'ready', 'build', 'review', 'qa', 'ship', 'done', 'human'] as const
export type Role = (typeof ROLES)[number]
export type Outcome = (typeof OUTCOMES)[number]
export type Place = (typeof PLACES)[number]

export type Run = {
  time: string
  station: string
  ref: string
  result: string
  role: Role
  outcome: Outcome
  /** Where the pr#/issue# task stands after the line; null when it does not move. */
  place: Place | null
  /** 1 for a version 1 line, 0 for an older line whose words were worked out here. */
  v: 0 | 1
  ws?: string
  note?: string
}

/** A task ref: pr#<n>, or issue#<id> where the id is a GitHub number or a Jira-style key (ABC-123). */
export const isTask = (ref: string) => /^(pr#\d+|issue#(\d+|[A-Z][A-Z0-9_]*-\d+))$/.test(ref)
const pick = <T extends string>(list: readonly T[], x: unknown): T | null => (list.includes(x as T) ? (x as T) : null)

/** The shared words for a version 0 line of Orca Bot Factory, from its station and result names. */
export function legacyWords(station: string, result: string, ref = 'pr#0'): { role: Role; outcome: Outcome; place: Place | null } {
  const r = result.split(':')[0]
  const st = station.replace(/^station:/, '')
  const role: Role = st === 'stage' ? 'board'
    : st.startsWith('builder') ? 'build'
    : st === 'gate' ? 'gate'
    : st === 'review' || st === 'reviewer' ? 'review'
    : st === 'qa' || st === 'qa-mouse' ? 'qa'
    : st === 'shipper' || st === 'publish' ? 'ship'
    : st === 'nhip' ? 'schedule'
    : st === 'navigator' || st === 'architect' || st === 'designer' ? 'plan'
    : 'ops'
  const outcome: Outcome = role === 'board' ? (r === 'needs-human' ? 'needs-human' : 'moved')
    : r === 'claimed' || r === 'claimed-rework' ? 'claimed'
    : r === 'noship' ? 'changes'
    : r === 'fail' || r === 'deps-error' ? 'failed'
    : r === 'skipped-deps' || r === 'wip-full' || r.startsWith('lease-') || r === 'skip-grace' ? 'skipped'
    : r === 'yielded' ? 'released'
    : r === 'escalated' ? 'handed-off'
    : r === 'needs-mouse' || r === 'stuck' ? 'needs-human'
    : pick(OUTCOMES, r) ?? 'info'
  return { role, outcome, place: isTask(ref) ? legacyPlace(role, r, outcome) : null }
}

function legacyPlace(role: Role, r: string, outcome: Outcome): Place | null {
  if (outcome === 'needs-human') return 'human'
  switch (role) {
    case 'board':
      if (r === 'idea' || r === 'design' || r === 'arch') return 'plan'
      if (r === 'ready') return 'ready'
      if (r === 'building' || r === 'rework') return 'build'
      if (r === 'review') return 'review'
      if (r === 'qa') return 'qa'
      if (r === 'approved') return 'ship'
      return null
    case 'review':
      return outcome === 'pass' ? 'qa' : outcome === 'changes' ? 'build' : 'review'
    case 'qa':
      if (outcome === 'pass') return 'ship'
      if (outcome === 'changes') return 'build'
      if (outcome === 'dropped' || outcome === 'released') return null
      return 'qa'
    case 'ship':
      return outcome === 'merged' ? 'done' : 'ship'
    case 'gate':
      return 'build'
    case 'build':
      return outcome === 'opened' ? 'review' : 'build'
  }
  return null
}

/** Reads one parsed line. Returns null for a line to skip; `other` is set for a later major version. */
export function readLine(d: unknown): Run | 'other' | null {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null
  const o = d as Record<string, unknown>
  if (typeof o.schema === 'string' && o.schema !== SCHEMA) return o.schema.startsWith('bot-run-log/') ? 'other' : null
  if (typeof o.time !== 'string' || !o.time || typeof o.station !== 'string' || !o.station) return null
  const base = {
    time: o.time,
    station: o.station,
    ref: String(o.ref ?? ''),
    result: String(o.result ?? ''),
    ws: typeof o.ws === 'string' ? o.ws : undefined,
    note: typeof o.note === 'string' ? o.note : undefined
  }
  if (o.schema === SCHEMA) {
    const place = pick(PLACES, o.place)
    return { ...base, role: pick(ROLES, o.role) ?? 'ops', outcome: pick(OUTCOMES, o.outcome) ?? 'info', place: isTask(base.ref) ? place : null, v: 1 }
  }
  return { ...base, ...legacyWords(base.station, base.result, base.ref), v: 0 }
}

/** Reads a run log's text: the lines kept, and how many were skipped for a later major version. */
export function readLog(text: string): { runs: Run[]; otherVersion: number } {
  const runs: Run[] = []
  let otherVersion = 0
  for (const l of text.split('\n')) {
    if (!l.startsWith('{')) continue
    let d: unknown
    try {
      d = JSON.parse(l)
    } catch {
      continue
    }
    const r = readLine(d)
    if (r === 'other') otherVersion++
    else if (r) runs.push(r)
  }
  return { runs, otherVersion }
}
