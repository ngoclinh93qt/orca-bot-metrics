// Collector: reads each bot's Claude Code and Codex transcripts plus every project's factory run log,
// and builds the numbers the panel shows. Pure Node, no Orca API, so it can be tested on its own.
// Only numbers and short titles leave this file: prompt and reply text is never stored.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { Attributor, chars, emptyOwn, toolCat, toolKey, type Breakdown, type Cat, type Own, type Step } from './attrib'

export type Tok = { inp: number; cw: number; cr: number; out: number; calls: number }
export type DayModel = Tok & { day: string; model: string }
export type Session = {
  id: string
  bot: string
  prov: 'claude' | 'codex'
  kind: string // station:<name> | chat
  project: string // factory project name, or ''
  projectPath: string
  rows: DayModel[]
  noreply: boolean
  t0: number
  t1: number
  ws: string // bot worktree name of the run, e.g. bot-reviewer-20261130T101045 or bot-reviewer-20261202T124237-48211-17250
  pr: number // best guess of the PR this run worked on, 0 when unknown
  sub: boolean
  /** Where the tokens went, per day (see attrib.ts). */
  bd: Breakdown
  /** Per model call, for the replay. */
  steps: Step[]
  /** Context size of the first call. */
  startup: number
  compactions: number
}
type FileEntry = { size: number; mtime: number; session: Session | null }
type Cache = { v: number; files: Record<string, FileEntry> }

import { readLog, type Run } from './runlog'
export type { Run }

// BOT_METRICS_HOME points the collector at another home folder (tests use a made-up one).
const HOME = process.env.BOT_METRICS_HOME || os.homedir()
const CACHE_VERSION = 8
export const STATE_DIR = path.join(HOME, '.orca', 'state', 'bot-metrics')
const CACHE_FILE = path.join(STATE_DIR, 'cache.json')
const BOT_NAMES: Record<string, string> = { monicai: 'Monica', 'big-head': 'Big Head' }

