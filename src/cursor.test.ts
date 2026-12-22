// Cursor CLI sessions: found by the bot folder they started in, counted as runs and calls, with estimated tokens.
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { assert, test } from 'orca/testing'
import { botName, readRuns, scan, total } from './collect'
import { build } from './summary'
import { makeHome } from './fixture'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')

function varint(n: number | bigint): Buffer {
  let v = BigInt(n)
  const out: number[] = []
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80)
    v >>= 7n
  }
  out.push(Number(v))
  return Buffer.from(out)
}
const len = (f: number, b: Buffer) => Buffer.concat([varint(f * 8 + 2), varint(b.length), b])
const vint = (f: number, n: number) => Buffer.concat([varint(f * 8), varint(n)])

/** Writes a Cursor ACP session store shaped like cursor-agent's: JSON messages and protobuf turns. */
function writeCursorSession(home: string, id: string, cwd: string, t0: number, prompt: string, ws: string): string {
  const dir = path.join(home, '.cursor', 'acp-sessions', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ schemaVersion: 1, cwd, title: 'Run' }))
  const blobs = new Map<string, Buffer>()
  const put = (b: Buffer) => {
    const h = crypto.createHash('sha256').update(b).digest('hex')
    blobs.set(h, b)
    return Buffer.from(h, 'hex')
  }
  const json = (o: unknown) => put(Buffer.from(JSON.stringify(o)))
  const msgs = [
    json({ role: 'system', content: 'You are an AI coding assistant.', providerOptions: { cursor: { systemPromptFingerprint: { model: 'claude-sonnet-5-5-high' } } } }),
    json({ role: 'user', content: '<user_info>\nWorkspace Path: ' + cwd + '\n</user_info>' }),
    json({ role: 'user', content: [{ type: 'text', text: prompt }] }),
    json({ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'Shell', args: { command: `cd ${path.dirname(cwd)}/x-wt/${ws} && factory/bin/brief.sh triage` } }] }),
    json({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'Shell', result: 'ok' }] }),
    json({ role: 'assistant', content: [{ type: 'reasoning', text: 'Looking.', providerOptions: { cursor: { modelName: 'claude-opus-5-5-medium' } } }, { type: 'text', text: 'Nothing to do. NO_REPLY' }] })
  ]
  const promptBlob = put(Buffer.concat([len(1, Buffer.from(prompt)), vint(25, t0), vint(26, t0)]))
  const reply = put(Buffer.concat([len(1, Buffer.concat([len(1, Buffer.from('Nothing to do. NO_REPLY')), vint(2, t0 + 60_000)]))]))
  const turn = put(len(1, Buffer.concat([len(1, promptBlob), len(2, reply)])))
  const root = Buffer.concat([...msgs.map((m) => len(1, m)), len(8, turn), vint(26, t0)])
  const rootId = put(root)
  const db = new DatabaseSync(path.join(dir, 'store.db'))
  db.exec('CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)')
  for (const [h, b] of blobs) db.prepare('INSERT INTO blobs (id, data) VALUES (?, ?)').run(h, b)
  const meta = { agentId: id, latestRootBlobId: rootId.toString('hex'), createdAt: t0 }
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('0', Buffer.from(JSON.stringify(meta)).toString('hex'))
  db.close()
  return path.join(dir, 'store.db')
}

