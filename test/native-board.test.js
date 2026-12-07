import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { apply } from '../src/plugin.js'
import { requestCliBoard } from '../src/cli-attach.js'
import { applyBatch } from '../src/desktop/live.js'
import { emptyState, Journal, reduceEvent } from '../src/journal.js'
import { NativeBoard, restoreRoom } from '../src/native-board.js'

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
    await delay(1200)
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
  assert.ok(execute('first', 'demo').kind === 'success')
  const {
    value: { snapshot },
  } = await call('watch', {})
  const runId = snapshot.run.id
  assert.ok(!existsSync(join(home, 'runs', runId, 'board.url')))
  const watch = call('watch', { cursor: snapshot.seq, runId })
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
  assert.equal(events[0].seq, snapshot.seq + 1)
  const fresh = (await call('watch', {})).value.snapshot
  assert.ok(fresh.posts.some((p) => p.private && p.text === 'private fixture'))
  assert.equal((await call('watch', { sessionId: 'other', runId })).ok, false)
  assert.equal((await call('control', { runId: 'old', action: { op: 'stop' } })).ok, false)
  const controller = new AbortController()
  const waiting = call('watch', { cursor: fresh.seq }, controller.signal)
  controller.abort()
  assert.equal((await waiting).ok, false)
  const endpoint = new URL(await requestCliBoard(join(home, 'runs', runId)))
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
  assert.equal(restoreRoom(home, 'other'), undefined)
  assert.equal((await call('control', { runId, action: { op: 'post', text: 'late' } })).ok, false)
  const next = execute('first', 'demo')
  assert.equal(next.kind, 'success')
  assert.ok(!next.text.includes(runId))
  assert.equal((await call('watch', { runId })).value.snapshot.archive, true)
  assert.equal((await call('control', { runId, action: { op: 'stop' } })).ok, false)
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