export function botName(folder: string): string {
  return BOT_NAMES[folder] ?? folder.charAt(0).toUpperCase() + folder.slice(1)
}
export function total(t: Tok): number {
  return t.inp + t.cw + t.cr + t.out
}
export function dayOf(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// The project path is a POSIX one or a Windows one (C:\x or C:/x).
const STATION_RE = /Project: (\S+) \(((?:\/(?![\\/])|[A-Za-z]:[\\/])[^\r\n]+?), GitHub [\w.-]+\/[\w.-]+\)\.?\s+Station: ([\w-]+)/
// The run's folder, under <project>-wt or an Orca workspace folder. Read from the raw JSON line, where a
// Windows path's backslashes are doubled: -wt\\bot-….
const WS_RE = /[\\/](bot-[a-z-]+-\d{8}T\d{6}(?:-\d+-\d+)?)(?![\w-])/
const PR_RES = [/verdict\.sh (\d{1,5}) /g, /pull\/(\d{1,5})/g, /\bPR=(\d{1,5})\b/g, /pr checkout "?(\d{1,5})/g, /pr#(\d{1,5})/g]

// A run "found no work" only when it ended with NO_REPLY and changed nothing on the way: no file edits, commits, pushes,
// issue/PR writes, messages or stage changes. Runs that report and then end with NO_REPLY (review, QA, triage) did work.
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch'])
const WRITE_RE = /\b(?:git\s+(?:commit|push|merge|rebase|tag)\b|gh\s+(?:issue|pr)\s+(?:create|comment|edit|close|reopen|merge|review|ready|lock)\b|gh\s+(?:label|release)\s+(?:create|edit|delete|upload)\b|gh\s+api\b[^|;&]*(?:-X|--method)\s*(?:POST|PATCH|PUT|DELETE)\b|orca\s+(?:bot\s+(?:reply|item)|orchestration\s+send)\b|(?:verdict|stage|label|open-pr|ship|escalate|gate)\.sh\b)/
/** Whether one tool call changes something outside the run's own context. */
export function writes(name: string, input: string): boolean {
  return WRITE_TOOLS.has(name) || WRITE_RE.test(input)
}
// The first message of Orca's own "Look around" sweep (the bot's Suggestions setting), not a station or a chat.
const LOOK_AROUND = 'Look around: find what is waiting on your owner'

function classify(first: string): { kind: string; project: string; projectPath: string } {
  if (first.includes(LOOK_AROUND)) return { kind: 'lookaround', project: '', projectPath: '' }
  const m = STATION_RE.exec(first)
  // A second metadata delimiter could be part of the path or a conflicting header.
  if (m && first.match(/, GitHub [\w.-]+\/[\w.-]+\)/g)?.length === 1) {
    return { kind: 'station:' + m[3], project: m[1], projectPath: m[2] }
  }
  const n = /Nhịp alarm run \((\S+)\)/.exec(first) ?? /Lượt báo động của Nhịp \((\S+)\)/.exec(first)
  if (n) return { kind: 'station:nhip', project: n[1], projectPath: '' }
  return { kind: 'chat', project: '', projectPath: '' }
}

function addRow(rows: Map<string, DayModel>, ms: number, model: string, t: Omit<Tok, 'calls'>): void {
  const day = dayOf(ms)
  const key = day + '|' + model
  let r = rows.get(key)
  if (!r) rows.set(key, (r = { day, model, inp: 0, cw: 0, cr: 0, out: 0, calls: 0 }))
  r.inp += t.inp
  r.cw += t.cw
  r.cr += t.cr
  r.out += t.out
  r.calls += 1
}

function countPrs(line: string, votes: Map<number, number>): void {
  for (const re of PR_RES) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    let guard = 0
    while ((m = re.exec(line)) && guard++ < 50) {
      const n = Number(m[1])
      if (n > 0) votes.set(n, (votes.get(n) ?? 0) + 1)
    }
  }
}
function topVote(votes: Map<number, number>): number {
  let best = 0
  let bestN = 0
  for (const [n, c] of votes) if (c > bestN) ((best = n), (bestN = c))
  return bestN >= 2 ? best : 0
}

function lines(file: string): readline.Interface {
  return readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
}

// Harness blocks Claude Code shows the model as attachments, and how they are labelled.
const VISIBLE: Record<string, [Cat, string]> = {
  deferred_tools_delta: ['Harness lists', 'Tool list'],
  mcp_instructions_delta: ['Harness lists', 'MCP instructions'],
  skill_listing: ['Harness lists', 'Skill list'],
  agent_listing_delta: ['Harness lists', 'Agent list'],
  instructions: ['Harness lists', 'Rules files'],
  hook_additional_context: ['Harness lists', 'Hook context'],
  queued_command: ['Prompts', 'Queued messages']
}

function ownOf(content: unknown): Own {
  const o = emptyOwn()
  if (!Array.isArray(content)) return o
  for (const b of content) {
    if (b?.type === 'tool_use') o['Tool calls'] += JSON.stringify(b.input ?? {}).length
    else if (b?.type === 'thinking' || b?.type === 'redacted_thinking') o.Thinking += (typeof b.thinking === 'string' ? b.thinking.length : 0) || 300
    else if (b?.type === 'text' && typeof b.text === 'string') o.Replies += b.text.length
  }
  return o
}

