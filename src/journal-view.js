export function emptyState() {
  return {
    run: {},
    members: Object.create(null),
    posts: [],
    requests: {},
    traces: Object.create(null),
    seq: 0,
  }
}
export function reduceEvent(state, event) {
  const { type, data } = event
  if (type === 'run') Object.assign(state.run, data)
  if (type === 'member') Object.assign((state.members[data.id] ??= {}), data)
  if (type === 'post') state.posts.push(data)
  if (type === 'request') {
    if (state.traceCounts && data.status === 'resolved') delete state.requests[data.id]
    else Object.assign((state.requests[data.id] ??= {}), data)
  }
  if (type === 'trace') (state.traces[data.id] ??= []).push(data)
  if (type === 'trace-count') state.traceCounts[data.id] = (state.traceCounts[data.id] ?? 0) + 1
  state.seq = event.seq
  return state
}

// A snapshot, journal record or agent reply can span hundreds of decoded
// chunks. Scan each chunk once, including when a newline ends a large frame.
export function lineDecoder(limit = Infinity) {
  let previous = ''
  return function* decode(chunk) {
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf('\n', start)
      const part = chunk.slice(start, end < 0 ? chunk.length : end)
      if (previous.length + part.length > limit) {
        previous = ''
        throw new RangeError('Oversized JSON frame')
      }
      if (end < 0) {
        previous += part
        return
      }
      const line = previous + part
      previous = ''
      start = end + 1
      yield line
    }
  }
}

export function packetDecoder() {
  const lines = lineDecoder()
  return function* decode(chunk) {
    for (const line of lines(chunk)) yield JSON.parse(line)
  }
}

export function mentionedNames(text) {
  // A search term such as @验证 or a pasted @Unknown is not a valid ID,
  // but still expresses addressing intent. Do not silently redirect it.
  return [...text.matchAll(/(?<![A-Za-z0-9_.+-])[@＠]([a-z][a-z0-9-]*(?![\w-])|[\p{L}\p{N}\p{M}_-]+)/gu)].map(
    (match) => match[1],
  )
}

// Keep the composer's recipient preview and delivery in agreement. "to" is
// explicit addressing, whereas incidental handles in prose may be unknown.
export function resolveRecipients(members, from, to, text) {
  const roster = Object.values(members)
  const recipients = new Set()
  const unmatched = []
  for (const tag of new Set([...to, ...mentionedNames(text)])) {
    if (tag === 'user' && from !== 'user') {
      recipients.add('user')
      continue
    }
    const matches = roster.filter((m) => tag === 'all' || m.id === tag || m.group === tag)
    if (!matches.length && to.includes(tag)) throw new Error('Unknown recipient: ' + tag)
    const available = matches.filter((m) => m.id !== from && m.role !== 'monitor' && m.status !== 'retired')
    if (!available.length) unmatched.push(tag)
    for (const member of available) recipients.add(member.id)
  }
  return { recipients: [...recipients], unmatched }
}

export function publicRoute(members, text) {
  const picking = /(?<![A-Za-z0-9_.+-])[@＠]\s*$/.test(text)
  const to = picking || mentionedNames(text).length ? [] : ['coordinator']
  const route = resolveRecipients(members, 'user', to, text)
  return { to, ...route, ...(picking && { picking: true }) }
}

export function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map((part) => String(part).padStart(2, '0')).join(':')
}
