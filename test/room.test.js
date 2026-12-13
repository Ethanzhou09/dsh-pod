import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises'
import { Room } from '../src/room.js'
import { applyCommand } from '../src/control.js'
import { tracePage } from '../src/board-data.js'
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
test('post acknowledgements are scoped to the room, original content and delivery targets', (t) => {
  const room = make(t, wait)
  const other = make(t, wait)
  for (const target of [room, other]) target.setDispatchPaused(true)
  const action = {
    op: 'post',
    to: ['verifier'],
    private: true,
    text: '保留输入顺序 @all',
    messageId: 'b641b62a-1a24-4919-8aed-7820491ebaa2',
    expectedRecipients: ['verifier'],
  }
  assert.throws(() => applyCommand(room, { ...action, messageId: {} }), /Invalid message ID/)
  assert.throws(() => applyCommand(room, { ...action, expectedRecipients: [] }), /Recipients changed/)
  const post = applyCommand(room, action)
  const { seq } = room.state
  assert.equal(applyCommand(room, structuredClone(action)), post)
  for (const change of [
    { text: 'different' },
    { private: false },
    { to: ['coordinator'] },
    { expectedRecipients: [] },
  ])
    assert.throws(() => applyCommand(room, { ...action, ...change }), /already delivered/)
  assert.equal(room.state.seq, seq)
  assert.equal(room.inboxes.get('verifier').length, 1)
  assert.equal(room.inboxes.get('verifier')[0].private, true)
  assert.doesNotMatch(JSON.stringify(room.state), new RegExp(action.messageId))
  applyCommand(other, action)
  assert.equal(other.inboxes.get('verifier').length, 1)
  applyCommand(room, { ...action, messageId: undefined })
  assert.equal(room.inboxes.get('verifier').length, 2)
})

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
  ])
    assert.throws(() => parseTurn(reply, 'worker'))
})

test('ACP commentary may touch the final JSON and include unmatched braces or quoted code', () => {
  const action = {
    op: 'answer',
    text: 'The code contains "}" and { label }. The path ends in a backslash ' + '\\',
  }
  const envelope = JSON.stringify({ actions: [action] }, null, 2)
  for (const prefix of ['Reading {files} now.', 'A note with an unmatched " or {', 'Checking…\n```json\n']) {
    assert.deepEqual(parseTurn(prefix + envelope + (prefix.endsWith('\n') ? '\n```' : ''), 'coordinator'), [
      action,
    ])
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
    assert.equal(room.state.posts.filter((p) => p.kind === 'review').length, 0)
  } finally {
    review.resolve()
  }
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.member('verifier').turns, 2)
  assert.equal(room.state.run.result, 'Verified result.')
})

test('pausing dispatch lets a running turn finish and queues instructions without polling or cancelling', async (t) => {
  const running = Promise.withResolvers()
  const seen = []
  const room = make(
    t,
    async ({ member, inbox, signal }) => {
      seen.push(inbox.map((post) => post.text))
      if (member.turns === 1) await running.promise
      assert.equal(signal.aborted, false)
      return wait()
    },
    { stallMs: 10 },
  )
  await until(() => room.running.has('coordinator'))
  room.setDispatchPaused(true)
  room.post('user', ['coordinator'], 'Change scope')
  running.resolve()
  await until(() => !room.running.size)
  await delay(30)
  assert.equal(room.member('coordinator').status, 'queued')
  assert.equal(seen.length, 1)
  assert.ok(!room.state.posts.some((p) => p.kind === 'stall'))
  room.setDispatchPaused(false)
  await until(() => seen.length === 2)
  assert.deepEqual(seen[1], ['Change scope'])
  room.setDispatchPaused(true)
  room.end('stopped', 'Operator stopped')
  assert.equal(room.state.run.dispatchPaused, false)
  assert.throws(() => room.setDispatchPaused(false))
})

test('dispatch can pause before the launch microtask while retaining the original mailbox', async (t) => {
  const room = make(t, wait, { stallMs: 10 })
  room.setDispatchPaused(true)
  await delay(25)
  assert.equal(room.member('coordinator').turns, 0)
  room.setDispatchPaused(false)
  await until(() => room.member('coordinator').turns === 1)
  room.setDispatchPaused(true)
  await delay(20)
  assert.ok(!room.state.posts.some((p) => p.kind === 'stall'))
})

