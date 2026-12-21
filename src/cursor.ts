// Cursor CLI (cursor-agent, run by Orca over ACP) keeps each session in ~/.cursor/acp-sessions/<id>/:
// meta.json names the working folder, and store.db (SQLite) holds the conversation as content-addressed blobs.
// Since cursor-agent was switched to the Grok agent host (December 21, 2026), new sessions are kept the same way in
// ~/.grok/agent-host/sessions/<id>/session.sqlite, next to usage.json with the session's real token usage.
// The older ACP stores record messages, tool calls, the model, step times and the context size in tokens (the
// context breakdown Cursor keeps for its context meter), but no billed token usage, so their tokens are estimated.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'

export type CursorSource = { file: string; bot: string; size: number; mtime: number }

type SqliteDb = { prepare(sql: string): { get(...a: unknown[]): any; all(...a: unknown[]): any[] }; close(): void }
let sqlite: { DatabaseSync: new (file: string, opts?: { readOnly?: boolean }) => SqliteDb } | null | undefined
function sqliteModule(): typeof sqlite {
  if (sqlite === undefined) {
    try {
      sqlite = createRequire(import.meta.url)('node:sqlite')
    } catch {
      sqlite = null
    }
  }
  return sqlite
}

function statOf(p: string): fs.Stats | null {
  try {
    return fs.statSync(p)
  } catch {
    return null
  }
}

function botOf(cwd: string): string {
  const m = /[\\/]\.orca[\\/]bots[\\/]([^\\/]+)/.exec(cwd)
  return m ? m[1] : ''
}

/** Sum of size and newest time of a SQLite file and its write-ahead log (plus extra files such as usage.json). */
function stamp(db: string, extra: string[] = []): { size: number; mtime: number } | null {
  const st = statOf(db)
  if (!st) return null
  let size = st.size
  let mtime = st.mtimeMs
  for (const p of [db + '-wal', ...extra]) {
    const x = statOf(p)
    if (!x) continue
    size += x.size
    mtime = Math.max(mtime, x.mtimeMs)
  }
  return { size, mtime }
}

/**
 * Cursor sessions started in a bot folder (`<home>/.orca/bots/<bot>`) whose store changed since `since`:
 * cursor-agent's ACP sessions (`~/.cursor/acp-sessions/<id>/store.db`) and, when cursor-agent runs on the Grok
 * agent host, its sessions (`~/.grok/agent-host/sessions/<id>/session.sqlite`).
 */
export function cursorSources(home: string, since: number): CursorSource[] {
  const out: CursorSource[] = []
  const list = (root: string): string[] => {
    try {
      return fs.readdirSync(root)
    } catch {
      return []
    }
  }
  const acp = path.join(home, '.cursor', 'acp-sessions')
  for (const d of list(acp)) {
    const dir = path.join(acp, d)
    const db = path.join(dir, 'store.db')
    let cwd = ''
    try {
      cwd = String(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).cwd ?? '')
    } catch {
      continue
    }
    const bot = botOf(cwd)
    const st = stamp(db)
    if (!bot || !st || st.mtime < since) continue
    out.push({ file: db, bot, ...st })
  }
  const grok = path.join(home, '.grok', 'agent-host', 'sessions')
  for (const d of list(grok)) {
    const dir = path.join(grok, d)
    const db = path.join(dir, 'session.sqlite')
    let cwd = ''
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'))
      cwd = String((Array.isArray(meta.workspacePaths) ? meta.workspacePaths[0] : meta.cwd) ?? '')
    } catch {
      continue
    }
    const bot = botOf(cwd)
    const st = stamp(db, [path.join(dir, 'usage.json')])
    if (!bot || !st || st.mtime < since) continue
    out.push({ file: db, bot, ...st })
  }
  return out
}

