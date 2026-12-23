// Turns scanned sessions and factory run logs into the tables the panel draws. Pure functions.
import { CATS, type Step } from './attrib'
import { botName, dayOf, total, type Run, type Session, type Tok } from './collect'
import type { BudgetView } from './budget'
import { limitGroups, WAKE_MS, type LimitGroup } from './limits'
import { langOf, type Lang } from './locale'

export type Totals = {
  total: number
  fresh: number
  out: number
  sessions: number
  calls: number
  noreplySessions: number
  noreplyTokens: number
}
/** Tokens by category (attrib.ts CATS). */
export type Cats = Record<string, number>
export type Group = { key: string; total: number; fresh: number; out: number; sessions: number; calls: number; noreply: number; noreplyTokens: number; avg: number; cats: Cats }
export type TopSession = { id: string; bot: string; kind: string; project: string; model: string; total: number; calls: number; start: number; noreply: boolean; pr: number; startup: number; cats: Cats }
export type Flow = {
  project: string
  opened: number
  merged: number
  reviewPass: number
  reviewChanges: number
  prsReviewed: number
  prsSentBack: number
  qaChanges: number
  escalated: number
  carried: number
  reReview: number
  needsHuman: number
  stale: number
  dispatched: number
  leadMedianH: number | null
  tokensPerMerged: number | null
}
export type PrCost = { key: string; project: string; pr: number; total: number; sessions: number; sentBack: number; state: string; exact: boolean; cats: Cats }
export type KeyRow = { key: string; fresh: number; total: number }
export type CatRow = { cat: string; fresh: number; total: number; keys: KeyRow[] }
/** A way to spend fewer tokens, with what it costs now and a rough saving. */
export type Effort = 'quick' | 'medium' | 'bigger'
/** A saving idea. `who` is the bots and stations that pay most of `now`, largest first. */
export type Insight = {
  id: string; title: string; detail: string; now: number; save: number; cat: string; key?: string
  effort: Effort; steps?: string[]; bots?: [string, number][]; stations?: [string, number][]
}
export type Where = {
  total: number
  calls: number
  sessions: number
  /** Average context size of a run's first call. */
  startupAvg: number
  /** Share of all tokens that were a re-read of something already in the context. */
  rereadShare: number
  compactions: number
  /** Cold resumes: calls after a pause past the cache lifetime that wrote their earlier context to the cache again. */
  cold: Cold
  cats: CatRow[]
  files: KeyRow[]
  startupByBot: { key: string; avg: number; sessions: number }[]
  insights: Insight[]
  filter: Filter
}
/** `tokens`: earlier context written to the cache again; `gapMedianMs`: the middle pause before such a call. */
export type Cold = { calls: number; runs: number; tokens: number; gapMedianMs: number }
/** Tokens and calls over time, from each run's per-call series. `step` is the bucket size in ms. */
export type Series = { step: number; from: number; tokens: number[]; calls: number[]; lastCall: number; live: number }
export type Filter = { bot?: string; kind?: string; project?: string }
export type SessionDetail = {
  id: string
  bot: string
  kind: string
  project: string
  model: string
  prov: string
  total: number
  calls: number
  start: number
  end: number
  noreply: boolean
  pr: number
  startup: number
  compactions: number
  cats: Cats
  keys: { cat: string; key: string; fresh: number; total: number }[]
  steps: Step[]
  stepsCut: boolean
}
/** A dated note: typed by hand, or (src 'factory') read from a factory's changelog (spec/bot-changes). */
export type Marker = { day: string; label: string; src?: 'factory'; project?: string; ref?: string }
export type Summary = {
  generatedAt: number
  days: number
  from: string
  to: string
  totals: Totals
  prev: Totals
  byBot: Group[]
  byKind: Group[]
  /** Tokens per factory station in the span, keyed as the run's prompt names it ("Station: reviewer"), for summary.json. */
  byStation: Record<string, number>
  byModel: Group[]
  byDay: Group[]
  top: TopSession[]
  flows: Flow[]
  prs: PrCost[]
  where: Where
  series: Series
  /** Limits the bots hit in the span, newest first (src/limits.ts). */
  limits: LimitGroup[]
  /** This week against the owner's weekly budget, when one is set (src/budget.ts). */
  budget?: BudgetView | null
  cats: readonly string[]
  markers: Marker[]
  scan: { files: number; reused: number; ms: number; total?: number } | null // total: while scanning, files to read
  scanning: boolean
}

const KIND_LABEL: Record<string, string> = {
  'station:builder-opus': 'Build (Opus)',
  'station:builder-sonnet': 'Build (Sonnet)',
  'station:reviewer': 'Review',
  'station:qa': 'QA',
  'station:shipper': 'Ship',
  'station:improver': 'Improver',
  'station:medic': 'Medic',
  'station:jared': 'Marketing',
  'station:architect': 'Architect',
  'station:navigator': 'Navigator',
  'station:security': 'Security',
  'station:nhip': 'Nhịp alarm',
  chat: 'Chat / handoff',
  lookaround: 'Look around'
}
export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replace(/^station:/, '')
}

type Slice = { tok: Tok; model: string }
/** A session's tokens inside [fromDay, toDay], and the model that did most of them. */
function slice(s: Session, fromDay: string, toDay: string): Slice | null {
  const tok: Tok = { inp: 0, cw: 0, cr: 0, out: 0, calls: 0 }
  const perModel = new Map<string, number>()
  for (const r of s.rows) {
    if (r.day < fromDay || r.day > toDay) continue
    tok.inp += r.inp
    tok.cw += r.cw
    tok.cr += r.cr
    tok.out += r.out
    tok.calls += r.calls
    perModel.set(r.model, (perModel.get(r.model) ?? 0) + total(r))
  }
  if (!tok.calls) return null
  let model = ''
  let best = -1
  for (const [m, v] of perModel) if (v > best) ((model = m), (best = v))
  return { tok, model }
}