/** One Claude Code transcript. Each model reply is counted once, by message id. */
async function readClaude(file: string, bot: string): Promise<Session | null> {
  const seen = new Map<string, { ms: number; model: string; u: Record<string, number> }>()
  const votes = new Map<number, number>()
  const tools = new Map<string, [string, any]>()
  const at = new Attributor()
  let lastCallId = ''
  let first: string | null = null
  let id = path.basename(file, '.jsonl')
  let last = ''
  let wrote = false
  let ws = ''
  let t0 = 0
  let t1 = 0
  for await (const l of lines(file)) {
    if (!ws) {
      const w = WS_RE.exec(l)
      if (w) ws = w[1]
    }
    let d: any
    try {
      d = JSON.parse(l)
    } catch {
      continue
    }
    if (d.isSidechain) continue
    const ms = d.timestamp ? Date.parse(d.timestamp) : 0
    if (ms) {
      if (!t0) t0 = ms
      t1 = ms
    }
    if (d.sessionId) id = d.sessionId
    const c = d.message?.content
    if (d.type === 'user') {
      if (l.length < 200_000) countPrs(l, votes)
      if (first === null && !d.isMeta) {
        first = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: any) => x?.text ?? '').join(' ') : ''
      }
      if (typeof c === 'string') at.add('Prompts', 'Messages', c.length)
      else if (Array.isArray(c)) {
        for (const b of c) {
          if (b?.type === 'tool_result') {
            const [name, input] = tools.get(b.tool_use_id) ?? ['?', {}]
            at.add(toolCat(name), toolKey(name, input), chars(b.content))
          } else if (b?.type === 'text' && typeof b.text === 'string') at.add('Prompts', 'Messages', b.text.length)
        }
      }
      continue
    }
    if (d.type === 'attachment') {
      const v = VISIBLE[d.attachment?.type]
      if (v) at.add(v[0], v[1], JSON.stringify(d.attachment).length)
      continue
    }
    if (d.type !== 'assistant') continue
    const m = d.message
    if (Array.isArray(m?.content)) {
      for (const b of m.content) {
        if (b?.type === 'text' && typeof b.text === 'string') last = b.text
        else if (b?.type === 'tool_use') {
          tools.set(b.id, [b.name, b.input ?? {}])
          if (!wrote) wrote = writes(String(b.name ?? ''), typeof b.input?.command === 'string' ? b.input.command : '')
          countPrs(JSON.stringify(b.input ?? '').slice(0, 4000), votes)
        }
      }
    }
    const u = m?.usage
    if (!u || !m.model || m.model === '<synthetic>' || !ms) continue
    const key = m.id ?? d.uuid
    if (!seen.has(key)) {
      seen.set(key, { ms, model: m.model, u })
      at.call(ms, (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), u.output_tokens ?? 0, ownOf(m.content))
      lastCallId = key
    } else if (key === lastCallId) {
      seen.get(key)!.u = u
      at.touchLast(u.output_tokens ?? 0, ownOf(m.content))
    }
  }
  if (!seen.size) return null
  const rows = new Map<string, DayModel>()
  for (const { ms, model, u } of seen.values()) {
    addRow(rows, ms, model, {
      inp: u.input_tokens ?? 0,
      cw: u.cache_creation_input_tokens ?? 0,
      cr: u.cache_read_input_tokens ?? 0,
      out: u.output_tokens ?? 0
    })
  }
  const cl = classify(first ?? '')
  return {
    id, bot, prov: 'claude', ...cl, rows: [...rows.values()], noreply: !wrote && last.slice(-200).includes('NO_REPLY'),
    t0, t1, ws, pr: topVote(votes), sub: file.includes('/subagents/'), ...at.finish(dayOf)
  }
}

