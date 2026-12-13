import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { findRun, listMissions, readReportState } from '../src/history.js'
import { boardSnapshot, tracePage } from '../src/board-data.js'
import { Journal, emptyState, openArchive, readJournal, reduceEvent } from '../src/journal.js'
import { missionReport } from '../src/report.js'
import { dictionaries } from '../src/desktop/locale.js'

const bin = fileURLToPath(new URL('../bin/pod.js', import.meta.url))
const first = 'fa000001-0000-4000-a000-000000000000'
const second = 'fa000002-0000-4000-a000-000000000000'
const other = 'ef000003-0000-4000-a000-000000000000'
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'pod-records-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const path = (id) => join(home, 'runs', id, 'events.ndjson')
  function write(id, sessionId, started, task, complete) {
    const journal = new Journal(join(home, 'runs', id))
    let seq = 0
    const add = (type, data) => journal.append({ type, data, seq: ++seq, time: started })
    add('run', { id, status: 'active', started, task, cwd: '/private-dir' })
    add('member', {
      id: 'author',
      agent: 'pi',
      status: 'approval',
      role: 'worker',
      turns: 1,
      worktree: 'private-worktree',
      error: 'secret-diagnostic',
      activity: 'raw-activity',
    })
    add('run', { sessionId, dispatchPaused: !complete })
    add('post', { n: 1, from: 'author', to: ['verifier'], text: 'Both checks passed', kind: 'message' })
    add('post', { n: 2, from: 'user', to: ['author'], text: 'secret-dm', private: true, kind: 'message' })
    add('post', { n: 3, from: 'system', to: [], text: 'secret-legacy-diagnostic', kind: 'error' })
    add('post', { n: 4, from: 'verifier', to: ['coordinator'], text: 'Verified evidence', kind: 'verified' })
    add('request', { id: 'pending', status: 'pending', detail: 'secret-approval', member: 'author' })
    add('trace', { id: 'author', text: 'secret-tool-input'.repeat(6000) })
    if (complete)
      add('run', {
        status: 'complete',
        ended: started + 10,
        result: 'Ready \n![image](https://example.invalid)',
      })
    journal.close()
    appendFileSync(path(id), '{"type":"run","data":{"id":"torn')
  }
  write(first, 'ours', 1000, 'Review\n  sorting', true)
  write(second, 'ours', 2000, '检查排序', false)
  write(other, 'another', 3000, 'Other conversation', true)
  return {
    home,
    path,
    cli: (...args) =>
      execFileSync(process.execPath, [bin, ...args], {
        encoding: 'utf8',
        env: { ...process.env, DSH_POD_HOME: home },
        stdio: 'pipe',
      }),
  }
}

test('history only lists verified session owners and distinguishes live, interrupted and unconfirmed runs', async (t) => {
  const { home } = fixture(t)
  const currentRun = {
    id: second,
    task: 'Live task',
    sessionId: 'ours',
    started: 2000,
    status: 'active',
    dispatchPaused: true,
  }
  const view = await listMissions(home, { sessionId: 'ours', currentRun })
  assert.equal(view[0].task, 'Live task')
  assert.deepEqual(await listMissions(home, { sessionId: 'unknown', currentRun }), [])
  assert.deepEqual(
    view.map((r) => r.id),
    [second, first],
  )
  assert.equal(view[0].dispatchPaused, true)
  assert.equal(view[1].task, 'Review sorting')
  assert.equal((await listMissions(home, { sessionId: 'ours' }))[0].status, 'interrupted')
  assert.equal((await listMissions(home))[1].status, 'unfinished')
  assert.deepEqual(await listMissions(home, { sessionId: 'unknown' }), [])
  assert.doesNotMatch(JSON.stringify(view), /Other conversation|sessionId|secret|private-dir|Ready/)
  await assert.rejects(listMissions(home, { signal: AbortSignal.abort() }), /abort/i)
})

