// Cold resumes: a call after a pause past the prompt cache lifetime that writes its context to the cache again.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { Attributor, COLD_GAP_MS, coldRewrite, emptyOwn } from './attrib'
import { dayOf, scan } from './collect'
import { build } from './summary'

const MIN = 60_000

test('a pause alone, or a rewrite alone, is not a cold resume', () => {
  const prev = { ms: 0, ctx: 40_000 }
  // Six minutes idle, then the whole earlier context written again (plus 1,000 new tokens).
  assert.equal(coldRewrite(prev, { ms: 6 * MIN, ctx: 41_000, cached: 0 }), 40_000)
  // The shared start-up prefix was still cached (another run kept it warm): the rest still counts.
  assert.equal(coldRewrite(prev, { ms: 6 * MIN, ctx: 41_000, cached: 12_000 }), 28_000)
  // Ten minutes idle on the 1-hour cache: the context is read, nothing written again.
  assert.equal(coldRewrite(prev, { ms: 10 * MIN, ctx: 41_000, cached: 40_000 }), 0)
  // A big tool output right after the previous call: new tokens, not a pause.
  assert.equal(coldRewrite(prev, { ms: 20_000, ctx: 90_000, cached: 0 }), 0)
  // A long build, then a big output: only the part that was there before counts as written again.
  assert.equal(coldRewrite(prev, { ms: 12 * MIN, ctx: 90_000, cached: 0 }), 40_000)
  // Less than half of the earlier context written again: not a cold resume.
  assert.equal(coldRewrite(prev, { ms: COLD_GAP_MS, ctx: 41_000, cached: 25_000 }), 0)
  // A tiny context is never worth a mark.
  assert.equal(coldRewrite({ ms: 0, ctx: 1500 }, { ms: 6 * MIN, ctx: 1600, cached: 0 }), 0)
})

test('the replay step of a cold resume carries the tokens written again; first calls and compactions do not', () => {
  const at = new Attributor()
  const t = Date.parse('2026-12-01T10:00:00Z')
  at.call(t, 20_000, 100, emptyOwn(), 0) // first call writes everything: start-up, not a resume
  at.add('Shell output', 'npm', 4000)
  at.call(t + 10_000, 24_100, 100, emptyOwn(), 20_000)
  at.call(t + 10_000 + 7 * MIN, 24_300, 100, emptyOwn(), 0) // seven minutes idle: cold
  at.call(t + 10_000 + 15 * MIN, 9000, 100, emptyOwn(), 0) // after a pause, but a compaction: its own kind
  const { steps } = at.finish(dayOf)
  assert.deepEqual(steps.map((s) => s.cold ?? 0), [0, 0, 24_100, 0])
  assert.equal(steps[3].seg, 1)
  // Callers that pass no cached part (older code paths) never mark a call.
  const old = new Attributor()
  old.call(t, 20_000, 10, emptyOwn())
  old.call(t + 30 * MIN, 21_000, 10, emptyOwn())
  assert.equal(old.finish(dayOf).steps[1].cold, undefined)
})

