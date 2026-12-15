// Run the panel's own script with a small stand-in for the frame and its storage.
import * as fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { assert, test } from 'orca/testing'
import { build } from './summary'

const html = fs.readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8')
const script = html.split('<script>')[1].split('</script>')[0]
const tick = () => new Promise((resolve) => setImmediate(resolve))

async function openPanel(storage: object) {
  const data = build({ sessions: [], runs: {}, days: 7, now: Date.now(), markers: [], scan: null, scanning: false })
  const requests: { name: string; filter?: { bot?: string } }[] = []
  const request = async (name: string, input: { filter?: { bot?: string } }) => {
    requests.push({ name, filter: input.filter })
    return data
  }
  const events: Record<string, (event: object) => void> = {}
  const app = {
    innerHTML: '',
    addEventListener(name: string, fn: (event: object) => void) { events[name] = fn }
  }
  const document = {
    documentElement: { lang: '' },
    getElementById: (id: string) => id === 'app' ? app : null,
    addEventListener() {}
  }
  const window = { orca: { storage, plugin: { request } }, addEventListener() {} }
  runInNewContext(script, { document, window })
  await tick()
  const click = (act: string, extra = {}) => events.click({ target: { closest: () => ({ dataset: { act, ...extra } }) } })
  return { app, click, requests, root: document.documentElement, data }
}

test('starts in English, remembers the language and keeps the bot filter without rescanning', async () => {
  const prefs = new Map()
  const { app, click, requests, root } = await openPanel(prefs)
  assert.ok(app.innerHTML.includes('No bot runs found'))
  assert.ok(app.innerHTML.includes('data-act="language"'))
  const bot = 'Usage <demo> "Review"'
  click('filter', { k: 'bot', v: bot })
  await tick()
  click('language')
  await tick()
  assert.equal(root.lang, 'zh-CN')
  assert.ok(app.innerHTML.includes('暂无角色会话'))
  assert.ok(app.innerHTML.includes('Usage &lt;demo&gt; &quot;Review&quot;'))
  assert.equal(requests.length, 2)
  assert.equal(requests[1].name, 'metrics.get')
  assert.equal(requests[1].filter?.bot, bot)
  assert.equal((await openPanel(prefs)).root.lang, 'zh-CN')
  click('language')
  await tick()
  assert.equal((await openPanel(prefs)).root.lang, 'en')
})

test('a bad preference or unavailable storage keeps the panel usable', async () => {
  const { app, root, click } = await openPanel({
    get: () => 'unknown',
    set: () => { throw new Error('<unavailable>') }
  })
  assert.equal(root.lang, 'en')
  click('language')
  await tick()
  assert.equal(root.lang, 'zh-CN')
  assert.ok(app.innerHTML.includes('暂无角色会话'))
  assert.ok(app.innerHTML.includes('&lt;unavailable&gt;'))
})

test('a late read cannot override a click and rapid changes are saved in order', async () => {
  let read!: (value: string) => void, finish!: () => void
  const saved = new Promise<string>((resolve) => { read = resolve })
  const first = new Promise<void>((resolve) => { finish = resolve })
  const writes: string[] = []
  const { root, click } = await openPanel({
    get: () => saved,
    set: (_key: string, value: string) => {
      writes.push(value)
      if (writes.length === 1) return first
    }
  })
  click('language')
  click('language')
  read('zh-CN')
  await tick()
  assert.equal(root.lang, 'en')
  assert.deepEqual(writes, ['zh-CN'])
  finish()
  await tick()
  assert.deepEqual(writes, ['zh-CN', 'en'])
})

test('localizes advice by id and leaves unfamiliar advice and bot names alone', async () => {
  const { app, click, data } = await openPanel(new Map([['language', 'zh-CN']]))
  data.totals.sessions = 1
  data.where.total = 10000
  const idea = { cat: 'Startup context', now: 10000, save: 9000, title: 'Original <title>', detail: 'Original detail' }
  data.where.insights = [
    { ...idea, id: 'lookaround', bots: [['Usage', 10000]] },
    { ...idea, id: 'constructor' }
  ]
  click('view', { v: 'optimize' })
  assert.ok(app.innerHTML.includes('降低主动巡检'))
  assert.ok(app.innerHTML.includes('1.0万'))
  assert.ok(app.innerHTML.includes('>Usage</span>'))
  assert.ok(app.innerHTML.includes('Original &lt;title&gt;'))
  assert.equal(data.where.insights[0].title, idea.title)
})
