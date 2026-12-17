// A made-up home folder for tests: one Claude review run, one Codex QA run that found no work,
// and a factory run log. Sizes are tiny on purpose; the numbers are easy to check by hand.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

export function makeHome(now: number, ws = 'bot-reviewer-20261130T101045', claudeBot = 'gilfoyle', codexBot = 'big-head'): { home: string; project: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-metrics-'))
  const project = path.join(home, 'demo')
  const iso = (ms: number) => new Date(ms).toISOString()
  const t = now - 3_600_000
  const prompt = `Project: demo (${project}, GitHub o/demo). Station: reviewer. Follow ${project}/factory/RUN.md.`
  const claude = [
    { type: 'user', timestamp: iso(t), sessionId: 's-claude', message: { content: prompt } },
    { type: 'assistant', timestamp: iso(t + 1000), sessionId: 's-claude', message: { id: 'm1', model: 'claude-fable-5-2', usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 90 }, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `cd ${project}-wt/${ws} && factory/bin/verdict.sh 7 review pass r.md` } }] } },
    // The same reply written twice (as transcripts do while streaming): must count once.
    { type: 'assistant', timestamp: iso(t + 1000), sessionId: 's-claude', message: { id: 'm1', model: 'claude-fable-5-2', usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 90 }, content: [{ type: 'text', text: 'working' }] } },
    // The tool's output and a harness list arrive before the next call; they share its context growth.
    { type: 'user', timestamp: iso(t + 1500), sessionId: 's-claude', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(300) }] } },
    { type: 'attachment', timestamp: iso(t + 1500), sessionId: 's-claude', attachment: { type: 'deferred_tools_delta', added: ['y'.repeat(60)] } },
    // A side task (subagent) line in the main file: never counted.
    { type: 'assistant', isSidechain: true, timestamp: iso(t + 1600), sessionId: 's-claude', message: { id: 'side', model: 'claude-fable-5-2', usage: { input_tokens: 9, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 9 }, content: [] } },
    { type: 'assistant', timestamp: iso(t + 2000), sessionId: 's-claude', message: { id: 'm2', model: 'claude-fable-5-2', usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 6200, output_tokens: 100 }, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh pr view 7; factory/bin/verdict.sh 7 review pass r.md' } }, { type: 'text', text: 'Reviewed PR #7.' }] } }
  ]
  const cdir = path.join(home, '.claude', 'projects', '-Users-x--orca-bots-' + claudeBot)
  fs.mkdirSync(cdir, { recursive: true })
  fs.writeFileSync(path.join(cdir, 's-claude.jsonl'), claude.map((x) => JSON.stringify(x)).join('\n') + '\n')

  const qaPrompt = `Project: demo (${project}, GitHub o/demo). Station: qa. Follow ${project}/factory/RUN.md.`
  const codex = [
    { timestamp: iso(t), type: 'session_meta', payload: { id: 's-codex', cwd: path.join(home, '.orca', 'bots', codexBot) } },
    { timestamp: iso(t), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
    { timestamp: iso(t), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: qaPrompt }] } },
    { timestamp: iso(t + 400), type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: "text((await tools.exec_command({cmd:'cd /x && gh pr view 7 --json body'})).output)" } },
    { timestamp: iso(t + 500), type: 'token_usage_record', payload: { usage: { input_tokens: 3000, cached_input_tokens: 2000, cache_write_input_tokens: 0, output_tokens: 50 } } },
    { timestamp: iso(t + 600), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'c1', output: [{ type: 'input_text', text: 'z'.repeat(800) }] } },
    { timestamp: iso(t + 800), type: 'token_usage_record', payload: { usage: { input_tokens: 3500, cached_input_tokens: 3000, cache_write_input_tokens: 0, output_tokens: 20 } } },
    { timestamp: iso(t + 900), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'No work. NO_REPLY' }] } } }
  ]
  const xdir = path.join(home, '.codex', 'sessions', '2026', '11', '30')
  fs.mkdirSync(xdir, { recursive: true })
  fs.writeFileSync(path.join(xdir, 'rollout-s-codex.jsonl'), codex.map((x) => JSON.stringify(x)).join('\n') + '\n')

  const runs = [
    { time: iso(t - 7_200_000), station: 'builder-opus', ref: 'pr#7', result: 'opened' },
    { time: iso(t - 3_600_000), station: 'review', ref: 'pr#7', result: 'changes' },
    { time: iso(t + 2500), station: 'review', ref: 'pr#7', result: 'pass', ws },
    { time: iso(t + 3000), station: 'shipper', ref: 'pr#7', result: 'merged' }
  ]
  fs.mkdirSync(path.join(project, '.git', 'factory'), { recursive: true })
  fs.writeFileSync(path.join(project, '.git', 'factory', 'runs.jsonl'), runs.map((x) => JSON.stringify(x)).join('\n') + '\n')
  return { home, project }
}