/** A Claude review run that waits 8 minutes on CI, and a Codex QA run that waits 20 minutes on a build. */
function pausedHome(now: number): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-cold-'))
  const iso = (ms: number) => new Date(ms).toISOString()
  const t = now - 2 * 3_600_000
  const project = path.join(home, 'demo')
  const prompt = `Project: demo (${project}, GitHub o/demo). Station: reviewer. Follow ${project}/factory/RUN.md.`
  const call = (id: string, ms: number, inp: number, cw: number, cr: number) => ({
    type: 'assistant', timestamp: iso(ms), sessionId: 's-rev',
    message: { id, model: 'claude-fable-5-2', usage: { input_tokens: inp, cache_creation_input_tokens: cw, cache_read_input_tokens: cr, output_tokens: 200 }, content: [{ type: 'tool_use', id: 'tu-' + id, name: 'Bash', input: { command: 'gh pr checks 7 --watch' } }] }
  })
  const out = (id: string, ms: number, n: number) => ({ type: 'user', timestamp: iso(ms), sessionId: 's-rev', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-' + id, content: 'x'.repeat(n) }] } })
  const claude = [
    { type: 'user', timestamp: iso(t), sessionId: 's-rev', message: { content: prompt } },
    call('m1', t + 1000, 3, 30_000, 0),
    out('m1', t + 2000, 2000),
    call('m2', t + 4000, 3, 800, 30_000),
    // CI took 8 minutes: the cache is gone, the whole context is written again.
    out('m2', t + 8 * MIN, 2000),
    call('m3', t + 8 * MIN + 2000, 3, 31_600, 0),
    out('m3', t + 8 * MIN + 3000, 2000),
    call('m4', t + 8 * MIN + 5000, 3, 800, 31_600)
  ]
  const cdir = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-gilfoyle')
  fs.mkdirSync(cdir, { recursive: true })
  fs.writeFileSync(path.join(cdir, 's-rev.jsonl'), claude.map((x) => JSON.stringify(x)).join('\n') + '\n')

  const qaPrompt = `Project: demo (${project}, GitHub o/demo). Station: qa. Follow ${project}/factory/RUN.md.`
  const usage = (ms: number, input: number, cached: number) => ({ timestamp: iso(ms), type: 'token_usage_record', payload: { usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: 50 } } })
  const codex = [
    { timestamp: iso(t), type: 'session_meta', payload: { id: 's-qa', cwd: path.join(home, '.orca', 'bots', 'big-head') } },
    { timestamp: iso(t), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
    { timestamp: iso(t), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: qaPrompt }] } },
    usage(t + 500, 20_000, 0),
    usage(t + 2000, 21_000, 20_000),
    // Twenty minutes on a build: on Codex the cached part drops to nothing.
    usage(t + 20 * MIN, 21_500, 0)
  ]
  const xdir = path.join(home, '.codex', 'sessions', '2026', '12', '01')
  fs.mkdirSync(xdir, { recursive: true })
  fs.writeFileSync(path.join(xdir, 'rollout-s-qa.jsonl'), codex.map((x) => JSON.stringify(x)).join('\n') + '\n')
  return home
}

test('scan marks cold resumes in both transcripts; Where tokens go and Optimize name them and who pays', async () => {
  const now = Date.now()
  const home = pausedHome(now)
  try {
    const { sessions } = await scan(7, home, undefined, [])
    const rev = sessions.find((s) => s.id === 's-rev')!
    const qa = sessions.find((s) => s.id === 's-qa')!
    // Call 3 (31,603 tokens, none cached) re-wrote the 30,803 the run already had; the 800 new ones are not counted.
    assert.deepEqual(rev.steps.map((s) => s.cold ?? 0), [0, 0, 30_803, 0])
    assert.deepEqual(qa.steps.map((s) => s.cold ?? 0), [0, 0, 21_000])
    const w = build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false }).where
    assert.equal(w.cold.calls, 2)
    assert.equal(w.cold.runs, 2)
    assert.equal(w.cold.tokens, rev.steps[2].cold! + 21_000)
    // The middle of an 8-minute and a 20-minute pause.
    assert.equal(Math.round(w.cold.gapMedianMs / MIN), 14)
    const idea = w.insights.find((i) => i.id === 'cold')!
    assert.ok(idea, 'the Optimize idea is there')
    assert.equal(idea.title, 'Start a fresh run after a long pause')
    assert.equal(idea.now, w.cold.tokens)
    // A fresh run would still load its start-up context, so that part is not saved.
    assert.equal(idea.save, rev.steps[2].cold! - rev.startup + (21_000 - qa.startup))
    assert.deepEqual(idea.bots!.map((b) => b[0]).sort(), ['big-head', 'gilfoyle'])
    assert.deepEqual(idea.stations!.map((b) => b[0]).sort(), ['QA', 'Review'])
    assert.ok(idea.steps!.length >= 2 && idea.effort === 'medium')
    // Only the bot's own runs when filtered.
    const only = build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false, filter: { bot: 'Gilfoyle' } }).where
    assert.equal(only.cold.calls, 1)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
