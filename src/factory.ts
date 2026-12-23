// The jump from the canvas to Bot Factory's Team view. Orca gives a plugin no way to show another plugin's panel,
// so this does what a person would do in a terminal: `orca plugin open <key> --panel team`. To say which bot to
// show, it leaves a small note in the project's factory state folder (.git/factory/team-focus.json), the folder
// both plugins already share; Bot Factory reads it once and deletes it.
import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Lang } from './locale'

export const FOCUS_FILE = 'team-focus.json'
export const FACTORY_REPO = 'ngoclinh93qt/orca-bot-factory'
const APP = '/Applications/Orca.app/Contents/Resources/bin/orca'

export function orcaCli(): string {
  return process.env.ORCA || (fs.existsSync(APP) ? APP : 'orca')
}

function run(cmd: string, args: string[], cwd?: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: 15_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 127) : 0
      resolve({ code, out: (String(stdout) + String(stderr)).trim() })
    })
  })
}

/** The bot as the team names it: Bot Metrics adds the machine for bots of another host ("Gilfoyle (Ubuntu)"). */
export function teamName(bot: string): string {
  return bot.replace(/\s*\(.*\)\s*$/, '').trim().slice(0, 60)
}

/** Leaves "show this bot" for Bot Factory in the project's factory state folder; false when there is none. */
export async function leaveFocus(repo: string, bot: string | null, now = Date.now()): Promise<boolean> {
  const r = await run('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'])
  const dir = path.join(r.code ? path.join(repo, '.git') : r.out, 'factory')
  if (!fs.existsSync(dir)) return false
  const file = path.join(dir, FOCUS_FILE)
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify({ bot: bot ? teamName(bot) : null, at: now }) + '\n')
    fs.renameSync(file + '.tmp', file)
    return true
  } catch {
    return false
  }
}

type Listed = { pluginKey?: string; status?: string; panels?: { id?: string }[] }

/** Shows Bot Factory's Team view, or its main panel when the installed copy is older than the Team view. */
export async function openFactory(cli = orcaCli(), lang: Lang = 'en'): Promise<{ opened: boolean; detail: string }> {
  const zh = lang === 'zh'
  const list = await run(cli, ['plugin', 'list', '--json'])
  let plugins: Listed[] = []
  try {
    const j = JSON.parse(list.out)
    plugins = (j.result?.plugins ?? j.plugins ?? []).filter((p: Listed) => typeof p.pluginKey === 'string' && /(^|\.)bot-factory$/.test(p.pluginKey))
  } catch {
    return { opened: false, detail: zh ? 'Orca 没有响应。请保持 Orca 打开后重试。' : 'Orca did not answer. Keep Orca open and try again.' }
  }
  if (!plugins.length) return { opened: false, detail: zh ? `未安装 Bot Factory。请使用以下命令安装：orca plugin install ${FACTORY_REPO}` : `Bot Factory is not installed. Install it with: orca plugin install ${FACTORY_REPO}` }
  const pick = (panel: string) => {
    const has = plugins.filter((p) => (p.panels ?? []).some((x) => x.id === panel))
    return (has.find((p) => p.status === 'enabled') ?? has[0])?.pluginKey ?? ''
  }
  const team = pick('team')
  const key = team || pick('bot-factory') || plugins[0].pluginKey!
  const panel = team ? 'team' : 'bot-factory'
  const r = await run(cli, ['plugin', 'open', key, '--panel', panel, '--json'])
  if (r.code) return { opened: false, detail: r.out.slice(0, 300) || (zh ? 'Orca 无法显示 Bot Factory。' : 'Orca could not show Bot Factory.') }
  return { opened: true, detail: team ? '' : (zh ? '这个版本的 Bot Factory 还没有 Team 视图。请更新后再按阶段查看团队。' : 'This Bot Factory has no Team view yet. Update it to see the team by stage.') }
}