function emptyTotals(): Totals {
  return { total: 0, fresh: 0, out: 0, sessions: 0, calls: 0, noreplySessions: 0, noreplyTokens: 0 }
}
function totalsOf(sessions: Session[], fromDay: string, toDay: string): Totals {
  const t = emptyTotals()
  for (const s of sessions) {
    const sl = slice(s, fromDay, toDay)
    if (!sl) continue
    const all = total(sl.tok)
    t.total += all
    t.fresh += sl.tok.inp + sl.tok.cw + sl.tok.out
    t.out += sl.tok.out
    t.calls += sl.tok.calls
    t.sessions += 1
    if (s.noreply) {
      t.noreplySessions += 1
      t.noreplyTokens += all
    }
  }
  return t
}

function group(map: Map<string, Group>, key: string, tok: Tok, noreply: boolean, countSession: boolean, cats?: Cats): void {
  let g = map.get(key)
  if (!g) map.set(key, (g = { key, total: 0, fresh: 0, out: 0, sessions: 0, calls: 0, noreply: 0, noreplyTokens: 0, avg: 0, cats: {} }))
  if (cats) addCats(g.cats, cats)
  const all = total(tok)
  g.total += all
  g.fresh += tok.inp + tok.cw + tok.out
  g.out += tok.out
  g.calls += tok.calls
  if (countSession) {
    g.sessions += 1
    if (noreply) g.noreply += 1
  }
  if (noreply) g.noreplyTokens += all
}
function finish(map: Map<string, Group>, byKey = false): Group[] {
  const list = [...map.values()]
  for (const g of list) g.avg = g.sessions ? Math.round(g.total / g.sessions) : 0
  return byKey ? list.sort((a, b) => (a.key < b.key ? -1 : 1)) : list.sort((a, b) => b.total - a.total)
}

function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function flowOf(project: string, runs: Run[], fromMs: number, toMs: number, tokensByPr: Map<number, number>): Flow {
  const f: Flow = {
    project, opened: 0, merged: 0, reviewPass: 0, reviewChanges: 0, prsReviewed: 0, prsSentBack: 0, qaChanges: 0,
    escalated: 0, carried: 0, reReview: 0, needsHuman: 0, stale: 0, dispatched: 0, leadMedianH: null, tokensPerMerged: null
  }
  const first = new Map<string, number>()
  const reviewed = new Set<string>()
  const sentBack = new Set<string>()
  const passes = new Map<string, number>()
  const leads: number[] = []
  let mergedTokens = 0
  let mergedWithTokens = 0
  for (const r of runs) {
    const ms = Date.parse(r.time)
    if (r.ref.startsWith('pr#') && !first.has(r.ref)) first.set(r.ref, ms)
    if (ms < fromMs || ms > toMs) continue
    const res = r.result
    const o = r.outcome
    if (o === 'opened') f.opened++
    else if (r.role === 'ship' && o === 'merged') {
      f.merged++
      const start = first.get(r.ref)
      if (start) leads.push((ms - start) / 3_600_000)
      const t = tokensByPr.get(Number(r.ref.slice(3)))
      if (t) ((mergedTokens += t), mergedWithTokens++)
    } else if (r.role === 'review' && o === 'pass') {
      f.reviewPass++
      reviewed.add(r.ref)
      passes.set(r.ref, (passes.get(r.ref) ?? 0) + 1)
    } else if (r.role === 'review' && o === 'changes') {
      f.reviewChanges++
      reviewed.add(r.ref)
      sentBack.add(r.ref)
    } else if (r.role === 'qa' && o === 'changes') f.qaChanges++
    else if (o === 'handed-off' && r.role === 'build') f.escalated++
    else if (res === 'carried') f.carried++ // Orca Bot Factory's own word: a clean merge of main kept the verdicts
    else if (o === 'stale') f.stale++
    else if (r.role === 'schedule' && o === 'dispatched') f.dispatched++
    if (o === 'needs-human') f.needsHuman++
  }
  f.prsReviewed = reviewed.size
  f.prsSentBack = sentBack.size
  for (const n of passes.values()) if (n >= 2) f.reReview++
  f.leadMedianH = median(leads)
  f.tokensPerMerged = mergedWithTokens ? Math.round(mergedTokens / mergedWithTokens) : null
  return f
}


export function addCats(into: Cats, from: Cats, k = 1): void {
  for (const c in from) into[c] = (into[c] ?? 0) + from[c] * k
}
/** A session's tokens by category inside [fromDay, toDay]; `keys` also collects `cat|key` totals. */
function catsOf(s: Session, fromDay: string, toDay: string, keys?: Map<string, [number, number]>): Cats {
  const out: Cats = {}
  for (const day in s.bd) {
    if (day < fromDay || day > toDay) continue
    const d = s.bd[day]
    for (const k in d) {
      const v = d[k]
      const cat = k.slice(0, k.indexOf('|'))
      out[cat] = (out[cat] ?? 0) + v[1]
      if (keys) {
        const e = keys.get(k)
        if (e) ((e[0] += v[0]), (e[1] += v[1]))
        else keys.set(k, [v[0], v[1]])
      }
    }
  }
  return out
}
function catsDay(s: Session, day: string): Cats {
  return catsOf(s, day, day)
}
function wholeCats(s: Session): Cats {
  return catsOf(s, '0000', '9999')
}

