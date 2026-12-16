// The plugin's worker: scans the bots' transcripts on this machine and answers the panel.
// It reads files (Claude Code and Codex transcripts, each project's factory run log, board and artifact store) and
// writes its own cache in ~/.orca/state/bot-metrics. The one write outside that: when the owner deletes artifacts,
// a delete line in the store's index and the files moved to the Trash. It sends nothing anywhere.
import { createHash } from 'node:crypto'
import { show } from './windows'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildArtifacts, deleteArtifacts, fileOf, openable, previewOf, readArtifacts, thumbOf } from './artifacts'
import { buildBoard, readBoard } from './board'
import { buildCanvas } from './canvas'
import { dayOf, readRuns, scan, STATE_DIR, type Run, type Session } from './collect'
import { build, sessionDetail, type Filter, type Marker, type Summary } from './summary'

const MARKERS = 'markers'
const SCAN_DAYS = 30 // enough for a 14-day view plus the 14 days before it
const FRESH_MS = 60_000

let sessions: Session[] = []
let lastScan = 0
let lastStats: Summary['scan'] = null
let running: Promise<void> | null = null

async function ensureScan(force: boolean): Promise<void> {
  if (running) return running
  if (!force && lastScan && Date.now() - lastScan < FRESH_MS) return
  running = scan(SCAN_DAYS)
    .then((r) => {
      sessions = r.sessions
      lastScan = Date.now()
      lastStats = { files: r.scanned + r.reused, reused: r.reused, ms: r.ms }
    })
    .finally(() => {
      running = null
    })
  return running
}

async function markers(orca: OrcaWorkerApi): Promise<Marker[]> {
  const v = await orca.storage.get(MARKERS)
  return Array.isArray(v) ? (v as Marker[]) : []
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

// Only the initial list may choose a default. Bind later requests to the same repository.
function artifactProject(project: unknown, initial = false) {
  const paths = projectPaths()
  const projects = [...paths.keys()].sort()
  const pick = initial && project === undefined
    ? projects.find((p) => readArtifacts(paths.get(p)!).length > 0) ?? projects[0] ?? ''
    : typeof project === 'string' ? project : ''
  const pathForProject = paths.get(pick) ?? ''
  const ambiguous = sessions.some((s) => s.project === pick && s.projectPath && s.projectPath !== pathForProject)
  const repo = ambiguous ? '' : pathForProject
  const storeKey = repo ? createHash('sha256').update(JSON.stringify([pick, repo])).digest('hex') : ''
  return { pick, repo, projects, storeKey }
}

function selectedRepo(project: unknown, storeKey: unknown): string {
  const current = artifactProject(project)
  return current.storeKey === storeKey ? current.repo : ''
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
    await ensureScan(Boolean(refresh))
    const runs = runLogs()
    return build({ sessions, runs, days: span, now: Date.now(), markers: await markers(orca), scan: lastStats, scanning: false, filter: cleanFilter(filter) })
  })

  orca.panels.handle('canvas.get', async ({ hours, project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const h = Math.min(24 * 14, Math.max(1, Math.round(hours) || 24))
    return buildCanvas(sessions, runLogs(), typeof project === 'string' ? project : '', h, Date.now())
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
    const { pick, repo, projects, storeKey } = artifactProject(project, true)
    if (!repo) return { ...buildArtifacts([], null, pick, projects, Date.now()), missing: true }
    const items = readArtifacts(repo)
    const view = buildArtifacts(items, readBoard(repo), pick, projects, Date.now())
    view.missing = items.length === 0
    // Thumbnails come one batch at a time through artifacts.thumbs; here only whether there is one to ask for.
    for (const v of view.items) {
      v.file = v.path ? fileOf(repo, v) : null
      v.thumb = !v.missing && (v.mime ?? '').startsWith('image/') ? true : null
    }
    return { ...view, storeKey }
  })

  orca.panels.handle('artifacts.thumbs', async ({ project, storeKey, ids }) => {
    await ensureScan(false)
    const repo = selectedRepo(project, storeKey)
    const out: Record<string, string | null> = {}
    if (!repo || !Array.isArray(ids)) return out
    const want = new Set(ids.slice(0, 24))
    const dir = path.join(THUMBS, storeKey)
    for (const a of readArtifacts(repo)) if (want.has(a.id)) out[a.id] = thumbOf(repo, a, dir)
    return out
  })

  orca.panels.handle('artifacts.preview', async ({ project, storeKey, id }) => {
    await ensureScan(false)
    const repo = selectedRepo(project, storeKey)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    return a ? previewOf(repo, a) : { kind: 'none' as const }
  })

  orca.panels.handle('artifacts.delete', async ({ project, storeKey, ids }) => {
    const requested = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 1000) : []
    if (process.platform !== 'darwin') return { deleted: 0, bytes: 0, failed: requested }
    await ensureScan(true)
    const repo = selectedRepo(project, storeKey)
    if (!repo) return { deleted: 0, bytes: 0, failed: requested }
    return deleteArtifacts(repo, requested)
  })

  // Show in the file manager / Open: only a file inside the store, or an http(s) link.
  orca.panels.handle('artifacts.reveal', async ({ project, storeKey, id }) => {
    await ensureScan(true)
    const repo = selectedRepo(project, storeKey)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    const f = a && !a.missing ? fileOf(repo, a) : null
    return { ok: f ? await show(f, true) : false }
  })

  orca.panels.handle('artifacts.open', async ({ project, storeKey, id }) => {
    await ensureScan(true)
    const repo = selectedRepo(project, storeKey)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    if (!a) return { ok: false }
    // A link opens in the browser; a file of a known, safe type in its app; anything else (a build, an unknown
    // type that could run) is only shown in the file manager.
    const file = a.url || a.missing ? null : fileOf(repo, a)
    if (a.url && openable(a)) return { ok: await show(a.url) }
    return { ok: file ? await show(file, !openable(a)) : false }
  })

  orca.panels.handle('session.get', async ({ id }) => {
    await ensureScan(false)
    const s = sessions.find((x) => x.id === id)
    return s ? sessionDetail(s) : null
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