test('retry restores the failed batch once and keeps teammate messages parked until explicit intervention', async (t) => {
  const seen = []
  const room = make(t, async ({ member, inbox }) => {
    if (member.id !== 'owner') return wait()
    seen.push(inbox.map((post) => post.text))
    if (member.turns < 3) throw new Error('Quota diagnostic with private data')
    return wait()
  })
  await room.spawnWorkers({ id: 'owner', brief: 'Fix parsing' })
  const worker = room.member('owner')
  await until(() => worker.status === 'paused')
  assert.equal(worker.lastRead, 0)
  assert.match(worker.error, /private data/)
  assert.ok(!room.state.posts.some((p) => p.text.includes('private data')))
  room.post('verifier', ['owner'], 'Additional finding')
  await delay(10)
  assert.equal(worker.turns, 1)
  room.retryMember('owner', 1)
  assert.throws(() => room.retryMember('owner', 1))
  await until(() => worker.status === 'paused' && worker.turns === 2)
  assert.throws(() => room.retryMember('owner', 1))
  room.setDispatchPaused(true)
  room.retryMember('owner', 2)
  assert.equal(worker.status, 'queued')
  room.setDispatchPaused(false)
  await until(() => worker.status === 'waiting')
  assert.deepEqual(seen, [
    ['Fix parsing'],
    ['Fix parsing', 'Additional finding'],
    ['Fix parsing', 'Additional finding'],
  ])
  assert.equal(worker.error, '')
  assert.throws(() => room.retryMember('owner'))
  assert.throws(() => room.retryMember('monitor'))
})

test('an early pass is checked again once even if the last active worker falls silent', async (t) => {
  const slow = Promise.withResolvers()
  const room = make(t, async ({ member, inbox }) => {
    if (member.id === 'author') return slow.promise
    if (member.id === 'verifier')
      return JSON.stringify({ op: 'pass', text: 'Reviewed @author on turn ' + member.turns })
    if (inbox.some((p) => p.kind === 'verified')) return '{"op":"finish","text":"Accepted"}'
    return wait()
  })
  try {
    await room.spawnWorkers({ id: 'author', brief: 'Write a fixture and report to @verifier' })
    await until(() => room.member('author').status === 'working')
    assert.equal(room.member('verifier').turns, 0)
    room.post('coordinator', ['verifier'], 'Check release')
    await until(() => room.reviewPending)
    assert.equal(room.verified, -1)
    assert.equal(room.member('verifier').turns, 1)
  } finally {
    slow.resolve('{"actions":[]}')
  }
  await until(() => room.state.run.status === 'complete')
  assert.equal(room.member('author').turns, 1)
  assert.equal(room.member('verifier').turns, 2)
  assert.deepEqual(
    room.state.posts.filter((p) => p.kind === 'verified').map((p) => p.to),
    [['coordinator']],
  )
})

test('a finish cannot discard a newer coordinator instruction even if the latest review has passed', async (t) => {
  const room = make(t, wait)
  await until(() => !room.running.size && !room.queue.size)
  room.setDispatchPaused(true)
  room.post('user', ['coordinator'], 'Update the summary')
  room.act(room.member('verifier'), { op: 'pass', text: 'Reviewed' }, room.revision)
  room.act(room.member('coordinator'), { op: 'finish', text: 'Outdated' }, room.revision)
  assert.equal(room.state.run.status, 'active')
  assert.equal(room.inboxes.get('coordinator')[0].text, 'Update the summary')
})

test('a mailbox larger than one batch leaves unconsumed messages unread and outside the prompt', async (t) => {
  const batches = []
  const room = make(t, async ({ member, inbox, prompt }) => {
    batches.push({ lastRead: member.lastRead, inbox, prompt })
    return wait()
  })
  for (let i = 0; i < 18; i++) room.post('user', ['coordinator'], 'message-' + i + '-end')
  await until(() => batches.length === 2)
  assert.equal(batches[0].lastRead, 16)
  assert.equal(batches[0].inbox.length, 16)
  assert.doesNotMatch(batches[0].prompt, /message-15-end/)
  assert.equal(batches[1].lastRead, 19)
  assert.equal(batches[1].inbox.length, 3)
  assert.match(batches[1].prompt, /message-15-end/)
})

