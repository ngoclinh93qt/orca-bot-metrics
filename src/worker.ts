// The plugin's worker: scans the bots' transcripts on this machine and answers the panel.
// It reads files (Claude Code, Codex and omp transcripts, each project's factory run log, changelog, board and artifact store) and
// writes its own cache and summary.json in ~/.orca/state/bot-metrics. Its other writes: a one-line note for Bot Factory
// (.git/factory/team-focus.json) when the owner asks to see a bot there, and, when the owner deletes artifacts,
// a delete line in the store's index and the files moved to the Trash. It sends nothing anywhere.
// With a weekly token budget set, it also checks the forecast every hour and shows one notification when it goes over.
// Orca keeps this worker running with the panel closed because the manifest has a status bar item.
import { execFile } from 'node:child_process'
import * as path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildArtifacts, deleteArtifacts, fileOf, openable, previewOf, readArtifacts, storeDir, thumbOf } from './artifacts'
import { buildBoard, readBoard } from './board'
import { budgetOf, budgetText, cleanBudget, overBudget, shortTokens, type BudgetView } from './budget'
import { buildCanvas } from './canvas'
import { readChanges } from './changes'
import { leaveFocus, openFactory } from './factory'
import { langOf } from './locale'
import { dayOf, readRuns, scan, STATE_DIR, writeState, type Progress, type Run, type Session } from './collect'
import { build, sessionDetail, summaryFile, type Filter, type Marker, type Summary } from './summary'

const MARKERS = 'markers'
const BUDGET = 'budget'
/** Storage: the week (its start) and the budgets already told as going over in it. */
const TOLD = 'budgetTold'
const FIRST_CHECK_MS = 30_000
const CHECK_MS = 3_600_000
const SCAN_DAYS = 30 // enough for a 14-day view plus the 14 days before it
const FRESH_MS = 60_000
const WAIT_MS = 1500 // how long metrics.get waits for a scan before it answers with what is read so far
const SUMMARY_FILE = path.join(STATE_DIR, 'summary.json')

let sessions: Session[] = []
let lastScan = 0
let lastStats: Summary['scan'] = null
let running: Promise<void> | null = null
let progress: Progress | null = null

