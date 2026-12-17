// Change notes from a factory's changelog (spec/bot-changes/README.md): one small file per rule change in
// <repo>/factory/changelog/, its first line `date · source · why · what changed · how it is measured · result`.
// Each becomes a Note on its day, so the timeline and "Did it work?" show it without anyone typing it.
// Only the day, the issue numbers and a short excerpt of "what changed" are kept.
import * as fs from 'node:fs'
import * as path from 'node:path'

export const CHANGES_DIR = path.join('factory', 'changelog')
const MAX_FILES = 400
const MAX_BYTES = 64 * 1024
const LABEL_MAX = 120
const MEASURE = /^(tested|tests?\b|measured|measure|how it is measured|result|đo|kết quả)/i

export type Change = { day: string; label: string; src: 'factory'; project: string; ref: string }

/** One changelog line as a note, or null when the line does not follow the format. */
export function parseChange(file: string, line: string, project: string): Change | null {
  const text = line.trim().replace(/^[-*]\s+/, '')
  const fields = text.split(/\s+·\s+/)
  const name = path.basename(file, '.md')
  const day = (/^\d{4}-\d{2}-\d{2}$/.test(fields[0]) ? fields[0] : /^\d{4}-\d{2}-\d{2}/.exec(name)?.[0]) ?? ''
  if (!day || fields.length < 3) return null
  // date · source · why · what changed · measure [· result]. Some lines have no "why" (the source says it):
  // date · source · what · measure, or a fourth field that already tells how it is tested or measured.
  const noWhy = fields.length < 5 || MEASURE.test(fields[3])
  const what = noWhy ? fields[2] : fields[3]
  const issues = [...new Set((fields[1].match(/#\d+/g) ?? []))]
  const slug = name.slice(11)
  const ref = issues.length ? issues.join(' ') : /^\d+$/.test(slug) ? '#' + slug : slug
  const clean = what.replace(/`/g, '').replace(/\s+/g, ' ').trim()
  const head = (ref ? ref + ': ' : '') + clean
  const label = head.length > LABEL_MAX ? head.slice(0, LABEL_MAX - 1).replace(/\s+\S*$/, '') + '…' : head
  return { day, label, src: 'factory', project, ref }
}

/** The project's change notes from `sinceDay` on, oldest first. A missing folder is no notes. */
export function readChanges(repo: string, project: string, sinceDay = ''): Change[] {
  const dir = path.join(repo, CHANGES_DIR)
  let names: string[]
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && /^\d{4}-\d{2}-\d{2}/.test(n))
  } catch {
    return []
  }
  names.sort()
  const out: Change[] = []
  for (const n of names.slice(-MAX_FILES)) {
    if (n.slice(0, 10) < sinceDay) continue
    const file = path.join(dir, n)
    let line = ''
    try {
      if (fs.statSync(file).size > MAX_BYTES) continue
      line = fs.readFileSync(file, 'utf8').split('\n').find((l) => l.trim()) ?? ''
    } catch {
      continue
    }
    const c = parseChange(n, line, project)
    if (c && c.day >= sinceDay) out.push(c)
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}