/** Minimal protobuf reader: field number → values (varints as bigint, length-delimited as bytes). */
function pbFields(buf: Buffer): Map<number, (bigint | Buffer)[]> {
  const out = new Map<number, (bigint | Buffer)[]>()
  let i = 0
  const varint = (): bigint => {
    let v = 0n
    let s = 0n
    while (i < buf.length) {
      const b = buf[i++]
      v |= BigInt(b & 0x7f) << s
      s += 7n
      if (!(b & 0x80)) return v
      if (s > 70n) break
    }
    throw new Error('bad varint')
  }
  while (i < buf.length) {
    const key = Number(varint())
    const f = Math.floor(key / 8)
    const wt = key & 7
    let val: bigint | Buffer
    if (wt === 0) val = varint()
    else if (wt === 2) {
      const len = Number(varint())
      val = buf.subarray(i, i + len)
      i += len
    } else if (wt === 1) {
      val = buf.subarray(i, i + 8)
      i += 8
    } else if (wt === 5) {
      val = buf.subarray(i, i + 4)
      i += 4
    } else throw new Error('bad wire type')
    const list = out.get(f)
    if (list) list.push(val)
    else out.set(f, [val])
  }
  return out
}
function bytesOf(v: bigint | Buffer | undefined): Buffer | null {
  return Buffer.isBuffer(v) ? v : null
}

const isMs = (v: bigint | Buffer): v is bigint => typeof v === 'bigint' && v > 1_500_000_000_000n && v < 2_500_000_000_000n

/** Every epoch-millisecond varint in a step blob, looked at two levels down. */
function stepTimes(buf: Buffer): { kind: number; times: number[]; depth1: Map<number, (bigint | Buffer)[]> } | null {
  let fs: Map<number, (bigint | Buffer)[]>
  try {
    fs = pbFields(buf)
  } catch {
    return null
  }
  const first = [...fs.keys()][0] ?? 0
  const times: number[] = []
  let inner: Map<number, (bigint | Buffer)[]> = new Map()
  for (const [f, vals] of fs) {
    for (const v of vals) {
      if (isMs(v)) times.push(Number(v))
      const b = bytesOf(v)
      if (b && f === first) {
        try {
          inner = pbFields(b)
          for (const iv of inner.values()) for (const x of iv) if (isMs(x)) times.push(Number(x))
        } catch {
          /* not a message */
        }
      }
    }
  }
  return { kind: first, times, depth1: inner }
}

export type CursorTurn = { prompt: string; start: number; end: number; steps: number }
export type CursorMsg = { role: string; content: unknown; model: string }
/** Cursor's context breakdown: tokens in the context now, split into the start-up part and the conversation. */
export type CursorContext = { used: number; base: number; baseChars: number; conv: number; convChars: number }
/** Real token usage of a session, as the Grok agent host records it in usage.json. */
export type CursorUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number }
export type CursorStore = {
  id: string
  createdAt: number
  messages: CursorMsg[]
  turns: CursorTurn[]
  contextChars: number
  context: CursorContext | null
  usage: CursorUsage | null
}

