import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { boardSnapshot, tracePage } from '../src/board-data.js'
import { applyBatch } from '../src/desktop/live.js'
import { emptyState, packetDecoder, reduceEvent } from '../src/journal-view.js'
import { NativeBoard, registerBoardRoutes } from '../src/native-board.js'
import { serve } from '../src/server.js'
import { traceReader, tracePreview } from '../src/web/trace-reader.js'

function fixture() {
  const room = Object.assign(new EventEmitter(), { state: emptyState(), running: new Map() })
  function add(type, data) {
    const event = { type, data, seq: room.state.seq + 1 }
    reduceEvent(room.state, event)
    room.emit('change', event)
    return event
  }
  add('run', { id: 'mission', status: 'active' })
  add('member', { id: 'writer' })
  add('member', { id: 'reader' })
  add('post', { n: 1, text: 'ready' })
  add('request', { id: 'old', status: 'resolved', choice: 'private' })
  add('request', { id: 'next', status: 'pending' })
  for (let i = 0; i < 96; i++) add('trace', { id: 'writer', turn: i + 1, text: 'long report '.repeat(400) })
  return { room, add }
}

test('compact boards keep order and pending requests without transferring trace content', async () => {
  const { room, add } = fixture()
  const board = new NativeBoard(room)
  const signal = AbortSignal.timeout(1000)
  const { snapshot } = await board.read(undefined, signal, 'board')
  const full = (await board.read(undefined, signal)).snapshot
  assert.equal(full.traces.writer.length, 96)
  assert.equal(Object.keys(full.requests).length, 2)
  assert.ok(JSON.stringify(snapshot).length < JSON.stringify(full).length / 100)
  assert.deepEqual(snapshot.traceCounts, { writer: 96 })
  assert.deepEqual(snapshot.posts, full.posts)
  assert.deepEqual(Object.keys(snapshot.requests), ['next'])
  add('trace', { id: 'writer', turn: 97, text: 'very long report' })
  add('trace', { id: 'reader', turn: 1, text: 'another long report' })
  add('request', { id: 'next', status: 'resolved', choice: 'private' })
  const delta = await board.read(snapshot.seq, signal, 'board')
  assert.doesNotMatch(JSON.stringify(delta), /private|report/)
  assert.match(JSON.stringify(await board.read(snapshot.seq, signal)), /private/)
  const next = applyBatch(snapshot, delta)
  assert.deepEqual(snapshot.traceCounts, { writer: 96 })
  assert.deepEqual(Object.keys(snapshot.requests), ['next'])
  assert.deepEqual(next, structuredClone(boardSnapshot(room, false, 'board')))
  assert.deepEqual(next.traceCounts, { writer: 97, reader: 1 })
  assert.deepEqual(next.requests, {})
  board.close()
})

test('compact snapshots and updates link to a fork source without copying its prompt history', async () => {
  const { room, add } = fixture()
  const board = new NativeBoard(room)
  const signal = AbortSignal.timeout(1000)
  const { snapshot } = await board.read(undefined, signal, 'board')
  const forkContext = { from: 'writer', brief: 'inherited assignment', history: [{ text: 'prior post' }] }
  add('member', { id: 'reviewer', forkContext })
  add('member', { id: 'reviewer', status: 'queued' })
  const batch = await board.read(snapshot.seq, signal, 'board')
  const current = (await board.read(undefined, signal, 'board')).snapshot
  assert.deepEqual(applyBatch(snapshot, batch), current)
  assert.deepEqual(current.members.reviewer.forkContext, { from: 'writer' })
  assert.doesNotMatch(JSON.stringify(batch), /inherited assignment|prior post/)
  assert.deepEqual((await board.read(undefined, signal)).snapshot.members.reviewer.forkContext, forkContext)
  assert.deepEqual((await board.read(snapshot.seq, signal)).events[0].data.forkContext, forkContext)
  assert.equal(room.state.members.reviewer.forkContext.history[0].text, 'prior post')
  board.close()
})

test('history pages are bounded, stable under append, and scoped to the requested member', () => {
  const { room, add } = fixture()
  const page = (options) => tracePage(room, { memberId: 'writer', ...options })
  const last = page()
  assert.deepEqual([last.start, last.records.length, last.total], [56, 40, 96])
  add('trace', { id: 'writer', turn: 97 })
  assert.equal(page({ before: last.start }).records.at(-1).turn, 56)
  assert.equal(page({ before: 16 }).records.length, 16)
  assert.equal(page({ after: 96 }).records[0].turn, 97)
  assert.equal(page({ memberId: 'reader' }).total, 0)
  for (const query of [
    { before: -1 },
    { after: 99 },
    { before: '10' },
    { after: 1.5 },
    { memberId: 'toString' },
  ])
    assert.throws(() => page(query))
})