test('long operator messages stay complete on both sides of a batch boundary', async (t) => {
  const batches = []
  const room = make(t, async ({ member, prompt }) => {
    batches.push({ lastRead: member.lastRead, ...JSON.parse(prompt.split('\n').at(-1)) })
    return '{"op":"answer","text":"Done"}'
  })
  const first = '重点'.repeat(17000) + '\nKeep the latest file intact.'
  const second = '👋'.repeat(31998) + '检查结尾'
  const address = (text) => room.post('user', ['coordinator'], text, { private: true, kind: 'conversation' })
  address(first)
  address(second)
  await until(() => room.state.run.status === 'complete')
  assert.equal(batches.length, 2)
  assert.equal(batches[0].lastRead, 2)
  assert.equal(batches[0].incoming[1].text, first)
  assert.equal(batches[0].recentBoard.length, 0)
  assert.equal(batches[1].lastRead, 3)
  assert.equal(batches[1].incoming[0].text, second)
  assert.match(batches[1].recentBoard[0].text, /excerpt.*Keep the latest file intact\./s)
})

test('cold and continued turns reuse identical long briefs without dropping assignments or incoming text', async (t) => {
  const room = make(t, wait)
  room.setDispatchPaused(true)
  const brief = 'Independently check your assigned partition. '.repeat(100)
  await room.spawnWorkers({ id: 'batch', count: 12, brief })
  await room.spawnWorkers({ id: 'special', brief: brief + 'Check sorting too.' })
  const owner = room.member('batch-12')
  const text = 'Scope. '.repeat(3000) + 'Last constraint.'
  const followup = room.post('user', [owner.id], text, { private: true })
  const inbox = room.inboxes.get(owner.id).splice(0)
  for (const warm of [false, true]) {
    if (warm) room.sessions.set(owner.id, { closed: false, close() {} })
    const prompt = buildPrompt(room, owner, inbox)
    const { roster, incoming, recentBoard } = JSON.parse(prompt.split('\n').at(-1))
    const byId = Object.fromEntries(roster.map((m) => [m.id, m]))
    for (const m of roster) {
      assert.equal(m.brief ?? byId[m.briefFrom].brief, room.member(m.id).brief)
    }
    assert.equal(incoming.at(-1).n, followup.n)
    assert.equal(incoming.at(-1).text, text)
    assert.equal(recentBoard.length, 0)
    assert.ok(prompt.length < brief.length * 6 + text.length)
  }
})

test('solo includes an operator correction received before the initial turn', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-solo-'))
  let received
  const room = new Room({
    task: 'Compute 4+5',
    cwd: home,
    home,
    config: readConfig(home),
    solo: true,
    runner: async ({ prompt }) => {
      received = prompt
      return '10'
    },
  })
  t.after(() => {
    room.close()
    rmSync(home, { recursive: true, force: true })
  })
  room.post('user', ['coordinator'], 'Actually, compute 5+5.')
  await until(() => room.state.run.status === 'complete')
  assert.equal(received, 'Compute 4+5\n\nActually, compute 5+5.')
})

test('member handles and groups never collide or broadcast a private assignment by mistake', async (t) => {
  const room = make(t, wait)
  room.setDispatchPaused(true)
  const spawn = (id, extra) => room.spawnWorkers({ id, brief: 'Review ' + id, ...extra })
  await spawn('api', { group: 'owners' })
  for (const [id, options] of [
    ['api', { count: 2 }],
    ['docs', { group: 'api' }],
    ['owners', {}],
    ['lint', { count: 2, group: 'lint-1' }],
    ['lint', { group: ['team'] }],
    ['lint', { agent: ['pi'] }],
    ['lint', { isolated: 'false' }],
  ])
    await assert.rejects(spawn(id, options))
  await spawn('web', { group: 'owners' })
  assert.deepEqual(
    room.inboxes.get('api').map((p) => p.text),
    ['Review api'],
  )
  assert.deepEqual(room.post('user', [], 'Check @owners').to, ['api', 'web'])
  assert.deepEqual(room.post('user', [], 'Check @api').to, ['api'])
  assert.throws(() => room.retryMember(['api']))
})

test('a verifier cannot approve evidence outside its current batch', async (t) => {
  const room = make(t, async ({ member, inbox }) => {
    if (member.id === 'verifier') return JSON.stringify({ op: 'pass', text: inbox.at(-1).text })
    return wait()
  })
  await room.spawnWorkers({ id: 'writer', brief: 'Check tests' })
  await until(() => !room.running.size && !room.queue.size)
  room.setDispatchPaused(true)
  room.post('writer', ['verifier'], 'e'.repeat(64000))
  room.post('writer', ['verifier'], 'Final correction')
  room.setDispatchPaused(false)
  await until(() => !room.running.size && !room.queue.size)
  assert.deepEqual(
    room.state.posts.filter((p) => p.kind === 'verified').map((p) => p.text),
    ['Final correction'],
  )
  assert.equal(room.member('verifier').turns, 2)
})

