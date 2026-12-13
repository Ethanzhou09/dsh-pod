// Compare both supported snapshot formats and journal readers on identical
// input. Byte counts and equivalence are deterministic. Timings are descriptive.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { boardSnapshot, tracePage } from '../src/board-data.js'
import { Journal, openArchive, readJournal, reduceEvent, emptyState } from '../src/journal.js'
import { NativeBoard } from '../src/native-board.js'

const dir = mkdtempSync(join(tmpdir(), 'pod-board-bench-'))
const path = join(dir, 'events.ndjson')
function fixture() {
  const journal = new Journal(dir, { track: true })
  let seq = 0
  const time = 1800000000000
  function add(type, data) {
    journal.append({ seq: ++seq, time, type, data })
  }
  try {
    const members = ['coordinator', 'verifier', 'indexer', 'fixtures']
    add('run', { id: 'test', started: time, task: 'Validate the search index', status: 'active' })
    for (const id of members) add('member', { id, agent: 'fixture', status: 'waiting' })
    for (let i = 0; i < 1200; i++) {
      add('post', {
        n: i + 1,
        from: members[i % 4],
        to: [members[(i + 1) % 4]],
        time,
        private: false,
        kind: 'message',
        text: 'Rechecked fixture ' + i + ' and verified stable ordering of the search results.',
      })
    }
    for (let i = 0; i < 4000; i++) {
      add('trace', {
        id: members[i % 4],
        turn: i + 1,
        time,
        kind: i % 5 ? 'tool' : 'reply',
        text: i % 5 ? 'read src/search/index.ts' : 'x'.repeat(8192),
      })
    }
    add('run', { status: 'complete', ended: time + 60000, result: 'Verified' })
  } finally {
    journal.close()
  }
  return journal.view
}

async function trial(compact) {
  global.gc?.()
  const heap = process.memoryUsage().heapUsed
  const started = performance.now()
  const room = compact ? openArchive(path) : { state: readJournal(path).reduce(reduceEvent, emptyState()) }
  const loaded = performance.now()
  const board = new NativeBoard(room)
  const batch = await board.read(undefined, new AbortController().signal, compact ? 'board' : undefined)
  const bytes = Buffer.byteLength(JSON.stringify(batch))
  const ready = performance.now()
  const page = tracePage(room, { memberId: 'indexer' })
  const opened = performance.now()
  global.gc?.()
  const retained = process.memoryUsage().heapUsed - heap
  assert.deepEqual(batch.snapshot.posts, room.state.posts)
  assert.equal(page.total, 1000)
  assert.equal(page.records.length, 40)
  assert.equal(page.records.at(-1).turn, 3999)
  board.close()
  return { bytes, load: loaded - started, encode: ready - loaded, page: opened - ready, retained }
}

const median = (rows, key) => rows.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
try {
  const tracked = fixture()
  const archive = openArchive(path)
  const original = readJournal(path).reduce(reduceEvent, emptyState())
  assert.deepEqual(
    structuredClone(boardSnapshot(archive, true)),
    structuredClone(boardSnapshot({ state: original }, true)),
  )
  for (const [memberId, records] of Object.entries(original.traces)) {
    assert.deepEqual(tracked.traceIndex.recent[memberId], records.filter((r) => r.kind === 'reply').slice(-4))
    const pages = []
    for (let before = records.length; before > 0; ) {
      const page = tracePage(archive, { memberId, before })
      assert.deepEqual(tracePage(tracked, { memberId, before }), page)
      pages.unshift(...page.records)
      before = page.start
    }
    assert.deepEqual(pages, records)
  }
  const samples = { full: [], indexed: [] }
  for (let i = 0; i <= 7; i++) {
    for (const name of i % 2 ? ['full', 'indexed'] : ['indexed', 'full']) {
      const result = await trial(name === 'indexed')
      if (i) samples[name].push(result)
    }
  }
  console.log(
    process.version,
    process.platform,
    process.arch,
    '· 1,200 posts · 800 × 8 KiB replies · 3,200 tool records',
  )
  console.log('7 alternating pairs after warm-up · medians · local replay and first native response')
  for (const [name, rows] of Object.entries(samples)) {
    const ms = (field) => median(rows, field).toFixed(2) + ' ms'
    const heap = global.gc
      ? ' · host + snapshot heap ' + (median(rows, 'retained') / 1e6).toFixed(2) + ' MB'
      : ''
    console.log(
      name,
      median(rows, 'bytes'),
      'bytes · load',
      ms('load'),
      '· encode',
      ms('encode'),
      '· first page',
      ms('page') + heap,
    )
  }
  const ratio = median(samples.indexed, 'bytes') / median(samples.full, 'bytes')
  console.log('Initial response reduction', ((1 - ratio) * 100).toFixed(1) + '%')
  if (process.argv.includes('--check'))
    assert.ok(ratio < 0.1, 'Trace bodies should stay out of the compact response')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
