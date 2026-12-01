import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises'
import { PodConversation, registerConversation } from '../src/conversation.js'

function fixture() {
  const hooks = new Map()
  const queued = [],
    deferred = [],
    delivered = []
  const room = Object.assign(new EventEmitter(), {
    state: { run: { id: 'run1', task: '检查主会话', status: 'active' }, requests: {}, members: {} },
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
  const controller = new AbortController()
  const signal = controller.signal
  const insert = (m) => hooks.get('agent/inbox/inserted')({ agent, message: m })
  const prepare = (messages, decision = { kind: 'enter', messages }) =>
    hooks.get('agent/pre-step')({ agent, messages, signal }, async () => decision)
  const stream = (req = {}) =>
    hooks.get('llm/stream')({ signal, sessionId: agent.session.id, ...req }, () => 'provider')
  const launch = async () => {
    chat.start()
    const [m] = queued
    insert(m)
    await prepare([m])
    return stream()
  }
  return { hooks, room, agent, chat, queued, delivered, deferred, user, insert, prepare, stream, launch, controller }
}

test('claimed human text reaches only the coordinator and the actual reply appears in its native step', async () => {
  const f = fixture()
  const launch = await f.launch()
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
  await tick()
  f.chat.endTurn()
  assert.match((await Array.fromAsync(launch)).at(-2).block.text, /鲸群已启动/)
  const chunks = await Array.fromAsync(f.stream())
  assert.match(chunks.at(-2).block.text, /已调整任务顺序。/)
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
  await f.launch()
  f.chat.endTurn()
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

test('a slow coordinator streams actual tool activity and the result in one native turn', async () => {
  const f = fixture()
  const stream = await f.launch()
  assert.equal((await stream.next()).value.type, 'block-start')
  assert.match((await stream.next()).value.text, /@coordinator/)
  // Regression: v0.3.0 settled the native turn after 1500 ms.
  const next = stream.next()
  assert.equal(await Promise.race([next, delay(1700, 'working')]), 'working')
  const tool = (text) => f.room.emit('change', { type: 'trace', data: { id: 'coordinator', turn: 1, kind: 'tool', text } })
  for (const name of ['bash', 'bash', 'read', 'read', 'search', 'search', 'write']) tool(name)
  assert.equal((await next).value.text.match(/调用工具 [a-z]+/g).join(', '), '调用工具 bash, 调用工具 read, 调用工具 search')
  f.room.state.run.status = 'complete'
  f.room.emit('change', { type: 'run', data: { ended: 1, result: '从入口导入路由。' } })
  const rest = await Array.fromAsync(stream)
  assert.match(rest.at(-2).block.text, /调用工具 read[\s\S]+从入口导入路由。/)
  assert.equal(rest.at(-1).type, 'finish')
  assert.equal(f.queued.length, 1)
  f.chat.close()
})

test('a pending approval stays visible in the open native turn and user Stop cancels active members', async () => {
  const f = fixture()
  const stream = await f.launch()
  const request = { id: 'r', member: 'worker', title: 'Read file?', status: 'pending' }
  f.room.state.requests.r = request
  f.room.emit('change', { type: 'request', data: request })
  await stream.next()
  await stream.next()
  assert.match((await stream.next()).value.text, /等待工具审批.*Read file/)
  assert.ok(f.chat.turn)
  request.status = 'resolved'
  const m = f.user('continue')
  f.insert(m)
  await f.prepare([m])
  let stopped = 0
  f.room.end = (status, result) => {
    assert.equal(status, 'stopped')
    stopped++
    f.room.state.run.status = status
    f.room.emit('change', { type: 'run', data: { ended: 2, result } })
  }
  f.controller.abort({ kind: 'user' })
  assert.match((await Array.fromAsync(f.stream())).at(-2).block.text, /已停止鲸群任务/)
  assert.equal(stopped, 1)
  assert.equal(f.queued.length, 1)
  f.chat.close()
})
