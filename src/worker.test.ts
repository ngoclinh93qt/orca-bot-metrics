// Runs src/worker.ts's activate(orca) over a mock host, reading a made-up home folder.
import * as path from 'node:path'
import * as fs from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeHome } from './fixture'

test('answers the panel with a summary and keeps dated notes in storage', async () => {
  const { home } = makeHome(Date.now())
  process.env.BOT_METRICS_HOME = home
  try {
    const main = await import('./worker')
    const host = mockHost()
    const worker = await mountWorker(main, { host })
    const s = await worker.request('metrics.get', { days: 7 })
    assert.equal(s.totals.sessions, 2)
    assert.equal(s.flows.length, 1)
    // Saving ideas name concrete steps and who pays: the Codex QA run found no work.
    const noreply = s.where.insights.find((i: any) => i.id === 'noreply')
    assert.ok(noreply && noreply.steps.length > 0 && noreply.effort === 'quick')
    assert.deepEqual(noreply.stations.map((x: [string, number]) => x[0]), ['QA'])
    const startup = s.where.insights.find((i: any) => i.id === 'startup')
    assert.ok(startup && startup.bots.length === 2)
    const one = await worker.request('session.get', { id: 's-claude' })
    assert.equal(one?.steps.length, 2)
    assert.equal(one?.bot, 'Gilfoyle')
    assert.equal(await worker.request('session.get', { id: 'nope' }), null)
    const cv = await worker.request('canvas.get', { hours: 24 })
    assert.equal(cv.tasks.length, 1)
    assert.ok(s.series.tokens.reduce((a: number, b: number) => a + b, 0) > 0)
    const only = await worker.request('metrics.get', { days: 7, filter: { bot: 'Gilfoyle' } })
    assert.equal(only.where.sessions, 1)
    await worker.request('markers.add', { label: '  QA moved to Sol  ', day: '2026-11-30' })
    const again = await worker.request('metrics.get', { days: 7 })
    assert.deepEqual(again.markers, [{ day: '2026-11-30', label: 'QA moved to Sol' }])
    await worker.request('markers.remove', { day: '2026-11-30', label: 'QA moved to Sol' })
    assert.deepEqual((await worker.request('metrics.get', { days: 7 })).markers, [])
    assert.deepEqual(worker.refusals, [])

    // Both stores have identical IDs. A stale request must never act on the other store.
    const transcript = path.join(home, '.claude/projects/-Users-x--orca-bots-gilfoyle/s-claude.jsonl')
    const original = fs.readFileSync(transcript, 'utf8')
    const codex = path.join(home, '.codex/sessions/2026/11/30/rollout-s-codex.jsonl')
    let modified = Date.now() - 10000
    const setProject = (file: string, name: string, folder: string) => {
      const raw = file === transcript ? original : fs.readFileSync(file, 'utf8')
      const prompt = 'Project: ' + name + ' (' + path.join(home, folder) + ', GitHub x/y). Station: qa.'
      fs.writeFileSync(file, raw.replace(/Project: demo .*?Station: [a-z]+\./, () => JSON.stringify(prompt).slice(1, -1)))
      // Same-length edits can share a filesystem timestamp on Windows.
      modified += 1000
      fs.utimesSync(file, new Date(modified), new Date(modified))
    }
    const index = (folder: string) => path.join(home, folder, '.git/factory/artifacts/index.jsonl')
    const rows = [
      { id: 'shared', kind: 'doc', path: 'files/item.txt', mime: 'text/plain' },
      { id: 'link', kind: 'link', url: 'https://example.invalid/' },
    ].map((a) => JSON.stringify({ ...a, schema: 'bot-artifacts/1', op: 'add' })).join('\n')
    for (const folder of ['one', 'two']) {
      fs.mkdirSync(path.join(path.dirname(index(folder)), 'files'), { recursive: true })
      fs.writeFileSync(index(folder), rows)
      fs.writeFileSync(path.join(path.dirname(index(folder)), 'files/item.txt'), folder)
    }
    setProject(transcript, '서울', 'one')
    setProject(codex, '부산', 'two')
    const list = await worker.request('artifacts.get', { refresh: true })
    assert.equal(list.projects.length, 2)
    const oneStore = await worker.request('artifacts.get', { project: '서울' })
    const twoStore = await worker.request('artifacts.get', { project: '부산' })
    const target = { project: oneStore.project, storeKey: oneStore.storeKey, id: 'shared' }
    assert.equal((await worker.request('artifacts.preview', target)).text, 'one')
    assert.equal((await worker.request('artifacts.get', { project: 'gone' })).items.length, 0)
    assert.equal((await worker.request('artifacts.open', { ...target, project: '' })).ok, false)
    assert.equal((await worker.request('artifacts.open', { ...target, project: twoStore.project })).ok, false)
    assert.ok(oneStore.storeKey && oneStore.storeKey !== twoStore.storeKey)
    if (process.platform === 'win32') {
      assert.equal(oneStore.canDelete, false)
      assert.deepEqual(await worker.request('artifacts.delete', { ...target, ids: ['link', 'shared'] }),
        { deleted: 0, bytes: 0, failed: ['link', 'shared'] })
      assert.equal(fs.readFileSync(index('one'), 'utf8'), rows)
      assert.equal((await worker.request('artifacts.preview', target)).text, 'one')
    }
    setProject(transcript, '서울', 'two')
    assert.equal((await worker.request('artifacts.open', target)).ok, false)
    assert.equal((await worker.request('artifacts.preview', target)).kind, 'none')
    setProject(transcript, '부산', 'one')
    assert.equal((await worker.request('artifacts.get', { project: twoStore.project, refresh: true })).items.length, 0)
    fs.unlinkSync(transcript)
    await worker.request('artifacts.get', { refresh: true })
    assert.equal((await worker.request('artifacts.get', { project: target.project })).items.length, 0)
    assert.equal((await worker.request('artifacts.open', target)).ok, false)
    assert.equal((await worker.request('artifacts.reveal', target)).ok, false)
    assert.equal((await worker.request('artifacts.delete', { ...target, ids: ['link'] })).deleted, 0)
    assert.equal(fs.readFileSync(index('two'), 'utf8'), rows)
    await worker.deactivate()
  } finally {
    delete process.env.BOT_METRICS_HOME
    fs.rmSync(home, { recursive: true, force: true })
  }
})
