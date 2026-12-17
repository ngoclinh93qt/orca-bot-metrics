// The plugin's worker: scans the bots' transcripts on this machine and answers the panel.
// It reads files (Claude Code and Codex transcripts, each project's factory run log, changelog, board and artifact store) and
// writes its own cache in ~/.orca/state/bot-metrics. Its other writes: a one-line note for Bot Factory
// (.git/factory/team-focus.json) when the owner asks to see a bot there, and, when the owner deletes artifacts,
// a delete line in the store's index and the files moved to the Trash. It sends nothing anywhere.
import { execFile } from 'node:child_process'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildArtifacts, deleteArtifacts, fileOf, openable, previewOf, readArtifacts, storeDir, thumbOf } from './artifacts'
import { buildBoard, readBoard } from './board'
import { budgetOf, cleanBudget } from './budget'
import { buildCanvas } from './canvas'
import { readChanges } from './changes'
import { leaveFocus, openFactory } from './factory'
import { dayOf, readRuns, scan, STATE_DIR, type Progress, type Run, type Session } from './collect'
import { build, sessionDetail, type Filter, type Marker, type Summary } from './summary'

const MARKERS = 'markers'
const BUDGET = 'budget'
const SCAN_DAYS = 30 // enough for a 14-day view plus the 14 days before it
const FRESH_MS = 60_000
const WAIT_MS = 1500 // how long metrics.get waits for a scan before it answers with what is read so far

let sessions: Session[] = []
let lastScan = 0
let lastStats: Summary['scan'] = null
let running: Promise<void> | null = null
let progress: Progress | null = null

async function ensureScan(force: boolean): Promise<void> {
  if (running) return running
  if (!force && lastScan && Date.now() - lastScan < FRESH_MS) return
  running = scan(SCAN_DAYS, undefined, undefined, undefined, (p) => {
    progress = p
    // Before the first scan ends, the sessions read so far are better than nothing; later the last full scan stays.
    if (!lastScan) sessions = p.sessions
  })
    .then((r) => {
      sessions = r.sessions
      lastScan = Date.now()
      lastStats = { files: r.scanned + r.reused, reused: r.reused, ms: r.ms }
    })
    .finally(() => {
      running = null
      progress = null
    })
  return running
}

/** Starts a scan if one is due and waits for it at most `ms`; true while it is still running. */
async function scanFor(force: boolean, ms: number): Promise<boolean> {
  const done = ensureScan(force).then(() => false)
  return Promise.race([done, new Promise<boolean>((resolve) => setTimeout(() => resolve(running !== null), ms))])
}

async function markers(orca: OrcaWorkerApi): Promise<Marker[]> {
  const v = await orca.storage.get(MARKERS)
  return Array.isArray(v) ? (v as Marker[]) : []
}

/** Change notes from each project's factory changelog (only the filtered project's, when there is one). */
function changeNotes(project: string | undefined, now: number): Marker[] {
  const since = dayOf(now - SCAN_DAYS * 86_400_000)
  const out: Marker[] = []
  for (const [name, repo] of projectPaths()) if (!project || project === name) out.push(...readChanges(repo, name, since))
  return out
}

function runLogs(): Record<string, Run[]> {
  const runs: Record<string, Run[]> = {}
  for (const s of sessions) if (s.project && s.projectPath && !(s.project in runs)) runs[s.project] = readRuns(s.projectPath)
  return runs
}

/** Each project's repo path, from the bots' runs. */
function projectPaths(): Map<string, string> {
  const paths = new Map<string, string>()
  for (const s of sessions) if (s.project && s.projectPath && !paths.has(s.project)) paths.set(s.project, s.projectPath)
  return paths
}

/** The repo path of the named project, or of the first project with an artifact store. */
function artifactProject(project: unknown): { pick: string; repo: string; projects: string[] } {
  const paths = projectPaths()
  const projects = [...paths.keys()].sort()
  const withStore = projects.filter((p) => readArtifacts(paths.get(p)!).length > 0)
  const pick = typeof project === 'string' && paths.has(project) ? project : withStore[0] ?? projects[0] ?? ''
  return { pick, repo: pick ? paths.get(pick)! : '', projects }
}

const THUMBS = path.join(STATE_DIR, 'thumbs')

