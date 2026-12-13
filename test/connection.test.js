import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { boardClient } from '../src/web/connection.js'
import { emptyState } from '../src/journal-view.js'

function start(t, respond, token = 'local') {
  const calls = [],
    events = [],
    statuses = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([path, init])
    return respond(path, init)
  })
  const client = boardClient({
    token,
    t: (key) => key,
    receive: (state, type) => events.push([state.seq, type]),
    status: (name) => statuses.push(name),
  })
  t.after(() => client.close())
  return { client, events, statuses, calls }
}

const encode = (packet) => new TextEncoder().encode(JSON.stringify(packet) + '\n')
const snapshot = (seq, archive = false) => ({ snapshot: { ...emptyState(), seq, archive } })

test('a sequence gap discards the broken stream and a manual retry starts a fresh snapshot', async (t) => {
  let stream,
    cancelled = 0
  const { client, events, statuses, calls } = start(t, async (path) => {
    if (path === '/api/control') throw new Error('Lost response')
    return new Response(
      new ReadableStream({
        start(controller) {
          stream = controller
        },
        cancel() {
          cancelled++
        },
      }),
    )
  })
  const first = client.connect()
  stream.enqueue(encode(snapshot(30)))
  stream.enqueue(encode({ event: { type: 'post', seq: 31, data: { n: 1 } } }))
  await tick()
  await assert.rejects(client.control({ op: 'pause' }), /Lost response/)
  stream.enqueue(encode({ event: { type: 'post', seq: 33, data: { n: 3 } } }))
  await first
  assert.equal(cancelled, 1)
  assert.deepEqual(events, [
    [30, 'snapshot'],
    [31, 'post'],
  ])
  assert.deepEqual(statuses, ['connected', 'reconnecting'])
  await assert.rejects(client.control({ op: 'pause' }), /noConnection/)
  const next = client.retry()
  stream.enqueue(encode(snapshot(34, true)))
  stream.close()
  await next
  assert.deepEqual(events.at(-1), [34, 'snapshot'])
  assert.equal(statuses.at(-1), 'archive')
  assert.equal(calls.length, 3)
  assert.equal(calls.filter(([path]) => path === '/api/control').length, 1)
  assert.ok(calls.every(([, options]) => options.headers.Authorization === 'Bearer local'))
  await assert.rejects(client.control({ op: 'resume' }), /noConnection/)
})

test('missing and expired credentials do not open a reconnect loop', async (t) => {
  const absent = start(t, assert.fail, '')
  await absent.client.connect()
  assert.deepEqual(absent.statuses, ['linkRequired'])
  assert.equal(absent.calls.length, 0)
  const expired = start(t, () => new Response(null, { status: 401 }))
  await expired.client.connect()
  await expired.client.retry()
  assert.deepEqual(expired.statuses, ['linkExpired'])
  assert.equal(expired.calls.length, 1)
})