test('archives do not present a crashed approval, queued activity or scheduling controls as live', (t) => {
  const { path } = fixture(t)
  const log = path(second)
  const original = readFileSync(log)
  const state = openArchive(log).state
  assert.equal(state.run.dispatchPaused, false)
  assert.equal(state.run.status, 'interrupted')
  assert.equal(state.members.author.status, 'interrupted')
  assert.equal(state.members.author.activity, '')
  assert.equal(state.requests.pending.status, 'cancelled')
  const snapshot = openArchive(log, { standalone: true }).state
  assert.equal(snapshot.run.status, 'snapshot')
  assert.deepEqual(original, readFileSync(log))
})

test('live decisions, compact snapshots and archived history agree across interleaved approvals', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pod-requests-'))
  const journal = new Journal(dir, { track: true })
  t.after(() => {
    journal.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const path = join(dir, 'events.ndjson')
  const { view } = journal
  const add = (type, data) => journal.append({ type, data, seq: view.state.seq + 1 })
  const request = (id, data) => add('request', { id, ...data })
  add('run', { id: 'run', status: 'active' })
  request('tool', { member: 'worker', detail: '权限🪸'.repeat(18_000), status: 'pending' })
  request('question', { member: 'coordinator', title: '继续吗？', kind: 'question', status: 'pending' })
  const question = view.state.requests.question
  request('later', { member: 'worker', status: 'pending', detail: '未处理' })
  request('question', { status: 'resolved', choice: '请继续' })
  request('tool', { status: 'resolved', choice: null })
  const expected = readJournal(path).reduce(reduceEvent, emptyState())
  assert.deepEqual(question, expected.requests.question)
  assert.deepEqual([...view.pendingRequests.keys()], ['later'])
  assert.deepEqual(view.state.requests, expected.requests)
  assert.deepEqual(view.state.requests, boardSnapshot(view, false).requests)
  assert.equal(view.state.seq, expected.seq)
  journal.close()
  const archive = openArchive(path)
  expected.requests.later.status = 'cancelled'
  assert.deepEqual(archive.state.requests, expected.requests)
  assert.equal(view.state.requests.later.status, 'pending')
  // No completed decision should be fetched while serving a compact board.
  truncateSync(path)
  assert.deepEqual(boardSnapshot(view, false, 'board').requests, { later: view.pendingRequests.get('later') })
  assert.deepEqual(boardSnapshot(archive, true, 'board').requests, {})
  assert.throws(() => archive.state.requests, /journal changed/)
})

test('public Markdown has the same selection in the client and CLI without private or diagnostic data', async (t) => {
  const { home, path, cli } = fixture(t)
  const state = await readReportState(await findRun(home, 'fa000001'))
  const tEn = (key) => dictionaries.en[key]
  const report = missionReport(state, tEn)
  assert.equal(report, missionReport(openArchive(path(first)).state, tEn))
  assert.equal(report, cli('report', first))
  assert.match(report, /Ready/)
  assert.doesNotMatch(report, /Offline demo/)
  assert.match(missionReport({ ...state, run: { ...state.run, demo: true } }, tEn), /Offline demo/)
  assert.match(report, /\n    !\[image\]/)
  assert.match(report, /Both checks passed/)
  assert.match(report, /Verified evidence/)
  assert.doesNotMatch(report, /secret|private|raw-activity|ours|undefined/)
  assert.match(cli('report', 'FA000002'), /协作报告/)
  assert.equal(Object.keys(state.traces).length, 0)
  assert.equal(Object.keys(state.requests).length, 0)
  assert.ok(!state.posts.some((p) => p.private))
})

test('CLI lists useful summaries, rejects ambiguous prefixes and tolerates an unrelated corrupt log', async (t) => {
  const { cli, path, home } = fixture(t)
  appendFileSync(path(other), '{"type":"run",bad}\n')
  assert.deepEqual(
    JSON.parse(cli('list', '--json')).map((item) => item.id),
    [second, first],
  )
  assert.match(cli('list'), /complete\s+Review sorting/)
  await assert.rejects(findRun(home, 'fa'), /Ambiguous/)
  await assert.rejects(findRun(home, '../'), /No matching/)
  assert.throws(() => cli('report', 'fa'), /Ambiguous/)
})

test('archive offsets survive UTF-8 boundaries, interleaved members and torn final events', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pod-archive-pages-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'events.ndjson')
  const journal = new Journal(dir)
  const events = []
  const add = (type, data) => {
    const event = { type, data, seq: events.length + 1, time: 100 }
    journal.append(event)
    events.push(event)
  }
  add('run', { id: first, status: 'complete' })
  for (const id of ['author', 'verifier', 'unused']) add('member', { id })
  for (let i = 0; i < 100; i++) {
    const text = i === 6 ? '验收👩‍💻'.repeat(30000) : '汉字'.repeat(333) + '\nRow ' + i
    add('trace', { id: i % 2 ? 'author' : 'verifier', text, turn: i })
  }
  journal.close()
  appendFileSync(path, '{"type":"trace","data":{"text":"未写完')
  const archive = openArchive(path)
  assert.deepEqual(readJournal(path), events)
  assert.equal(archive.state.seq, events.length)
  const snapshot = structuredClone(boardSnapshot(archive, true, 'board'))
  assert.deepEqual(snapshot.traceCounts, { author: 50, verifier: 50 })
  const last = tracePage(archive, { memberId: 'verifier' })
  const previous = tracePage(archive, { memberId: 'verifier', before: last.start })
  const expected = events.filter((e) => e.type === 'trace' && e.data.id === 'verifier').map((e) => e.data)
  assert.deepEqual([...previous.records, ...last.records], expected)
  assert.deepEqual(structuredClone(boardSnapshot(archive, true)).traces.verifier, expected)
  assert.deepEqual(tracePage(archive, { memberId: 'unused' }).records, [])
  truncateSync(path)
  assert.throws(() => tracePage(archive, { memberId: 'author' }), /journal changed/)
})

