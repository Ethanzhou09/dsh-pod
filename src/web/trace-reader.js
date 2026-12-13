// Read only while the disclosure is open. Coalesce arrivals and stop
// auto-appending after 40 new records so a busy tool cannot grow the DOM
// indefinitely or replace a page someone has deliberately navigated to.
export function traceReader(load, publish) {
  const controller = new AbortController()
  let page,
    count = 0,
    busy = false,
    failed,
    held = false,
    liveUntil
  const notify = () => publish({ ...page, busy, held, error: failed?.error })
  function sync() {
    if (controller.signal.aborted || busy || failed || held || count <= (page?.total ?? 0)) return
    if (page && count > liveUntil) {
      held = true
      notify()
    } else void read('live')
  }
  async function read(mode) {
    if (busy || controller.signal.aborted) return
    const requested = count
    busy = true
    failed = undefined
    notify()
    try {
      const range =
        mode === 'earlier' ? { before: page.start } : mode === 'live' && page ? { after: page.total } : {}
      const next = await load(range, controller.signal)
      if (controller.signal.aborted) return
      count = Math.max(count, next.total)
      if (mode === 'earlier') {
        page = { ...page, start: next.start, records: [...next.records, ...page.records] }
      } else if (!page || mode === 'latest') {
        page = next
        liveUntil = page.total + 40
        held = page.total < requested
      } else if (next.start === page.total && next.total <= liveUntil && next.total >= requested) {
        page = { ...page, total: next.total, records: [...page.records, ...next.records] }
      } else {
        // A burst or stale response would leave a gap. Keep the visible
        // records intact and offer an explicit jump to the latest page.
        held = true
      }
    } catch (error) {
      if (controller.signal.aborted) return
      failed = { mode, error: error.message }
    }
    busy = false
    notify()
    sync()
  }
  return {
    update(total) {
      count = total
      sync()
    },
    earlier: () => read('earlier'),
    latest: () => read('latest'),
    retry: () => read(failed?.mode),
    close: () => controller.abort(),
  }
}

const actionLabels = {
  post: 'postAction',
  spawn: 'brief',
  retire: 'retire',
  switch: 'switch',
  pass: 'passAction',
  finish: 'finishAction',
  answer: 'reply',
  ask: 'question',
  wait: 'waiting',
}

// Summarize only a completely understood JSON reply. The raw text remains
// available, including optional fields and any unsuccessful proposed actions.
function describeReply(text, t) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return text
  }
  const actions = value?.op ? [value] : value?.actions
  if (!Array.isArray(actions)) return text
  if (!actions.length) return t('waiting')
  const lines = []
  for (const action of actions) {
    if (typeof action?.op !== 'string' || !Object.hasOwn(actionLabels, action.op)) return text
    const names = action.op === 'post' ? (action.to ?? []) : action.id ? [action.id] : []
    if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) return text
    const target = names.map((name) => '@' + name).join(', ')
    const body = action.text || action.brief || ''
    if (typeof body !== 'string') return text
    lines.push([t(actionLabels[action.op]), target, body].filter(Boolean).join(' · '))
  }
  return lines.join('\n')
}

export function tracePreview(record, t) {
  const text =
    record.kind === 'reply' && !record.originalLength && record.text.trimStart().startsWith('{')
      ? describeReply(record.text, t)
      : record.text
  if (text.length <= 480) return text
  return text.slice(0, text.codePointAt(479) > 0xffff ? 479 : 480).trimEnd() + '…'
}
