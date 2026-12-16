// The artifact store: reading <repo>/.git/factory/artifacts/index.jsonl (bot-artifacts/1), previews and deleting.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { buildArtifacts, deleteArtifacts, fileOf, openable, previewOf, readArtifacts, thumbOf, type Artifact } from './artifacts'
import type { BoardFile } from './board'

function store(lines: unknown[], files: Record<string, string | Buffer> = {}): string {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-art-'))
  const a = path.join(repo, '.git', 'factory', 'artifacts')
  fs.mkdirSync(a, { recursive: true })
  fs.writeFileSync(path.join(a, 'index.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n')
  for (const [p, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(a, p)), { recursive: true })
    fs.writeFileSync(path.join(a, p), body)
  }
  return repo
}
const add = (id: string, time: string, extra: Record<string, unknown>) => ({ schema: 'bot-artifacts/1', op: 'add', id, time, title: id, bot: 'Gilfoyle', station: 'review', ...extra })

test('folds adds and deletes, newest first, flags missing files and skips broken lines', () => {
  const repo = store(
    [
      add('a', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/2026-12-01/a-r.md', size: 3, mime: 'text/markdown', pr: 140 }),
      add('b', '2026-12-05T10:00:00Z', { kind: 'media', path: 'files/2026-12-05/b-x.png', size: 9, mime: 'image/png', issue: 38 }),
      '{not json',
      { schema: 'bot-artifacts/2', op: 'add', id: 'z', time: '2026-12-06T00:00:00Z' },
      add('c', '2026-12-06T08:00:00Z', { kind: 'design', url: 'https://claude.ai/design/x', issue: 38 }),
      { schema: 'bot-artifacts/1', op: 'delete', id: 'a', time: '2026-12-06T09:00:00Z', by: 'owner' },
    ],
    { 'files/2026-12-01/a-r.md': '# r' },
  )
  try {
    const items = readArtifacts(repo)
    assert.deepEqual(items.map((i) => i.id), ['c', 'b'])
    assert.equal(items.find((i) => i.id === 'b')?.missing, true)
    assert.equal(items.find((i) => i.id === 'c')?.missing, false)
    assert.deepEqual(readArtifacts(path.join(repo, 'nowhere')), [])
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('joins milestones through the board, counts and sizes by kind, groups by day', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  const items = [
    { id: 'c', time: '2026-12-06T08:00:00Z', kind: 'design', title: 'c', bot: 'Erlich', station: 'design', issue: 38, url: 'u', size: 0, missing: false },
    { id: 'b', time: '2026-12-05T08:00:00Z', kind: 'media', title: 'b', bot: 'Big Head', station: 'qa', pr: 7, path: 'p', size: 100, missing: false },
    { id: 'd', time: '2026-11-02T08:00:00Z', kind: 'media', title: 'd', bot: 'Big Head', station: 'qa', path: 'q', size: 50, missing: false },
  ] as Artifact[]
  const board = {
    schema: 'bot-board/1', time: '', milestones: [{ title: 'G2 · Snow', goal: 'G2', due: null, open: 1, closed: 0, forecast: null, late: false, url: 'https://github.com/acme/app/milestone/2' }],
    tasks: [
      { ref: 'issue#38', title: '', url: '', milestone: 'G2 · Snow', stage: 'ready', promised: null, eta: null, pr: 0, stuck: [], who: null, reason: null },
      { ref: 'issue#40', title: '', url: '', milestone: 'G1 · Shots', stage: 'review', promised: null, eta: null, pr: 7, stuck: [], who: null, reason: null },
    ],
  } as BoardFile
  const v = buildArtifacts(items, board, 'Tobi', ['Tobi'], now)
  assert.deepEqual(v.items.map((i) => i.milestone), ['G2 · Snow', 'G1 · Shots', null])
  assert.deepEqual(v.items.map((i) => i.day), ['Today', 'Yesterday', 'November 2026'])
  assert.equal(v.counts.media, 2)
  assert.equal(v.bytes.media, 150)
  assert.equal(v.total, 3)
  assert.equal(v.repo, 'acme/app')
  assert.equal(v.totalBytes, 150)
  assert.equal(buildArtifacts(items, null, 'Tobi', ['Tobi'], now).items[0].milestone, null)
})

test('a thumbnail is a small picture, never a data URL over 1.5 MB', () => {
  const big = Buffer.alloc(2 * 1024 * 1024, 1)
  const repo = store([], { 'files/d/s.png': Buffer.from('PNG'), 'files/d/big.png': big })
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-thumb-'))
  const a = (p: string, size: number) => ({ id: p, kind: 'media', mime: 'image/png', path: 'files/d/' + p, size, missing: false }) as Artifact
  try {
    const fail = () => false
    assert.equal(thumbOf(repo, a('s.png', 3), cache, fail), 'data:image/png;base64,' + Buffer.from('PNG').toString('base64'))
    assert.equal(thumbOf(repo, a('big.png', big.length), cache, fail), null)
    const made = (_src: string, out: string) => (fs.writeFileSync(out, 'JPG'), true)
    assert.equal(thumbOf(repo, a('big.png', big.length), cache, made), 'data:image/jpeg;base64,' + Buffer.from('JPG').toString('base64'))
    assert.equal(thumbOf(repo, { ...a('s.png', 3), kind: 'doc', mime: 'text/markdown' }, cache, fail), null)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
    fs.rmSync(cache, { recursive: true, force: true })
  }
})

test('previews md and html as text up to 400 KB', () => {
  const repo = store([], { 'files/d/r.md': '# Review', 'files/d/p.html': '<h1>x</h1>', 'files/d/huge.md': 'x'.repeat(500 * 1024) })
  const a = (p: string, mime: string) => ({ id: p, kind: 'doc', mime, path: 'files/d/' + p, size: 1, missing: false }) as Artifact
  try {
    assert.deepEqual(previewOf(repo, a('r.md', 'text/markdown')), { kind: 'md', text: '# Review' })
    assert.deepEqual(previewOf(repo, a('p.html', 'text/html')), { kind: 'html', text: '<h1>x</h1>' })
    assert.equal(previewOf(repo, a('huge.md', 'text/markdown')).kind, 'none')
    assert.equal(previewOf(repo, { ...a('r.md', 'text/markdown'), missing: true }).kind, 'none')
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('delete moves store files to the trash, writes delete lines and refuses paths outside the store', () => {
  const repo = store(
    [
      add('a', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/d/a.md', size: 3, mime: 'text/markdown' }),
      add('l', '2026-12-01T10:00:00Z', { kind: 'link', url: 'https://x' }),
      add('evil', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/../../../outside.txt', size: 1, mime: 'text/plain' }),
      add('gone', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/d/gone.md', size: 5, mime: 'text/markdown' }),
    ],
    { 'files/d/a.md': 'abc' },
  )
  const trashed: string[] = []
  try {
    const r = deleteArtifacts(repo, ['a', 'l', 'evil', 'gone', 'nope'], (fs_) => (trashed.push(...fs_), fs_))
    assert.deepEqual(r, { deleted: 3, bytes: 3, failed: ['evil', 'nope'] })
    assert.deepEqual(trashed.map((p) => path.basename(p)), ['a.md'])
    assert.deepEqual(readArtifacts(repo).map((i) => i.id), ['evil'])
    const last = fs.readFileSync(path.join(repo, '.git', 'factory', 'artifacts', 'index.jsonl'), 'utf8').trim().split('\n').pop()!
    assert.equal(JSON.parse(last).by, 'owner')
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('only known file types are kept, and only safe files are opened in their app', () => {
  const repo = store(
    [
      add('x', '2026-12-01T10:00:00Z', { kind: 'media', path: 'files/d/x.png', size: 1, mime: 'image/x" onerror="alert(1)' }),
      add('cmd', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/d/evil.command', size: 1, mime: 'application/octet-stream' }),
      add('pdf', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/d/a.pdf', size: 1, mime: 'application/pdf' }),
    ],
    { 'files/d/x.png': 'P', 'files/d/evil.command': 'rm', 'files/d/a.pdf': '%PDF' },
  )
  try {
    const items = readArtifacts(repo)
    assert.equal(items.find((i) => i.id === 'x')?.mime, undefined)
    assert.equal(openable(items.find((i) => i.id === 'cmd')!), false)
    assert.equal(openable(items.find((i) => i.id === 'pdf')!), true)
    assert.equal(openable({ ...items[0], mime: undefined, path: undefined, url: 'file:///etc/passwd' } as Artifact), false)
    assert.equal(openable({ ...items[0], mime: undefined, path: undefined, url: 'https://x.io' } as Artifact), true)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('a symlink never leads out of the store, for reading or deleting', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-out-'))
  fs.writeFileSync(path.join(outside, 'key'), 'SECRET')
  const repo = store([
    add('l', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/d/key', size: 6, mime: 'text/plain' }),
    add('dl', '2026-12-01T10:00:00Z', { kind: 'doc', path: 'files/ln/key', size: 6, mime: 'text/plain' }),
  ])
  const files = path.join(repo, '.git', 'factory', 'artifacts', 'files')
  fs.mkdirSync(path.join(files, 'd'), { recursive: true })
  if (process.platform === 'win32') fs.symlinkSync(outside, path.join(files, 'd', 'key'), 'junction')
  else fs.symlinkSync(path.join(outside, 'key'), path.join(files, 'd', 'key'))
  fs.symlinkSync(outside, path.join(files, 'ln'), process.platform === 'win32' ? 'junction' : 'dir')
  const trashed: string[] = []
  try {
    const items = readArtifacts(repo)
    for (const a of items) {
      assert.equal(fileOf(repo, a), null)
      assert.equal(previewOf(repo, a).kind, 'none')
    }
    const r = deleteArtifacts(repo, ['l', 'dl'], (fs_) => (trashed.push(...fs_), fs_))
    assert.deepEqual(r.failed.sort(), ['dl', 'l'])
    assert.deepEqual(trashed, [])
    assert.ok(fs.existsSync(path.join(outside, 'key')))
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
  }
})

test('a big delete trashes files 50 at a time and writes each batch\'s delete lines as it goes', () => {
  const ids = Array.from({ length: 120 }, (_, i) => 'f' + i)
  const repo = store(
    ids.map((id) => add(id, '2026-12-01T10:00:00Z', { kind: 'doc', path: `files/d/${id}.md`, size: 1, mime: 'text/markdown' })),
    Object.fromEntries(ids.map((id) => [`files/d/${id}.md`, 'x'])),
  )
  const idx = path.join(repo, '.git', 'factory', 'artifacts', 'index.jsonl')
  const calls: number[] = []
  try {
    const r = deleteArtifacts(repo, ids, (files) => {
      calls.push(files.length)
      if (calls.length === 3) throw new Error('Finder stopped')
      return files.slice(1)
    })
    assert.deepEqual(calls, [50, 50, 20])
    assert.equal(r.deleted, 98)
    assert.equal(r.failed.length, 22)
    assert.ok(r.failed.includes('f0') && r.failed.includes('f50') && r.failed.includes('f119'))
    const deletes = fs.readFileSync(idx, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((d) => d.op === 'delete')
    assert.equal(deletes.length, 98)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('a delete line never glues onto a last line that lost its newline', () => {
  const repo = store([add('a', '2026-12-01T10:00:00Z', { kind: 'link', url: 'https://x' })])
  const idx = path.join(repo, '.git', 'factory', 'artifacts', 'index.jsonl')
  fs.appendFileSync(idx, '{"schema":"bot-artifacts/1","op":"add","id":"cut"')
  try {
    deleteArtifacts(repo, ['a'], (f) => f)
    const lines = fs.readFileSync(idx, 'utf8').split('\n')
    assert.equal(JSON.parse(lines[2]).op, 'delete')
    assert.deepEqual(readArtifacts(repo), [])
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('Windows rejects disguised executables, streams, absolute paths and directories', () => {
  if (process.platform !== 'win32') return
  const repo = store([], { 'files/d/a.txt': 'ok' })
  try {
    for (const url of ['https://', 'https://x/" bad', 'file:///C:/example.txt'])
      assert.equal(openable({ url } as Artifact), false)
    assert.equal(openable({ path: 'files/a.cmd', mime: 'text/plain' } as Artifact), false)
    for (const p of ['files/d', 'files/d/a.txt:stream', 'files/NUL.txt', path.join(repo, '.git/factory/artifacts/files/d/a.txt')])
      assert.equal(fileOf(repo, { path: p }), null)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('Windows makes a JPEG from a literal Unicode path and keeps the source when deletion is refused', () => {
  if (process.platform !== 'win32') return
  const name = "files/한 글 & [x] ' $(exit).png"
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const repo = store([add('p', '', { path: name, kind: 'media', mime: 'image/png' })], { [name]: png })
  try {
    const [a] = readArtifacts(repo)
    assert.ok(thumbOf(repo, a, path.join(repo, 'cache'))?.startsWith('data:image/jpeg;base64,/9j/'))
    assert.deepEqual(deleteArtifacts(repo, ['p']), { deleted: 0, bytes: 0, failed: ['p'] })
    assert.equal(readArtifacts(repo)[0].missing, false)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})
