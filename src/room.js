import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Journal } from './journal.js'
import { resolveRecipients } from './journal-view.js'
import { parseTurn, buildPrompt, takeInbox } from './protocol.js'
import { textTurn } from './adapters/process.js'
import { PiSession } from './adapters/pi.js'
import { AcpSession } from './adapters/acp.js'

const git = promisify(execFile)
const namePattern = /^[a-z][a-z0-9-]{0,31}$/
const reserved = new Set([
  'all',
  'user',
  'system',
  'constructor',
  'prototype',
  'monitor',
  'coordinator',
  'verifier',
])
const quiet = new Set(['waiting', 'retired'])
const MAX_MEMBERS = 64
const detailPageSize = 24_000

// Keep both halves of a surrogate pair on the same side of a boundary.
function boundary(text, at, direction = -1) {
  const code = text.charCodeAt(at)
  return code >= 0xdc00 && code <= 0xdfff && at > 0 && text.codePointAt(at - 1) > 0xffff ? at + direction : at
}

function detailSlice(text, page) {
  return text.slice(boundary(text, page * detailPageSize), boundary(text, (page + 1) * detailPageSize))
}

// Copy a bounded slice so a small live preview cannot keep the entire
// adapter response alive. The original length also travels with the record.
function recordedText(text, limit, tail = false) {
  if (text.length <= limit) return { text }
  const part = tail
    ? text.slice(boundary(text, text.length - limit, 1))
    : text.slice(0, boundary(text, limit))
  return { text: structuredClone(part), originalLength: text.length }
}

const reviewRequest = 'The coordinator requested completion. Review outstanding work and sign off when ready.'

export class Room extends EventEmitter {
  constructor({ task, cwd, home, config, runner, solo = false, clock = Date.now }) {
    super()
    if (typeof task !== 'string' || !task.trim() || task.length > 32_000)
      throw new Error('Mission must contain 1–32000 characters')
    this.config = config
    this.clock = clock
    this.runner = runner
    this.queue = new Set()
    this.running = new Map()
    this.sessions = new Map()
    this.approvals = new Map()
    this.inboxes = new Map()
    const id = randomUUID()
    this.directory = join(home, 'runs', id)
    this.journal = new Journal(this.directory, { track: true })
    this.state = this.journal.view.state
    this.pendingRequests = this.journal.view.pendingRequests
    this.traceIndex = this.journal.view.traceIndex
    this.verified = -1
    this.revision = 0
    this.emitData('run', {
      id,
      task: task.trim(),
      cwd,
      started: clock(),
      status: 'active',
      ...(solo && { mode: 'solo' }),
    })
    this.add('coordinator', 'coordinator', 'Divide the mission and report the verified outcome.')
    if (!solo) {
      this.add('verifier', 'verifier', 'Check the integrated work and route findings to its owner.')
      this.add('monitor', 'monitor', 'Watch for an idle team with an unfinished mission.')
    }
    this.post('user', ['coordinator'], task.trim(), { kind: 'mission' })
  }

