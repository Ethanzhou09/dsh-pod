import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { setImmediate as tick } from 'node:timers/promises'
import { PodConversation, registerConversation } from '../src/conversation.js'

function fixture() {
  const hooks = new Map()
  const queued = [],
    deferred = [],
    delivered = []
  const room = Object.assign(new EventEmitter(), {
    state: { run: { id: 'run1', task: '检查主会话', status: 'active' }, requests: {} },
    post(...args) {
      delivered.push(args)
    },
  })
  const agent = {
    session: { id: 'chat1' },
    followup: (m) => queued.push(m),
    inbox: { prepend: (_, m) => deferred.unshift(m) },
  }
  const chat = new PodConversation(room, agent)
  registerConversation({ on: (key, fn) => hooks.set(key, fn) }, (id) => id === agent.session.id && chat)
  const user = (id) => ({ id, source: { kind: 'user' }, role: 'user', content: [{ type: 'text', text: id }] })
  const signal = new AbortController().signal
  const insert = (m) => hooks.get('agent/inbox/inserted')({ agent, message: m })
  const prepare = (messages, decision = { kind: 'enter', messages }) =>
    hooks.get('agent/pre-step')({ agent, messages, signal }, async () => decision)
  const stream = (req = {}) =>
    hooks.get('llm/stream')({ signal, sessionId: agent.session.id, ...req }, () => 'provider')
  return { hooks, room, agent, chat, queued, delivered, deferred, user, insert, prepare, stream }
}

test('claimed human text reaches only the coordinator and the actual reply appears in its native step', async () => {
  const f = fixture()
  f.chat.start()
  const m = f.user('请调整优先级')
  f.insert(m)
  assert.equal(f.delivered.length, 0)
  await f.prepare([m])
  assert.deepEqual(f.delivered, [
    ['user', ['coordinator'], '请调整优先级', { private: true, kind: 'conversation' }],
  ])
  f.room.emit('change', {
    type: 'post',
    data: { kind: 'message', from: 'coordinator', to: ['user'], text: '已调整任务顺序。' },
  })
  const chunks = await Array.fromAsync(f.stream())
  assert.equal(chunks.find((c) => c.type === 'text-delta').text, '已调整任务顺序。')
  assert.equal(f.queued.length, 1)
  assert.equal(f.stream({ sessionId: 'other' }), 'provider')
  assert.equal(f.stream({ purpose: 'session-title' }), 'provider')
  assert.equal(f.stream({ signal: new AbortController().signal }), 'provider')
  f.chat.close()
})

test('discarded or rejected inputs never reach workers; private posts stay off the main transcript', async () => {
  const f = fixture()
  f.chat.start()
  for (const mode of ['discard', 'reject']) {
    const m = f.user(mode)
    f.insert(m)
    if (mode === 'discard') f.hooks.get('agent/inbox/discarded')({ agent: f.agent, message: m })
    else await f.prepare([m], { kind: 'reject' })
    await f.prepare([m])
    assert.equal(f.stream(), 'provider')
  }
  f.room.emit('change', {
    type: 'post',
    data: { private: true, from: 'user', to: ['worker'], text: 'private' },
  })
  await tick()
  assert.equal(f.delivered.length, 0)
  assert.equal(f.queued.length, 1)
  f.chat.close()
})

test('terminal reports are delivered once and an ordinary prompt at the completion boundary keeps its own turn', async () => {
  const f = fixture()
  f.chat.start()
  f.room.state.run.status = 'complete'
  f.room.emit('change', { type: 'run', data: { ended: 1, result: '完成' } })
  await tick()
  const report = f.queued.at(-1),
    next = f.user('ordinary')
  f.insert(next)
  const decision = await f.prepare([next, report])
  assert.deepEqual(decision.messages, [report])
  assert.deepEqual(f.deferred, [next])
  assert.equal((await Array.fromAsync(f.stream()))[1].text, '完成')
  await f.prepare([next])
  assert.equal(f.stream(), 'provider')
  f.chat.close()
})

test('plain replies resolve a single coordinator question but never grant tool approval or reply to a worker in private', async () => {
  const f = fixture(),
    choices = []
  f.room.answer = (...args) => choices.push(args)
  const question = { id: 'q', member: 'coordinator', status: 'pending', kind: 'question' }
  f.room.state.requests = {
    q: question,
    p: { id: 'p', member: 'coordinator', status: 'pending', options: [] },
  }
  const signal = AbortSignal.abort()
  await f.chat.accept(f.user('proceed'), signal)
  assert.deepEqual(choices, [['q', 'proceed']])
  question.member = 'worker'
  await f.chat.accept(f.user('status'), signal)
  assert.equal(choices.length, 1)
  assert.equal(f.delivered.length, 1)
})

test('follow-up attachments use the local read-only path supplied by Harness', async () => {
  const f = fixture()
  f.chat.attachments = {
    fileHostPath: (ref) => '/stored/' + ref.name,
    imageHostPath: () => '/stored/picture',
  }
  const m = f.user('check')
  m.content.push({ type: 'file', attachment: { name: 'work.txt' } }, { type: 'image', attachment: {} })
  await f.chat.accept(m, AbortSignal.abort())
  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0][2], /\/stored\/work\.txt/)
  assert.match(f.delivered[0][2], /\/stored\/picture/)
})