test('a deferred review resumes after an operator answer even if the addressed worker stays silent', async (t) => {
  const room = make(t, async ({ member }) =>
    member.id === 'verifier' ? '{"op":"pass","text":"Checked"}' : wait(),
  )
  await room.spawnWorkers({ id: 'writer', brief: 'Check tests' })
  await until(() => !room.running.size && !room.queue.size)
  room.act(room.member('writer'), { op: 'ask', text: 'Which release?' })
  room.post('coordinator', ['verifier'], 'Review')
  await until(() => room.reviewPending)
  assert.equal(room.verified, -1)
  const [request] = Object.values(room.state.requests)
  room.answer(request.id, 'v2')
  await until(() => room.verified === room.revision)
  assert.equal(room.member('verifier').turns, 2)
  assert.equal(room.state.posts.filter((p) => p.kind === 'verified').length, 1)
})

for (const duringReview of [false, true]) {
  test(
    'a finish request survives a worker approval ' + (duringReview ? 'during review' : 'before review'),
    async (t) => {
      const priorReview = Promise.withResolvers()
      const room = make(t, async ({ member, inbox }) => {
        if (member.id === 'coordinator') {
          if (inbox.some((p) => p.kind === 'verified')) return '{"op":"finish","text":"Reviewed"}'
          if (inbox.some((p) => p.text === 'Finish')) return '{"op":"finish","text":"Premature"}'
        }
        if (member.id === 'verifier') {
          if (duringReview && member.turns === 1) return priorReview.promise
          return '{"op":"pass","text":"All changes checked"}'
        }
        if (member.id === 'writer')
          await room.permission('writer', {
            toolCall: { title: 'Read fixture' },
            options: [{ optionId: 'one', name: 'Allow once' }],
          })
        return wait()
      })
      try {
        await until(() => !room.running.size && !room.queue.size)
        if (duringReview) {
          room.post('coordinator', ['verifier'], 'Start initial review')
          await until(() => room.running.has('verifier'))
        }
        const startWorker = async () => {
          await room.spawnWorkers({ id: 'writer', brief: 'Check fixture' })
          await until(() => room.hasPendingRequests())
        }
        if (!duringReview) await startWorker()
        room.post('user', ['coordinator'], 'Finish')
        await until(() => room.member('coordinator').turns === 2 && !room.running.has('coordinator'))
        if (duringReview) await startWorker()
        priorReview.resolve(wait())
        await until(() => !room.running.has('verifier'))
        room.setDispatchPaused(true)
        room.answer([...room.approvals.keys()][0], 'one')
        await until(() => !room.running.size)
        assert.equal(room.state.run.status, 'active')
        assert.equal(room.member('verifier').turns, Number(duringReview))
        room.setDispatchPaused(false)
        await tick()
        await until(() => !room.running.size && !room.queue.size)
        assert.equal(room.state.run.result, 'Reviewed')
        assert.equal(room.member('verifier').turns, Number(duringReview) + 1)
        assert.equal(room.state.posts.filter((p) => p.kind === 'review').length, 1)
      } finally {
        priorReview.resolve(wait())
      }
    },
  )
}

test('a timed out tool approval frees the turn and never accepts a late choice', async (t) => {
  let choice
  const room = make(
    t,
    async ({ member }) => {
      choice = await room.permission(member.id, {
        toolCall: { title: 'Read file?', rawInput: 'a'.repeat(24001) },
        options: [{ optionId: 'once', name: 'Allow once' }],
      })
      return wait()
    },
    { turnMs: 40 },
  )
  await until(() => room.hasPendingRequests())
  room.setDispatchPaused(true)
  const [request] = Object.values(room.state.requests)
  const coordinator = room.member('coordinator')
  await delay(70)
  assert.equal(room.running.size, 0)
  assert.equal(coordinator.status, 'paused')
  assert.match(coordinator.error, /timed out.*approval/i)
  assert.equal(request.expiresAt, coordinator.turnStarted + 40)
  assert.equal(request.detailTruncated, true)
  assert.equal(request.detail.length, 24000)
  assert.equal(request.status, 'resolved')
  assert.equal(choice, null)
  assert.throws(() => room.answer(request.id, 'once'), /expired/)
  assert.equal(room.inboxes.get('coordinator')[0].kind, 'mission')
})

