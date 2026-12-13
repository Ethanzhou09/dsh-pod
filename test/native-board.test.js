import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { apply } from '../src/plugin.js'
import { requestCliBoard } from '../src/cli-attach.js'
import { applyBatch } from '../src/desktop/live.js'
import { emptyState, Journal, reduceEvent } from '../src/journal.js'
import { NativeBoard, rememberRoom, restoreRoom } from '../src/native-board.js'

test('the native archive cache is bounded across conversations and rechecks ownership on every hit', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-recent-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const recent = new Map()
  const ids = Array.from({ length: 6 }, (_, i) => {
    const id = randomUUID()
    const journal = new Journal(join(home, 'runs', id))
    const run = { id, sessionId: 'chat-' + i, status: 'complete', task: 'Check ' + i }
    journal.append({ seq: 1, type: 'run', data: run })
    journal.close()
    rememberRoom(home, run.sessionId, { state: { run } })
    return id
  })
  const load = (i) => restoreRoom(home, 'chat-' + i, undefined, recent)
  const first = load(0)
  const second = load(1)
  load(2)
  load(3)
  assert.equal(restoreRoom(home, 'chat-0', ids[0], recent), first)
  assert.equal(restoreRoom(home, 'chat-1', ids[0], recent), undefined)
  load(4)
  load(5)
  assert.equal(recent.size, 4)
  assert.equal(load(0), first)
  const restored = load(1)
  assert.notEqual(restored, second)
  assert.deepEqual(restored.state, second.state)
})

