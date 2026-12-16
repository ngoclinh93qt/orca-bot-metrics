// The artifact store: what a project's bots made (builds, designs, images, docs, pages, links), read from
// <repo>/.git/factory/artifacts/index.jsonl (the bot-artifacts/1 file, spec/bot-artifacts/). The file is append-only:
// `add` lines, and `delete` lines this plugin writes when the owner deletes. Files live in artifacts/files/; the worker
// refuses to touch anything outside that folder.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { windowsThumb } from './windows'
import type { BoardFile } from './board'

export const ARTIFACTS_SCHEMA = 'bot-artifacts/1'
export const KINDS = ['build', 'design', 'media', 'doc', 'page', 'link'] as const
export type Kind = (typeof KINDS)[number]
export type Artifact = {
  id: string; time: string; kind: Kind; title: string; bot: string; station: string
  issue?: number; pr?: number; path?: string; url?: string; size: number; mime?: string; note?: string
  missing: boolean
}
export type ArtifactView = Artifact & { milestone: string | null; day: string; thumb?: string | true | null; file?: string | null }
export type ArtifactsView = {
  storeKey: string; canDelete: boolean
  project: string; projects: string[]; missing: boolean
  /** owner/name on GitHub, from the board's links, for issue and PR links; null without a board. */
  repo: string | null
  items: ArtifactView[]
  counts: Record<Kind, number>; bytes: Record<Kind, number>
  total: number; totalBytes: number
}
export type Preview = { kind: 'image' | 'video' | 'md' | 'html' | 'none'; data?: string; text?: string }

const THUMB_MAX = 200 * 1024
const TEXT_MAX = 400 * 1024
const IMAGE_MAX = 8 * 1024 * 1024
const VIDEO_MAX = 25 * 1024 * 1024

export const storeDir = (projectPath: string) => path.join(projectPath, '.git', 'factory', 'artifacts')
const indexFile = (projectPath: string) => path.join(storeDir(projectPath), 'index.jsonl')

/** The file types artifact.sh writes; any other value in the index is dropped (it ends up in data: URLs). */
const MIMES = new Set(['application/octet-stream', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'video/mp4', 'video/quicktime',
  'video/webm', 'text/markdown', 'text/plain', 'application/pdf', 'text/html'])
/** Types safe to hand to `open` (their app shows them; nothing runs). Everything else is only revealed in the file manager. */
const OPENABLE = new Set([...MIMES].filter((m) => m !== 'application/octet-stream'))

// Reject redirects before accessing descendants, including the index used for delete records.
function safeStore(projectPath: string): boolean {
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(projectPath)) return false
  try {
    let dir = projectPath
    for (const part of ['.git', 'factory', 'artifacts']) {
      dir = path.join(dir, part)
      if (!fs.lstatSync(dir).isDirectory()) return false
    }
    const index = fs.lstatSync(indexFile(projectPath))
    return index.isFile() && index.nlink === 1
  } catch {
    return false
  }
}

