import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { Room } from '../src/room.js'
import { readConfig } from '../src/config.js'
import { demoRunner, demoTask } from '../src/demo.js'
import { readJournal, reduceEvent, emptyState } from '../src/journal.js'
import { buildPrompt, parseTurn } from '../src/protocol.js'

export async function until(check, ms = 2000) {
  const limit = Date.now() + ms
  while (!check()) {
    if (Date.now() > limit) throw new Error('Condition timed out')
    await delay(3)
  }
}
function make(t, runner, overrides = {}) {
  const home = mkdtempSync(join(tmpdir(), 'pod-test-'))
  const room = new Room({
    task: demoTask,
    cwd: home,
    home,
    runner,
    config: { ...readConfig(home), ...overrides },
  })
  t.after(async () => {
    room.close()
    await until(() => !room.running.size)
    rmSync(home, { recursive: true, force: true })
  })
  return room
}
const wait = async () => '{"actions":[]}'
test('a coordinator reply in the desktop conversation can name a worker without waking it or publishing the reply', async (t) => {
  const room = make(t, wait)
  room.emitData('run', { sessionId: 'chat' })
  await room.spawnWorkers({ id: 'scout', brief: 'Inspect the fixture' })
  const p = room.act(room.member('coordinator'), { op: 'post', to: ['user'], text: 'Ask @scout later' })
  assert.deepEqual(p.to, ['user'])
  assert.equal(p.private, true)
  assert.equal(p.kind, 'reply')
  assert.doesNotMatch(buildPrompt(room, room.member('scout'), []), /Ask @scout later/)
})
test('mixed team hands a defect back, verifies the fix and records the final result', async (t) => {
  const room = make(t, demoRunner(4))
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.member('indexer').turns, 2)
  assert.equal(room.member('fixtures').agent, 'agy')
  assert.equal(room.member('indexer').agent, 'pi')
  assert.equal(room.member('monitor').turns, 0)
  assert.match(room.state.run.result, /regression cases passed/)
  const replay = readJournal(join(room.directory, 'events.ndjson')).reduce(reduceEvent, emptyState())
  assert.deepEqual(replay, room.state)
})
test('limits concurrency and serializes a member mailbox, including arrivals mid-turn', async (t) => {
  let peak = 0,
    active = 0
  const seen = []
  const room = make(
    t,
    async ({ member, inbox }) => {
      peak = Math.max(peak, ++active)
      seen.push([member.id, inbox.map((p) => p.text)])
      await delay(8)
      active--
      return '{"actions":[]}'
    },
    { concurrency: 2 },
  )
  await room.spawnWorkers({ id: 'doc', count: 3, brief: 'Check docs.' })
  await until(() => room.member('doc-1').status === 'working')
  room.post('user', ['doc'], 'Review links')
  await until(() => room.running.size === 0 && room.queue.size === 0)
  assert.equal(peak, 2)
  assert.ok(seen.some(([id, items]) => id === 'doc-1' && items.includes('Review links')))
  const turns = room.member('doc-1').turns
  await delay(15)
  assert.equal(room.member('doc-1').turns, turns)
})
test('DMs do not mention other members or leak into their prompts or forks', async (t) => {
  const room = make(t, wait)
  await room.spawnWorkers({ id: 'one', brief: 'A' })
  room.post('user', ['one'], 'Private note @verifier', { private: true })
  await room.spawnWorkers({ id: 'two', brief: 'B', fork: 'one' })
  assert.doesNotMatch(buildPrompt(room, room.member('two'), []), /Private note/)
  assert.equal(room.inboxes.get('verifier').length, 0)
  room.retire('one')
  assert.throws(() => room.post('user', ['one'], 'Ping', { private: true }))
  await assert.rejects(() => room.spawnWorkers({ id: 'one', brief: 'Reuse' }))
})
test('failure parks the member until explicitly woken, monitor alerts once', async (t) => {
  const room = make(
    t,
    async () => {
      throw new Error('quota exhausted')
    },
    { stallMs: 8 },
  )
  await until(() => room.state.posts.some((p) => p.kind === 'stall'))
  await delay(20)
  assert.equal(room.member('coordinator').turns, 1)
  assert.equal(room.member('coordinator').status, 'paused')
  room.switchMember('coordinator', { agent: 'pi' })
  await until(() => room.member('coordinator').turns === 2)
  assert.equal(room.member('coordinator').agent, 'pi')
})
test('verification must follow the last worker result and pending work', async (t) => {
  const room = make(t, wait)
  await room.spawnWorkers({ id: 'author', brief: 'Implement' })
  await until(() => !room.running.size && !room.queue.size)
  room.post('author', ['verifier'], 'First version')
  room.act(room.member('verifier'), { op: 'pass', text: 'Checked' }, room.revision)
  room.post('author', ['verifier'], 'Correction')
  room.act(room.member('coordinator'), { op: 'finish', text: 'Done' })
  assert.equal(room.state.run.status, 'active')
  assert.throws(() => parseTurn('{"actions":[{"op":"pass","text":"ok"}]}', 'worker'))
})
test('permission resolves exactly the advertised choice; shutdown cancels pending requests', async (t) => {
  const room = make(t, async () => {
    await delay(45)
    return wait()
  })
  await until(() => room.running.has('coordinator'))
  const request = {
    toolCall: { title: 'Write file' },
    options: [{ optionId: 'yes', name: 'Allow once', kind: 'allow_once' }],
  }
  const first = room.permission('coordinator', request)
  const id = [...room.approvals.keys()][0]
  assert.throws(() => room.answer(id, 'unknown'))
  room.answer(id, 'yes')
  assert.equal(await first, 'yes')
  const second = room.permission('coordinator', request)
  room.end('stopped', 'test')
  assert.equal(await second, null)
})
test('isolated workers retain their working tree after retirement', async (t) => {
  const room = make(t, wait)
  const git = (...args) => execFileSync('git', ['-C', room.state.run.cwd, ...args], { stdio: 'pipe' })
  git('init', '-q')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'fixture',
  )
  await room.spawnWorkers({ id: 'isolated', brief: 'Own your copy', isolated: true })
  room.retire('isolated')
  assert.ok(existsSync(join(room.member('isolated').worktree, '.git')))
})
test('a simple direct answer finishes in one turn', async (t) => {
  const room = make(t, async () => JSON.stringify({ actions: [{ op: 'answer', text: '42' }] }))
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.state.run.mode, 'direct')
  assert.equal(room.member('verifier').turns, 0)
  assert.equal(room.state.run.result, '42')
})
test('messages that arrive during verification invalidate its pass', async (t) => {
  const room = make(t, wait)
  await room.spawnWorkers({ id: 'writer', brief: 'Own the fixture' })
  await until(() => !room.running.size && !room.queue.size)
  const version = room.revision
  room.post('writer', ['verifier'], 'The output changed')
  room.act(room.member('verifier'), { op: 'pass', text: 'Outdated' }, version)
  assert.equal(room.verified, -1)
  assert.ok(room.state.posts.some((p) => p.kind === 'review'))
})
test('Chinese mentions wake the recipient and a human question waits without model polling', async (t) => {
  const room = make(t, wait, { stallMs: 12 })
  room.post('user', [], '请@verifier，核实结果。联系 me@example.com。')
  assert.deepEqual(room.state.posts.at(-1).to, ['verifier'])
  room.act(room.member('verifier'), { op: 'ask', text: 'Which release should I check?' })
  await delay(27)
  assert.equal(room.state.posts.filter((p) => p.kind === 'stall').length, 0)
  const request = Object.values(room.state.requests)[0]
  room.answer(request.id, 'Use v2')
  assert.equal(room.state.posts.at(-1).private, true)
  assert.deepEqual(room.state.posts.at(-1).to, ['verifier'])
})
test('explicit solo uses the original prompt and never allocates a verifier or workers', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-solo-'))
  const room = new Room({
    task: 'Compute 4+5',
    cwd: home,
    home,
    config: readConfig(home),
    solo: true,
    runner: async (input) => {
      assert.equal(input.prompt, 'Compute 4+5')
      return '9'
    },
  })
  t.after(() => {
    room.close()
    rmSync(home, { recursive: true, force: true })
  })
  await until(() => room.state.run.status === 'complete')
  assert.deepEqual(Object.keys(room.state.members), ['coordinator'])
  assert.equal(room.state.run.result, '9')
})

