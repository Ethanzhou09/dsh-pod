import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { emptyState, lineDecoder, reduceEvent } from './journal-view.js'

export const runIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/

async function directories(home) {
  const root = join(home, 'runs')
  try {
    const children = await readdir(root, { withFileTypes: true })
    return children
      .filter((d) => d.isDirectory() && runIdPattern.test(d.name))
      .map(({ name }) => ({ id: name, dir: join(root, name) }))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function findRun(home, prefix) {
  if (prefix) {
    const runs = await directories(home)
    const matches = runs.filter(({ id }) => id.startsWith(prefix.toLowerCase()))
    if (matches.length > 1) throw new Error('Ambiguous run ID. Use a longer prefix from dsh-pod list.')
    if (matches.length) return matches[0]
  } else {
    // Copying a backup changes directory timestamps. Use the recorded
    // start time and the same tie-breaker and validity rules as "list".
    const [latest] = await listMissions(home)
    if (latest) return { id: latest.id, dir: join(home, 'runs', latest.id) }
  }
  throw new Error('No matching mission. Use dsh-pod list.')
}

// Scan only the record types needed for a list or report. Bound memory to a
// chunk and an unfinished line, including when a live writer is mid-append.
async function* records(dir, types, signal, range) {
  const stream = createReadStream(join(dir, 'events.ndjson'), { encoding: 'utf8', signal, ...range })
  const lines = lineDecoder()
  let partial = Boolean(range?.start)
  for await (const chunk of stream) {
    for (const line of lines(chunk)) {
      if (partial) {
        partial = false
        continue
      }
      if (types.test(line)) yield JSON.parse(line)
    }
  }
}

// Runs start with a mission and session binding, and end with a terminal
// status. A bounded read of each end usually suffices even for very large
// transcripts. For long headers/results and open runs, continue the scan.
async function runHeader(dir, sessionId, signal) {
  const run = {}
  const { size } = await stat(join(dir, 'events.ndjson'))
  const window = 16 * 1024
  const read = async (range) => {
    for await (const event of records(dir, /"type"\s*:\s*"run"/, signal, range)) {
      if (event.type !== 'run') continue
      Object.assign(run, event.data)
      if (sessionId && run.sessionId && run.sessionId !== sessionId) return false
    }
    return true
  }
  if (size > window * 2) {
    if (!(await read({ end: window - 1 }))) return
    if (run.id && run.task && (!sessionId || run.sessionId === sessionId)) {
      if (!(await read({ start: size - window, end: size - 1 }))) return
      if (run.ended != null && ['complete', 'stopped'].includes(run.status)) return run
    }
  }
  if (await read()) return run
}

async function summary({ id, dir }, { sessionId, currentRun, signal }) {
  // The host already owns the live projection. Listing history while a
  // large job is running should not scan its still-growing journal.
  const run = currentRun?.id === id ? currentRun : await runHeader(dir, sessionId, signal)
  if (!run) return
  if (
    run.id !== id ||
    (sessionId && run.sessionId !== sessionId) ||
    typeof run.task !== 'string' ||
    !Number.isFinite(run.started) ||
    typeof run.status !== 'string'
  )
    return
  let status = run.status
  if (status === 'active' && id !== currentRun?.id) status = sessionId ? 'interrupted' : 'unfinished'
  return {
    id,
    task: run.task.trim().replace(/\s+/g, ' ').slice(0, 240),
    started: run.started,
    ended: run.ended,
    status,
    demo: !!run.demo,
    dispatchPaused: status === 'active' && !!run.dispatchPaused,
  }
}

export async function listMissions(home, options = {}) {
  const runs = await directories(home)
  const items = []
  async function readNext() {
    while (runs.length) {
      options.signal?.throwIfAborted()
      const run = runs.pop()
      try {
        const item = await summary(run, options)
        if (item) items.push(item)
      } catch (error) {
        // One damaged or concurrently removed log must not hide healthy runs.
        // Never include an unverified session in the native directory.
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, runs.length) }, readNext))
  return items.sort((a, b) => b.started - a.started || a.id.localeCompare(b.id))
}

export async function readReportState({ id, dir }) {
  const state = emptyState()
  for await (const event of records(dir, /"type"\s*:\s*"(run|member|post)"/)) {
    if (event.type === 'post' && event.data.private) continue
    reduceEvent(state, event)
  }
  if (state.run.id !== id) throw new Error('Invalid saved mission')
  if (state.run.status === 'active') state.run.status = 'snapshot'
  return state
}
