// Inherited history is prompt input. The UI only needs the link to the
// original member, even when a whole group forks from the same source.
function boardMember(member) {
  return member.forkContext ? { ...member, forkContext: { from: member.forkContext.from } } : member
}

// Full snapshots remain available to older clients. Interactive boards need the
// trace counts immediately, but the contents only while inspecting one member.
export function boardSnapshot(room, archive, view) {
  const { state } = room
  const adapters = Object.keys(room.config?.adapters ?? {})
  if (view !== 'board') return { ...state, archive, adapters }
  // Select fields explicitly. Enumerating the full state would materialize
  // all completed request bodies before we could filter them out.
  const { run, posts, seq } = state
  const members = Object.fromEntries(Object.entries(state.members).map(([id, m]) => [id, boardMember(m)]))
  const traceCounts =
    room.traceIndex?.counts ??
    Object.fromEntries(Object.entries(state.traces).map(([id, entries]) => [id, entries.length]))
  const requests = Object.fromEntries(
    room.pendingRequests ??
      Object.entries(state.requests).filter(([, request]) => request.status === 'pending'),
  )
  return { run, members, posts, requests, traces: {}, seq, archive, adapters, traceCounts }
}

export function boardEvent(event, view) {
  if (view !== 'board') return event
  // Preserve every sequence number, including events with no visible payload.
  if (event.type === 'trace') return { ...event, type: 'trace-count', data: { id: event.data.id } }
  if (event.type === 'member' && event.data.forkContext) return { ...event, data: boardMember(event.data) }
  if (event.type === 'request' && event.data.status === 'resolved')
    return { ...event, data: { id: event.data.id, status: 'resolved' } }
  return event
}

// Indices remain stable while new entries arrive. 'before' is exclusive.
export function tracePage({ state, traceIndex }, { memberId, before, after }) {
  if (typeof memberId !== 'string' || !Object.hasOwn(state.members, memberId))
    throw new Error('Unknown member')
  const total = traceIndex ? (traceIndex.counts[memberId] ?? 0) : (state.traces[memberId]?.length ?? 0)
  const end = before ?? total
  if (
    !Number.isSafeInteger(end) ||
    end < 0 ||
    end > total ||
    (after != null && (!Number.isSafeInteger(after) || after < 0 || after > end))
  )
    throw new Error('Invalid history position')
  const start = Math.max(after ?? 0, end - 40)
  const records = traceIndex
    ? traceIndex.page(memberId, start, end)
    : (state.traces[memberId]?.slice(start, end) ?? [])
  return { start, total, records }
}