/** Reads one Cursor session store. Returns null when it cannot be read (no SQLite, missing store, unknown shape). */
export function readCursorStore(dbFile: string): CursorStore | null {
  const mod = sqliteModule()
  if (!mod) return null
  let db: SqliteDb | null = null
  try {
    db = new mod.DatabaseSync(dbFile, { readOnly: true })
    const tables = new Set(db.prepare('select name from sqlite_master').all().map((t: any) => String(t.name)))
    const grok = tables.has('cursorDiskKV')
    let meta: any
    const blobs = new Map<string, Buffer>()
    if (grok) {
      const row = db.prepare('select value from ItemTable where key = ?').get('agentHost:sessionManifest')
      if (!row) return null
      meta = JSON.parse(Buffer.from(row.value).toString('utf8'))
      meta.latestRootBlobId = meta.latestRootBlobIdHex
      for (const b of db.prepare('select key, value from cursorDiskKV').all()) {
        const k = String(b.key)
        if (k.startsWith('agentKv:blob:')) blobs.set(k.slice('agentKv:blob:'.length), Buffer.from(b.value))
      }
    } else {
      const row = db.prepare("select value from meta where key = '0'").get()
      if (!row) return null
      meta = JSON.parse(Buffer.from(String(row.value), 'hex').toString('utf8'))
      for (const b of db.prepare('select id, data from blobs').all()) blobs.set(String(b.id), Buffer.from(b.data))
    }
    const root = blobs.get(String(meta.latestRootBlobId ?? ''))
    if (!root) return null
    const rf = pbFields(root)
    const messages: CursorMsg[] = []
    for (const v of rf.get(1) ?? []) {
      const b = bytesOf(v)
      if (!b || b.length !== 32) continue
      const blob = blobs.get(b.toString('hex'))
      if (!blob) continue
      try {
        const j = JSON.parse(blob.toString('utf8'))
        // The model sits on reasoning parts, or on the system prompt's fingerprint.
        let model = String(j?.providerOptions?.cursor?.modelName ?? j?.providerOptions?.cursor?.systemPromptFingerprint?.model ?? '')
        if (!model && Array.isArray(j?.content)) {
          for (const c of j.content) {
            const m = c?.providerOptions?.cursor?.modelName
            if (typeof m === 'string' && m) {
              model = m
              break
            }
          }
        }
        messages.push({ role: String(j?.role ?? ''), content: j?.content, model })
      } catch {
        /* not a message */
      }
    }
    const turns: CursorTurn[] = []
    for (const v of rf.get(8) ?? []) {
      const b = bytesOf(v)
      if (!b || b.length !== 32) continue
      const tb = blobs.get(b.toString('hex'))
      if (!tb) continue
      let tf: Map<number, (bigint | Buffer)[]>
      try {
        tf = pbFields(tb)
      } catch {
        continue
      }
      const innerB = bytesOf(tf.get(1)?.[0])
      let inf = tf
      if (innerB) {
        try {
          inf = pbFields(innerB)
        } catch {
          /* keep outer */
        }
      }
      let prompt = ''
      let start = 0
      let end = 0
      let steps = 0
      const promptB = bytesOf(inf.get(1)?.[0])
      const promptBlob = promptB?.length === 32 ? blobs.get(promptB.toString('hex')) : null
      if (promptBlob) {
        const p = stepTimes(promptBlob)
        const t = p?.depth1.get(1)?.[0]
        if (Buffer.isBuffer(t)) prompt = t.toString('utf8')
        if (p?.times.length) start = Math.min(...p.times)
      }
      for (const v2 of inf.get(2) ?? []) {
        const sb = bytesOf(v2)
        const step = sb?.length === 32 ? blobs.get(sb.toString('hex')) : null
        if (!step) continue
        steps++
        const s = stepTimes(step)
        if (!s) continue
        for (const t of s.times) {
          if (!start || t < start) start = t
          if (t > end) end = t
        }
      }
      turns.push({ prompt, start, end: Math.max(end, start), steps })
    }
    let contextChars = 0
    let context: CursorContext | null = null
    const c5 = bytesOf(rf.get(5)?.[0])
    if (c5) {
      try {
        const cf = pbFields(c5)
        const used = cf.get(1)?.[0]
        if (typeof used === 'bigint') contextChars = Number(used)
        const innerB = bytesOf(cf.get(3)?.[0])
        if (typeof used === 'bigint' && innerB) {
          const ctx: CursorContext = { used: Number(used), base: 0, baseChars: 0, conv: 0, convChars: 0 }
          for (const v of pbFields(innerB).get(3) ?? []) {
            const cb = bytesOf(v)
            if (!cb) continue
            const c = pbFields(cb)
            const name = (c.get(1) ?? []).map(bytesOf).find((b) => b)?.toString('utf8') ?? ''
            const tok = Number(c.get(3)?.[0] ?? 0)
            const ch = Number(c.get(4)?.[0] ?? 0)
            if (name === 'conversation' || name === 'summarized_conversation') {
              ctx.conv += tok
              ctx.convChars += ch
            } else {
              ctx.base += tok
              ctx.baseChars += ch
            }
          }
          if (ctx.used > 0) context = ctx
        }
      } catch {
        /* no context size */
      }
    }
    let usage: CursorUsage | null = null
    if (grok) {
      try {
        const u = JSON.parse(fs.readFileSync(path.join(path.dirname(dbFile), 'usage.json'), 'utf8')).session
        if (u && Number(u.inputTokens) > 0) {
          usage = {
            input: Number(u.inputTokens) || 0,
            output: Number(u.outputTokens) || 0,
            cacheRead: Number(u.cachedReadTokens) || 0,
            cacheWrite: Number(u.cacheCreationTokens) || 0,
            calls: Number(u.modelCalls) || 0
          }
        }
      } catch {
        /* no usage recorded */
      }
    }
    const created = rf.get(26)?.[0]
    return {
      id: String(meta.agentId ?? path.basename(path.dirname(dbFile))),
      createdAt: typeof created === 'bigint' ? Number(created) : Number(meta.createdAt ?? 0),
      messages,
      turns,
      contextChars,
      context,
      usage
    }
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      /* closed */
    }
  }
}

/** Plain text of a Cursor message's content. */
export function cursorText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join(' ')
}
