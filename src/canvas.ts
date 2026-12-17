// The bot canvas: where each task (issue or PR) sits in the pipeline, which bot worked on what and
// when, and the workflow the run log actually shows (stages and how often work moved between them).
// Built from the factory run log and the scanned sessions. Pure functions; numbers and refs only.
import { botName, total, type Run, type Session } from './collect'
import { isTask } from './runlog'

/** Pipeline places, left to right. `Human` sits beside them (waiting on a person). */
export const PLACES = ['Plan', 'Ready', 'Build', 'Review', 'QA', 'Ship', 'Done'] as const
export const SIDE = ['Human'] as const

/** The canvas name of a run-log place (`ready` → `Ready`). */
export const placeName = (p: string) => (p === 'qa' ? 'QA' : p[0].toUpperCase() + p.slice(1))

/** Where a bot's run happens, from its station. */
export function runPlace(kind: string): string {
  const st = kind.replace(/^station:/, '')
  if (st.startsWith('builder')) return 'Build'
  if (st === 'reviewer') return 'Review'
  if (st === 'qa' || st === 'qa-mouse') return 'QA'
  if (st === 'shipper') return 'Ship'
  if (st === 'navigator' || st === 'architect' || st === 'designer') return 'Plan'
  if (kind === 'chat' || kind === 'lookaround') return 'Chat'
  return 'Ops' // scheduler alarms, medic, improver, marketing, security
}

export type TaskEvent = [number, string, string, string] // time, place, result, station
export type Task = { ref: string; events: TaskEvent[]; tokens: number; runs: number }
export type BotRun = { id: string; t0: number; t1: number; place: string; kind: string; pr: number; tokens: number; noreply: boolean; model: string }
export type BotTrack = { key: string; factoryName: string; bot: string; runs: BotRun[] }
export type Edge = { from: string; to: string; n: number }
export type CanvasData = {
  now: number
  from: number
  project: string
  projects: string[]
  places: string[]
  edges: Edge[]
  tasks: Task[]
  bots: BotTrack[]
  /** Runs still writing to their transcript in the last few minutes. */
  live: string[]
}

const LIVE_MS = 3 * 60_000
const KEEP_OPEN_MS = 3 * 86_400_000

export function buildCanvas(sessions: Session[], runs: Record<string, Run[]>, project: string, hours: number, now: number): CanvasData {
  const projects = Object.keys(runs).filter((p) => runs[p].length).sort()
  const proj = project && projects.includes(project) ? project : projects[0] ?? ''
  const from = now - hours * 3_600_000
  const log = (runs[proj] ?? []).slice().sort((a, b) => (a.time < b.time ? -1 : 1))

  // Tasks: every issue/PR line that moves something, with its whole history.
  const byRef = new Map<string, TaskEvent[]>()
  for (const r of log) {
    if (!isTask(r.ref)) continue
    if (!r.place) continue
    const place = placeName(r.place)
    const t = Date.parse(r.time)
    let ev = byRef.get(r.ref)
    if (!ev) byRef.set(r.ref, (ev = []))
    ev.push([t, place, r.result, r.station])
  }
  // Workflow edges seen in the span (consecutive distinct places of one task).
  const edges = new Map<string, Edge>()
  const tasks: Task[] = []
  for (const [ref, ev] of byRef) {
    let prev = ''
    for (const [t, place] of ev) {
      if (prev && place !== prev && t >= from) {
        const k = prev + '>' + place
        const e = edges.get(k) ?? { from: prev, to: place, n: 0 }
        e.n++
        edges.set(k, e)
      }
      prev = place
    }
    const last = ev[ev.length - 1]
    const recent = last[0] >= from
    const open = last[1] !== 'Done' && now - last[0] < KEEP_OPEN_MS
    // An issue's chip is dropped once its PR exists (the PR carries on) or after a long build.
    const issueDone = ref.startsWith('issue#') && (['Review', 'QA', 'Ship', 'Done'].includes(last[1]) || (last[1] === 'Build' && now - last[0] > 6 * 3_600_000))
    if ((recent || open) && !issueDone) tasks.push({ ref, events: ev.slice(-40), tokens: 0, runs: 0 })
  }

  // Bots: their runs in the span, with the place each run worked in.
  const tracks = new Map<string, BotTrack>()
  const live: string[] = []
  const taskByPr = new Map(tasks.filter((t) => t.ref.startsWith('pr#')).map((t) => [Number(t.ref.slice(3)), t]))
  for (const s of sessions) {
    if (s.sub || s.t1 < from) continue
    if (s.project && s.project !== proj) continue
    const tokens = s.rows.reduce((a, r) => a + total(r), 0)
    const model = s.rows.slice().sort((a, b) => total(b) - total(a))[0]?.model ?? ''
    let tr = tracks.get(s.bot)
    if (!tr) tracks.set(s.bot, (tr = { key: s.bot, factoryName: botName(s.bot), bot: s.botLabel ?? botName(s.bot), runs: [] }))
    tr.runs.push({ id: s.id, t0: s.t0, t1: s.t1, place: runPlace(s.kind), kind: s.kind, pr: s.pr, tokens, noreply: s.noreply, model })
    if (now - s.t1 < LIVE_MS) live.push(s.id)
    const task = s.pr ? taskByPr.get(s.pr) : undefined
    if (task) ((task.tokens += tokens), task.runs++)
  }
  const bots = [...tracks.values()]
  for (const b of bots) b.runs.sort((a, c) => a.t0 - c.t0)
  bots.sort((a, b) => b.runs.reduce((x, r) => x + r.tokens, 0) - a.runs.reduce((x, r) => x + r.tokens, 0))
  return { now, from, project: proj, projects, places: [...PLACES, ...SIDE], edges: [...edges.values()], tasks, bots, live }
}
