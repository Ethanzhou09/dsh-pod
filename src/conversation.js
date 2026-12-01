// Harness owns the transcript and ordinary prompt queue. A pod-owned step relays a local
// coordinator update through its normal assistant stream without a second provider call.
import { randomUUID } from 'node:crypto'

const producer = 'dsh-pod'
const isChinese = (task) => /\p{Script=Han}/u.test(task)

function message(source, text) {
  return { id: randomUUID(), role: 'user', source, content: text ? [{ type: 'text', text }] : [] }
}

async function* relay(replies) {
  const text = (await Promise.all(replies)).join('\n\n')
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export class PodConversation {
  constructor(room, agent, attachments) {
    this.room = room
    this.agent = agent
    this.attachments = attachments
    this.pending = []
    this.zh = isChinese(room.state.run.task)
    this.observe = (event) => this.record(event)
  }

  start() {
    const { run } = this.room.state
    this.room.on('change', this.observe)
    this.agent.followup(message({ kind: 'user', podLaunch: run.id }, run.task))
  }

  record({ type, data }) {
    let line
    if (type === 'post' && data.kind === 'reply' && data.from === 'coordinator' && data.to.includes('user')) {
      line = data.text
    } else if (type === 'post' && !data.private) {
      if (data.kind === 'brief') line = '**@' + data.to[0] + '** · ' + data.text
      else if (data.kind === 'verified') line = '**@verifier** · ' + data.text
      else if (
        ['error', 'stall', 'question'].includes(data.kind) ||
        (data.kind === 'message' && data.to.includes('user'))
      )
        line = data.from === 'coordinator' ? data.text : '**@' + data.from + '** · ' + data.text
    } else if (type === 'request' && data.status === 'pending' && data.kind !== 'question') {
      line =
        (this.zh ? '等待工具审批' : 'Tool approval needed') + ' · **@' + data.member + '** · ' + data.title
    } else if (type === 'run' && data.ended) {
      line = data.result
    }
    if (line) {
      this.pending.push(line)
      this.timer ??= setImmediate(() => this.flush())
    }
  }

  flush() {
    clearImmediate(this.timer)
    this.timer = undefined
    if (!this.pending.length) return
    const report = this.pending.splice(0).join('\n\n')
    if (this.waiter) {
      this.waiter(report)
      return
    }
    this.agent.followup(
      message({
        kind: producer,
        form: 'notice',
        summary: this.zh ? '鲸群动态' : 'Pod update',
        runId: this.room.state.run.id,
        report,
      }),
    )
  }

  close() {
    this.room.off('change', this.observe)
    clearImmediate(this.timer)
    this.waiter?.('')
    this.pending.length = 0
  }

  // Give the actual coordinator reply the current chat turn. Slow background work can
  // publish later while the operator is free to continue typing.
  replySoon(fallback, signal, prefix = '') {
    this.waiter?.('')
    return new Promise((resolve) => {
      const finish = (report) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.waiter = undefined
        resolve(report ? prefix + report : fallback)
      }
      const abort = () => finish('')
      const timer = setTimeout(abort, 1500)
      this.waiter = finish
      if (signal.aborted) abort()
      else {
        signal.addEventListener('abort', abort, { once: true })
        if (this.pending.length) this.flush()
      }
    })
  }

  accept(input, signal) {
    const { room, zh } = this
    if (input.source.podLaunch === room.state.run.id) {
      const started = zh ? '鲸群已启动。' : 'The pod has started.'
      return this.replySoon(started, signal, started + '\n\n')
    }
    if (room.state.run.status !== 'active')
      return zh ? '这条消息排队期间，鲸群任务已结束。' : 'The mission ended while this message was queued.'
    try {
      const parts = input.content.map((part) => {
        if (part.type === 'text') return part.text
        const path =
          part.type === 'file'
            ? this.attachments?.fileHostPath(part.attachment)
            : part.type === 'image'
              ? this.attachments?.imageHostPath(part.attachment)
              : undefined
        if (!path)
          throw new Error(
            zh
              ? '无法读取附件，请提供工作区内的文件路径。'
              : 'The attachment is unavailable. Send its workspace path.',
          )
        return (zh ? '只读附件：' : 'Read-only attachment: ') + JSON.stringify(path)
      })
      const text = parts.join('\n').trim()
      const questions = Object.values(room.state.requests).filter(
        (r) => r.kind === 'question' && r.status === 'pending',
      )
      if (questions.length === 1 && questions[0].member === 'coordinator') {
        room.answer(questions[0].id, text)
        return (zh ? '已答复 ' : 'Reply delivered to ') + '@' + questions[0].member + '.'
      }
      room.post('user', ['coordinator'], text, { private: true, kind: 'conversation' })
      return this.replySoon(
        zh ? '协调者已收到你的消息。' : 'Your message has reached the coordinator.',
        signal,
      )
    } catch (error) {
      return String(error.message || error)
    }
  }
}

export function registerConversation(ctx, current) {
  const inboxes = new WeakMap()
  const localSteps = new WeakMap()
  // Bind delivery at admission: a waiting prompt must not drift into a later mission.
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message.source.kind !== 'user') return
    const chat = current(agent.session.id)
    if (chat?.room.state.run.status !== 'active') return
    if (!inboxes.has(agent)) inboxes.set(agent, new Map())
    inboxes.get(agent).set(message.id, chat)
  })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => inboxes.get(agent)?.delete(message.id))
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    localSteps.delete(signal)
    const receipts = inboxes.get(agent)
    const isPodInput = (m) => m.source.kind === producer || m.source.podLaunch || receipts?.has(m.id)
    if (!messages.some(isPodInput)) return next()
    const decision = await next()
    if (decision.kind !== 'enter') {
      for (const m of messages) receipts?.delete(m.id)
      return decision
    }
    const admitted = new Set(decision.messages.map((m) => m.id))
    for (const m of messages) if (!admitted.has(m.id)) receipts?.delete(m.id)
    const owned = messages.filter((m) => admitted.has(m.id) && isPodInput(m))
    if (!owned.length) return decision
    // A final notification can share a claim with an ordinary next-step prompt.
    // Give that prompt its own normal turn, including its original receipt identity.
    const deferred = messages.filter((m) => admitted.has(m.id) && m.source.kind === 'user' && !isPodInput(m))
    for (const m of deferred.toReversed()) agent.inbox.prepend('next-turn', m)
    const replies = []
    for (const m of owned) {
      if (m.source.kind === producer && typeof m.source.report === 'string') replies.push(m.source.report)
      else if (receipts?.has(m.id)) {
        replies.push(receipts.get(m.id).accept(m, signal))
        receipts.delete(m.id)
      } else if (m.source.podLaunch) replies.push('This pod is no longer running. /pod board')
    }
    if (replies.length) localSteps.set(signal, { sessionId: agent.session.id, replies })
    const later = new Set(deferred.map((m) => m.id))
    return later.size
      ? { ...decision, messages: decision.messages.filter((m) => !later.has(m.id)) }
      : decision
  })
  ctx.on(
    'llm/stream',
    (request, next) => {
      const step = localSteps.get(request.signal)
      return step && step.sessionId === request.sessionId && !request.purpose ? relay(step.replies) : next()
    },
    true,
  )
}
