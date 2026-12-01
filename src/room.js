import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Journal, emptyState, reduceEvent } from './journal.js'
import { mentionedNames } from './journal-view.js'
import { parseTurn, buildPrompt } from './protocol.js'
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
const reviewRequest = 'The coordinator requested completion. Review outstanding work and sign off when ready.'

export class Room extends EventEmitter {
  constructor({ task, cwd, home, config, runner, solo = false, clock = Date.now }) {
    super()
    if (typeof task !== 'string' || !task.trim() || task.length > 32_000)
      throw new Error('Mission must contain 1–32000 characters')
    this.config = config
    this.clock = clock
    this.runner = runner
    this.state = emptyState()
    this.queue = new Set()
    this.running = new Map()
    this.sessions = new Map()
    this.approvals = new Map()
    this.inboxes = new Map()
    const id = randomUUID()
    this.directory = join(home, 'runs', id)
    this.journal = new Journal(this.directory)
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
    reduceEvent(this.state, event)
    this.emit('change', event)
  }
  member(id) {
    const member = Object.hasOwn(this.state.members, id) && this.state.members[id]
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
    const members = Object.values(this.state.members)
    const mentions = mentionedNames(text)
    const targets = new Set()
    for (const tag of [...to, ...mentions]) {
      if (tag === 'user') {
        targets.add('user')
        continue
      }
      const matches = members.filter((m) => m.id === tag || m.group === tag || tag === 'all')
      if (!matches.length && to.includes(tag) && tag !== 'user') throw new Error(`Unknown recipient: ${tag}`)
      for (const m of matches)
        if (m.id !== from && m.role !== 'monitor' && m.status !== 'retired') targets.add(m.id)
    }
    return [...targets]
  }
  post(from, to, text, { kind = 'message', private: direct = false, wake = true } = {}) {
    if (this.state.run.status !== 'active') throw new Error('This mission has ended')
    if (typeof text !== 'string' || !text.trim() || text.length > 64_000)
      throw new Error('Message must contain 1–64000 characters')
    const recipients = direct
      ? to.map(id => id === 'user' && from === 'coordinator' ? id : this.member(id).id)
      : this.recipients(from, to, text)
    if (direct && recipients.some((id) => id !== 'user' && (this.member(id).status === 'retired' || id === 'monitor')))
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
    if (from === 'user' && kind !== 'mission') this.revision++
    if (wake) for (const id of recipients) if (id !== 'user') this.enqueue(id, post)
    this.schedule()
    return post
  }
  enqueue(id, post) {
    this.inboxes.get(id).push(post)
    this.queue.add(id)
    if (!this.running.has(id)) this.emitData('member', { id, status: 'queued' })
  }
  schedule() {
    if (this.scheduled || this.state.run.status !== 'active') return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      if (this.state.run.status !== 'active') return
      for (const id of this.queue) {
        if (this.running.size >= this.config.concurrency) break
        if (this.running.has(id)) continue
        this.queue.delete(id)
        void this.takeTurn(id)
      }
      this.armMonitor()
    })
  }
  armMonitor() {
    clearTimeout(this.stall)
    if (this.state.run.mode === 'solo') return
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
    const timeout = setTimeout(() => controller.abort(new Error('Agent turn timed out')), this.config.turnMs)
    timeout.unref()
    const inbox = this.inboxes.get(id).splice(0, 16)
    if (this.inboxes.get(id).length) this.queue.add(id)
    const revision = this.revision
    this.emitData('member', {
      id,
      status: 'working',
      error: '',
      activity: member.brief,
      turns: member.turns + 1,
      lastRead: this.state.posts.length,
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
        text: result.slice(-32000),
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
        this.emitData('member', { id, status: 'paused', error: String(error.message || error).slice(-4000) })
        this.post('system', [], `@${id} paused. ${member.error}`, { kind: 'error', wake: false })
      }
    } finally {
      clearTimeout(timeout)
      this.running.delete(id)
      this.cancelApprovals(id)
      if (!['paused', 'retired'].includes(member.status))
        this.emitData('member', { id, status: this.queue.has(id) ? 'queued' : 'waiting', activity: '' })
      if (id === 'verifier' && this.finishWaitingForVerifier && member.status === 'waiting') {
        this.finishWaitingForVerifier = false
        if (
          this.state.run.status === 'active' && !this.queue.has('coordinator') &&
          !this.hasPendingRequests() && !this.outstandingWorkers().length
        ) {
          const signed = this.verified === this.revision
          this.post(
            'system',
            [signed ? 'coordinator' : 'verifier'],
            signed ? 'The verifier has settled. Report the verified outcome.' : reviewRequest,
            { kind: 'review' },
          )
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
        (params) => this.permission(member.id, params),
        (activity) => {
          if (!this.running.has(member.id)) return
          this.emitData('trace', {
            id: member.id,
            turn: member.turns,
            time: this.clock(),
            kind: 'tool',
            text: activity.slice(0, 400),
          })
          this.emitData('member', { id: member.id, activity: activity.slice(0, 240) })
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
      if (this.state.run.sessionId && member.id === 'coordinator' && action.to?.length === 1 && action.to[0] === 'user')
        return this.post(member.id, ['user'], text, { private: true, wake: false, kind: 'reply' })
      return this.post(member.id, action.to || [], text)
    }
    if (op === 'spawn') return this.spawnWorkers(action)
    if (op === 'switch') return this.switchMember(id, action)
    if (op === 'retire') return this.retire(id)
    if (op === 'pass') {
      if (this.hasPendingRequests()) return
      const outstanding = this.outstandingWorkers()
      if (outstanding.length || revision !== this.revision) {
        return this.post(
          'system',
          ['verifier'],
          'New worker activity arrived during review. Check the latest board and wait for outstanding workers before sign-off.',
          { kind: 'review', wake: !outstanding.length },
        )
      }
      this.verified = revision
      return this.post(member.id, ['coordinator'], text, { kind: 'verified' })
    }
    if (op === 'answer') {
      if (this.hasPendingRequests()) return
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
      const verifier = this.member('verifier')
      // A review may have another message queued when it signs off. Sending
      // another review now would keep it perpetually busy at each finish request.
      if (this.running.has('verifier') || this.queue.has('verifier')) {
        this.finishWaitingForVerifier = true
        return
      }
      if (
        this.hasPendingRequests() ||
        this.verified !== this.revision ||
        this.outstandingWorkers().length ||
        !quiet.has(verifier.status)
      ) {
        return this.post('system', ['verifier'], reviewRequest, { kind: 'review' })
      }
      this.post('coordinator', [], text, { kind: 'result', wake: false })
      this.end('complete', text)
    }
  }
  hasPendingRequests() {
    return Object.values(this.state.requests).some((r) => r.status === 'pending')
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
      !Object.hasOwn(this.config.adapters, agent) ||
      typeof model !== 'string' ||
      (group && (!namePattern.test(group) || reserved.has(group)))
    )
      throw new Error('Unknown adapter or invalid model/group')
    if (!Number.isInteger(count) || count < 1 || Object.keys(this.state.members).length + count > MAX_MEMBERS)
      throw new Error('Invalid team size')
    const ids = Array.from({ length: count }, (_, i) => (count === 1 ? id : `${id}-${i + 1}`))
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
        group: group || (count > 1 ? id : ''),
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
    if (!Object.hasOwn(this.config.adapters, next) || typeof model !== 'string')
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
    for (const request of Object.values(this.state.requests))
      if (request.member === id && request.kind === 'question' && request.status === 'pending')
        this.answer(request.id, null)
    this.queue.delete(id)
    this.running.get(id)?.abort(new Error('Worker retired'))
    this.dropSession(id)
    this.cancelApprovals(id)
  }
  permission(member, params) {
    if (!this.running.has(member) || this.state.run.status !== 'active') return Promise.resolve(null)
    const id = randomUUID()
    const options = params.options.map((o) => ({ id: o.optionId, name: o.name, kind: o.kind }))
    this.emitData('request', {
      id,
      member,
      title: params.toolCall.title || 'Tool permission',
      freeText: Boolean(params.freeText),
      detail: JSON.stringify(params.toolCall.rawInput ?? params.toolCall.content ?? '').slice(0, 24000),
      options,
      status: 'pending',
    })
    this.emitData('member', { id: member, status: 'approval' })
    return new Promise((resolve) => this.approvals.set(id, resolve))
  }
  answer(id, choice) {
    const request = this.state.requests[id]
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
        (typeof choice !== 'string' ||
          choice.length > 64000 ||
          (!request.freeText && !request.options.some((o) => o.id === choice))))
    )
      throw new Error('Invalid or expired permission choice')
    this.emitData('request', { id, status: 'resolved', choice })
    this.approvals.get(id)(choice)
    this.approvals.delete(id)
    if (
      this.member(request.member).status === 'approval' &&
      ![...this.approvals.keys()].some((key) => this.state.requests[key].member === request.member)
    )
      this.emitData('member', { id: request.member, status: 'working' })
  }
  cancelApprovals(id) {
    for (const key of this.approvals.keys())
      if (this.state.requests[key].member === id) this.answer(key, null)
  }
  dropSession(id) {
    this.sessions.get(id)?.close()
    this.sessions.delete(id)
  }
  end(status, result) {
    if (this.state.run.status !== 'active') return
    this.emitData('run', { status, result, ended: this.clock() })
    clearTimeout(this.stall)
    this.queue.clear()
    for (const r of Object.values(this.state.requests)) if (r.status === 'pending') this.answer(r.id, null)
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