test('a native single-action reply follows the same role checks as an actions envelope', async (t) => {
  const room = make(t, async () => '{"op":"answer","text":"entry.js imports routes.js"}')
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.state.run.result, 'entry.js imports routes.js')
  for (const reply of [
    '{"op":"answer","text":"unverified"}',
    '{"op":"pass","text":"approved"}',
    '{"op":"post","to":"user","text":"wrong destination type"}',
    '{"op":"post","actions":false,"text":"ambiguous"}',
  ]) assert.throws(() => parseTurn(reply, 'worker'))
})

test('ACP commentary may touch the final JSON and include unmatched braces or quoted code', () => {
  const action = { op: 'answer', text: 'The code contains "}" and { label }. The path ends in a backslash ' + '\\' }
  const envelope = JSON.stringify({ actions: [action] }, null, 2)
  for (const prefix of ['Reading {files} now.', 'A note with an unmatched " or {', 'Checking…\n```json\n']) {
    assert.deepEqual(parseTurn(prefix + envelope + (prefix.endsWith('\n') ? '\n```' : ''), 'coordinator'), [action])
  }
  assert.throws(() => parseTurn(envelope + ' trailing prose', 'coordinator'))
})

test('finishing during a queued verifier turn waits without creating another review cycle', async (t) => {
  const review = Promise.withResolvers()
  const room = make(t, async ({ member }) => {
    if (member.id === 'coordinator' && member.turns === 1) {
      return JSON.stringify({ actions: [{ op: 'post', to: ['verifier'], text: 'Review the files.' }] })
    }
    if (member.id === 'verifier' && member.turns === 1) {
      // Queue a second verifier turn before the first pass reaches the coordinator.
      room.post('coordinator', ['verifier'], 'The worker report is ready.')
      return '{"op":"pass","text":"Independent review passed."}'
    }
    if (member.id === 'verifier') {
      await review.promise
      return '{"actions":[]}'
    }
    return '{"op":"finish","text":"Verified result."}'
  })
  try {
    await until(() => room.finishWaitingForVerifier)
    assert.equal(room.state.posts.filter(p => p.kind === 'review').length, 0)
  } finally {
    review.resolve()
  }
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.member('verifier').turns, 2)
  assert.equal(room.state.run.result, 'Verified result.')
})