export function matches(s: Session, f: Filter): boolean {
  if (f.bot && botName(s.bot) !== f.bot) return false
  if (f.kind && kindLabel(s.kind) !== f.kind) return false
  if (f.project && s.project !== f.project) return false
  return true
}

const p0 = (x: number) => (x >= 0.1 ? Math.round(x * 100) + '%' : (x * 100).toFixed(1) + '%')
const LISTS = new Set(['Tool list', 'MCP instructions', 'Skill list'])
const DUMPS = /^(sed|cat|head|tail|nl|less|bat|awk)$/
const dur = (ms: number) => (ms >= 5_400_000 ? (ms / 3_600_000).toFixed(1) + ' h' : Math.round(ms / 60_000) + ' min')
const M = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n)))

function where(sessions: Session[], fromDay: string, toDay: string, filter: Filter, lang: Lang = 'en'): Where {
  const keys = new Map<string, [number, number]>()
  const bots = new Map<string, { sum: number; n: number }>()
  let calls = 0
  let n = 0
  let compactions = 0
  let startupSum = 0
  let noreplyTokens = 0
  let lookTokens = 0
  let lookRuns = 0
  let longTail = 0
  let longRuns = 0
  let coldCalls = 0
  let coldRuns = 0
  let coldTokens = 0
  let coldSave = 0
  const coldGaps: number[] = []
  const who = new Map<string, Map<string, number>>()
  for (const s of sessions) {
    if (!matches(s, filter)) continue
    const mine = new Map<string, [number, number]>()
    catsOf(s, fromDay, toDay, mine)
    const got = sumOf(mine)
    if (!got) continue
    for (const [k, v] of mine) {
      const e = keys.get(k)
      if (e) ((e[0] += v[0]), (e[1] += v[1]))
      else keys.set(k, [v[0], v[1]])
    }
    const bot = botName(s.bot)
    const st = kindLabel(s.kind)
    const credit = (id: string, v: number) => {
      if (v <= 0) return
      let m = who.get(id)
      if (!m) who.set(id, (m = new Map()))
      m.set('b|' + bot, (m.get('b|' + bot) ?? 0) + v)
      m.set('s|' + st, (m.get('s|' + st) ?? 0) + v)
    }
    const pick = (pred: (cat: string, key: string) => boolean) => {
      let t = 0
      for (const [k, v] of mine) {
        const at = k.indexOf('|')
        if (pred(k.slice(0, at), k.slice(at + 1))) t += v[1]
      }
      return t
    }
    credit('startup', pick((c) => c === 'Startup context'))
    credit('lists', pick((c, k) => c === 'Harness lists' && LISTS.has(k)))
    credit('dumps', pick((c, k) => c === 'Shell output' && DUMPS.test(k)))
    credit('gh', pick((c, k) => c === 'Shell output' && k.startsWith('gh')))
    credit('thinking', pick((c, k) => (c === 'Own earlier output' || c === 'Output') && k === 'Thinking'))
    credit('compact', pick((c) => c === 'Compacted summary'))
    for (const [k, v] of mine) if (k.startsWith('File reads|')) credit('file:' + k.slice(11), v[1])
    // Empty runs: a station or chat that found no work can get a precheck; Orca's Look around sweep is a bot setting instead.
    if (s.noreply && s.kind === 'lookaround') credit('lookaround', got)
    else if (s.noreply) credit('noreply', got)
    n++
    calls += s.rows.reduce((a, r) => a + (r.day >= fromDay && r.day <= toDay ? r.calls : 0), 0)
    compactions += s.compactions
    startupSum += s.startup
    const b = bots.get(botName(s.bot)) ?? { sum: 0, n: 0 }
    b.sum += s.startup
    b.n++
    bots.set(botName(s.bot), b)
    if (s.noreply && s.kind === 'lookaround') ((lookTokens += got), lookRuns++)
    else if (s.noreply) noreplyTokens += got
    // Long runs: what calls past the 60th paid above the run's start-up context.
    if (s.steps.length > 60) {
      longRuns++
      let tail = 0
      for (let i = 60; i < s.steps.length; i++) tail += Math.max(0, s.steps[i].ctx - s.startup)
      longTail += tail
      let m = who.get('long')
      if (!m) who.set('long', (m = new Map()))
      m.set('b|' + bot, (m.get('b|' + bot) ?? 0) + tail)
      m.set('s|' + st, (m.get('s|' + st) ?? 0) + tail)
    }
    // Cold resumes inside the window. A fresh run with a short note would have started near the start-up context.
    let colds = 0
    for (let i = 1; i < s.steps.length; i++) {
      const c = s.steps[i]
      if (!c.cold) continue
      const day = dayOf(c.t)
      if (day < fromDay || day > toDay) continue
      colds++
      coldTokens += c.cold
      coldSave += Math.max(0, c.cold - s.startup)
      coldGaps.push(c.t - s.steps[i - 1].t)
      credit('cold', c.cold)
    }
    if (colds) ((coldCalls += colds), coldRuns++)
  }
  const byCat = new Map<string, CatRow>()
  const files: KeyRow[] = []
  let total = 0
  let fresh = 0
  for (const [k, [f, t]] of keys) {
    const at = k.indexOf('|')
    const cat = k.slice(0, at)
    const key = k.slice(at + 1)
    let row = byCat.get(cat)
    if (!row) byCat.set(cat, (row = { cat, fresh: 0, total: 0, keys: [] }))
    row.fresh += f
    row.total += t
    row.keys.push({ key, fresh: f, total: t })
    if (cat === 'File reads') files.push({ key, fresh: f, total: t })
    total += t
    fresh += f
  }
  const cats = [...byCat.values()].sort((a, b) => b.total - a.total)
  for (const c of cats) c.keys = c.keys.sort((a, b) => b.total - a.total).slice(0, 15)
  const get = (cat: string, key?: string) => {
    const r = byCat.get(cat)
    if (!r) return 0
    return key === undefined ? r.total : r.keys.find((k) => k.key === key)?.total ?? (keys.get(cat + '|' + key)?.[1] ?? 0)
  }
  const shellSum = (pred: (k: string) => boolean) => {
    let t = 0
    for (const [k, v] of keys) if (k.startsWith('Shell output|') && pred(k.slice(13))) t += v[1]
    return t
  }
  const startupByBot = [...bots].map(([key, v]) => ({ key, avg: Math.round(v.sum / v.n), sessions: v.n })).sort((a, b) => b.avg - a.avg)
  const startupAvg = n ? Math.round(startupSum / n) : 0
  const zh = lang === 'zh'
  const ins: Insight[] = []
  const top = (id: string, p: 'b' | 's'): [string, number][] =>
    [...(who.get(id) ?? new Map()).entries()].filter(([k]) => k[0] === p).map(([k, v]): [string, number] => [k.slice(2), Math.round(v)]).sort((x, y) => y[1] - x[1]).slice(0, 4)
  const add = (i: Insight, whoId = i.id) => {
    if (i.save > total * 0.003) ins.push({ ...i, now: Math.round(i.now), save: Math.round(i.save), bots: top(whoId, 'b'), stations: top(whoId, 's') })
  }
  const names = (id: string, p: 'b' | 's', k = 2) => top(id, p).slice(0, k).map((x) => x[0]).join(zh ? '、' : ' and ')
  const startup = get('Startup context')
  if (startup) {
    add({
      id: 'startup', cat: 'Startup context', now: startup, save: startup * 0.2, effort: 'medium',
      title: zh ? '精简启动上下文' : 'Trim the start-up context',
      detail: zh
        ? `每次调用都会重复读取一次该运行开头的 ${M(startupAvg)} 个 Token（系统提示、工具列表、规则、任务）。这占全部 Token 的 ${p0(startup / total)}。削减其中五分之一大约能省下这么多。`
        : `Every call re-reads the first ${M(startupAvg)} tokens of its run (system prompt, tool list, rules, the task). It is ${p0(startup / total)} of all tokens. Cutting a fifth of it saves about this much.`,
      steps: zh
        ? [
          '关闭 Bot 在运行中从不使用的 MCP 服务器和技能。',
          '精简规则文件（AGENTS.md、CLAUDE.md、soul）：长段落改用链接，不要整段内联。',
          '任务提示只保留本次运行需要的内容；历史信息放在 Bot 可按需读取的文件里。'
        ]
        : [
          'Turn off MCP servers and skills a bot never uses in its runs.',
          'Shorten rules files (AGENTS.md, CLAUDE.md, the soul): link to long sections instead of including them.',
          'Keep the task prompt to what this run needs; leave history in files the bot can read on demand.'
        ]
    })
  }
  // A bot whose start-up context is far above the others pays for it on every call.
  const sorted = startupByBot.map((b) => b.avg).sort((x, y) => x - y)
  const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
  for (const b of startupByBot.slice(0, 3)) {
    if (!med || b.avg < med * 1.4 || b.sessions < 3) continue
    const paid = (who.get('startup')?.get('b|' + b.key) ?? 0)
    add({
      id: 'startup-' + b.key, cat: 'Startup context', now: paid, save: paid * (1 - med / b.avg), effort: 'quick',
      title: zh ? `把 ${b.key} 的启动开销降到其他 Bot 的水平` : `Bring ${b.key}'s start-up down to the others'`,
      detail: zh
        ? `${b.key} 每次运行开头要加载 ${M(b.avg)} 个 Token；中位数 Bot 只有 ${M(med)}。它的 ${b.sessions} 次运行中每次调用都要多付这个差额。`
        : `${b.key} starts each run at ${M(b.avg)} tokens; the middle bot starts at ${M(med)}. Every call of its ${b.sessions} runs pays the difference.`,
      steps: zh
        ? [`对比 ${b.key} 与其他精简 Bot 的工具列表、MCP 服务器和 soul，移除用不到的部分。`, '把 soul 里大段参考文本移到需要时才读取的文件中。']
        : [`Compare ${b.key}'s tool list, MCP servers and soul with a lean bot's and remove what it does not use.`, 'Move long reference text out of the soul into a file it reads only when needed.']
    }, 'startup')
    const last = ins[ins.length - 1]
    if (last?.id === 'startup-' + b.key) ((last.bots = [[b.key, Math.round(paid)]]), (last.stations = []))
  }
  const lists = get('Harness lists', 'Tool list') + get('Harness lists', 'MCP instructions') + get('Harness lists', 'Skill list')
  if (lists) add({ id: 'lists', cat: 'Harness lists', key: 'Tool list', now: lists, save: lists * 0.5, effort: 'quick',
    title: zh ? '运行中少加载工具' : 'Load fewer tools mid-run',
    detail: zh
      ? '运行中途声明的工具、MCP 和技能列表会一直留在上下文中，并被之后每次调用重复读取。'
      : 'Tool, MCP and skill lists announced during a run stay in its context and are re-read by every later call.',
    steps: zh
      ? ['禁用 Bot 从不调用的 MCP 服务器和插件（查看「Token 去向」中的「工具列表」和「MCP 说明」行）。', '优先使用延迟工具加载，只列出运行实际请求的工具。']
      : ['Disable MCP servers and plugins the bots do not call (check the Tool list and MCP instructions rows in Where tokens go).', 'Prefer deferred tool loading so only the tools a run asks for are listed.'] })
  const dumps = shellSum((k) => DUMPS.test(k))
  if (dumps) add({ id: 'dumps', cat: 'Shell output', key: 'sed', now: dumps, save: dumps * 0.5, effort: 'quick',
    title: zh ? '少打印文件内容' : 'Print less of each file',
    detail: zh
      ? `sed/cat/head/tail 的输出占全部 Token 的 ${p0(dumps / total)}：之后每次调用都会重复读取它${names('dumps', 's') ? '。大部分来自 ' + names('dumps', 's') : ''}。`
      : `sed/cat/head/tail output is ${p0(dumps / total)} of all tokens: every later call re-reads it${names('dumps', 's') ? '. Most of it comes from ' + names('dumps', 's') : ''}.`,
    steps: zh
      ? ['先用 grep -n 找到行号，再只打印附近的窄范围。', '在 playbook 或 soul 中加一条：不要整文件 cat，只读需要的章节。', '日志只打印末尾或匹配的行，不要打印整个文件。']
      : ['Find the line first (grep -n), then print a narrow range around it.', 'Add a line to the playbook or soul: never cat whole files; read only the section needed.', 'For logs, print the tail or the matching lines, not the whole file.'] })
  const gh = shellSum((k) => k.startsWith('gh'))
  if (gh) add({ id: 'gh', cat: 'Shell output', key: 'gh pr', now: gh, save: gh * 0.4, effort: 'quick',
    title: zh ? '少向 GitHub 要数据' : 'Ask GitHub for less',
    detail: zh
      ? `gh 输出（PR diff、issue 正文、评论串）占全部 Token 的 ${p0(gh / total)}${names('gh', 's') ? '，主要来自 ' + names('gh', 's') : ''}。`
      : `gh output (PR diffs, issue bodies, comment threads) is ${p0(gh / total)} of all tokens${names('gh', 's') ? ', mostly in ' + names('gh', 's') : ''}.`,
    steps: zh
      ? ['使用 --json 搭配 --jq，只取工位需要的字段。', '只 diff 有变化且相关的文件（先 gh pr diff --name-only）。', '把常用读取封装成脚本，输出简短摘要。']
      : ['Use --json with --jq to fetch only the fields a station needs.', 'Diff only the changed files that matter (gh pr diff --name-only first).', 'Wrap the common reads in a script that prints a short summary.'] })
  const topFile = files.sort((a, b) => b.total - a.total)[0]
  if (topFile && topFile.total > total * 0.005) add({ id: 'file', cat: 'File reads', key: topFile.key, now: topFile.total, save: topFile.total * 0.5, effort: 'medium',
    title: zh ? `拆分 ${topFile.key}` : `Split ${topFile.key}`,
    detail: zh
      ? `${topFile.key} 是被重复读取最多的文件：读取 ${M(topFile.fresh)}，累计付费 ${M(topFile.total)}${names('file:' + topFile.key, 's') ? '，主要来自 ' + names('file:' + topFile.key, 's') : ''}。`
      : `${topFile.key} is the most re-read file: ${M(topFile.fresh)} read, ${M(topFile.total)} paid${names('file:' + topFile.key, 's') ? ', mostly by ' + names('file:' + topFile.key, 's') : ''}.`,
    steps: zh
      ? [`把 ${topFile.key} 按工位拆成多个文件，或在开头加一个简短索引。`, '告诉每个工位该读哪一节，而不是读完整个文件。']
      : [`Split ${topFile.key} into one file per station, or add a short index at the top.`, 'Tell each station which section to read instead of the whole file.'] }, 'file:' + topFile.key)
  const thinking = get('Own earlier output', 'Thinking') + get('Output', 'Thinking')
  if (thinking) add({ id: 'thinking', cat: 'Own earlier output', key: 'Thinking', now: thinking, save: thinking * 0.3, effort: 'quick',
    title: zh ? '降低思考强度' : 'Lower the thinking effort',
    detail: zh
      ? `思考内容只写一次，但会被之后每次调用重复读取${names('thinking', 's') ? '；' + names('thinking', 's') + ' 思考最多' : ''}。`
      : `Thinking is written once and re-read by later calls${names('thinking', 's') ? '; ' + names('thinking', 's') + ' think the most' : ''}.`,
    steps: zh
      ? ['为常规工位（scheduler、shipper、QA 重跑）设置更低的思考强度。', '审查、架构和困难构建保留高强度。']
      : ['Set a lower effort for routine stations (scheduler, shipper, QA reruns).', 'Keep high effort for review, architecture and hard builds.'] })
  if (longTail) add({ id: 'long', cat: '', now: longTail, save: longTail * 0.5, effort: 'bigger',
    title: zh ? '保持运行简短' : 'Keep runs short',
    detail: zh
      ? `${longRuns} 次运行超过 60 次调用；后面的调用带着 ${M(longTail)} 的累积上下文${names('long', 's') ? '，主要来自 ' + names('long', 's') : ''}。`
      : `${longRuns} runs went past 60 calls; those later calls carried ${M(longTail)} of piled-up context${names('long', 's') ? ', mostly in ' + names('long', 's') : ''}.`,
    steps: zh
      ? ['一次运行只做一件事：做完就结束，下一件事开新运行。', '长对话用简短交接摘要交给新运行，不要继续延长。', '为每个工位设置调用预算，到上限就停止。']
      : ['One piece of work per run: end the run and start a fresh one for the next piece.', 'Hand long chats off to a new run with a short summary instead of continuing.', 'Set a call budget per station and stop at it.'] })
  const compact = get('Compacted summary')
  if (compact > total * 0.02) add({ id: 'compact', cat: 'Compacted summary', now: compact, save: compact * 0.5, effort: 'bigger',
    title: zh ? '避免上下文压缩' : 'Avoid compactions',
    detail: zh
      ? `发生了 ${compactions} 次压缩；每次生成的摘要都会被之后所有调用重复读取（占全部 Token 的 ${p0(compact / total)}）。`
      : `${compactions} compactions; each summary is then re-read by every later call (${p0(compact / total)} of all tokens).`,
    steps: zh
      ? ['发生压缩说明这次运行做的事太多：把工作拆到多次运行。', '用简短交接说明开启新运行，不要越过上限继续。']
      : ['A run that compacts is doing too much: split the work into separate runs.', 'Start a fresh run with a short hand-off note instead of continuing past the limit.'] })
  if (noreplyTokens) add({ id: 'noreply', cat: 'Startup context', now: noreplyTokens, save: noreplyTokens * 0.9, effort: 'quick',
    title: zh ? '启动模型前先检查有没有活' : 'Check for work before starting a model',
    detail: zh
      ? `以 NO_REPLY 结束且没有任何改动（没有编辑、提交、评论或阶段变更）的运行没有找到工作，却仍然加载了全部启动上下文${names('noreply', 's') ? '。大部分来自 ' + names('noreply', 's') : ''}。`
      : `Runs that ended with NO_REPLY and changed nothing (no edits, commits, comments or stage changes) found no work but still loaded their whole start-up context${names('noreply', 's') ? '. Most are ' + names('noreply', 's') : ''}.`,
    steps: zh
      ? ['为这些工位加脚本预检：没事可做时在模型启动前就退出。', '降低运行频率，或只在队列变化时运行。']
      : ['Add a script precheck to those stations that exits before the model starts when there is nothing to do.', 'Run them less often, or only when their queue changes.'] })
  if (lookTokens) add({ id: 'lookaround', cat: 'Startup context', now: lookTokens, save: lookTokens * 0.9, effort: 'quick',
    title: zh ? '调低 Look around 频率' : 'Turn down Look around',
    detail: zh
      ? `${lookRuns} 次 Look around 运行（Orca 的 Suggestions 扫描）没找到任何建议，却仍加载了全部启动上下文${names('lookaround', 'b') ? '。大部分来自 ' + names('lookaround', 'b') : ''}。这里预检帮不上忙：它是 Bot 设置。`
      : `${lookRuns} Look around runs (Orca's Suggestions sweep) found nothing to suggest but still loaded their whole start-up context${names('lookaround', 'b') ? '. Most are ' + names('lookaround', 'b') : ''}. A precheck cannot help here: it is a bot setting.`,
    steps: zh
      ? ['在每个 Bot 的设置中关闭 Look around，或降低运行频率。', '只为那些你会采纳其建议的 Bot 保留。']
      : ['In each bot\'s settings, turn Look around off, or run it less often.', 'Keep it on only for the bots whose suggestions you act on.'] })
  if (coldSave) add({ id: 'cold', cat: '', now: coldTokens, save: coldSave, effort: 'medium',
    title: zh ? '长时间暂停后开启新运行' : 'Start a fresh run after a long pause',
    detail: zh
      ? `${coldRuns} 次运行中的 ${coldCalls} 次调用在超过提示缓存寿命的暂停后返回（中位暂停 ${dur(median(coldGaps) ?? 0)}），并把 ${M(coldTokens)} 原本已在上下文中的内容重新写入缓存${names('cold', 's') ? '，主要来自 ' + names('cold', 's') : ''}。在 Claude 上，缓存写入的费用是缓存读取的 12 倍以上。`
      : `${coldCalls} calls in ${coldRuns} runs came back after a pause longer than the prompt cache lives (the middle one ${dur(median(coldGaps) ?? 0)}) and wrote ${M(coldTokens)} of context they already had to the cache again${names('cold', 's') ? ', mostly in ' + names('cold', 's') : ''}. On Claude a cache write is billed at 12 or more times a cache read.`,
    steps: zh
      ? ['如果一次运行需要等待超过 5 分钟（长缓存为 1 小时），用简短交接说明结束它，让新运行接手。', '不要让运行跨过长时间构建、模型限额或等待 QA：交接出去，让下一次运行从说明开始。', '如果工位必须等待，让每次等待短于缓存寿命，或使用 1 小时缓存。']
      : ['When a run would wait longer than 5 minutes (an hour on the long cache), end it with a short hand-off note and let a fresh run pick up the work.', 'Do not keep a run open through a long build, a model limit or a wait on QA: hand off, and let the next run start from the note.', 'If a station has to wait, keep each wait under the cache lifetime, or use the 1-hour cache for it.'] })
  return {
    total, calls, sessions: n, startupAvg, rereadShare: total ? 1 - fresh / total : 0, compactions,
    cold: { calls: coldCalls, runs: coldRuns, tokens: coldTokens, gapMedianMs: Math.round(median(coldGaps) ?? 0) },
    cats, files: files.slice(0, 15), startupByBot, insights: ins.sort((a, b) => b.save - a.save), filter
  }
}
/** A saving idea when runs stopped at a limit and woke up at its reset. */
function limitIdea(groups: LimitGroup[], total: number, lang: Lang = 'en'): Insight | null {
  let after = 0
  let woke = 0
  let resumed = 0
  let runs = 0
  const bots = new Map<string, number>()
  const stations = new Map<string, number>()
  for (const g of groups) {
    after += g.after
    woke += g.wokeTokens
    resumed += g.resumed
    runs += g.runs
    for (const [k, v] of g.bots) bots.set(k, (bots.get(k) ?? 0) + v)
    for (const [k, v] of g.stations) stations.set(k, (stations.get(k) ?? 0) + v)
  }
  const save = after * 0.9
  if (!after || save <= total * 0.003) return null
  const zh = lang === 'zh'
  const top = (m: Map<string, number>) => [...m].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]): [string, number] => [k, Math.round(v)])
  return {
    id: 'limit', cat: '', now: Math.round(after + woke), save: Math.round(save), effort: 'medium',
    title: zh ? '不要在限额重置时恢复运行' : 'Do not resume runs at a limit reset',
    detail: zh
      ? `${runs} 次运行因达到限额而停止（共 ${groups.length} 次命中）；其中 ${resumed} 次在重置后继续，花掉了 ${M(after)}，大部分用于重复读取已经过期的内容。在重置后 ${WAKE_MS / 60_000} 分钟内新启动的运行又花掉了 ${M(woke)}。`
      : `${runs} runs stopped at a limit (${groups.length} hits); ${resumed} of them went on after the reset and spent ${M(after)}, mostly re-reading work that had gone stale. New runs that started in the ${WAKE_MS / 60_000} minutes after a reset spent ${M(woke)} more.`,
    steps: zh
      ? [
        '在工位启动模型前检查账号限额，限额耗尽期间跳过该时段（Bot Factory：claude-limited.sh、skip-limited）。',
        '让因限额停止的运行直接结束；重置后启动新运行读取当前状态，而不是恢复旧运行。',
        '重置后错开各工位的启动时间，不要在同一分钟全部启动。'
      ]
      : [
        'Check the account limit before a station starts a model, and skip the slot while it is out (Bot Factory: claude-limited.sh, skip-limited).',
        'Let a run that stopped at a limit end; after the reset, start a fresh run that reads the current state instead of resuming the old one.',
        'Stagger stations after a reset instead of starting them all in the same minutes.'
      ],
    bots: top(bots), stations: top(stations)
  }
}
function sumOf(m: Map<string, [number, number]>): number {
  let t = 0
  for (const v of m.values()) t += v[1]
  return t
}

