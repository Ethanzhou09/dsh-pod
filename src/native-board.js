import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate as nextTick } from 'node:timers/promises'
import { applyCommand, controlBodyLimit } from './control.js'
import { boardEvent, boardSnapshot, tracePage } from './board-data.js'
import { openArchive } from './journal.js'
import { readConfig } from './config.js'
import { inspectRuntimes, memberRuntimes } from './runtimes.js'
import { listMissions, runIdPattern } from './history.js'

const historySize = 256
const archiveLimit = 4

// A conversation can read its own archived runs. Its bookmark selects the latest one.
function bookmark(home, sessionId) {
  return join(home, 'sessions', createHash('sha256').update(sessionId).digest('hex'))
}

function bookmarkedId(home, sessionId) {
  try {
    const id = readFileSync(bookmark(home, sessionId), 'utf8')
    if (runIdPattern.test(id)) return id
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

export function rememberRoom(home, sessionId, room) {
  mkdirSync(join(home, 'sessions'), { recursive: true, mode: 0o700 })
  const target = bookmark(home, sessionId)
  const temp = target + '.' + randomUUID()
  writeFileSync(temp, room.state.run.id, { mode: 0o600 })
  renameSync(temp, target)
}

export function restoreRoom(home, sessionId, runId, recent) {
  try {
    const id = runId ?? bookmarkedId(home, sessionId)
    if (id == null) return
    if (typeof id !== 'string' || !runIdPattern.test(id)) throw new Error('Invalid saved mission')
    const archive = recent?.get(id) ?? openArchive(join(home, 'runs', id, 'events.ndjson'))
    const { run } = archive.state
    if (run.sessionId !== sessionId || run.id !== id) return undefined
    // Read-only rooms have no agent lifecycle to release them. Keep a
    // small working set across conversations, separate from all live rooms.
    if (recent) {
      recent.delete(id)
      recent.set(id, archive)
      if (recent.size > archiveLimit) recent.delete(recent.keys().next().value)
    }
    return archive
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

  async read(cursor, signal, view) {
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
        events.push(boardEvent(event, view))
      }
      if (events.length === state.seq - cursor) return { events, done }
    }
    return {
      snapshot: structuredClone(boardSnapshot(room, archive, view)),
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
export function registerBoardRoutes(ctx, boardFor, home, liveFor = boardFor) {
  for (const method of ['watch', 'history', 'traces', 'runtimes', 'approval', 'control']) {
    ctx.connection.fetch.register({
      path: '/api/dsh-pod/' + method,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          if (!request.headers.get('content-type')?.startsWith('application/json'))
            return Response.json({ error: 'Expected JSON' }, { status: 415 })
          const body = await request.text()
          if (body.length > controlBodyLimit)
            return Response.json({ error: 'Request too large' }, { status: 413 })
          const payload = JSON.parse(body)
          if (
            !payload ||
            typeof payload.sessionId !== 'string' ||
            !payload.sessionId ||
            payload.sessionId.length > 512
          )
            throw new Error('Invalid conversation')
          request.signal.throwIfAborted()
          if (method === 'history') {
            if (!home) return Response.json([])
            const current = liveFor(payload.sessionId)
            return Response.json(
              await listMissions(home, {
                sessionId: payload.sessionId,
                currentRun: current?.room.state.run,
                signal: request.signal,
              }),
            )
          }
          if (method === 'runtimes') {
            if (payload.runId == null && payload.memberId == null && home)
              return Response.json(await inspectRuntimes(readConfig(home), { signal: request.signal }))
            const current = boardFor(payload.sessionId)
            if (!payload.runId || current?.room.state.run.id !== payload.runId)
              throw new Error('This mission has been replaced. Open /pod board.')
            return Response.json(await memberRuntimes(current.room, payload.memberId, request.signal))
          }
          const board = boardFor(
            payload.sessionId,
            method === 'control' || method === 'approval' ? undefined : payload.runId,
          )
          if (method === 'watch' && !payload.runId && !board)
            return Response.json({ error: 'No mission in this conversation' }, { status: 404 })
          if (!board) throw new Error('Start a mission with /pod demo or /pod <mission>.')
          if (payload.runId && payload.runId !== board.room.state.run.id)
            throw new Error('This mission has been replaced. Open /pod board.')
          if (method === 'watch') {
            const batch = await board.read(payload.cursor, request.signal, payload.view)
            if (payload.view === 'board' && batch.snapshot?.archive && payload.runId) {
              const latest = liveFor(payload.sessionId)?.room.state.run
              const latestId =
                latest?.sessionId === payload.sessionId
                  ? latest.id
                  : home && bookmarkedId(home, payload.sessionId)
              if (latestId && latestId !== payload.runId) batch.snapshot.hasNewerMission = true
            }
            return Response.json(batch)
          }
          if (method === 'traces' && payload.runId) return Response.json(tracePage(board.room, payload))
          if (!payload.runId || !board.room.on) throw new Error('Unavailable board action')
          if (method === 'approval') return Response.json(board.room.approvalPage(payload))
          applyCommand(board.room, payload.action)
          return Response.json(null)
        } catch (error) {
          return Response.json({ error: error.message }, { status: 400 })
        }
      },
    })
  }
}
