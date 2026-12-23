// The worker's saving ideas follow the locale the panel sends: Chinese for zh-CN, English for en or nothing.
import * as fs from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeHome } from './fixture'

test('metrics.get returns saving ideas in Chinese for zh-CN and English for en or no locale', async () => {
  const { home } = makeHome(Date.now())
  process.env.BOT_METRICS_HOME = home
  try {
    const main = await import('./worker')
    const worker = await mountWorker(main, { host: mockHost() })
    const en = await worker.request('metrics.get', { days: 7 })
    const zh = await worker.request('metrics.get', { days: 7, locale: 'zh-CN' })
    const tw = await worker.request('metrics.get', { days: 7, locale: 'zh-TW' })
    const none = await worker.request('metrics.get', { days: 7, locale: '' })
    const pick = (s: any) => s.where.insights.find((i: any) => i.id === 'noreply')
    assert.equal(pick(en).title, 'Check for work before starting a model')
    assert.equal(pick(zh).title, '启动模型前先检查有没有活')
    assert.equal(pick(tw).title, '启动模型前先检查有没有活')
    assert.equal(pick(none).title, 'Check for work before starting a model')
    assert.ok(pick(zh).steps.length >= 2)
    // Logic values stay as they were: category, id and effort are not translated.
    assert.equal(pick(zh).id, 'noreply')
    assert.equal(pick(zh).cat, 'Startup context')
    assert.equal(pick(zh).effort, 'quick')
    // A filter still matches the English category value the panel sends.
    const filtered = await worker.request('metrics.get', { days: 7, filter: { kind: 'QA' }, locale: 'zh-CN' })
    assert.equal(filtered.where.sessions, 1)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    delete process.env.BOT_METRICS_HOME
    fs.rmSync(home, { recursive: true, force: true })
  }
})
