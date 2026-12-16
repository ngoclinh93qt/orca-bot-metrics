// The collector and the summary on a made-up home folder: numbers small enough to check by hand.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { commandWord } from './attrib'
import { readRuns, scan, writes, type Session } from './collect'
import { makeHome } from './fixture'
import { build } from './summary'

test('counts each reply once, splits Codex cached input, and joins a run to its PR', async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    const { sessions } = await scan(30, home)
    assert.equal(sessions.length, 2)
    const claude = sessions.find((s) => s.prov === 'claude')!
    assert.equal(claude.bot, 'gilfoyle')
    assert.equal(claude.kind, 'station:reviewer')
    assert.equal(claude.project, 'demo')
    assert.equal(claude.ws, 'bot-reviewer-20261130T101045')
    assert.equal(claude.pr, 7)
    assert.equal(claude.noreply, false)
    // m1 once (10 + 1000 + 5000 + 90) plus m2 (6200 + 100); the side-task line is not counted
    assert.deepEqual(claude.rows.map((r) => [r.inp, r.cw, r.cr, r.out, r.calls]), [[10, 1000, 11200, 190, 2]])
    const codex = sessions.find((s) => s.prov === 'codex')!
    assert.equal(codex.bot, 'big-head')
    assert.equal(codex.kind, 'station:qa')
    assert.equal(codex.noreply, true)
    assert.deepEqual(codex.rows.map((r) => [r.model, r.inp, r.cr, r.out]), [['gpt-6.2-sol', 1500, 5000, 70]])

    const s = build({ sessions, runs: { demo: readRuns(project) }, days: 7, now, markers: [{ day: '2026-11-30', label: 'x' }], scan: null, scanning: false })
    assert.equal(s.totals.total, 12400 + 6570)
    assert.equal(s.totals.sessions, 2)
    assert.equal(s.totals.noreplySessions, 1)
    assert.equal(s.totals.noreplyTokens, 6570)
    assert.deepEqual(s.byBot.map((g) => [g.key, g.total]), [['Gilfoyle', 12400], ['Big Head', 6570]])
    assert.deepEqual(s.byKind.map((g) => g.key), ['Review', 'QA'])
    const f = s.flows[0]
    assert.deepEqual([f.opened, f.merged, f.prsReviewed, f.prsSentBack, f.reviewPass], [1, 1, 1, 1, 1])
    assert.equal(f.tokensPerMerged, 12400)
    assert.equal(s.prs.length, 1)
    assert.equal(s.where.total, 12400 + 6570)
    assert.equal(s.where.cats[0].cat, 'Startup context')
    assert.equal(s.where.cats[0].total, 6010 * 2 + 3000 * 2)
    assert.equal(s.where.startupAvg, Math.round((6010 + 3000) / 2))
    assert.equal(s.prs[0].cats['Startup context'], 12020)
    assert.deepEqual(build({ sessions, runs: {}, days: 7, now, markers: [], scan: null, scanning: false, filter: { bot: 'Big Head' } }).where.total, 6570)
    assert.deepEqual([s.prs[0].pr, s.prs[0].total, s.prs[0].exact, s.prs[0].state, s.prs[0].sentBack], [7, 12400, true, 'merged', 1])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

// Worktree names: old bot-<station>-<ts>, new bot-<station>-<ts>-<pid>-<random> (Orca Bot Factory).
for (const ws of ['bot-reviewer-20261130T101045', 'bot-reviewer-20261202T124237-48211-17250']) {
  test(`joins a run to its PR by the whole worktree name ${ws}`, async () => {
    const now = Date.now()
    const { home, project } = makeHome(now, ws)
    try {
      const { sessions } = await scan(30, home)
      const claude = sessions.find((s) => s.prov === 'claude')!
      assert.equal(claude.ws, ws)
      const s = build({ sessions, runs: { demo: readRuns(project) }, days: 7, now, markers: [], scan: null, scanning: false })
      assert.deepEqual([s.prs.length, s.prs[0].pr, s.prs[0].exact], [1, 7, true])
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
}

// A run can also sit in an Orca workspace folder instead of <project>-wt: the name is the same, the folder before it is not.
for (const dir of ['/Users/x/orca/workspaces/demo', 'D:\\Users\\x 한글\\orca\\workspaces\\demo']) {
  test(`joins a run to its PR from an Orca workspace folder ${dir}`, async () => {
    const now = Date.now()
    const { home, project } = makeHome(now)
    try {
      const claudeFile = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-gilfoyle', 's-claude.jsonl')
      const claude = fs.readFileSync(claudeFile, 'utf8').split('\n')
      const call = JSON.parse(claude[1])
      const sep = dir.includes('\\') ? '\\' : '/'
      call.message.content[0].input.command = `cd ${dir}${sep}bot-reviewer-20261130T101045 && factory/bin/verdict.sh 7 review pass r.md`
      claude[1] = JSON.stringify(call)
      fs.writeFileSync(claudeFile, claude.join('\n'))

      const { sessions } = await scan(30, home)
      const c = sessions.find((s) => s.prov === 'claude')!
      assert.equal(c.ws, 'bot-reviewer-20261130T101045')
      const s = build({ sessions, runs: { demo: readRuns(project) }, days: 7, now, markers: [], scan: null, scanning: false })
      assert.deepEqual([s.prs.length, s.prs[0].pr, s.prs[0].exact], [1, 7, true])
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
}

test('reads Windows paths: a Codex bot folder, a station prompt with a drive path and a worktree with backslashes', async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    // Rewrite the made-up transcripts the way they look on Windows.
    const codexFile = path.join(home, '.codex', 'sessions', '2026', '11', '30', 'rollout-s-codex.jsonl')
    const codex = fs.readFileSync(codexFile, 'utf8').split('\n')
    const meta = JSON.parse(codex[0])
    meta.payload.cwd = 'D:\\Users\\x 한글\\.orca\\bots\\big-head'
    codex[0] = JSON.stringify(meta)
    fs.writeFileSync(codexFile, codex.join('\n'))
    const claudeFile = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-gilfoyle', 's-claude.jsonl')
    const claude = fs.readFileSync(claudeFile, 'utf8').split('\n')
    const first = JSON.parse(claude[0])
    first.message.content = 'Project: demo (C:\\src 한글 (work)\\demo, GitHub o/demo). Station: reviewer. Follow C:\\src 한글 (work)\\demo/factory/RUN.md.'
    claude[0] = JSON.stringify(first)
    const call = JSON.parse(claude[1])
    call.message.content[0].input.command = 'cd "C:\\src 한글 (work)\\demo-wt\\bot-reviewer-20261130T101045" && factory\\bin\\verdict.sh 7 review pass r.md'
    claude[1] = JSON.stringify(call)
    fs.writeFileSync(claudeFile, claude.join('\n'))

    const { sessions } = await scan(30, home)
    assert.deepEqual(sessions.map((s) => [s.prov, s.bot]).sort(), [['claude', 'gilfoyle'], ['codex', 'big-head']])
    const c = sessions.find((s) => s.prov === 'claude')!
    assert.deepEqual([c.kind, c.project, c.projectPath], ['station:reviewer', 'demo', 'C:\\src 한글 (work)\\demo'])
    // The worktree name still joins the run to its PR through the run log.
    assert.equal(c.ws, 'bot-reviewer-20261130T101045')
    const s = build({ sessions, runs: { demo: readRuns(project) }, days: 7, now, markers: [], scan: null, scanning: false })
    assert.deepEqual([s.prs.length, s.prs[0].pr, s.prs[0].exact], [1, 7, true])
    assert.equal(s.totals.total, 12400 + 6570)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

const flat = (s: Session) => {
  const out: Record<string, [number, number]> = {}
  for (const d of Object.values(s.bd)) for (const [k, v] of Object.entries(d)) {
    const e = (out[k] ??= [0, 0])
    e[0] += v[0]
    e[1] += v[1]
  }
  return out
}

test('splits each call over what its context holds, and the parts add up to the total', async () => {
  const { home } = makeHome(Date.now())
  try {
    const { sessions } = await scan(30, home)
    const claude = sessions.find((s) => s.prov === 'claude')!
    const b = flat(claude)
    const sum = Object.values(b).reduce((a, v) => a + v[1], 0)
    assert.ok(Math.abs(sum - 12400) <= Object.keys(b).length, `sum ${sum}`)
    // The first context (6010) is paid by both calls.
    assert.deepEqual(b['Startup context|context'], [6010, 12020])
    // m1's 90 output tokens come back as "own earlier output" in m2; the other 100 are the tool output and the list.
    const own = Object.entries(b).filter(([k]) => k.startsWith('Own earlier output|')).reduce((a, [, v]) => a + v[1], 0)
    assert.equal(own, 90)
    const shell = b['Shell output|verdict.sh']
    const list = b['Harness lists|Tool list']
    assert.ok(shell && list, Object.keys(b).join(','))
    assert.equal(shell[0] + list[0], 100)
    assert.ok(shell[0] > list[0])
    assert.equal(claude.startup, 6010)
    assert.deepEqual(claude.steps.map((x) => [x.ctx, x.out, x.seg ?? 0]), [[6010, 90, 1], [6200, 100, 0]])

    const codex = sessions.find((s) => s.prov === 'codex')!
    const c = flat(codex)
    assert.deepEqual(c['Startup context|context'], [3000, 6000])
    assert.deepEqual(c['Own earlier output|Tool calls'], [50, 50])
    assert.deepEqual(c['Shell output|gh pr'], [450, 450])
    assert.equal(Object.values(c).reduce((a, v) => a + v[1], 0), 6570)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('names a shell command by its program, after any cd', () => {
  assert.equal(commandWord('cd /x && sed -n 1,2p f'), 'sed')
  assert.equal(commandWord('cd "/a b"\ngh pr diff 7'), 'gh pr')
  assert.equal(commandWord('git -C /x log --oneline'), 'git log')
  assert.equal(commandWord('FOO=1 npm run build'), 'npm run')
  assert.equal(commandWord('/usr/bin/grep -n x f'), 'grep')
  assert.equal(commandWord('$(git rev-parse --show-toplevel)/x.sh'), 'script')
  assert.equal(commandWord('cd /x'), 'cd')
})

// "No work" means ended with NO_REPLY and changed nothing: a run that reports and then says NO_REPLY did work.
test('writes(): edits, commits, pushes, issue and PR writes, messages and stage changes count; reads do not', () => {
  for (const [name, cmd] of [['Edit', ''], ['apply_patch', ''], ['Bash', 'cd /x && git push origin HEAD:refs/heads/f'], ['Bash', 'gh pr comment 7 --body-file r.md'],
    ['Bash', 'gh api repos/o/r/issues/7/labels -X POST -f labels[]=x'], ['Bash', '$STATE/bin/stage.sh pr 7 check'], ['Bash', 'orca orchestration send --to bot:Monica'],
    ['exec', "text((await tools.exec_command({cmd:'git commit -qm x'})).output)"]] as const) assert.equal(writes(name, cmd), true, `${name} ${cmd}`)
  for (const cmd of ['gh pr view 7 --json body', 'git fetch -q origin', 'git log --oneline -5', 'gh api repos/o/r/pulls/7', 'grep -n stage.sh_x README', 'factory/bin/lease.sh done k:1'])
    assert.equal(writes('Bash', cmd), false, cmd)
})

function editClaude(home: string, edit: (lines: any[]) => void): void {
  const f = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-gilfoyle', 's-claude.jsonl')
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  edit(lines)
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join('\n') + '\n')
}

test('a run that ends with NO_REPLY after writing is not counted as empty; one that only read is', async () => {
  const now = Date.now()
  const { home } = makeHome(now)
  try {
    // The review run ends with NO_REPLY after its verdict.sh (a write): it did work.
    editClaude(home, (l) => { l[l.length - 1].message.content[1].text = 'Posted the review. NO_REPLY' })
    let c = (await scan(30, home)).sessions.find((s) => s.prov === 'claude')!
    assert.equal(c.noreply, false)
    // Only reads before NO_REPLY: empty.
    editClaude(home, (l) => {
      l[1].message.content[0].input.command = 'gh pr view 7'
      l[l.length - 1].message.content[0].input.command = 'git fetch -q origin'
    })
    c = (await scan(30, home)).sessions.find((s) => s.prov === 'claude')!
    assert.equal(c.noreply, true)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test("Orca's Look around runs are their own kind, with their own Optimize item instead of a precheck", async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    editClaude(home, (l) => {
      l[0].message.content = 'Look around: find what is waiting on your owner and suggest up to 5 next steps.'
      l[1].message.content[0].input.command = 'gh issue list'
      l[l.length - 1].message.content = [{ type: 'text', text: 'Nothing new. NO_REPLY' }]
    })
    const { sessions } = await scan(30, home)
    const c = sessions.find((s) => s.prov === 'claude')!
    assert.deepEqual([c.kind, c.noreply], ['lookaround', true])
    const s = build({ sessions, runs: { demo: readRuns(project) }, days: 7, now, markers: [], scan: null, scanning: false })
    assert.ok(s.byKind.some((g) => g.key === 'Look around'))
    const look = s.where.insights.find((i: any) => i.id === 'lookaround')
    assert.ok(look && look.now === 12400 && look.effort === 'quick')
    // The precheck item only covers the Codex QA station run now.
    const pre = s.where.insights.find((i: any) => i.id === 'noreply')
    assert.ok(pre && pre.now === 6570)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('station paths end at unique GitHub metadata, not at punctuation in the folder', async () => {
  const { home } = makeHome(Date.now())
  try {
    const file = path.join(home, '.claude/projects/-Users-x--orca-bots-gilfoyle/s-claude.jsonl')
    const lines = fs.readFileSync(file, 'utf8').split('\n')
    const first = JSON.parse(lines[0])
    for (const [folder, expected] of [
      ['/tmp/a(b', '/tmp/a(b'], ['D:/x (a (b))/demo', 'D:/x (a (b))/demo'], ['C:/a,b/demo', 'C:/a,b/demo'],
      ['C:/a, GitHub x/y). Station: other. extra', ''], ['C:/a, GitHub x/y)/nested', ''], ['relative/path', ''], ['//remote/share', ''],
    ]) {
      first.message.content = 'Project: demo (' + folder + ', GitHub o/demo). Station: reviewer.'
      lines[0] = JSON.stringify(first)
      fs.writeFileSync(file, lines.join('\n'))
      const { sessions } = await scan(30, home)
      assert.equal(sessions.find((x) => x.prov === 'claude')!.projectPath, expected)
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