test('native trace reads require the correct session and run even for an archive', async () => {
  const { room } = fixture()
  const routes = {}
  const board = new NativeBoard({ state: room.state })
  registerBoardRoutes(
    {
      connection: {
        fetch: {
          register: ({ path, fetch }) => {
            routes[path] = fetch
          },
        },
      },
    },
    (sessionId) => (sessionId === 'ours' ? board : undefined),
  )
  const read = (opts) =>
    routes['/api/dsh-pod/traces'](
      new Request('https://fixture.local/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runId: 'mission', sessionId: 'ours', memberId: 'writer', ...opts }),
      }),
    )
  assert.equal((await (await read({ before: 8 })).json()).records.length, 8)
  assert.equal((await read({ runId: 'other' })).status, 400)
  assert.equal((await read({ sessionId: 'theirs' })).status, 400)
  assert.equal((await read({ runId: null })).status, 400)
  board.close()
})

test('loopback archive offers read-only, authenticated trace pages and a small run probe', async (t) => {
  const { room } = fixture()
  const board = await serve(room, { archive: true })
  t.after(() => board.close())
  const headers = { authorization: 'Bearer ' + new URL(board.url).hash.slice(1) }
  const read = (path, init) => fetch(new URL(path, board.url), { headers, ...init })
  const opts = { method: 'POST', body: JSON.stringify({ memberId: 'writer' }) }
  assert.equal((await read('/api/traces', { ...opts, headers: {} })).status, 401)
  assert.equal((await read('/api/control', opts)).status, 404)
  assert.deepEqual(await (await read('/api/run')).json(), { id: 'mission', status: 'active' })
  assert.equal((await (await read('/api/traces', opts)).json()).records.length, 40)
  const { snapshot } = await (await read('/api/live?view=board')).json()
  assert.equal(snapshot.archive, true)
  assert.deepEqual(snapshot.traces, {})
  assert.equal(snapshot.traceCounts.writer, 96)
})

test('open history coalesces incoming activity, keeps page boundaries and retries a failed load', async () => {
  const { room, add } = fixture()
  const pages = [],
    requests = []
  let offline = true
  const reader = traceReader(
    async (range) => {
      requests.push(range)
      if (offline) throw new Error('Offline')
      return tracePage(room, { memberId: 'writer', ...range })
    },
    (page) => pages.push(page),
  )
  reader.update(96)
  await tick()
  assert.equal(pages.at(-1).error, 'Offline')
  offline = false
  await reader.retry()
  const earlier = reader.earlier()
  for (let i = 97; i <= 102; i++) {
    add('trace', { id: 'writer', turn: i })
    reader.update(i)
  }
  await earlier
  await tick()
  assert.equal(requests.length, 4)
  assert.deepEqual(requests.at(-1), { after: 96 })
  assert.deepEqual(
    pages.at(-1).records.map((e) => e.turn),
    Array.from({ length: 86 }, (_, i) => i + 17),
  )
  reader.close()
  reader.update(103)
  assert.equal(requests.length, 4)
})

test('closing the history does not publish a late reply to the next member', async () => {
  const reply = Promise.withResolvers()
  const pages = []
  const reader = traceReader(
    () => reply.promise,
    (page) => pages.push(page),
  )
  reader.update(3)
  reader.close()
  reply.resolve({ start: 0, total: 3, records: [] })
  await tick()
  assert.equal(pages.length, 1)
  assert.equal(pages[0].busy, true)
})

test('a large initial board can still receive events while the snapshot is draining', async (t) => {
  const { room, add } = fixture()
  room.directory = mkdtempSync(join(tmpdir(), 'pod-stream-'))
  const board = await serve(room)
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    board.close()
    rmSync(room.directory, { recursive: true, force: true })
  })
  for (let i = 0; i < 96; i++) add('post', { text: 'x'.repeat(64000) })
  const response = await fetch(new URL('/api/live?view=board', board.url), {
    headers: { authorization: 'Bearer ' + new URL(board.url).hash.slice(1) },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
  })
  const last = add('member', { id: 'writer', status: 'working' })
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let tail = ''
  for (;;) {
    const { value, done } = await reader.read()
    assert.ok(!done, 'stream closed during initial snapshot')
    tail = (tail + value).slice(-512)
    if (tail.includes('"event":') && tail.endsWith('\n')) break
  }
  assert.deepEqual(JSON.parse(tail.trimEnd().split('\n').at(-1)).event, last)
})