/** One run in full, for the replay. */
export function sessionDetail(s: Session): SessionDetail {
  const keys = new Map<string, [number, number]>()
  const cats = catsOf(s, '0000', '9999', keys)
  let model = ''
  let best = -1
  const per = new Map<string, number>()
  for (const r of s.rows) per.set(r.model, (per.get(r.model) ?? 0) + total(r))
  for (const [m, v] of per) if (v > best) ((model = m), (best = v))
  const calls = s.rows.reduce((a, r) => a + r.calls, 0)
  return {
    id: s.id, bot: botName(s.bot), kind: kindLabel(s.kind), project: s.project, model, prov: s.prov,
    total: s.rows.reduce((a, r) => a + total(r), 0), calls, start: s.t0, end: s.t1, noreply: s.noreply, pr: s.pr,
    startup: s.startup, compactions: s.compactions, cats,
    keys: [...keys].map(([k, [f, t]]) => ({ cat: k.slice(0, k.indexOf('|')), key: k.slice(k.indexOf('|') + 1), fresh: f, total: t })).sort((a, b) => b.total - a.total).slice(0, 30),
    steps: s.steps, stepsCut: s.steps.length < calls
  }
}

function series(sessions: Session[], days: number, now: number, filter: Filter): Series {
  const step = days <= 1 ? 3_600_000 : days <= 7 ? 6 * 3_600_000 : 12 * 3_600_000
  const n = Math.round((days * 86_400_000) / step)
  const end = Math.ceil(now / step) * step
  const from = end - n * step
  const tokens = new Array(n).fill(0)
  const calls = new Array(n).fill(0)
  let lastCall = 0
  let live = 0
  for (const s of sessions) {
    if (s.t1 < from || !matches(s, filter)) continue
    if (now - s.t1 < 3 * 60_000 && !s.sub) live++
    for (const st of s.steps) {
      if (st.t < from) continue
      const i = Math.min(n - 1, Math.floor((st.t - from) / step))
      tokens[i] += st.ctx + st.out
      calls[i]++
      if (st.t > lastCall) lastCall = st.t
    }
  }
  return { step, from, tokens, calls, lastCall, live }
}

