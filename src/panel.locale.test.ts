// The panel must follow Orca's locale, which only arrives with `hello` after the frame is ready.
// Until then window.orca.locale returns navigator.language; Orca emits `theme` right after setting it.
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'

const PANEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'panel', 'index.html')
const SCRIPT = /<script>([\s\S]*)<\/script>/.exec(fs.readFileSync(PANEL, 'utf8'))![1]

type Request = { name: string; input: any; resolve: (value: any) => void; reject: (error: any) => void }

function makePanel(nav: string) {
  let orcaLocale: string | null = null
  const requests: Request[] = []
  const themeListeners: ((payload: unknown) => unknown)[] = []
  const winListeners: Record<string, (event: any) => unknown> = {}
  const els: Record<string, any> = {}
  const makeEl = (id: string) => ({
    id, innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, scrollTop: 0, offsetWidth: 100, offsetHeight: 20,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false } },
    setAttribute() {}, getAttribute() { return '' }, addEventListener() {}, querySelector() { return null }, querySelectorAll() { return [] },
    appendChild() {}, remove() {}, select() {}, focus() {}, setSelectionRange() {}, getBoundingClientRect() { return { width: 800, height: 470, left: 0, top: 0 } }
  })
  const document = {
    getElementById(id: string) { return els[id] || (els[id] = makeEl(id)) },
    createElement() { return makeEl('tmp') },
    addEventListener() {}, body: { appendChild() {} }, activeElement: null, hidden: false, execCommand() { return true }
  }
  const orca: any = {
    on(event: string, fn: (payload: unknown) => unknown) {
      if (event === 'theme') themeListeners.push(fn)
      return { dispose() {} }
    },
    plugin: {
      request(name: string, input: any) {
        return new Promise((resolve, reject) => requests.push({ name, input, resolve, reject }))
      }
    }
  }
  Object.defineProperty(orca, 'locale', { get: () => orcaLocale || nav, enumerable: true })
  const win: any = {
    orca, innerWidth: 1280, innerHeight: 900, navigator: { language: nav },
    addEventListener(type: string, fn: (event: any) => unknown) { winListeners[type] = fn },
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0)
  }
  win.window = win
  const sandbox: any = {
    console, document, navigator: win.navigator, window: win, URL, Intl,
    Date, Math, Number, String, Array, Object, JSON, RegExp, Map, Set, Promise, Error, isNaN, parseFloat, parseInt,
    setTimeout: (fn: () => void, ms: number) => { const h = setTimeout(fn, Math.min(ms, 5)); if ((h as any).unref) (h as any).unref(); return h },
    clearTimeout, setInterval: (fn: () => void, ms: number) => { const h = setInterval(fn, 100000); if ((h as any).unref) (h as any).unref(); return h }, clearInterval,
    requestAnimationFrame: win.requestAnimationFrame
  }
  vm.createContext(sandbox)
  vm.runInContext(SCRIPT, sandbox, { filename: 'panel.js' })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return {
    els, requests, winListeners,
    setOrcaLocale(locale: string | null) { orcaLocale = locale },
    hello(locale: string) { orcaLocale = locale; for (const fn of themeListeners) fn({ colorScheme: 'dark' }) },
    async settle() { await flush(); await flush() }
  }
}

