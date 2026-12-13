// Harness owns the transcript and ordinary prompt queue. A pod-owned step relays a local
// coordinator update through its normal assistant stream without a second provider call.
import { randomUUID } from 'node:crypto'

const producer = 'dsh-pod'
const isChinese = (task) => /\p{Script=Han}/u.test(task)

function message(source, text) {
  return { id: randomUUID(), role: 'user', source, content: text ? [{ type: 'text', text }] : [] }
}

async function* relay(lines, updates) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  let text = ''
  async function* parts() {
    yield* lines
    if (updates) yield* updates
  }
  for await (const part of parts()) {
    if (!part) continue
    const delta = (text ? '\n\n' : '') + part
    text += delta
    yield { type: 'text-delta', index: 0, text: delta }
  }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export class PodConversation {
  constructor(room, agent, attachments) {
    this.room = room
    this.agent = agent
    this.attachments = attachments
    this.pending = []
    this.tools = new Map()
    this.zh = isChinese(room.state.run.task)
    this.observe = (event) => this.record(event)
  }

  start() {
    const { run } = this.room.state
    this.launchPending = true
    this.room.on('change', this.observe)
    this.agent.followup(message({ kind: 'user', podLaunch: run.id }, run.task))
  }

  record({ type, data }) {
    let line
    if (type === 'trace' && data.kind === 'tool') {
      // ACP may report the same tool at both start and completion. Keep a short
      // sample per member turn; the board retains the full tool history.
      let sample = this.tools.get(data.id)
      if (sample?.turn !== data.turn) {
        sample = { turn: data.turn, names: new Set() }
        this.tools.set(data.id, sample)
      }
      const tool = data.text.replace(/\s+/g, ' ').trim().slice(0, 120)
      if (!tool || sample.names.has(tool) || sample.names.size >= 3) return
      sample.names.add(tool)
      line = '**@' + data.id + '** · ' + (this.zh ? '调用工具 ' : 'Called tool ') + tool
    } else if (
      type === 'post' &&
      data.kind === 'reply' &&
      data.from === 'coordinator' &&
      data.to.includes('user')
    ) {
      line = data.text
    } else if (type === 'post' && !data.private) {
      if (data.kind === 'brief') line = '**@' + data.to[0] + '** · ' + data.text
      else if (data.kind === 'verified') line = '**@verifier** · ' + data.text
      else if (data.kind === 'error' && data.to.length === 1) {
        const name = '@' + data.to[0]
        line = this.zh
          ? `${name} 已暂停。打开战情室查看错误、切换运行时，或输入 \`/pod retry ${name}\` 重试。`
          : `${name} paused. Open the war room to inspect the error or switch runtimes, or use \`/pod retry ${name}\`.`
      } else if (
        ['error', 'stall', 'question'].includes(data.kind) ||
        (data.kind === 'message' && data.to.includes('user'))
      )
        line = data.from === 'coordinator' ? data.text : '**@' + data.from + '** · ' + data.text
    } else if (type === 'request' && data.status === 'pending' && data.kind !== 'question') {
      line =
        (this.zh ? '等待工具审批' : 'Tool approval needed') + ' · **@' + data.member + '** · ' + data.title
    } else if (type === 'run' && data.ended != null) {
      line = data.result
    } else if (type === 'run' && data.dispatchPaused != null) {
      line = data.dispatchPaused
        ? this.zh
          ? '已暂停调度。当前轮次会继续执行，输入 `/pod resume` 可恢复调度。'
          : 'Scheduling paused. Current turns can finish. Use `/pod resume` to start queued turns.'
        : this.zh
          ? '已恢复调度。'
          : 'Scheduling resumed.'
    }
    if (line) {
      this.pending.push(line)
      this.timer ??= setImmediate(() => this.flush())
    }
  }

  flush() {
    clearImmediate(this.timer)
    this.timer = undefined
    if (!this.pending.length || this.launchPending) return
    const report = this.pending.splice(0).join('\n\n')
    if (this.turn) {
      this.turn.enqueue(report)
      if (this.room.state.run.status !== 'active') this.endTurn()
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

  endTurn() {
    this.turn?.close()
  }

  // Yield at an inbox boundary so steering can enter the next native step.
  // A paused member or an approval still belongs to an unfinished mission.
  track(signal) {
    this.endTurn()
    let sink
    const stream = new ReadableStream({
      start(controller) {
        sink = controller
      },
      cancel: () => detach(),
    })
    const turn = {
      enqueue: (text) => sink.enqueue(text),
      close() {
        detach()
        sink.close()
      },
    }
    const detach = () => {
      signal.removeEventListener('abort', abort)
      if (this.turn === turn) this.turn = undefined
    }
    const abort = () => {
      if (signal.reason?.kind === 'user' && this.room.state.run.status === 'active') {
        this.room.end('stopped', this.zh ? '已停止鲸群任务。' : 'Pod mission stopped.')
      }
      this.flush()
      this.endTurn()
    }
    this.turn = turn
    signal.addEventListener('abort', abort, { once: true })
    this.flush()
    if (signal.aborted) abort()
    else if (
      this.room.state.run.status !== 'active' ||
      this.agent.inbox.nextTurn?.length ||
      this.agent.inbox.nextStep?.length
    )
      this.endTurn()
    return stream
  }

  releaseLaunch(input) {
    if (input.source.podLaunch === this.room.state.run.id) this.launchPending = false
  }

  close() {
    this.room.off('change', this.observe)
    clearImmediate(this.timer)
    this.endTurn()
    this.pending.length = 0
  }

  accept(input) {
    const { room, zh } = this
    if (input.source.podLaunch === room.state.run.id) {
      this.releaseLaunch(input)
      if (room.state.run.demo)
        return zh
          ? '离线演示已启动。以下分工和检查结果来自固定样例，不会调用模型或改动项目。'
          : 'Offline demo started. The team is following a scripted review. No models run or project files change.'
      return zh
        ? '鲸群已启动，@coordinator 正在处理任务。'
        : 'The pod has started. @coordinator is on the mission.'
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
      const pending = room.pendingRequests
        ? [...room.pendingRequests.values()]
        : Object.values(room.state.requests)
      const questions = pending.filter((r) => r.kind === 'question' && r.status === 'pending')
      if (questions.length === 1 && questions[0].member === 'coordinator') {
        room.answer(questions[0].id, text)
        return (zh ? '已答复 ' : 'Reply delivered to ') + '@' + questions[0].member + '.'
      }
      room.post('user', ['coordinator'], text, { private: true, kind: 'conversation' })
      return zh ? '已转交给 @coordinator。' : 'Delivered to @coordinator.'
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
    chat.endTurn()
  })
  function discard(agent, m) {
    const receipts = inboxes.get(agent)
    const chat = receipts?.get(m.id)
    if (!chat) return
    receipts.delete(m.id)
    if (m.source.podLaunch) {
      chat.releaseLaunch(m)
      chat.flush()
    }
  }
  ctx.on('agent/inbox/discarded', ({ agent, message }) => discard(agent, message))
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    localSteps.delete(signal)
    const receipts = inboxes.get(agent)
    const isPodInput = (m) => m.source.kind === producer || m.source.podLaunch || receipts?.has(m.id)
    if (!messages.some(isPodInput)) return next()
    const decision = await next()
    if (decision.kind !== 'enter') {
      for (const m of messages) discard(agent, m)
      return decision
    }
    const admitted = new Set(decision.messages.map((m) => m.id))
    for (const m of messages) if (!admitted.has(m.id)) discard(agent, m)
    const owned = messages.filter((m) => admitted.has(m.id) && isPodInput(m))
    if (!owned.length) return decision
    // A final notification can share a claim with an ordinary next-step prompt.
    // Give that prompt its own normal turn, including its original receipt identity.
    const deferred = messages.filter((m) => admitted.has(m.id) && m.source.kind === 'user' && !isPodInput(m))
    for (const m of deferred.toReversed()) agent.inbox.prepend('next-turn', m)
    const replies = []
    let owner
    for (const m of owned) {
      if (m.source.kind === producer && typeof m.source.report === 'string') {
        replies.push(m.source.report)
        const chat = current(agent.session.id)
        if (chat?.room.state.run.id === m.source.runId) owner = chat
      } else if (receipts?.has(m.id)) {
        owner = receipts.get(m.id)
        replies.push(owner.accept(m))
        receipts.delete(m.id)
      } else if (m.source.podLaunch) replies.push('This pod is no longer running. /pod board')
    }
    if (replies.length)
      localSteps.set(signal, {
        sessionId: agent.session.id,
        replies,
        updates: owner?.track(signal),
      })
    const later = new Set(deferred.map((m) => m.id))
    return later.size
      ? { ...decision, messages: decision.messages.filter((m) => !later.has(m.id)) }
      : decision
  })
  ctx.on(
    'llm/stream',
    (request, next) => {
      const step = localSteps.get(request.signal)
      return step && step.sessionId === request.sessionId && !request.purpose
        ? relay(step.replies, step.updates)
        : next()
    },
    true,
  )
}