test('live prompts retain only the latest replies while full and paged traces stay equivalent', (t) => {
  const room = make(t, wait)
  room.setDispatchPaused(true)
  const id = 'coordinator'
  const expected = []
  for (let i = 0; i < 200; i++) {
    const kind = i % 10 === 0 ? 'reply' : 'tool'
    const data = { id, kind, text: '检查👩‍💻'.repeat(150) + ' #' + i, turn: i + 1 }
    room.emitData('trace', data)
    expected.push(data)
  }
  assert.equal(room.traceIndex.counts[id], 200)
  const replies = expected.filter((entry) => entry.kind === 'reply').slice(-4)
  assert.deepEqual(room.traceIndex.recent[id], replies)
  const prompt = JSON.parse(buildPrompt(room, room.member(id), []).split('\n').at(-1))
  assert.deepEqual(
    prompt.previousTurns,
    replies.map((r) => r.text),
  )
  assert.deepEqual(tracePage(room, { memberId: id, before: 105 }).records, expected.slice(65, 105))
  assert.deepEqual(room.state.traces[id], expected)
  const events = readJournal(join(room.directory, 'events.ndjson'))
  assert.deepEqual(events.reduce(reduceEvent, emptyState()), room.state)
})

test('the Chinese demo handles operator follow-ups and an updated review without calling a runtime', async (t) => {
  const room = make(t, demoRunner(4, 'zh'))
  room.emitData('run', { sessionId: 'local' })
  room.post('user', ['coordinator'], '能否说明一下？', { private: true, kind: 'conversation' })
  let challenged = false
  room.on('change', (event) => {
    if (!challenged && event.type === 'post' && event.data.kind === 'verified') {
      challenged = true
      room.post('user', ['coordinator'], '重新核对。', { private: true, kind: 'conversation' })
    }
  })
  await until(() => room.state.run.status === 'complete')
  assert.match(room.state.run.result, /均通过独立复核/)
  assert.ok(room.state.posts.some((p) => p.private && p.kind === 'reply' && /固定样例/.test(p.text)))
  assert.ok(room.state.posts.some((p) => p.kind === 'brief' && /重建搜索索引/.test(p.text)))
  assert.ok(room.state.posts.filter((p) => p.kind === 'verified').length >= 2)
  assert.equal(room.sessions.size, 0)
})

test('long permission details are paged without splitting emoji and only the preview is persisted', async (t) => {
  const rawInput = '查'.repeat(23_999) + '🐋' + 'x'.repeat(23_998) + '🔍' + 'UNSHARED_TAIL'
  let room
  room = make(t, async () => {
    const choice = await room.permission('coordinator', {
      toolCall: { title: 'Review patch', rawInput },
      options: [{ optionId: 'yes', name: 'Allow once' }],
    })
    assert.equal(choice, 'yes')
    return wait()
  })
  await until(() => room.approvals.size)
  const [item] = Object.values(room.state.requests)
  const detail = (page) => room.approvalPage({ id: item.id, page }).detail
  assert.equal(item.detailPages, 3)
  assert.equal(item.detail, detail(0))
  for (const text of [detail(0), detail(1), detail(2)]) assert.ok(text.isWellFormed())
  assert.equal(detail(0) + detail(1) + detail(2), rawInput)
  for (const index of [-1, 3, '0', null, 1.5]) assert.throws(() => detail(index), /Invalid/)
  assert.throws(() => room.approvalPage({ id: 'other', page: 0 }), /pending/)
  room.answer(item.id, 'yes')
  assert.throws(() => detail(1), /pending/)
  assert.equal(room.approvals.size, 0)
  await until(() => !room.running.size)
  assert.doesNotMatch(JSON.stringify(room.state), /UNSHARED_TAIL/)
  assert.doesNotMatch(JSON.stringify(readJournal(join(room.directory, 'events.ndjson'))), /UNSHARED_TAIL/)
})

test('a prompt resolved by an immediate listener never leaves a phantom approval', async (t) => {
  let room
  let outcome
  room = make(t, async () => {
    outcome = await room.permission('coordinator', { toolCall: { title: 'Run' }, options: [] })
    return wait()
  })
  const statuses = []
  room.on('change', ({ type, data }) => {
    if (type === 'request' && data.status === 'pending') room.answer(data.id, null)
    if (type === 'member' && data.status) statuses.push(data.status)
  })
  await until(() => outcome === null && !room.running.size)
  assert.equal(statuses.includes('approval'), false)
  assert.equal(room.approvals.size, 0)
})