function summary(locale: string) {
  const zh = /^zh/i.test(locale)
  const insight = {
    id: 'noreply', cat: 'Startup context', now: 6570, save: 5913, effort: 'quick',
    title: zh ? '启动模型前先检查有没有活' : 'Check for work before starting a model',
    detail: zh ? '没有找到工作的运行仍然加载了全部启动上下文。' : 'Runs that found no work still loaded their whole start-up context.',
    steps: zh ? ['加一个脚本预检。'] : ['Add a script precheck.'], bots: [], stations: [['QA', 6570]]
  }
  return {
    generatedAt: Date.now(), days: 7, from: '2026-12-16', to: '2026-12-22',
    totals: { total: 18970, fresh: 7000, out: 1500, sessions: 2, calls: 4, noreplySessions: 1, noreplyTokens: 6570 },
    prev: { total: 10000 },
    byBot: [], byKind: [], byStation: {}, byModel: [], byDay: [], top: [], flows: [], prs: [],
    where: {
      total: 18970, calls: 4, sessions: 2, startupAvg: 4505, rereadShare: 0.7, compactions: 0,
      cold: { calls: 0, runs: 0, tokens: 0, gapMedianMs: 0 },
      cats: [{ cat: 'Startup context', fresh: 9000, total: 9090, keys: [{ key: 'context', fresh: 9000, total: 9090 }] }],
      files: [], startupByBot: [], insights: [insight], filter: {}
    },
    series: { step: 3600000, from: Date.now() - 7200000, tokens: [100, 200], calls: [1, 2], lastCall: Date.now(), live: 0 },
    limits: [], cats: ['Startup context'], markers: [], scan: { files: 2, reused: 0, ms: 42 }, scanning: false, budget: null
  }
}

const artifacts = {
  project: 'demo', projects: ['demo'], items: [{
    id: 'a1', time: new Date().toISOString(), day: 'Today', kind: 'build', title: 'release', bot: 'Gilfoyle', station: 'reviewer',
    pr: 0, issue: 0, url: '', size: 100, missing: false, mime: '', path: 'release.zip', file: '/tmp/release.zip', thumb: null, milestone: null, note: ''
  }], total: 1, totalBytes: 100, counts: { build: 1 }, bytes: { build: 100 }, missing: false, repo: 'acme/demo'
}

test('re-reads the locale after hello, re-renders labels and reloads localized ideas', async () => {
  const p = makePanel('en-US')
  await p.settle()
  assert.equal(p.requests.length, 1)
  assert.equal(p.requests[0].name, 'metrics.get')
  assert.equal(p.requests[0].input.locale, 'en-US')
  assert.ok(p.els.app.innerHTML.includes('Usage'))

  // hello arrives: Orca sets zh-CN and emits theme right after; the first request is still in flight.
  p.hello('zh-CN')
  await p.settle()
  assert.equal(p.requests.length, 2)
  assert.equal(p.requests[1].name, 'metrics.get')
  assert.equal(p.requests[1].input.locale, 'zh-CN')
  assert.ok(p.els.app.innerHTML.includes('用量'))

  // The late answer to the early English request must not overwrite the Chinese data.
  p.requests[1].resolve(summary('zh-CN'))
  await p.settle()
  p.requests[0].resolve(summary('en-US'))
  await p.settle()
  assert.ok(p.els.app.innerHTML.includes('启动模型前先检查有没有活'))
  assert.ok(!p.els.app.innerHTML.includes('Check for work before starting a model'))

  // Labels translated at load time (artifact kinds) must follow the new language too.
  p.winListeners.keydown({ key: 'a', target: { tagName: 'BODY' }, preventDefault() {} })
  await p.settle()
  const artReq = p.requests.find((r) => r.name === 'artifacts.get')
  assert.ok(artReq)
  artReq.resolve(artifacts)
  await p.settle()
  assert.ok(p.els.app.innerHTML.includes('构建产物'))
  assert.ok(!p.els.app.innerHTML.includes('Builds'))
})

test('follows the reverse mismatch too: Chinese system, English Orca', async () => {
  const p = makePanel('zh-CN')
  await p.settle()
  assert.equal(p.requests[0].input.locale, 'zh-CN')
  assert.ok(p.els.app.innerHTML.includes('用量'))
  p.hello('en-US')
  await p.settle()
  assert.equal(p.requests.length, 2)
  assert.equal(p.requests[1].input.locale, 'en-US')
  assert.ok(p.els.app.innerHTML.includes('Usage'))
  p.requests[1].resolve(summary('en-US'))
  await p.settle()
  assert.ok(p.els.app.innerHTML.includes('Check for work before starting a model'))
})
