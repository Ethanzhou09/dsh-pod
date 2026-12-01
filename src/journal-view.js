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
  if (type === 'request') Object.assign((state.requests[data.id] ??= {}), data)
  if (type === 'trace') (state.traces[data.id] ??= []).push(data)
  state.seq = event.seq
  return state
}

export function mentionedNames(text) {
  return [...text.matchAll(/(?<![A-Za-z0-9_.+-])[@＠]([a-z][a-z0-9-]*)(?![\w-])/g)].map((match) => match[1])
}