test('stream packets can straddle decoded chunks without losing or duplicating events', () => {
  const packets = [
    { snapshot: { text: '多字节 👋\n'.repeat(500) } },
    ...[1, 2, 3].map((seq) => ({ event: { seq } })),
  ]
  const input = packets.map((packet) => JSON.stringify(packet) + '\n').join('')
  for (const size of [1, 17, 1024, input.length]) {
    const read = packetDecoder(),
      actual = []
    for (let i = 0; i < input.length; i += size) actual.push(...read(input.slice(i, i + size)))
    assert.deepEqual(actual, packets)
    assert.throws(() => [...read('broken\n')], SyntaxError)
  }
})

test('large bursts keep the current page, bound live growth and allow an explicit jump across the gap', async () => {
  const { room, add } = fixture()
  const pages = []
  let loads = 0
  const reader = traceReader(
    async (range) => {
      loads++
      return tracePage(room, { memberId: 'writer', ...range })
    },
    (page) => pages.push(page),
  )
  reader.update(96)
  await tick()
  await reader.earlier()
  for (let turn = 97; turn <= 300; turn++) {
    add('trace', { id: 'writer', turn })
    reader.update(turn)
  }
  await tick()
  assert.equal(pages.at(-1).held, true)
  assert.ok(pages.at(-1).records.length <= 120)
  assert.equal(pages.at(-1).records[0].turn, 17)
  assert.equal(loads, 3)
  await reader.latest()
  assert.equal(pages.at(-1).held, false)
  assert.deepEqual(
    pages.at(-1).records.map((e) => e.turn),
    Array.from({ length: 40 }, (_, i) => 261 + i),
  )
  reader.update(301) // Delayed stream count with no matching history response.
  await tick()
  assert.equal(pages.at(-1).held, true)
  assert.equal(loads, 5)
  reader.close()
})

test('trace summaries show intent, preserve unfamiliar replies and bound extremely long text', () => {
  const preview = (text) => tracePreview({ kind: 'reply', text }, (key) => key)
  assert.equal(preview('{"op":"ask","text":"Which version?"}'), 'question · Which version?')
  assert.equal(
    preview('{"actions":[{"op":"post","to":["qa"],"text":"Read it."}]}'),
    'postAction · @qa · Read it.',
  )
  assert.equal(preview('{"actions":[]}'), 'waiting')
  for (const raw of [
    'plain text',
    '{"op":"future"}',
    '{"actions":[null]}',
    '{"op":"post","to":"missing"}',
    '{',
  ]) {
    assert.equal(preview(raw), raw)
  }
  assert.equal(preview('x'.repeat(30000)).length, 481)
})

test('native and CLI boards scope approval pages and accept escaped messages through the full text limit', async (t) => {
  const { room } = fixture()
  const routes = {}
  room.directory = mkdtempSync(join(tmpdir(), 'pod-approval-'))
  const accepted = []
  room.approvalPage = ({ id, page }) => ({ detail: id + ':' + page })
  room.post = (from, to, text) => accepted.push(text)
  const board = new NativeBoard(room)
  registerBoardRoutes(
    {
      connection: {
        fetch: {
          register: ({ path, fetch }) => {
            routes[path] = fetch
          },
        },
      },
    },
    (sessionId) => (sessionId === 'ours' ? board : undefined),
  )
  const server = await serve(room)
  t.after(() => {
    server.close()
    board.close()
    rmSync(room.directory, { recursive: true, force: true })
  })
  const post = (body) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const call = (method, args) =>
    routes['/api/dsh-pod/' + method](
      new Request('https://fixture.local/', post({ runId: 'mission', sessionId: 'ours', ...args })),
    )
  const local = (method, args, auth = true) => {
    const init = post(args)
    if (auth) init.headers.authorization = 'Bearer ' + new URL(server.url).hash.slice(1)
    return fetch(new URL('/api/' + method, server.url), init)
  }
  const query = { id: 'next', page: 1 }
  assert.equal((await call('approval', { ...query, sessionId: 'other' })).status, 400)
  assert.equal((await call('approval', { ...query, runId: 'older' })).status, 400)
  assert.equal((await call('approval', { ...query, runId: null })).status, 400)
  assert.equal((await local('approval', query, false)).status, 401)
  for (const res of [await call('approval', query), await local('approval', query)])
    assert.equal((await res.json()).detail, 'next:1')

  const action = { op: 'post', text: '\u0001'.repeat(64_000) }
  assert.ok((await call('control', { action })).ok)
  assert.ok((await local('control', action)).ok)
  assert.deepEqual(accepted, [action.text, action.text])
  action.text = 'a'.repeat(410_000)
  assert.equal((await call('control', { action })).status, 413)
  assert.equal((await local('control', action)).status, 413)
})