test('native control, ordered updates, stale actions and session-scoped archives', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-native-'))
  const previous = process.env.DSH_POD_HOME
  process.env.DSH_POD_HOME = home
  let dispose, handler
  const routes = new Map()
  function mount() {
    apply({
      commands: {
        register(def) {
          handler = def.handler
        },
      },
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route.fetch)
          },
        },
      },
      on(event, fn) {
        if (event === 'dispose') dispose = fn
      },
    })
  }
  mount()
  t.after(async () => {
    dispose()
    await delay(0)
    if (previous) process.env.DSH_POD_HOME = previous
    else delete process.env.DSH_POD_HOME
    rmSync(home, { recursive: true, force: true })
  })
  const execute = (sessionId, rawInput) =>
    handler({ agent: { followup() {}, session: { id: sessionId, header: { cwd: home } } }, rawInput })
  const call = async (method, payload, signal = AbortSignal.timeout(3000)) => {
    const path = '/api/dsh-pod/' + method
    const response = await routes.get(path)(
      new Request('https://fixture.local' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'first', ...payload }),
        signal,
      }),
    )
    return { ok: response.ok, value: await response.json() }
  }
  const check = await execute('first', 'doctor')
  assert.equal(check.kind, 'success')
  assert.match(check.text, /Local executables/)
  const inspection = (await call('runtimes', {})).value
  assert.equal(inspection.find((entry) => entry.isDefault).id, 'dsh')
  assert.ok(inspection.every((entry) => !('command' in entry) && !('args' in entry)))
  assert.match((await call('watch', {})).value.error, /No mission/)
  assert.ok(execute('first', 'demo').kind === 'success')
  const {
    value: { snapshot },
  } = await call('watch', {})
  const runId = snapshot.run.id
  assert.equal(execute('first', 'demo zh').kind, 'error')
  assert.equal((await call('watch', {})).value.snapshot.posts.length, snapshot.posts.length)
  assert.equal((await call('runtimes', { runId, memberId: 'coordinator' })).ok, true)
  assert.equal((await call('runtimes', { runId, memberId: 'coordinator', sessionId: 'second' })).ok, false)
  assert.equal((await call('runtimes', { runId, memberId: 'constructor' })).ok, false)
  assert.equal(execute('first', 'history').text, 'DSH Pod · History · ' + runId)
  assert.ok(!existsSync(join(home, 'runs', runId, 'board.url')))
  const command = (op) => call('control', { runId, action: { op } })
  assert.equal((await command('pause')).ok, true)
  assert.equal(execute('first', 'Explain the @all handoff to @verifier').kind, 'success')
  const paused = (await call('watch', { view: 'board', runId })).value.snapshot
  assert.equal(paused.run.dispatchPaused, true)
  assert.equal(paused.posts.at(-1).private, true)
  assert.deepEqual(paused.posts.at(-1).to, ['coordinator'])
  assert.deepEqual(paused.traces, {})
  assert.deepEqual(
    (await call('traces', { runId, memberId: 'coordinator' })).value.total,
    paused.traceCounts.coordinator ?? 0,
  )
  const history = (await call('history', {})).value
  assert.deepEqual(
    history.map((item) => item.id),
    [runId],
  )
  assert.equal(history[0].dispatchPaused, true)
  assert.deepEqual((await call('history', { sessionId: 'other' })).value, [])
  assert.equal((await call('traces', { sessionId: 'other', runId, memberId: 'coordinator' })).ok, false)
  assert.equal((await command('resume')).ok, true)
  const current = (await call('watch', { view: 'board', runId })).value.snapshot
  assert.equal(current.run.dispatchPaused, false)
  const watch = call('watch', { cursor: current.seq, runId })
  assert.equal(
    (
      await call('control', {
        runId,
        action: { op: 'post', text: 'private fixture', private: true, to: ['coordinator'] },
      })
    ).ok,
    true,
  )
  const {
    value: { events },
  } = await watch
  assert.equal(events[0].seq, current.seq + 1)
  const fresh = (await call('watch', {})).value.snapshot
  assert.ok(fresh.posts.some((p) => p.private && p.text === 'private fixture'))
  assert.equal((await call('watch', { sessionId: 'other', runId })).ok, false)
  assert.equal((await call('control', { runId: 'old', action: { op: 'stop' } })).ok, false)
  const controller = new AbortController()
  const waiting = call('watch', { cursor: fresh.seq }, controller.signal)
  controller.abort()
  assert.equal((await waiting).ok, false)
  // Unrelated journal writes must not open a listener. Simultaneous CLI
  // launches should all receive the same complete address.
  const directory = join(home, 'runs', runId)
  assert.equal(existsSync(join(directory, 'board.url')), false)
  const addresses = await Promise.all(Array.from({ length: 3 }, () => requestCliBoard(directory)))
  assert.equal(new Set(addresses).size, 1)
  const endpoint = new URL(addresses[0])
  const attached = await fetch(new URL('/api/state', endpoint), {
    headers: { authorization: 'Bearer ' + endpoint.hash.slice(1) },
  })
  assert.equal((await attached.json()).run.id, runId)
  assert.equal((await call('control', { runId, action: { op: 'stop' } })).ok, true)
  dispose()
  mount()
  assert.match(execute('first', 'board').text, new RegExp(runId))
  const archived = (await call('watch', { runId })).value
  assert.equal(archived.done, true)
  assert.equal(archived.snapshot.archive, true)
  assert.equal(archived.snapshot.run.status, 'stopped')
  assert.equal((await call('watch', { runId, view: 'board' })).value.snapshot.hasNewerMission, undefined)
  assert.equal(restoreRoom(home, 'other'), undefined)
  assert.equal((await call('control', { runId, action: { op: 'post', text: 'late' } })).ok, false)
  const next = execute('first', 'demo zh')
  assert.equal(next.kind, 'success')
  assert.ok(!next.text.includes(runId))
  assert.match((await call('watch', {})).value.snapshot.run.task, /搜索结果排序/)
  assert.equal((await call('watch', { runId })).value.snapshot.archive, true)
  const readOnly = (await call('watch', { runId, view: 'board' })).value.snapshot
  assert.equal(readOnly.hasNewerMission, true)
  assert.equal(readOnly.run.id, runId)
  assert.doesNotMatch(JSON.stringify(readOnly), /搜索结果排序/)
  assert.equal((await call('history', {})).value.length, 2)
  assert.equal((await call('traces', { runId, memberId: 'coordinator' })).ok, true)
  assert.equal((await call('control', { runId, action: { op: 'stop' } })).ok, false)
  const backup = randomUUID()
  const backupLog = new Journal(join(home, 'runs', backup))
  backupLog.append({
    seq: 1,
    type: 'run',
    data: {
      id: backup,
      sessionId: 'backup',
      started: 10,
      task: 'Restored work',
      status: 'complete',
      ended: 20,
    },
  })
  backupLog.close()
  const listRestored = () => call('history', { sessionId: 'backup' })
  assert.equal(execute('backup', 'history').text, 'DSH Pod · History')
  assert.equal((await call('watch', { sessionId: 'backup' })).ok, false)
  assert.deepEqual(
    (await listRestored()).value.map((entry) => entry.id),
    [backup],
  )
  const old = await call('watch', { sessionId: 'backup', runId: backup, view: 'board' })
  assert.equal(old.value.snapshot.run.task, 'Restored work')
  assert.equal(old.value.snapshot.archive, true)
  assert.equal(old.value.snapshot.hasNewerMission, undefined)
  assert.equal((await call('watch', { sessionId: 'other', runId: backup })).ok, false)
  const broken = randomUUID()
  const journal = new Journal(join(home, 'runs', broken))
  journal.close()
  writeFileSync(join(home, 'runs', broken, 'events.ndjson'), 'corrupt\n')
  rememberRoom(home, 'backup', { state: { run: { id: broken } } })
  assert.deepEqual(
    (await listRestored()).value.map((entry) => entry.id),
    [backup],
  )
  assert.equal((await call('watch', { sessionId: 'backup', runId: backup, view: 'board' })).ok, true)
  rememberRoom(home, 'unrelated', { state: { run: { id: broken } } })
  assert.equal(execute('unrelated', 'demo').kind, 'success')
  assert.equal(execute('unrelated', 'stop').kind, 'success')
  assert.equal((await call('watch', {})).value.snapshot.run.status, 'active')
})