/** What a Codex tool call ran: the shell command word, or the tool's own name. */
function codexKey(name: string, input: string): [Cat, string] {
  if (name === 'exec' || name === 'shell' || name === 'exec_command') {
    const cmd = /\bcmd\s*:\s*(['"`])([\s\S]*?)(?<!\\)\1/.exec(input) ?? /"(?:cmd|command)"\s*:\s*\[?\s*"((?:[^"\\]|\\.)*)"/.exec(input)
    if (cmd) return ['Shell output', toolKey('Bash', { command: cmd[2] ?? cmd[1] })]
    const t = /tools\.(\w+)/.exec(input)
    if (t && t[1] !== 'exec_command') return ['Other tools', t[1]]
    return ['Shell output', 'script']
  }
  return [toolCat(name), name.slice(0, 40)]
}
function codexText(x: unknown): number {
  return typeof x === 'string' ? x.length : chars(x)
}

/** One Codex session file. Input tokens there include the cached part, so it is split out. */
async function readCodex(file: string): Promise<Session | null> {
  const rows = new Map<string, DayModel>()
  const votes = new Map<number, number>()
  const calls = new Map<string, [Cat, string]>()
  const at = new Attributor()
  let own = emptyOwn()
  let bot = ''
  let id = ''
  let model = '?'
  let first: string | null = null
  let last = ''
  let wrote = false
  let ws = ''
  let t0 = 0
  let t1 = 0
  let n = 0
  for await (const l of lines(file)) {
    n++
    if (n === 1) {
      try {
        const p = JSON.parse(l).payload
        // The bot folder, with either path separator: C:\Users\x\.orca\bots\<bot> on Windows.
        const m = /[\\/]\.orca[\\/]bots[\\/]([^\\/]+)/.exec(p?.cwd ?? '')
        if (!m) return null
        bot = m[1]
        id = p.id
      } catch {
        return null
      }
      continue
    }
    if (!ws) {
      const w = WS_RE.exec(l)
      if (w) ws = w[1]
    }
    const head = l.slice(0, 160)
    if (head.includes('"event_msg"')) {
      if (l.includes('"model"') && l.length < 50_000) {
        const m = /"model":"([^"]+)"/.exec(l)
        if (m) model = m[1]
      }
      if (!l.includes('"AgentMessage"')) continue
      try {
        const it = JSON.parse(l).payload?.item
        if (it?.type === 'AgentMessage') last = (it.content ?? []).map((c: any) => c?.text ?? '').join(' ')
      } catch {
        /* ignore */
      }
      continue
    }
    if (head.includes('"world_state"')) {
      at.add('Harness lists', 'Workspace state', l.length)
      continue
    }
    if (!head.includes('"response_item"') && !head.includes('"token_usage_record"') && !head.includes('"turn_context"')) continue
    let d: any
    try {
      d = JSON.parse(l)
    } catch {
      continue
    }
    const p = d.payload ?? {}
    if (d.type === 'turn_context') {
      if (typeof p.model === 'string') model = p.model
      continue
    }
    if (d.type === 'token_usage_record') {
      const u = p.usage ?? {}
      const ms = Date.parse(d.timestamp)
      if (!t0) t0 = ms
      t1 = ms
      const cached = u.cached_input_tokens ?? 0
      const t = { inp: (u.input_tokens ?? 0) - cached, cw: u.cache_write_input_tokens ?? 0, cr: cached, out: u.output_tokens ?? 0 }
      addRow(rows, ms, model, t)
      at.call(ms, t.inp + t.cw + t.cr, t.out, own)
      own = emptyOwn()
      continue
    }
    switch (p.type) {
      case 'custom_tool_call':
      case 'function_call': {
        const input = String(p.input ?? p.arguments ?? '')
        own['Tool calls'] += input.length
        calls.set(p.call_id, codexKey(String(p.name ?? ''), input))
        if (!wrote) wrote = writes(String(p.name ?? ''), input.length < 20_000 ? input : input.slice(0, 20_000))
        if (input.length < 20_000) countPrs(input, votes)
        break
      }
      case 'custom_tool_call_output':
      case 'function_call_output': {
        const [cat, key] = calls.get(p.call_id) ?? ['Other tools', '?']
        const o = p.output
        at.add(cat, key, typeof o === 'object' && o && !Array.isArray(o) ? codexText(o.content ?? o.output ?? JSON.stringify(o)) : codexText(o))
        break
      }
      case 'reasoning':
        own.Thinking += (Array.isArray(p.summary) ? chars(p.summary) : 0) || 300
        break
      case 'message': {
        const size = chars(p.content)
        if (p.role === 'assistant') own.Replies += size
        else if (p.role === 'user') {
          if (first === null) {
            const text = (p.content ?? []).map((c: any) => c?.text ?? '').join(' ')
            if (text.includes('Station:') || text.includes('Nhịp') || text.includes(LOOK_AROUND)) first = text
          }
          at.add('Prompts', 'Messages', size)
        } else at.add('Harness lists', 'Developer notes', size)
        break
      }
      case 'additional_tools':
        at.add('Harness lists', 'Tool list', JSON.stringify(p.tools ?? []).length)
        break
    }
  }
  if (!rows.size) return null
  const c = classify(first ?? '')
  return { id, bot, prov: 'codex', ...c, rows: [...rows.values()], noreply: !wrote && last.slice(-200).includes('NO_REPLY'), t0, t1, ws, pr: topVote(votes), sub: false, ...at.finish(dayOf) }
}