  emitData(type, data) {
    const event = { seq: this.state.seq + 1, time: this.clock(), type, data }
    this.journal.append(event)
    this.emit('change', event)
  }
  member(id) {
    const member = typeof id === 'string' && Object.hasOwn(this.state.members, id) && this.state.members[id]
    if (!member) throw new Error(`Unknown member: ${id}`)
    return member
  }
  add(id, role, brief, opts = {}) {
    this.inboxes.set(id, [])
    this.emitData('member', {
      id,
      role,
      brief,
      status: 'waiting',
      turns: 0,
      lastRead: 0,
      agent: role === 'monitor' ? 'local' : this.config.defaultAgent,
      model: role === 'monitor' ? '' : this.config.defaultModel || '',
      ...opts,
    })
  }
  recipients(from, to, text) {
    return resolveRecipients(this.state.members, from, to, text).recipients
  }
  post(from, to, text, { kind = 'message', private: direct = false, wake = true, expectedRecipients } = {}) {
    if (this.state.run.status !== 'active') throw new Error('This mission has ended')
    if (typeof text !== 'string' || !text.trim() || text.length > 64_000)
      throw new Error('Message must contain 1–64000 characters')
    if (!Array.isArray(to) || !to.every((tag) => typeof tag === 'string' && namePattern.test(tag)))
      throw new Error('Expected a recipient list')
    if (direct && to.length !== 1) throw new Error('Choose one direct recipient')
    const recipients = direct
      ? to.map((id) => (id === 'user' && from === 'coordinator' ? id : this.member(id).id))
      : this.recipients(from, to, kind === 'message' ? text : '')
    if (
      expectedRecipients !== undefined &&
      (!Array.isArray(expectedRecipients) ||
        expectedRecipients.length !== recipients.length ||
        recipients.some((id) => !expectedRecipients.includes(id)))
    )
      throw new Error('Recipients changed. Review the updated recipients and send again.')
    if (from === 'user' && wake && !recipients.length)
      throw new Error('No active recipient. Check the handle or include @coordinator.')
    if (
      direct &&
      recipients.some((id) => id !== 'user' && (this.member(id).status === 'retired' || id === 'monitor'))
    )
      throw new Error('This member cannot receive direct messages')
    const post = {
      n: this.state.posts.length + 1,
      time: this.clock(),
      from,
      to: recipients,
      text,
      kind,
      private: direct,
    }
    this.emitData('post', post)
    if (
      (!direct && this.state.members[from]?.role === 'worker') ||
      (wake && recipients.some((id) => this.state.members[id]?.role === 'worker'))
    )
      this.revision++
    if (from === 'user' && kind !== 'mission') {
      this.revision++
      this.monitorNotified = false
    }
    if (wake) for (const id of recipients) if (id !== 'user') this.enqueue(id, post)
    this.schedule()
    return post
  }
  enqueue(id, post) {
    this.inboxes.get(id).push(post)
    // A teammate's report must not cause automatic retries of a failed tool
    // turn. Keep it in the mailbox for an explicit retry or runtime switch.
    if (this.member(id).status === 'paused' && post.from !== 'user') return
    if (this.queue.has(id)) return
    this.queue.add(id)
    if (!this.running.has(id)) this.emitData('member', { id, status: 'queued' })
  }
  setDispatchPaused(paused) {
    if (this.state.run.status !== 'active') throw new Error('This mission has ended')
    if (Boolean(this.state.run.dispatchPaused) === paused) return
    clearTimeout(this.stall)
    this.emitData('run', { dispatchPaused: paused })
    if (!paused) this.schedule()
  }
  retryMember(id, turn) {
    if (this.state.run.status !== 'active') throw new Error('This mission has ended')
    const member = this.member(id)
    if (member.status !== 'paused' || (turn != null && turn !== member.turns))
      throw new Error('This failed turn is no longer waiting for a retry')
    this.monitorNotified = false
    this.queue.add(id)
    this.emitData('member', { id, status: 'queued', error: '', activity: '' })
    this.schedule()
  }
  schedule() {
    if (this.scheduled || this.state.run.status !== 'active' || this.state.run.dispatchPaused) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      if (this.state.run.status !== 'active' || this.state.run.dispatchPaused) return
      if (
        this.reviewPending &&
        !this.hasPendingRequests() &&
        !this.outstandingWorkers().length &&
        !this.queue.has('coordinator') &&
        !this.running.has('coordinator') &&
        !this.running.has('verifier') &&
        this.member('verifier').status !== 'paused'
      ) {
        this.reviewPending = false
        if (!this.queue.has('verifier')) this.post('system', ['verifier'], reviewRequest, { kind: 'review' })
      }
      for (const id of this.queue) {
        if (this.state.run.dispatchPaused || this.running.size >= this.config.concurrency) break
        if (this.running.has(id)) continue
        this.queue.delete(id)
        void this.takeTurn(id)
      }
      this.armMonitor()
    })
  }
  armMonitor() {
    clearTimeout(this.stall)
    if (this.state.run.mode === 'solo' || this.state.run.dispatchPaused) return
    if (
      this.running.size ||
      this.queue.size ||
      this.monitorNotified ||
      this.hasPendingRequests() ||
      this.state.run.status !== 'active'
    )
      return
    this.stall = setTimeout(() => {
      this.monitorNotified = true
      const paused = Object.values(this.state.members).filter((m) => m.status === 'paused')
      this.post(
        'monitor',
        ['coordinator'],
        paused.length
          ? `Paused: ${paused.map((m) => m.id).join(', ')}. Check their errors and choose how to proceed.`
          : 'The pod is idle and the mission is open. Review the board and assign the next step.',
        { kind: 'stall', wake: this.member('coordinator').status !== 'paused' },
      )
    }, this.config.stallMs)
    this.stall.unref()
  }
  async takeTurn(id) {
    const member = this.member(id)
    const controller = new AbortController()
    this.running.set(id, controller)
    const timeout = setTimeout(() => {
      const waiting = member.status === 'approval'
      controller.abort(
        new Error(waiting ? 'Agent turn timed out waiting for approval' : 'Agent turn timed out'),
      )
      // A runner may be awaiting the permission promise itself.
      this.cancelApprovals(id)
    }, this.config.turnMs)
    timeout.unref()
    const mailbox = this.inboxes.get(id)
    const lastRead = member.lastRead
    const inbox = takeInbox(mailbox)
    if (mailbox.length) this.queue.add(id)
    const revision = this.revision
    this.emitData('member', {
      id,
      status: 'working',
      error: '',
      activity: member.brief,
      turnStarted: this.clock(),
      turns: member.turns + 1,
      lastRead: mailbox.length ? mailbox[0].n - 1 : this.state.posts.length,
    })
    try {
      const input = {
        member,
        inbox,
        prompt: buildPrompt(this, member, inbox),
        model: member.model,
        cwd: member.worktree || this.state.run.cwd,
        signal: controller.signal,
      }
      const result = this.runner ? await this.runner(input) : await this.runAdapter(input)
      controller.signal.throwIfAborted()
      this.emitData('trace', {
        id,
        turn: member.turns,
        time: this.clock(),
        kind: 'reply',
        ...recordedText(result, 32_000, true),
      })
      if (this.state.run.mode === 'solo') {
        if (!result.trim()) throw new Error('The agent returned an empty answer')
        this.post(id, [], result.slice(0, 64000), {
          kind: this.queue.has(id) ? 'message' : 'result',
          wake: false,
        })
        if (!this.queue.has(id)) this.end('complete', result)
        return
      }
      const actions = parseTurn(result, member.role)
      for (const action of actions) {
        if (this.state.run.status !== 'active') break
        const outcome = this.act(member, action, revision)
        if (outcome instanceof Promise) await outcome
      }
      if (id !== 'coordinator' && actions.some((a) => a.op !== 'wait')) this.monitorNotified = false
    } catch (error) {
      if (this.state.run.status === 'active' && member.status !== 'retired') {
        this.inboxes.get(id).unshift(...inbox)
        this.dropSession(id)
        this.queue.delete(id)
        this.emitData('member', {
          id,
          status: 'paused',
          lastRead,
          activity: '',
          error: String(error.message || error).slice(-4000),
        })
        this.post('system', [id], `@${id} paused. Check member details to retry or switch runtime.`, {
          kind: 'error',
          wake: false,
        })
      }
    } finally {
      clearTimeout(timeout)
      this.running.delete(id)
      this.cancelApprovals(id)
      if (!['paused', 'retired'].includes(member.status))
        this.emitData('member', { id, status: this.queue.has(id) ? 'queued' : 'waiting', activity: '' })
      if (id === 'verifier' && this.finishWaitingForVerifier && member.status === 'waiting') {
        this.finishWaitingForVerifier = false
        if (this.state.run.status === 'active' && !this.queue.has('coordinator')) {
          // A worker or human decision may have intervened while this
          // verifier turn was settling. Keep the handoff until it is clear.
          if (
            this.hasPendingRequests() ||
            this.outstandingWorkers().length ||
            this.verified !== this.revision
          )
            this.reviewPending = true
          else
            this.post('system', ['coordinator'], 'The verifier has settled. Report the verified outcome.', {
              kind: 'review',
            })
        }
      }
      this.schedule()
      if (this.closed && !this.running.size) this.journal.close()
    }
  }
  async runAdapter(input) {
    const { member, cwd, signal, prompt, model } = input
    const adapter = this.config.adapters[member.agent]
    if (adapter.protocol === 'text') return textTurn(adapter, input)
    let session = this.sessions.get(member.id)
    if (!session || session.closed) {
      const Session = adapter.protocol === 'pi-rpc' ? PiSession : AcpSession
      session = new Session(
        adapter,
        cwd,
        (params) =>
          this.sessions.get(member.id) === session && !session.closed
            ? this.permission(member.id, params)
            : null,
        (activity) => {
          if (this.sessions.get(member.id) !== session || session.closed || !this.running.has(member.id))
            return
          if (typeof activity !== 'string' || !activity) return
          const record = recordedText(activity, 400)
          this.emitData('trace', {
            id: member.id,
            turn: member.turns,
            time: this.clock(),
            kind: 'tool',
            ...record,
          })
          // ACP can repeat the title at every stage of a single tool call.
          // Keep the events, but redraw the roster only when the label changes.
          const label = record.text.slice(0, boundary(record.text, 240))
          if (member.activity !== label) this.emitData('member', { id: member.id, activity: label })
        },
        (activeModel, choices) => this.emitData('member', { id: member.id, activeModel, choices }),
      )
      this.sessions.set(member.id, session)
    }
    return session.turn(prompt, model, signal)
  }
  act(member, action, revision) {
    const { op, id, text } = action
    if (op === 'ask') {
      this.post(member.id, ['user'], text, { kind: 'question', wake: false })
      this.emitData('request', {
        id: randomUUID(),
        member: member.id,
        kind: 'question',
        title: text,
        detail: '',
        freeText: true,
        options: [],
        status: 'pending',
      })
      return
    }
    if (op === 'post') {
      if (
        this.state.run.sessionId &&
        member.id === 'coordinator' &&
        action.to?.length === 1 &&
        action.to[0] === 'user'
      )
        return this.post(member.id, ['user'], text, { private: true, wake: false, kind: 'reply' })
      return this.post(member.id, action.to || [], text)
    }
    if (op === 'spawn') return this.spawnWorkers(action)
    if (op === 'switch') return this.switchMember(id, action)
    if (op === 'retire') return this.retire(id)
    if (op === 'pass') {
      if (this.hasPendingRequests()) {
        this.reviewPending = true
        return
      }
      const outstanding = this.outstandingWorkers()
      // A bounded inbox can leave evidence that predates this turn's
      // revision, but that the verifier hasn't actually received yet.
      const unread = this.inboxes
        .get('verifier')
        .some((post) => post.from === 'user' || this.state.members[post.from]?.role === 'worker')
      if (outstanding.length || unread || revision !== this.revision) {
        if (outstanding.length) this.reviewPending = true
        return this.post(
          'system',
          ['verifier'],
          'New worker activity arrived during review. Check the latest board and wait for outstanding workers before sign-off.',
          { kind: 'review', wake: !outstanding.length && !this.queue.has('verifier') },
        )
      }
      this.reviewPending = false
      this.verified = revision
      return this.post(member.id, ['coordinator'], text, { kind: 'verified' })
    }
    if (op === 'answer') {
      if (this.hasPendingRequests() || this.queue.has('coordinator')) return
      if (
        Object.values(this.state.members).some((m) => m.role === 'worker') ||
        this.member('verifier').turns ||
        this.queue.size ||
        revision !== this.revision
      ) {
        return this.post(
          'system',
          ['coordinator'],
          'A team or new instructions are present. Read the board and finish after verification.',
        )
      }
      this.post('coordinator', [], text, { kind: 'result', wake: false })
      this.emitData('run', { mode: 'direct' })
      this.end('complete', text)
    }
    if (op === 'finish') {
      if (this.queue.has('coordinator')) return
      const verifier = this.member('verifier')
      // A review may have another message queued when it signs off. Sending
      // another review now would keep it perpetually busy at each finish request.
      if (this.running.has('verifier') || this.queue.has('verifier')) {
        this.finishWaitingForVerifier = true
        return
      }
      if (this.hasPendingRequests() || this.outstandingWorkers().length || verifier.status === 'paused') {
        this.reviewPending = true
        return
      }
      if (this.verified !== this.revision || !quiet.has(verifier.status)) {
        return this.post('system', ['verifier'], reviewRequest, { kind: 'review' })
      }
      this.post('coordinator', [], text, { kind: 'result', wake: false })
      this.end('complete', text)
    }
  }
  hasPendingRequests() {
    return this.pendingRequests.size > 0
  }
  outstandingWorkers() {
    return Object.values(this.state.members).filter((m) => m.role === 'worker' && !quiet.has(m.status))
  }
  async spawnWorkers({
    id,
    brief,
    agent = this.config.defaultAgent,
    model = agent === this.config.defaultAgent ? this.config.defaultModel || '' : '',
    group = '',
    count = 1,
    fork,
    isolated = false,
  }) {
    if (
      typeof id !== 'string' ||
      !namePattern.test(id) ||
      reserved.has(id) ||
      typeof brief !== 'string' ||
      !brief.trim() ||
      brief.length > 8000
    )
      throw new Error('Invalid worker name or brief')
    if (
      typeof agent !== 'string' ||
      !Object.hasOwn(this.config.adapters, agent) ||
      typeof model !== 'string' ||
      typeof group !== 'string' ||
      typeof isolated !== 'boolean' ||
      (fork != null && typeof fork !== 'string') ||
      (group && (!namePattern.test(group) || reserved.has(group)))
    )
      throw new Error('Unknown adapter or invalid model/group')
    if (!Number.isInteger(count) || count < 1 || Object.keys(this.state.members).length + count > MAX_MEMBERS)
      throw new Error('Invalid team size')
    const ids = Array.from({ length: count }, (_, i) => (count === 1 ? id : `${id}-${i + 1}`))
    const team = group || (count > 1 ? id : '')
    const groups = new Set(Object.values(this.state.members).map((m) => m.group))
    if ((team && (this.state.members[team] || ids.includes(team))) || ids.some((name) => groups.has(name)))
      throw new Error('Worker and group handles must be distinct')
    if (ids.some((name) => this.state.members[name] || !namePattern.test(name)))
      throw new Error('Worker name already used or too long')
    const forkContext = fork
      ? {
          from: this.member(fork).id,
          brief: this.member(fork).brief,
          history: this.state.posts
            .filter((p) => !p.private && (p.from === fork || p.to.includes(fork)))
            .slice(-12)
            .map((p) => ({ ...p, text: p.text.slice(-3000) })),
        }
      : undefined
    for (const name of ids) {
      const worktree = isolated ? join(this.directory, 'worktrees', name) : undefined
      if (worktree) {
        await git('git', ['worktree', 'add', '--detach', worktree, 'HEAD'], {
          cwd: this.state.run.cwd,
          signal: this.running.get('coordinator')?.signal,
        })
        if (this.state.run.status !== 'active') return
      }
      this.add(name, 'worker', brief, {
        agent,
        model,
        group: team,
        ...(worktree && { worktree }),
        ...(forkContext && { forkContext }),
      })
      this.revision++
      this.post('coordinator', [name], brief, { kind: 'brief' })
    }
  }
  switchMember(id, { agent, model = '' }) {
    const m = this.member(id)
    if (m.role === 'monitor' || !['paused', 'waiting'].includes(m.status))
      throw new Error('Switch a waiting or paused member')
    const next = agent || m.agent
    if (typeof next !== 'string' || !Object.hasOwn(this.config.adapters, next) || typeof model !== 'string')
      throw new Error('Invalid adapter or model')
    if (m.agent !== next || m.status === 'paused') this.dropSession(id)
    this.emitData('member', {
      id,
      agent: next,
      model,
      activeModel: this.sessions.has(id) ? m.activeModel || '' : '',
      choices: this.sessions.has(id) ? m.choices || [] : [],
      status: 'waiting',
      error: '',
    })
    this.post('system', [id], 'Runtime changed. Continue your brief using your board history.')
  }
  retire(id) {
    const m = this.member(id)
    if (m.role !== 'worker' || m.status === 'retired') throw new Error('Choose an existing worker')
    this.emitData('member', { id, status: 'retired' })
    for (const request of this.pendingRequests.values())
      if (request.member === id && request.kind === 'question') this.answer(request.id, null)
    this.queue.delete(id)
    this.running.get(id)?.abort(new Error('Worker retired'))
    this.dropSession(id)
    this.cancelApprovals(id)
    this.schedule()
  }
  permission(member, params) {
    const turn = this.running.get(member)
    if (!turn || turn.signal.aborted || this.state.run.status !== 'active') return Promise.resolve(null)
    const id = randomUUID()
    const expiresAt = this.member(member).turnStarted + this.config.turnMs
    const raw = params.toolCall.rawInput ?? params.toolCall.content ?? ''
    const detail = typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)
    const detailPages = Math.ceil(detail.length / detailPageSize)
    const options = params.options.map((o) => ({ id: o.optionId, name: o.name, kind: o.kind }))
    // Keep the extra pages only for the lifetime of the decision. The
    // journal, snapshots and event stream get the same bounded preview.
    const answer = new Promise((resolve) => this.approvals.set(id, { resolve, detail }))
    this.emitData('request', {
      id,
      member,
      title: params.toolCall.title || 'Tool permission',
      freeText: Boolean(params.freeText),
      detail: detailPages > 1 ? structuredClone(detailSlice(detail, 0)) : detail,
      ...(detailPages > 1 && { detailTruncated: true, detailPages }),
      expiresAt,
      options,
      status: 'pending',
    })
    if (this.approvals.has(id)) this.emitData('member', { id: member, status: 'approval' })
    return answer
  }
  approvalPage({ id, page }) {
    const pending = this.approvals.get(id)
    const request = this.pendingRequests.get(id)
    if (!pending || this.state.run.status !== 'active' || this.clock() >= request.expiresAt)
      throw new Error('This permission request is no longer pending')
    if (!Number.isSafeInteger(page) || page < 0 || page >= (request.detailPages ?? 1))
      throw new Error('Invalid permission page')
    return { detail: detailSlice(pending.detail, page) }
  }
  answer(id, choice) {
    const request = this.pendingRequests.get(id)
    if (request?.kind === 'question') {
      if (
        request.status !== 'pending' ||
        (choice !== null && (typeof choice !== 'string' || !choice.trim() || choice.length > 64000))
      )
        throw new Error('Invalid or expired reply')
      this.emitData('request', { id, status: 'resolved', choice })
      if (this.state.run.status === 'active' && this.member(request.member).status !== 'retired')
        this.post('user', [request.member], choice || 'Question dismissed.', { private: true })
      return
    }
    if (
      !this.approvals.has(id) ||
      (choice !== null &&
        (this.clock() >= request.expiresAt ||
          typeof choice !== 'string' ||
          choice.length > 64000 ||
          (!request.freeText && !request.options.some((o) => o.id === choice))))
    )
      throw new Error('Invalid or expired permission choice')
    const { resolve } = this.approvals.get(id)
    this.approvals.delete(id)
    this.emitData('request', { id, status: 'resolved', choice })
    resolve(choice)
    if (
      this.member(request.member).status === 'approval' &&
      ![...this.approvals.keys()].some((key) => this.pendingRequests.get(key).member === request.member)
    )
      this.emitData('member', { id: request.member, status: 'working' })
  }
  cancelApprovals(id) {
    for (const key of this.approvals.keys())
      if (this.pendingRequests.get(key).member === id) this.answer(key, null)
  }
  dropSession(id) {
    this.sessions.get(id)?.close()
    this.sessions.delete(id)
  }
  end(status, result) {
    if (this.state.run.status !== 'active') return
    this.emitData('run', {
      status,
      result,
      ended: this.clock(),
      ...(this.state.run.dispatchPaused && { dispatchPaused: false }),
    })
    clearTimeout(this.stall)
    this.queue.clear()
    for (const r of this.pendingRequests.values()) this.answer(r.id, null)
    for (const controller of this.running.values()) controller.abort(new Error('Mission ended'))
    for (const id of this.sessions.keys()) this.dropSession(id)
    for (const m of Object.values(this.state.members))
      if (m.status === 'queued') this.emitData('member', { id: m.id, status: 'waiting' })
  }
  close() {
    this.closed = true
    this.end('stopped', 'Stopped by operator')
    if (!this.running.size) this.journal.close()
  }
}