/** Only relative, regular store files. Never probe a UNC path or follow a junction. */
export function fileOf(projectPath: string, a: Pick<Artifact, 'path'>): string | null {
  if (!a.path || !safeStore(projectPath)) return null
  const windows = process.platform === 'win32'
  const parts = a.path.split(windows ? /[\\/]/ : '/')
  if (parts.shift() !== 'files' || !parts.length) return null
  let p = path.join(storeDir(projectPath), 'files')
  try {
    if (!fs.lstatSync(p).isDirectory()) return null
    for (const [i, part] of parts.entries()) {
      if (!part || part === '.' || part === '..' || part.includes('\0')) return null
      if (windows && (/[<>:"|?*\x00-\x1f]|[ .]$/.test(part) || /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]) *(\.|$)/i.test(part))) return null
      p = path.join(p, part)
      const stat = fs.lstatSync(p, { throwIfNoEntry: false })
      if (stat && (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) return null
    }
    return p
  } catch {
    return null
  }
}

/** Whether Open may launch it: an http(s) link, or a stored file of a known, non-executable type. */
export function openable(a: Artifact): boolean {
  if (a.url) {
    if (!/^https?:\/\//i.test(a.url) || /[\s"<>\\\x00-\x1f]/.test(a.url)) return false
    try { return !!new URL(a.url).hostname } catch { return false }
  }
  if (process.platform === 'win32' && !/\.(png|jpe?g|gif|webp|mp4|mov|webm|md|txt|pdf|html?)$/i.test(a.path ?? '')) return false
  return !!a.mime && OPENABLE.has(a.mime)
}

/** Every artifact still in the store, newest first. Broken lines and lines of another version are skipped. */
export function readArtifacts(projectPath: string): Artifact[] {
  if (!safeStore(projectPath)) return []
  let text: string
  try {
    text = fs.readFileSync(indexFile(projectPath), 'utf8')
  } catch {
    return []
  }
  const byId = new Map<string, Artifact>()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let d: any
    try {
      d = JSON.parse(line)
    } catch {
      continue
    }
    if (!d || d.schema !== ARTIFACTS_SCHEMA || typeof d.id !== 'string') continue
    if (d.op === 'delete') byId.delete(d.id)
    else if (d.op === 'add' && (KINDS as readonly string[]).includes(d.kind) && (typeof d.path === 'string' || typeof d.url === 'string')) {
      const a: Artifact = {
        id: d.id, time: String(d.time ?? ''), kind: d.kind, title: String(d.title ?? d.id), bot: String(d.bot ?? ''), station: String(d.station ?? ''),
        size: Number(d.size) || 0, missing: false,
      }
      if (Number.isInteger(d.issue)) a.issue = d.issue
      if (Number.isInteger(d.pr)) a.pr = d.pr
      if (typeof d.path === 'string') a.path = d.path
      else a.url = d.url
      if (typeof d.mime === 'string' && MIMES.has(d.mime)) a.mime = d.mime
      if (typeof d.note === 'string' && d.note) a.note = d.note
      byId.set(a.id, a)
    }
  }
  const out = [...byId.values()]
  for (const a of out) if (a.path) {
    const f = fileOf(projectPath, a)
    a.missing = !f || !fs.existsSync(f)
  }
  return out.sort((x, y) => (x.time < y.time ? 1 : x.time > y.time ? -1 : 0))
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function dayLabel(time: string, now: number): string {
  const t = new Date(time), n = new Date(now)
  if (isNaN(t.getTime())) return 'Older'
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(n) - start(t)) / 864e5)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'This week'
  return `${MONTHS[t.getMonth()]} ${t.getFullYear()}`
}

const zero = () => Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>

export function buildArtifacts(items: Artifact[], board: BoardFile | null, project: string, projects: string[], now: number): ArtifactsView {
  const byIssue = new Map<number, string>(), byPr = new Map<number, string>()
  for (const t of board?.tasks ?? []) {
    if (!t.milestone) continue
    const m = /^issue#(\d+)$/.exec(t.ref)
    if (m) byIssue.set(+m[1], t.milestone)
    if (t.pr) byPr.set(t.pr, t.milestone)
  }
  let repo: string | null = null
  for (const x of [...(board?.milestones ?? []), ...(board?.tasks ?? [])]) {
    const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\//.exec(x.url || '')
    if (m) { repo = m[1]; break }
  }
  const counts = zero(), bytes = zero()
  let totalBytes = 0
  const views: ArtifactView[] = items.map((a) => {
    counts[a.kind]++
    const b = a.path && !a.missing ? a.size : 0
    bytes[a.kind] += b
    totalBytes += b
    const milestone = (a.issue && byIssue.get(a.issue)) || (a.pr && byPr.get(a.pr)) || null
    return { ...a, milestone, day: dayLabel(a.time, now) }
  })
  return { project, projects, storeKey: '', canDelete: process.platform === 'darwin', missing: false, repo, items: views, counts, bytes, total: items.length, totalBytes }
}

const isImage = (a: Artifact) => (a.mime ?? '').startsWith('image/')
const dataUrl = (file: string, mime: string) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`

/** Makes a JPEG no wider or taller than `px`. */
export function makeThumb(src: string, out: string, px = 360): boolean {
  try {
    if (process.platform === 'win32') windowsThumb(src, out, px)
    else if (process.platform === 'darwin') execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '70', '-Z', String(px), src, '--out', out], { stdio: 'ignore', timeout: 15_000 })
    return fs.existsSync(out)
  } catch {
    return false
  }
}

/** A small picture for an image artifact: a cached JPEG, or the image itself when that fails and it is at most 200 KB. */
export function thumbOf(projectPath: string, a: Artifact, cacheDir: string, make: (src: string, out: string) => boolean = makeThumb): string | null {
  if (a.kind === 'link' || !isImage(a) || a.missing) return null
  const src = fileOf(projectPath, a)
  if (!src || !fs.existsSync(src)) return null
  const out = path.join(cacheDir, 'thumb-' + a.id.replace(/[^\w.-]/g, '_') + '.jpg')
  try {
    if (fs.lstatSync(cacheDir, { throwIfNoEntry: false })?.isSymbolicLink()) return null
    const cached = fs.lstatSync(out, { throwIfNoEntry: false })
    if (cached) return cached.isFile() && cached.nlink === 1 ? dataUrl(out, 'image/jpeg') : null
    fs.mkdirSync(cacheDir, { recursive: true })
    if (a.mime !== 'image/svg+xml' && make(src, out)) return dataUrl(out, 'image/jpeg')
    return fs.statSync(src).size <= THUMB_MAX ? dataUrl(src, a.mime!) : null
  } catch {
    return null
  }
}

/** What the preview shows: the image or video itself (size-capped), or the text of a doc or page. */
export function previewOf(projectPath: string, a: Artifact): Preview {
  const f = a.missing ? null : fileOf(projectPath, a)
  if (!f) return { kind: 'none' }
  try {
    const size = fs.statSync(f).size
    const mime = a.mime ?? ''
    if (mime.startsWith('image/')) return size <= IMAGE_MAX ? { kind: 'image', data: dataUrl(f, mime) } : { kind: 'none' }
    if (mime.startsWith('video/')) return size <= VIDEO_MAX ? { kind: 'video', data: dataUrl(f, mime) } : { kind: 'none' }
    const text = mime === 'text/markdown' || mime === 'text/plain' ? 'md' : mime === 'text/html' ? 'html' : null
    if (text && size <= TEXT_MAX) return { kind: text, text: fs.readFileSync(f, 'utf8') }
  } catch {
    /* gone since the list was read */
  }
  return { kind: 'none' }
}

/** Moves files to the system trash in one call, so a mistake can be undone there. Returns the ones that left. */
export function moveToTrash(files: string[]): string[] {
  const script = ['on run argv', 'set l to {}', 'repeat with p in argv', 'set end of l to (POSIX file (contents of p) as alias)', 'end repeat',
    'tell application "Finder" to delete l', 'end run']
  try {
    if (process.platform === 'darwin') execFileSync('/usr/bin/osascript', [...script.flatMap((l) => ['-e', l]), ...files], { stdio: 'ignore', timeout: 60_000 })
  } catch {
    /* some may still have gone: checked below */
  }
  return files.filter((f) => {
    try { fs.lstatSync(f) } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
    return false
  })
}

const TRASH_BATCH = 50

/** Appends lines, starting on a fresh line even when the last one lost its newline. */
function appendLines(file: string, lines: string[]): void {
  let lead = ''
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const size = fs.fstatSync(fd).size
      const b = Buffer.alloc(1)
      if (size > 0 && fs.readSync(fd, b, 0, 1, size - 1) === 1 && b[0] !== 10) lead = '\n'
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    /* no file yet */
  }
  fs.appendFileSync(file, lead + lines.join(''))
}

/** Deletes artifacts: files go to the Trash (50 per call), links only leave the index. Each batch's delete lines are
 * written as soon as it is done, so a stop midway loses nothing. A path outside the store is refused. */
export function deleteArtifacts(projectPath: string, ids: string[], trash: (files: string[]) => string[] = moveToTrash): { deleted: number; bytes: number; failed: string[] } {
  if (process.platform !== 'darwin' && trash === moveToTrash) return { deleted: 0, bytes: 0, failed: ids }
  const live = new Map(readArtifacts(projectPath).map((a) => [a.id, a]))
  const failed: string[] = []
  const links: string[] = [], files: { id: string; file: string; size: number }[] = []
  for (const id of ids) {
    const a = live.get(id)
    if (!a) { failed.push(id); continue }
    if (!a.path) { links.push(id); continue }
    const f = fileOf(projectPath, a)
    if (!f) { failed.push(id); continue }
    if (fs.existsSync(f)) files.push({ id, file: f, size: fs.statSync(f).size })
    else links.push(id) // already gone: only its line is left
  }
  let deleted = 0, bytes = 0
  const record = (done: string[]) => {
    if (!done.length) return
    const time = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
    appendLines(indexFile(projectPath), done.map((id) => JSON.stringify({ schema: ARTIFACTS_SCHEMA, op: 'delete', id, time, by: 'owner' }) + '\n'))
    deleted += done.length
  }
  record(links)
  for (let i = 0; i < files.length; i += TRASH_BATCH) {
    const batch = files.slice(i, i + TRASH_BATCH)
    let gone: Set<string>
    try {
      gone = new Set(trash(batch.map((b) => b.file)))
    } catch {
      gone = new Set()
    }
    const done = batch.filter((b) => gone.has(b.file))
    for (const b of batch) if (!gone.has(b.file)) failed.push(b.id)
    bytes += done.reduce((n, b) => n + b.size, 0)
    record(done.map((b) => b.id))
  }
  return { deleted, bytes, failed }
}