test('reads Cursor CLI bot sessions: bot, station, project, model and calls, with estimated tokens', async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    const bot = 'monica-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
    const t0 = now - 1_800_000
    const prompt = `[Orca sent this automation run.]\n\nProject: demo (${project}, GitHub o/demo). Station: triage. Follow RUN.md.`
    writeCursorSession(home, 'cur-1', path.join(home, '.orca', 'bots', bot), t0, prompt, 'bot-triage-20261221T032327-292049-1553')
    // A Cursor session outside a bot folder (an Orca workspace) is not a bot run.
    writeCursorSession(home, 'cur-2', path.join(home, 'orca', 'workspaces', 'demo', 'fish'), t0, prompt, 'bot-triage-20261221T032327-292049-1553')
    const { sessions } = await scan(30, home)
    const cur = sessions.filter((s) => s.prov === 'cursor')
    assert.equal(cur.length, 1)
    const s = cur[0]
    assert.equal(s.id, 'cur-1')
    assert.equal(botName(s.bot), 'Monica')
    assert.equal(s.kind, 'station:triage')
    assert.equal(s.project, 'demo')
    assert.equal(s.projectPath, project)
    assert.equal(s.ws, 'bot-triage-20261221T032327-292049-1553')
    assert.equal(s.noreply, true)
    assert.equal(s.t0, t0)
    assert.equal(s.t1, t0 + 60_000)
    assert.deepEqual(s.rows.map((r) => [r.model, r.calls]), [['claude-opus-5-5-medium', 2]])
    assert.equal(s.tokens, 'estimated')
    assert.ok(s.rows.reduce((a, r) => a + total(r), 0) > 0)
    assert.ok(s.startup > 0)
    // The project path lets the canvas read the factory run log.
    assert.ok(readRuns(s.projectPath).length > 0)
    assert.equal(sessions.length, 3)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

// Cursor sessions on the Grok agent host (~/.grok/agent-host/sessions) carry real token usage in usage.json;
// older Cursor CLI ACP sessions do not, so their tokens are estimated from the stored text and context size.
function writeGrokSession(home: string, id: string, cwd: string, t0: number, prompt: string, usage: object | null): string {
  const dir = path.join(home, '.grok', 'agent-host', 'sessions', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ schemaVersion: 1, sessionId: id, workspacePaths: [cwd], title: 'Run' }))
  const blobs = new Map<string, Buffer>()
  const put = (b: Buffer) => {
    const h = crypto.createHash('sha256').update(b).digest('hex')
    blobs.set(h, b)
    return Buffer.from(h, 'hex')
  }
  const json = (o: unknown) => put(Buffer.from(JSON.stringify(o)))
  const msgs = [
    json({ role: 'system', content: 'You are an AI coding assistant.', providerOptions: { cursor: { systemPromptFingerprint: { model: 'claude-opus-5-5-medium' } } } }),
    json({ role: 'user', content: '<user_info>\nWorkspace Path: ' + cwd + '\n</user_info>' }),
    json({ role: 'user', content: [{ type: 'text', text: prompt }] }),
    json({ role: 'assistant', content: [{ type: 'reasoning', text: 'Start.', providerOptions: { cursor: { modelName: 'claude-opus-5-5-medium' } } }, { type: 'tool-call', toolCallId: 'c1', toolName: 'Shell', args: { command: 'factory/bin/brief.sh triage' } }] }),
    json({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'Shell', result: 'brief '.repeat(400) }] }),
    json({ role: 'assistant', content: [{ type: 'text', text: 'Triaged.' }] })
  ]
  const promptBlob = put(Buffer.concat([len(1, Buffer.from(prompt)), vint(25, t0), vint(26, t0)]))
  const reply = put(Buffer.concat([len(1, Buffer.concat([len(1, Buffer.from('Triaged.')), vint(2, t0 + 30_000)]))]))
  const turn = put(len(1, Buffer.concat([len(1, promptBlob), len(2, reply)])))
  const cat = (name: string, tok: number, ch: number) => len(3, Buffer.concat([len(1, Buffer.from(name)), vint(3, tok), vint(4, ch)]))
  const breakdown = len(3, Buffer.concat([vint(1, 12000), vint(2, 300000), cat('system_prompt', 3000, 7800), cat('tools', 5000, 13000), cat('conversation', 4000, 9000)]))
  const root = Buffer.concat([...msgs.map((m) => len(1, m)), len(5, breakdown), len(8, turn), vint(26, t0)])
  const rootId = put(root)
  const db = new DatabaseSync(path.join(dir, 'session.sqlite'))
  db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB); CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)')
  for (const [h, b] of blobs) db.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)').run('agentKv:blob:' + h, b)
  db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('agentHost:sessionManifest', Buffer.from(JSON.stringify({ sessionId: id, latestRootBlobIdHex: rootId.toString('hex'), createdAtMs: t0 })))
  db.close()
  if (usage) fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ sessionId: id, session: usage }))
  return path.join(dir, 'session.sqlite')
}