/** summary.json for scripts: always the 7-day view without a filter, whatever the panel shows. Call it only after a full scan. */
function writeSummary(): void {
  try {
    writeState(SUMMARY_FILE, JSON.stringify(summaryFile(build({ sessions, runs: runLogs(), days: 7, now: Date.now(), markers: [], scan: lastStats, scanning: false }))))
  } catch {
    /* keep the last file: on Windows a reader that has it open blocks the rename */
  }
}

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
      writeSummary()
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
  /** This week against the budget, or null when none is set (then nothing is scanned). */
  const thisWeek = async (): Promise<BudgetView | null> => {
    const settings = cleanBudget(await orca.storage.get(BUDGET))
    if (!budgetOf([], settings, Date.now())) return null
    await ensureScan(false)
    return budgetOf(sessions, settings, Date.now())
  }

  /** Updates the status bar and tells each budget at most once a week. `quiet`: the owner is looking at the numbers now
   *  (just set the budget), so what is already over counts as told. */
  const checkBudget = async (quiet: boolean): Promise<BudgetView | null> => {
    const v = await thisWeek()
    const over = overBudget(v)
    await orca.host.call('statusBar.update', v ? { id: 'budget', visible: true, text: budgetText(v), tone: over.length ? 'warning' : 'neutral', tooltip: 'Bot Metrics: this week against your token budget' } : { id: 'budget', visible: false })
    if (!v || !over.length) return v
    const stored = (await orca.storage.get(TOLD)) as { week?: unknown; keys?: unknown } | null
    const told = stored?.week === v.from && Array.isArray(stored.keys) ? (stored.keys as string[]) : []
    const fresh = over.filter((l) => !told.includes(l.key))
    if (!fresh.length) return v
    // Noted before it is shown: a notification lost to an error stays in the status bar, a repeated one nags.
    await orca.storage.set(TOLD, { week: v.from, keys: [...told, ...fresh.map((l) => l.key)] })
    if (!quiet) {
      const reset = new Date(v.to).toLocaleDateString('en-US', { weekday: 'long' })
      await orca.host.call('notifications.show', {
        title: 'Token forecast is over this week\'s budget',
        body: fresh.slice(0, 4).map((l) => `${l.name}: heading for ${shortTokens(l.forecast)} of ${shortTokens(l.budget)}`).join('\n') + `\nThe week starts again on ${reset}. Optimize lists what to cut.`
      })
    }
    return v
  }
  let last: Promise<unknown> = Promise.resolve()
  /** One check at a time, in order, so two never tell the same thing. */
  const check = (quiet = false): Promise<BudgetView | null> => {
    const next = last.then(() => checkBudget(quiet))
    last = next.catch((e) => orca.log(`budget check failed: ${e instanceof Error ? e.message : String(e)}`))
    return next
  }
  const watch = () => void check().catch(() => {}) // logged in check()

  orca.commands.register('bot-metrics.budget', async () => {
    const v = await check()
    if (!v) return 'No weekly token budget is set. Set one in Bot Metrics under Optimize.'
    const line = (name: string, l: { spent: number; forecast: number }, budget: number) => `${name}: ${shortTokens(l.spent)} used, heading for ${shortTokens(l.forecast)} of ${shortTokens(budget)}`
    return [...(v.settings.total ? [line('All bots', v, v.settings.total)] : []), ...v.stations.map((s) => line(s.key, s, s.budget)), ...(v.early ? ['The week has just started, so the forecast is rough.'] : [])].join('\n')
  })
  setTimeout(watch, FIRST_CHECK_MS).unref()
  setInterval(watch, CHECK_MS).unref()

  orca.panels.handle('metrics.get', async ({ days, refresh, filter, locale }) => {
    const span = Math.min(14, Math.max(1, Math.round(days) || 7))
    const scanning = await scanFor(Boolean(refresh), WAIT_MS)
    const p = progress
    const stats = !scanning ? lastStats : p ? { files: p.done, reused: p.reused, ms: p.ms, total: p.total } : null
    const f = cleanFilter(filter)
    const now = Date.now()
    const notes = [...(await markers(orca)), ...changeNotes(f.project, now)].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    const out = build({ sessions, runs: runLogs(), days: span, now, markers: notes, scan: stats, scanning, filter: f, locale })
    out.budget = budgetOf(sessions, cleanBudget(await orca.storage.get(BUDGET)), now)
    return out
  })

  orca.panels.handle('canvas.get', async ({ hours, project, refresh }) => {
    await ensureScan(Boolean(refresh))
    const h = Math.min(24 * 14, Math.max(1, Math.round(hours) || 24))
    return buildCanvas(sessions, runLogs(), typeof project === 'string' ? project : '', h, Date.now())
  })

  // Shows Bot Factory's Team view, on the given bot when there is one.
  orca.panels.handle('factory.open', async ({ project, bot, locale }) => {
    const repo = typeof project === 'string' ? projectPaths().get(project) : undefined
    const who = typeof bot === 'string' && bot ? bot.slice(0, 80) : null
    const focused = repo ? await leaveFocus(repo, who) : false
    const r = await openFactory(undefined, langOf(locale))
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

  orca.panels.handle('artifacts.delete', async ({ project, ids, locale }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    if (!repo) throw new Error(langOf(locale) === 'zh' ? '尚未识别该项目；请刷新后重试。' : 'That project is not known yet; refresh and try again.')
    if (!Array.isArray(ids)) return { deleted: 0, bytes: 0, failed: [] }
    return deleteArtifacts(repo, ids.filter((x): x is string => typeof x === 'string').slice(0, 1000))
  })

  // Show in Finder / Open: only a file inside the store, or an http(s) link.
  orca.panels.handle('artifacts.reveal', async ({ project, id, locale }) => {
    await ensureScan(false)
    const { repo } = artifactProject(project)
    const a = repo ? readArtifacts(repo).find((x) => x.id === id) : undefined
    if (!repo) throw new Error(langOf(locale) === 'zh' ? '尚未识别该项目；请刷新后重试。' : 'That project is not known yet; refresh and try again.')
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
    void check(true).catch(() => {})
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