export type BuildInput = {
  sessions: Session[]
  runs: Record<string, Run[]> // by project name
  days: number
  now: number
  markers: Marker[]
  scan: Summary['scan']
  scanning: boolean
  filter?: Filter
  /** Display language of the text the panel shows (default English). */
  locale?: string
}

export function build(input: BuildInput): Summary {
  const { sessions, days, now } = input
  const toDay = dayOf(now)
  const fromDay = dayOf(now - (days - 1) * 86_400_000)
  const prevTo = dayOf(now - days * 86_400_000)
  const prevFrom = dayOf(now - (2 * days - 1) * 86_400_000)

  const byBot = new Map<string, Group>()
  const byKind = new Map<string, Group>()
  const byModel = new Map<string, Group>()
  const byDay = new Map<string, Group>()
  const byStation: Record<string, number> = {}
  const top: TopSession[] = []
  // ws → PR, from run logs that record the worktree of the run (exact); else the session's own guess.
  const wsPr = new Map<string, number>()
  for (const runs of Object.values(input.runs)) {
    for (const r of runs) if (r.ws && r.ref.startsWith('pr#')) wsPr.set(r.ws, Number(r.ref.slice(3)))
  }
  const prCost = new Map<string, PrCost>()
  const tokensByProjectPr = new Map<string, Map<number, number>>()

  for (const s of sessions) {
    const sl = slice(s, fromDay, toDay)
    if (sl) {
      const all = total(sl.tok)
      const cats = catsOf(s, fromDay, toDay)
      group(byBot, botName(s.bot), sl.tok, s.noreply, true, cats)
      group(byKind, kindLabel(s.kind), sl.tok, s.noreply, true, cats)
      if (s.kind.startsWith('station:')) {
        const st = s.kind.slice('station:'.length)
        byStation[st] = (byStation[st] ?? 0) + all
      }
      const seenDay = new Set<string>()
      for (const r of s.rows) {
        if (r.day < fromDay || r.day > toDay) continue
        group(byModel, r.model, r, s.noreply, false)
        group(byDay, r.day, r, s.noreply, !seenDay.has(r.day), seenDay.has(r.day) ? undefined : catsDay(s, r.day))
        seenDay.add(r.day)
      }
      const m = byModel.get(sl.model)
      if (m) m.sessions += 1
      top.push({ id: s.id, bot: botName(s.bot), kind: kindLabel(s.kind), project: s.project, model: sl.model, total: all, calls: sl.tok.calls, start: s.t0, noreply: s.noreply, pr: s.pr, startup: s.startup, cats })
    }
    // PR cost uses the whole session (a run belongs to one PR), not only the part inside the window.
    if (s.project && s.kind.startsWith('station:')) {
      const exact = wsPr.get(s.ws)
      const pr = exact ?? s.pr
      if (pr) {
        const whole = s.rows.reduce((a, r) => a + total(r), 0)
        const key = s.project + '#' + pr
        let c = prCost.get(key)
        if (!c) prCost.set(key, (c = { key, project: s.project, pr, total: 0, sessions: 0, sentBack: 0, state: '', exact: true, cats: {} }))
        c.total += whole
        addCats(c.cats, wholeCats(s))
        c.sessions += 1
        if (exact === undefined) c.exact = false
        let per = tokensByProjectPr.get(s.project)
        if (!per) tokensByProjectPr.set(s.project, (per = new Map()))
        per.set(pr, (per.get(pr) ?? 0) + whole)
      }
    }
  }

  const fromMs = now - days * 86_400_000
  const flows: Flow[] = []
  for (const [project, runs] of Object.entries(input.runs)) {
    if (!runs.length) continue
    flows.push(flowOf(project, runs, fromMs, now, tokensByProjectPr.get(project) ?? new Map()))
    for (const r of runs) {
      if (!r.ref.startsWith('pr#')) continue
      const c = prCost.get(project + '#' + r.ref.slice(3))
      if (!c) continue
      if (r.station === 'review' && r.result === 'changes') c.sentBack++
      if (r.station === 'shipper' && r.result === 'merged') c.state = 'merged'
    }
  }
  const active = new Set<string>()
  for (const [project, runs] of Object.entries(input.runs)) {
    for (const r of runs) if (Date.parse(r.time) >= fromMs && r.ref.startsWith('pr#')) active.add(project + '#' + r.ref.slice(3))
  }

  const filter = input.filter ?? {}
  const lang = langOf(input.locale)
  const w = where(sessions, fromDay, toDay, filter, lang)
  const limits = limitGroups(sessions.filter((s) => matches(s, filter) && !s.sub), fromMs, (s) => [botName(s.bot), kindLabel(s.kind)])
  const limit = limitIdea(limits, w.total, lang)
  if (limit) w.insights = [...w.insights, limit].sort((a, b) => b.save - a.save)

  return {
    generatedAt: now,
    days,
    from: fromDay,
    to: toDay,
    totals: totalsOf(sessions, fromDay, toDay),
    prev: totalsOf(sessions, prevFrom, prevTo),
    byBot: finish(byBot),
    byKind: finish(byKind),
    byStation,
    byModel: finish(byModel),
    byDay: finish(byDay, true),
    top: top.sort((a, b) => b.total - a.total).slice(0, 25),
    flows,
    prs: [...prCost.values()].filter((c) => active.has(c.key)).sort((a, b) => b.total - a.total).slice(0, 30),
    where: w,
    series: series(sessions, days, now, filter),
    limits,
    cats: CATS,
    markers: input.markers,
    scan: input.scan,
    scanning: input.scanning
  }
}

/** What summary.json holds (spec/bot-metrics-summary): the totals and the saving ideas of a build() result. */
export type SummaryFile = {
  v: 1
  generatedAt: number
  days: number
  filter: Filter
  totals: { tokens: number; calls: number; sessions: number; rereadShare: number; startupAvg: number }
  byStation: Record<string, number>
  optimize: {
    id: string; title: string; category: string; now: number; save: number; effort: Effort
    steps: string[]; bots: [string, number][]; stations: [string, number][]
  }[]
}

export function summaryFile(s: Summary): SummaryFile {
  const w = s.where
  return {
    v: 1,
    generatedAt: s.generatedAt,
    days: s.days,
    filter: w.filter,
    totals: { tokens: w.total, calls: w.calls, sessions: w.sessions, rereadShare: w.rereadShare, startupAvg: w.startupAvg },
    byStation: s.byStation,
    optimize: w.insights.map((i) => ({
      id: i.id, title: i.title, category: i.cat, now: i.now, save: i.save, effort: i.effort,
      steps: i.steps ?? [], bots: i.bots ?? [], stations: i.stations ?? []
    }))
  }
}