function cleanFilter(f: Filter | undefined): Filter {
  const out: Filter = {}
  for (const k of ['bot', 'kind', 'project'] as const) if (typeof f?.[k] === 'string' && f[k]) out[k] = f[k]!.slice(0, 80)
  return out
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('metrics.get', async ({ days, refresh, filter }) => {
    const span = Math.min(14, Math.max(1, Math.round(days) || 7))
    const scanning = await scanFor(Boolean(refresh), WAIT_MS)
    const p = progress
    const stats = !scanning ? lastStats : p ? { files: p.done, reused: p.reused, ms: p.ms, total: p.total } : null
    const f = cleanFilter(filter)
    const now = Date.now()
    const notes = [...(await markers(orca)), ...changeNotes(f.project, now)].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    const out = build({ sessions, runs: runLogs(), days: span, now, markers: notes, scan: stats, scanning, filter: f })
    out.budget = budgetOf(sessions, cleanBudget(await orca.storage.get(BUDGET)), now)
    return out
  })

  orca.panels.handle('canvas.get', async ({ hours, project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const h = Math.min(24 * 14, Math.max(1, Math.round(hours) || 24))
    return buildCanvas(sessions, runLogs(), typeof project === 'string' ? project : '', h, Date.now())
  })

  // Shows Bot Factory's Team view, on the given bot when there is one.
  orca.panels.handle('factory.open', async ({ project, bot }) => {
    const repo = typeof project === 'string' ? projectPaths().get(project) : undefined
    const who = typeof bot === 'string' && bot ? bot.slice(0, 80) : null
    const focused = repo ? await leaveFocus(repo, who) : false
    const r = await openFactory()
    return { ...r, focused }
  })

  orca.panels.handle('board.get', async ({ project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const paths = projectPaths()
    const projects = [...paths.keys()].sort()
    const withBoard = projects.filter((p) => readBoard(paths.get(p)!))
    const pick = typeof project === 'string' && paths.has(project) ? project : withBoard[0] ?? projects[0] ?? ''
    return buildBoard(pick ? readBoard(paths.get(pick)!) : null, sessions.filter((s) => s.project === pick), pick, projects)
  })

  orca.panels.handle('artifacts.get', async ({ project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const { pick, repo, projects } = artifactProject(project)
    if (!repo) return { ...buildArtifacts([], null, pick, projects, Date.now()), missing: true }
    const items = readArtifacts(repo)
    const view = buildArtifacts(items, readBoard(repo), pick, projects, Date.now())
    view.missing = items.length === 0
    // Thumbnails come one batch at a time through artifacts.thumbs; here only whether there is one to ask for.
    for (const v of view.items) {
      v.file = v.path ? fileOf(repo, v) : null
      v.thumb = !v.missing && (v.mime ?? '').startsWith('image/') ? true : null
    }
    return view
  })

  orca.panels.handle('artifacts.thumbs', async ({ project, ids }) => {
    await ensureScan(false)
    const { pick, repo } = artifactProject(project)
    const out: Record<string, string | null> = {}
    if (!repo || !Array.isArray(ids)) return out
    const want = new Set(ids.slice(0, 24))
    const dir = path.join(THUMBS, pick.replace(/[^\w.-]/g, '_'))
    for (const a of readArtifacts(repo)) if (want.has(a.id)) out[a.id] = thumbOf(repo, a, dir)
    return out
  })

  orca.panels.handle('artifacts.preview', async ({ project, id }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    return a ? previewOf(repo, a) : { kind: 'none' as const }
  })

  orca.panels.handle('artifacts.delete', async ({ project, ids }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    if (!repo) throw new Error('That project is not known yet; refresh and try again.')
    if (!Array.isArray(ids)) return { deleted: 0, bytes: 0, failed: [] }
    return deleteArtifacts(repo, ids.filter((x): x is string => typeof x === 'string').slice(0, 1000))
  })

  // Show in Finder / Open: only a file inside the store, or an http(s) link.
  orca.panels.handle('artifacts.reveal', async ({ project, id }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    if (!repo) throw new Error('That project is not known yet; refresh and try again.')
    const f = a && !a.missing ? fileOf(repo, a) : null
    execFile('/usr/bin/open', ['-R', f ?? storeDir(repo)], () => {})
    return { ok: true as const }
  })

  orca.panels.handle('artifacts.open', async ({ project, id }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    if (!a) return { ok: false }
    // A link opens in the browser; a file of a known, safe type in its app; anything else (a build, an unknown
    // type that could run) is only shown in Finder.
    const file = a.url || a.missing ? null : fileOf(repo, a)
    if (a.url && openable(a)) execFile('/usr/bin/open', [a.url], () => {})
    else if (file && openable(a)) execFile('/usr/bin/open', [file], () => {})
    else if (file) execFile('/usr/bin/open', ['-R', file], () => {})
    else return { ok: false }
    return { ok: true }
  })

  orca.panels.handle('session.get', async ({ id }) => {
    await ensureScan(false)
    const s = sessions.find((x) => x.id === id)
    return s ? sessionDetail(s) : null
  })

  orca.panels.handle('budget.set', async (input) => {
    const b = cleanBudget(input)
    await orca.storage.set(BUDGET, b)
    return b
  })

  orca.panels.handle('markers.add', async ({ label, day }) => {
    const text = label.trim().slice(0, 120)
    if (text) {
      const list = await markers(orca)
      list.push({ day: day ?? dayOf(Date.now()), label: text })
      list.sort((a, b) => (a.day < b.day ? -1 : 1))
      await orca.storage.set(MARKERS, list.slice(-50))
    }
    return { ok: true as const }
  })

  orca.panels.handle('markers.remove', async ({ day, label }) => {
    const list = await markers(orca)
    await orca.storage.set(MARKERS, list.filter((m) => !(m.day === day && m.label === label)))
    return { ok: true as const }
  })
}
