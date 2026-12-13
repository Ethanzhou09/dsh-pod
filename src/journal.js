import { openSync, readSync, writeSync, closeSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { emptyState, reduceEvent } from './journal-view.js'

export { emptyState, reduceEvent }

// Single writer per run. Every record is visible to a tailing reader before notification.
export class Journal {
  constructor(dir, { track = false } = {}) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, 'events.ndjson')
    this.fd = openSync(path, 'wx', 0o600)
    this.offset = 0
    if (track) this.view = indexedView(path, true)
  }
  append(event) {
    const bytes = Buffer.from(JSON.stringify(event) + '\n')
    for (let offset = 0; offset < bytes.length; ) offset += writeSync(this.fd, bytes, offset)
    this.view?.add(event, this.offset, bytes.length - 1)
    this.offset += bytes.length
  }
  close() {
    if (this.fd != null) closeSync(this.fd)
    this.fd = null
  }
}

// Scan byte boundaries so a split UTF-8 character never changes the offsets.
// A final record with no newline is an interrupted append and is ignored.
function scanJournal(path, visit) {
  const fd = openSync(path, 'r')
  try {
    let buffer = Buffer.allocUnsafe(128 * 1024),
      offset = 0,
      used = 0
    for (;;) {
      if (used === buffer.length) {
        const larger = Buffer.allocUnsafe(buffer.length * 2)
        buffer.copy(larger)
        buffer = larger
      }
      const size = readSync(fd, buffer, used, buffer.length - used)
      if (!size) return
      let start = 0,
        end = used
      used += size
      const bytes = buffer.subarray(0, used)
      while ((end = bytes.indexOf(10, end)) >= 0) {
        visit(JSON.parse(bytes.toString('utf8', start, end)), offset + start, end - start)
        start = ++end
      }
      if (start) {
        bytes.copy(buffer, 0, start)
        used -= start
        offset += start
      }
    }
  } finally {
    closeSync(fd)
  }
}

export function readJournal(path) {
  const events = []
  scanJournal(path, (event) => events.push(event))
  return events
}

// Offsets refer to complete records, measured before decoding UTF-8.
function readRecord(fd, { offset, length, seq }, type, id) {
  const line = Buffer.allocUnsafe(length)
  let used = 0
  while (used < length) {
    const n = readSync(fd, line, used, length - used, offset + used)
    if (!n) throw new Error('The archived journal changed. Reopen the mission.')
    used += n
  }
  const event = JSON.parse(line.toString('utf8'))
  if (event.seq !== seq || event.type !== type || event.data.id !== id)
    throw new Error('The archived journal changed. Reopen the mission.')
  return event.data
}

// Keep only outstanding decisions in the scheduler. A legacy full-state
// read can recover completed questions and tool decisions in one file pass.
function requestIndex(path) {
  const rows = new Map()
  const pending = new Map()
  function add({ seq, data }, offset, length) {
    if (!rows.has(data.id)) rows.set(data.id, [])
    rows.get(data.id).push({ seq, offset, length })
    const entry = Object.assign(pending.get(data.id) ?? {}, data)
    if (entry.status === 'pending') pending.set(data.id, entry)
    else pending.delete(data.id)
  }
  function full() {
    if (pending.size === rows.size) return Object.fromEntries(pending)
    const fd = openSync(path, 'r')
    try {
      const entries = new Map()
      for (const [id, events] of rows) {
        if (pending.has(id)) entries.set(id, pending.get(id))
        else {
          const entry = {}
          for (const row of events) Object.assign(entry, readRecord(fd, row, 'request', id))
          entries.set(id, entry)
        }
      }
      return Object.fromEntries(entries)
    } finally {
      closeSync(fd)
    }
  }
  return { pending, add, full }
}

// A live room and its read-only replay use the same projection. Keep byte
// offsets for history, plus only the last four replies needed by live prompts.
function indexedView(path, live = false) {
  const state = emptyState()
  const requests = requestIndex(path)
  Object.defineProperty(state, 'requests', { enumerable: true, get: requests.full })
  const positions = new Map()
  const counts = Object.create(null)
  const recent = live ? Object.create(null) : undefined
  function page(id, start, end) {
    const rows = positions.get(id)
    if (!rows || start === end) return []
    const fd = openSync(path, 'r')
    try {
      return rows.slice(start, end).map((row) => readRecord(fd, row, 'trace', id))
    } finally {
      closeSync(fd)
    }
  }
  function add(event, offset, length) {
    if (event.type === 'request') {
      requests.add(event, offset, length)
      state.seq = event.seq
      return
    }
    if (event.type !== 'trace') return reduceEvent(state, event)
    const { seq, data } = event
    const { id } = data
    if (!positions.has(id)) {
      positions.set(id, [])
      // Preserve full state.traces[id] reads for older board clients.
      Object.defineProperty(state.traces, id, { enumerable: true, get: () => page(id, 0, counts[id]) })
    }
    if (recent && data.kind === 'reply') {
      const replies = (recent[id] ??= [])
      replies.push(data)
      if (replies.length > 4) replies.shift()
    }
    counts[id] = positions.get(id).push({ seq, offset, length })
    state.seq = seq
  }
  return { state, pendingRequests: requests.pending, traceIndex: { counts, page, recent }, add }
}

// A crash can leave a running turn and its approval as the last records.
// Normalize the read-only view without writing synthetic events to the log.
export function openArchive(path, { standalone = false } = {}) {
  const { state, traceIndex, pendingRequests, add } = indexedView(path)
  scanJournal(path, add)
  const { run } = state
  if (run.status === 'active') run.status = standalone && run.sessionId ? 'snapshot' : 'interrupted'
  if (run.dispatchPaused) run.dispatchPaused = false
  for (const m of Object.values(state.members)) {
    if (['working', 'queued', 'approval'].includes(m.status)) {
      m.status = run.status === 'complete' ? 'waiting' : run.status
      m.activity = ''
    }
  }
  for (const request of pendingRequests.values()) request.status = 'cancelled'
  return { state, traceIndex, pendingRequests: new Map() }
}