function walk(dir: string, out: string[], sinceMs: number): void {
  let ents: fs.Dirent[]
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out, sinceMs)
    else if (e.name.endsWith('.jsonl')) {
      try {
        if (fs.statSync(p).mtimeMs >= sinceMs) out.push(p)
      } catch {
        /* gone */
      }
    }
  }
}

function loadCache(): Cache {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as Cache
    if (c.v === CACHE_VERSION) return c
  } catch {
    /* first run */
  }
  return { v: CACHE_VERSION, files: {} }
}
function saveCache(c: Cache): void {
  fs.mkdirSync(STATE_DIR, { recursive: true })
  const tmp = CACHE_FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(c))
  fs.renameSync(tmp, CACHE_FILE)
}

export type ScanResult = { sessions: Session[]; scanned: number; reused: number; ms: number }

/** Scans transcripts changed in the last `days` days. A file is re-read only when its size or time changed. */
export async function scan(days: number, home: string = HOME, shouldStop?: () => boolean): Promise<ScanResult> {
  const started = Date.now()
  const since = started - days * 86_400_000
  const cache = home === HOME ? loadCache() : { v: CACHE_VERSION, files: {} }
  const claudeRoot = path.join(home, '.claude', 'projects')
  const files: { file: string; bot: string | null }[] = []
  let dirs: string[] = []
  try {
    dirs = fs.readdirSync(claudeRoot)
  } catch {
    /* no Claude transcripts */
  }
  for (const d of dirs) {
    const m = /--orca-bots-(.+)$/.exec(d)
    if (!m) continue
    const list: string[] = []
    walk(path.join(claudeRoot, d), list, since)
    for (const f of list) files.push({ file: f, bot: m[1] })
  }
  const codex: string[] = []
  walk(path.join(home, '.codex', 'sessions'), codex, since)
  for (const f of codex) files.push({ file: f, bot: null })

  const next: Cache = { v: CACHE_VERSION, files: {} }
  const sessions: Session[] = []
  let scanned = 0
  let reused = 0
  let dirty = 0
  for (const { file, bot } of files) {
    if (shouldStop?.()) break
    let st: fs.Stats
    try {
      st = fs.statSync(file)
    } catch {
      continue
    }
    const old = cache.files[file]
    let entry: FileEntry
    if (old && old.size === st.size && old.mtime === st.mtimeMs) {
      entry = old
      reused++
    } else {
      let s: Session | null = null
      try {
        s = bot === null ? await readCodex(file) : await readClaude(file, bot)
      } catch {
        s = null
      }
      entry = { size: st.size, mtime: st.mtimeMs, session: s }
      scanned++
      dirty++
    }
    next.files[file] = entry
    if (entry.session) sessions.push(entry.session)
    if (dirty >= 100 && home === HOME) {
      saveCache({ v: CACHE_VERSION, files: { ...cache.files, ...next.files } })
      dirty = 0
    }
  }
  if (home === HOME) saveCache(next)
  return { sessions, scanned, reused, ms: Date.now() - started }
}

/** Reads a project's run log (`<repo>/.git/factory/runs.jsonl`, the bot run log standard; older lines too). */
export function readRuns(projectPath: string): Run[] {
  try {
    return readLog(fs.readFileSync(path.join(projectPath, '.git', 'factory', 'runs.jsonl'), 'utf8')).runs
  } catch {
    return []
  }
}
