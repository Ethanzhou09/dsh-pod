import { reduceEvent } from '../journal-view.js'

// Copy only the collections touched by the batch so older React renders retain their own snapshot.
export function applyBatch(previous, { snapshot, events }) {
  if (snapshot) return snapshot
  if (!previous) throw new Error('Missing initial board snapshot')
  if (!events.length) return previous
  const next = { ...previous }
  for (const event of events) {
    if (event.seq !== next.seq + 1) throw new Error('Board updates arrived out of order')
    const id = event.data.id
    switch (event.type) {
      case 'run':
        if (next.run === previous.run) next.run = { ...previous.run }
        break
      case 'post':
        if (next.posts === previous.posts) next.posts = [...previous.posts]
        break
      case 'trace-count':
        if (next.traceCounts === previous.traceCounts) next.traceCounts = { ...previous.traceCounts }
        break
      case 'member':
      case 'trace':
      case 'request': {
        const field = { member: 'members', request: 'requests', trace: 'traces' }[event.type]
        if (next[field] === previous[field]) next[field] = { ...previous[field] }
        if (next[field][id] !== undefined && next[field][id] === previous[field][id]) {
          next[field][id] = field === 'traces' ? [...next[field][id]] : { ...next[field][id] }
        }
      }
    }
    reduceEvent(next, event)
  }
  return next
}