test('reconnecting at the last journal event replaces an active panel with the interrupted archive', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-reconnect-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const id = randomUUID()
  const event = { seq: 1, type: 'run', data: { id, sessionId: 'chat', status: 'active' } }
  const journal = new Journal(join(home, 'runs', id))
  journal.append(event)
  journal.close()

  const previous = { ...reduceEvent(emptyState(), event), archive: false }
  const board = new NativeBoard(restoreRoom(home, 'chat', id))
  const batch = await board.read(previous.seq, AbortSignal.timeout(1000))
  const current = applyBatch(previous, batch)
  assert.equal(batch.done, true)
  assert.equal(current.archive, true)
  assert.equal(current.run.status, 'interrupted')
  assert.equal(current.seq, previous.seq)
})

test('native watch sleeps while idle, releases on close and resets a cursor outside retained history', async () => {
  const room = Object.assign(new EventEmitter(), { state: emptyState(), running: new Map() })
  room.state.run.status = 'active'
  const board = new NativeBoard(room)
  const signal = AbortSignal.timeout(1000)
  const waiting = board.read(0, signal)
  try {
    assert.equal(room.listenerCount('change'), 2)
    for (let seq = 1; seq <= 320; seq++) {
      room.state.seq = seq
      room.emit('change', { seq, type: 'run', data: { status: 'active' } })
    }
    const reset = await waiting
    assert.equal(reset.snapshot.seq, 320)
    const latest = await board.read(319, signal)
    assert.deepEqual(
      latest.events.map((event) => event.seq),
      [320],
    )
    const idle = board.read(320, signal)
    board.close()
    await assert.rejects(idle, /abort/i)
    assert.equal(room.listenerCount('change'), 0)
  } finally {
    board.close()
  }
})
