#!/usr/bin/env node
// Checks a run log against the bot run log standard (version 1), with no packages.
// Usage: node check.mjs <runs.jsonl> [--strict]
//   Prints each bad version 1 line and a count of version 0 (no schema) lines.
//   Exit 1 when a version 1 line is bad; with --strict, also when any line is not version 1.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'v1.schema.json'), 'utf8'))
const P = schema.properties
const TIME = new RegExp(P.time.pattern)

/** The problems with one parsed version 1 line; empty when it is good. */
export function problems(d) {
  const out = []
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return ['not an object']
  for (const k of schema.required) if (!(k in d)) out.push(`missing ${k}`)
  if ('schema' in d && d.schema !== P.schema.const) out.push(`schema is ${JSON.stringify(d.schema)}`)
  if ('time' in d && !(typeof d.time === 'string' && TIME.test(d.time))) out.push('time is not RFC 3339 UTC')
  for (const k of ['station', 'ref', 'result']) if (k in d && !(typeof d[k] === 'string' && d[k].length)) out.push(`${k} is empty or not text`)
  for (const k of ['role', 'outcome', 'place']) if (k in d && !P[k].enum.includes(d[k])) out.push(`${k} ${JSON.stringify(d[k])} is not one of ${P[k].enum.join(', ')}`)
  if ('rounds' in d && !(Number.isInteger(d.rounds) && d.rounds >= 0)) out.push('rounds is not a whole number ≥ 0')
  for (const k of ['note', 'ws']) if (k in d && typeof d[k] !== 'string') out.push(`${k} is not text`)
  if ('place' in d && !/^(pr#\d+|issue#(\d+|[A-Z][A-Z0-9_]*-\d+))$/.test(String(d.ref))) out.push('place given for a ref that is not pr#/issue#')
  return out
}

/** Checks a whole file's text. */
export function checkText(text) {
  const r = { v1: 0, v0: 0, other: 0, junk: 0, bad: [] }
  text.split('\n').forEach((l, i) => {
    if (!l.trim()) return
    let d
    try {
      d = JSON.parse(l)
    } catch {
      r.junk++
      r.bad.push([i + 1, ['not JSON']])
      return
    }
    if (d && typeof d === 'object' && !('schema' in d)) return void r.v0++
    if (d && typeof d.schema === 'string' && d.schema.startsWith('bot-run-log/') && d.schema !== P.schema.const) return void r.other++
    r.v1++
    const p = problems(d)
    if (p.length) r.bad.push([i + 1, p])
  })
  return r
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  if (!file) {
    console.error('usage: node check.mjs <runs.jsonl> [--strict]')
    process.exit(2)
  }
  const strict = process.argv.includes('--strict')
  const r = checkText(readFileSync(file, 'utf8'))
  for (const [n, p] of r.bad.slice(0, 50)) console.log(`line ${n}: ${p.join('; ')}`)
  if (r.bad.length > 50) console.log(`… and ${r.bad.length - 50} more`)
  console.log(`${r.v1} version 1 lines (${r.bad.length - r.junk} bad), ${r.v0} version 0 lines, ${r.other} other versions, ${r.junk} not JSON`)
  process.exit(r.bad.length || (strict && r.v0 + r.other) ? 1 : 0)
}
