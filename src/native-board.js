import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate as nextTick } from 'node:timers/promises'
import { applyCommand } from './control.js'
import { emptyState, readJournal, reduceEvent } from './journal.js'

const historySize = 256
const runIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/

// A conversation can read its own archived runs. Its bookmark selects the latest one.
function bookmark(home, sessionId) {
  return join(home, 'sessions', createHash('sha256').update(sessionId).digest('hex'))
}

export function rememberRoom(home, sessionId, room) {
  mkdirSync(join(home, 'sessions'), { recursive: true, mode: 0o700 })
  const target = bookmark(home, sessionId)
  const temp = target + '.' + randomUUID()
  writeFileSync(temp, room.state.run.id, { mode: 0o600 })
  renameSync(temp, target)
}

export function restoreRoom(home, sessionId, runId) {
  try {
    const id = runId ?? readFileSync(bookmark(home, sessionId), 'utf8')
    if (typeof id !== 'string' || !runIdPattern.test(id)) throw new Error('Invalid saved mission')
    const state = readJournal(join(home, 'runs', id, 'events.ndjson')).reduce(reduceEvent, emptyState())
    if (state.run.sessionId !== sessionId || state.run.id !== id) return undefined
    if (state.run.status === 'active') state.run.status = 'interrupted'
    return { state }
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

export class NativeBoard {
  #recent = new Array(historySize)
  #closed = new AbortController()
  #record = (event) => {
    this.#recent[event.seq % historySize] = event
  }

  constructor(room, detach) {
    this.detach = detach
    this.room = room
    room.on?.('change', this.#record)
  }

  async read(cursor, signal) {
    const { room } = this
    const { state } = room
    const archive = !room.on
    const settled = () => archive || (state.run.status !== 'active' && !room.running.size)
    signal.throwIfAborted()
    if (cursor === state.seq && !settled()) {
      const deadline = AbortSignal.timeout(25000)
      try {
        await once(room, 'change', { signal: AbortSignal.any([signal, this.#closed.signal, deadline]) })
        await nextTick() // Send all events produced by one scheduler turn together.
      } catch (error) {
        if (!deadline.aborted) throw error
      }
    }
    const done = settled()
    // Restoring a journal changes archive and run status without advancing its sequence.
    if (
      !archive &&
      Number.isSafeInteger(cursor) &&
      cursor >= 0 &&
      cursor <= state.seq &&
      state.seq - cursor <= historySize
    ) {
      const events = []
      for (let seq = cursor + 1; seq <= state.seq; seq++) {
        const event = this.#recent[seq % historySize]
        if (event?.seq !== seq) break
        events.push(event)
      }
      if (events.length === state.seq - cursor) return { events, done }
    }
    return {
      snapshot: structuredClone({ ...state, archive, adapters: Object.keys(room.config?.adapters ?? {}) }),
      done,
    }
  }

  close() {
    this.#closed.abort()
    this.chat?.close()
    this.room.off?.('change', this.#record)
    this.detach?.()
    this.room.close?.()
  }
}

// Harness admits only the authenticated owner to exact Connection fetch routes.
export function registerBoardRoutes(ctx, boardFor) {
  for (const method of ['watch', 'control']) {
    ctx.connection.fetch.register({
      path: '/api/dsh-pod/' + method,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          if (!request.headers.get('content-type')?.startsWith('application/json'))
            return Response.json({ error: 'Expected JSON' }, { status: 415 })
          const body = await request.text()
          if (body.length > 100000) return Response.json({ error: 'Request too large' }, { status: 413 })
          const payload = JSON.parse(body)
          if (
            !payload ||
            typeof payload.sessionId !== 'string' ||
            !payload.sessionId ||
            payload.sessionId.length > 512
          )
            throw new Error('Invalid conversation')
          const board = boardFor(payload.sessionId, method === 'watch' ? payload.runId : undefined)
          if (!board) throw new Error('Start a mission with /pod demo or /pod <mission>.')
          if (payload.runId && payload.runId !== board.room.state.run.id)
            throw new Error('This mission has been replaced. Open /pod board.')
          request.signal.throwIfAborted()
          if (method === 'watch') return Response.json(await board.read(payload.cursor, request.signal))
          if (!payload.runId || !board.room.on) throw new Error('Unavailable board action')
          applyCommand(board.room, payload.action)
          return Response.json(null)
        } catch (error) {
          return Response.json({ error: error.message }, { status: 400 })
        }
      },
    })
  }
}