test('history falls back to a complete scan for large missions and outcomes, and never guesses a session', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-history-ranges-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const large = '搜索 👋'.repeat(5000)
  for (const [id, task, result, sessionId] of [
    [first, large, 'Done', 'ours'],
    [second, 'Second', large, 'ours'],
    [other, large, large, 'other'],
  ]) {
    const journal = new Journal(join(home, 'runs', id))
    journal.append({ type: 'run', data: { id, started: 5, task, status: 'active' } })
    journal.append({ type: 'post', data: { n: 1, kind: 'mission', text: task } })
    journal.append({ type: 'run', data: { sessionId } })
    journal.append({ type: 'trace', data: { id: 'worker', text: large } })
    journal.append({ type: 'run', data: { status: 'complete', ended: 10, result } })
    journal.close()
  }
  const matches = await listMissions(home, { sessionId: 'ours' })
  assert.deepEqual(matches.map((item) => item.id).sort(), [first, second])
  assert.equal(
    matches.every((item) => item.status === 'complete' && item.ended === 10),
    true,
  )
})

test('the implicit CLI selection agrees with list after a backup is restored or a log is damaged', async (t) => {
  const { home, path, cli } = fixture(t)
  const old = 'b1000000-0000-4000-abcd-000000000000'
  const backup = new Journal(join(home, 'runs', old))
  backup.append({
    type: 'run',
    seq: 1,
    data: { id: old, started: 100, status: 'complete', task: 'Restored' },
  })
  backup.close()
  assert.equal((await findRun(home)).id, other)
  assert.equal(cli('report'), cli('report', other))
  appendFileSync(path(other), '{"type":"run",bad}\n')
  assert.equal((await findRun(home)).id, second)
  assert.equal(cli('report'), cli('report', second))
  rmSync(join(home, 'runs'), { recursive: true })
  assert.equal(cli('list', '--json').trim(), '[]')
  assert.match(cli('list'), /dsh-pod demo/)
  await assert.rejects(findRun(home), /No matching mission/)
})