test('Cursor tokens: recorded usage from the Grok agent host, estimates for older ACP sessions, same calls in every view', async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    const t0 = now - 1_800_000
    const prompt = `Project: demo (${project}, GitHub o/demo). Station: triage. Follow RUN.md.`
    writeCursorSession(home, 'cur-1', path.join(home, '.orca', 'bots', 'monica-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), t0, prompt, 'bot-triage-20261221T032327-292049-1553')
    writeGrokSession(home, 'grok-1', path.join(home, '.orca', 'bots', 'monica-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), t0 + 60_000, prompt, {
      inputTokens: 30000, outputTokens: 600, cachedReadTokens: 20000, cacheCreationTokens: 9000, modelCalls: 2
    })
    // A Grok host session outside a bot folder is not a bot run.
    writeGrokSession(home, 'grok-2', home, t0, prompt, { inputTokens: 5, outputTokens: 5, cachedReadTokens: 0, cacheCreationTokens: 0, modelCalls: 1 })
    const { sessions } = await scan(30, home)
    const cur = sessions.filter((s) => s.prov === 'cursor')
    assert.equal(cur.length, 2)
    const g = cur.find((s) => s.id === 'grok-1')!
    const a = cur.find((s) => s.id === 'cur-1')!
    assert.equal(botName(g.bot), 'Monica')
    assert.equal(g.kind, 'station:triage')
    assert.equal(g.tokens, 'recorded')
    const sum = (s: typeof g, k: 'inp' | 'cw' | 'cr' | 'out' | 'calls') => s.rows.reduce((x, r) => x + r[k], 0)
    assert.equal(sum(g, 'calls'), 2)
    assert.equal(sum(g, 'inp') + sum(g, 'cw') + sum(g, 'cr'), 30000)
    assert.equal(sum(g, 'cr'), 20000)
    assert.equal(sum(g, 'out'), 600)
    // The older ACP session has no usage: estimated tokens, above 0, and marked as estimated.
    assert.equal(a.tokens, 'estimated')
    assert.equal(sum(a, 'calls'), 2)
    assert.ok(sum(a, 'inp') + sum(a, 'cw') + sum(a, 'cr') + sum(a, 'out') > 0)
    assert.equal(a.noreply, true)
    for (const s of [a, g]) {
      assert.ok(s.startup > 0)
      const bd = Object.values(s.bd).flatMap((d) => Object.entries(d))
      assert.ok(bd.reduce((x, [, v]) => x + v[1], 0) > 0)
      assert.ok(bd.some(([k]) => k.startsWith('Shell output|')))
    }
    const b = build({ sessions, runs: {}, days: 1, now, markers: [], scan: null, scanning: false })
    const only = sessions.filter((s) => s.prov === 'cursor')
    const c = build({ sessions: only, runs: {}, days: 1, now, markers: [], scan: null, scanning: false })
    // Top KPI calls (where.calls) match the totals, the model rows and the runs.
    assert.equal(c.where.calls, 4)
    assert.equal(c.totals.calls, 4)
    assert.equal(c.byModel.reduce((x, m) => x + m.calls, 0), 4)
    assert.equal(c.top.reduce((x, m) => x + m.calls, 0), 4)
    assert.ok(c.totals.total > 30600)
    assert.ok(c.where.cats.length > 1)
    assert.ok(c.where.startupAvg > 0)
    assert.ok(c.where.rereadShare > 0)
    assert.equal(c.totals.noreplySessions, 1)
    assert.ok(c.totals.noreplyTokens > 0)
    assert.deepEqual(b.cursorTokens, { recordedRuns: 1, recordedTokens: 30600, estimatedRuns: 1, estimatedTokens: c.cursorTokens.estimatedTokens })
    assert.ok(b.cursorTokens.estimatedTokens > 0)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
