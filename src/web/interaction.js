// One store per mission, kept in memory. An in-flight send belongs to its
// original recipient even if the operator navigates away before it resolves.
export function createDrafts() {
  const empty = { text: '', sending: false }
  const entries = new Map()
  const attempts = new Map()
  const listeners = new Set()
  const read = (key) => entries.get(key) ?? empty
  function write(key, value) {
    if (value.sending || value.text) entries.set(key, value)
    else entries.delete(key)
    for (const listener of listeners) listener(key)
  }
  return {
    read,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    edit(key, text) {
      if (read(key).text !== text) attempts.delete(key)
      write(key, { text, sending: read(key).sending })
    },
    async send(key, submit) {
      const { text, sending } = read(key)
      if (sending || !text.trim()) return false
      // Only a manual retry of an unchanged draft shares an ID. Sending the
      // same words again after confirmation is a new, intentional message.
      const messageId = attempts.get(key) ?? crypto.randomUUID()
      attempts.set(key, messageId)
      write(key, { text, sending: true })
      let sent = false
      try {
        sent = await submit(text.trim(), messageId)
        return sent
      } finally {
        const current = read(key).text
        const confirmed = sent && attempts.get(key) === messageId
        if (confirmed) attempts.delete(key)
        write(key, { text: confirmed ? '' : current, sending: false })
      }
    },
  }
}

export function draftPost(text, messageId, route, recipient) {
  return {
    op: 'post',
    messageId,
    text,
    to: recipient ? [recipient] : route.to,
    private: Boolean(recipient),
    expectedRecipients: recipient ? [recipient] : route.recipients,
  }
}

export function submitShortcut(event) {
  if (
    event.key !== 'Enter' ||
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.shiftKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat
  )
    return
  event.preventDefault()
  event.stopPropagation()
  event.target.form.requestSubmit()
}

// Expanding a long recipient list should leave the input, retry warning
// and submit button visible together in a narrow, scrollable panel.
export function revealComposer({ currentTarget }) {
  if (currentTarget.open) currentTarget.closest('form').scrollIntoView({ block: 'nearest' })
}

// Native maxlength silently clips a paste. Keep the original draft editable
// and validate before sending so the operator can decide where to split it.
export const messageLimit = 64_000
export function sizeWarning(text, t) {
  return text.length > messageLimit ? t('tooLong') + ' ' + (text.length - messageLimit) : ''
}

export function deliveryFeedback({ text, members, recipient, route, paused }, t) {
  const length = sizeWarning(text, t)
  if (length) return { warning: true, hint: length, valid: false }
  if (route?.picking) return { warning: false, hint: t('chooseTarget'), valid: false }
  const targets = recipient ? [recipient] : (route?.recipients ?? [])
  const retry = targets.filter((id) => members[id]?.status === 'paused')
  const notes = []
  if (route?.unmatched.length) {
    notes.push(t('unmatched') + ' @' + route.unmatched.join(', @'))
    if (!targets.length) notes.push(t('checkTarget'))
  }
  if (retry.length > 3) notes.push(t('retryMany') + ' · ' + retry.length + ' ' + t('membersCount'))
  else if (retry.length) notes.push(t('retryOnSend') + ' @' + retry.join(', @'))
  if (paused && targets.length) notes.push(t('deliverOnResume'))
  if (text.length > 60_000) notes.push(text.length + ' / ' + messageLimit)
  return {
    groupPreview:
      targets.length > 3
        ? {
            summary: t('notify') + ' ' + targets.length + ' ' + t('recipients'),
            names: targets
              .map((id) => '@' + id + (members[id]?.status === 'paused' ? ' · ' + t('paused') : ''))
              .join('\n'),
          }
        : undefined,
    warning: Boolean(route?.unmatched.length || retry.length),
    hint: notes.join(' · ') || t('sendHint'),
    valid: Boolean(text.trim() && targets.length),
  }
}

// Match whole handles in text using the same boundaries as the composer.
// Both forms of @ work, while @review-1 and @review-10 remain distinct.
function searchExpression(term, flags) {
  if (/^[@＠][a-z][a-z0-9-]{0,31}$/i.test(term))
    return {
      id: term.slice(1).toLowerCase(),
      pattern: new RegExp('(?<![a-z0-9_.+-])[@＠]' + term.slice(1) + '(?![\\w-])', flags),
    }
  // A pasted passage can exceed the regex engine's pattern limit. Leave it
  // to the ordinary substring search, without building highlight markup.
  if (term.length > 256) return {}
  const literal = term.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
  return { pattern: new RegExp(literal, flags) }
}

// Match visible post numbers exactly. @handles also find addressed posts
// whose text never mentioned the sender or recipient by name.
export function postMatcher(query) {
  const term = query.trim()
  if (!term) return () => true
  if (/^#\d+$/.test(term)) {
    const number = Number(term.slice(1))
    return (post) => post.n === number
  }
  const { id, pattern } = searchExpression(term, 'i')
  if (id) return (post) => post.from === id || post.to.includes(id) || pattern.test(post.text)
  // Search fields independently. Avoid joining and lowercasing every long
  // post for each keystroke, or matching across the text/author boundary.
  const needle = term.toLowerCase()
  const matches = pattern ? (value) => pattern.test(value) : (value) => value.toLowerCase().includes(needle)
  return (post) => matches(post.text) || matches(post.from) || post.to.some(matches)
}

// Odd items are the literal matches. Bound the markup for repetitive logs
// without losing any of the original text, including the unhighlighted tail.
export function matchParts(text, query) {
  const term = query?.trim()
  if (!term || /^#\d+$/.test(term)) return [text]
  const { pattern } = searchExpression(term, 'gi')
  if (!pattern) return [text]
  const parts = []
  let offset = 0
  for (const hit of text.matchAll(pattern)) {
    parts.push(text.slice(offset, hit.index), hit[0])
    offset = hit.index + hit[0].length
    if (parts.length >= 48) break
  }
  parts.push(text.slice(offset))
  return parts
}

export function postContext(n, top) {
  return { n, top, before: 12, after: 12 }
}

export function centerPost(feed, n) {
  const row = feed.querySelector('[data-post="' + n + '"]')
  if (!row) return
  const box = row.getBoundingClientRect()
  const margin = Math.max(0, (feed.clientHeight - box.height) / 2)
  feed.scrollTop += box.top - feed.getBoundingClientRect().top - margin
  feed.focus({ preventScroll: true })
}

// Freeze the end of the window while reading. New posts should neither push
// an older row off the top nor advance a reader's position in a filtered feed.
export function feedWindow(posts, { query, member, until, limit, context, privateOnly }) {
  // Positions in the shared feed differ from post numbers when DMs exist.
  if (context) {
    const index = posts.findIndex((post) => post.n === context.n)
    if (index < 0) return { visible: [] }
    const start = Math.max(0, index - context.before)
    const end = Math.min(posts.length, index + 1 + context.after)
    return { visible: posts.slice(start, end), earlier: start, later: posts.length - end }
  }
  const match = postMatcher(query)
  const matches =
    !query.trim() && !member && !privateOnly
      ? posts
      : posts.filter(
          (post) =>
            (!privateOnly || post.private) &&
            (!member || post.from === member || post.to.includes(member)) &&
            match(post),
        )
  const end = until == null ? matches.length : matches.findLastIndex((p) => p.n <= until) + 1
  const start = Math.max(0, end - limit)
  return {
    visible: matches.slice(start, end),
    earlier: start,
    incoming: matches.length - end,
    total: matches.length,
  }
}

export function memberDirectory(roster, { query, status }, t) {
  const term = query.trim().toLowerCase()
  const names = /^[@＠]/.test(term)
  const matches = !term
    ? roster
    : roster.filter((m) =>
        names
          ? [m.id, m.group].some((value) => value?.includes(term.slice(1)))
          : [
              m.id,
              m.agent,
              m.group,
              m.brief,
              m.role,
              t(m.role),
              m.activeModel,
              m.model,
              m.status,
              t(m.status),
            ]
              .join(' ')
              .toLowerCase()
              .includes(term),
      )
  const counts = new Map([['', matches.length]])
  for (const m of matches) counts.set(m.status, (counts.get(m.status) ?? 0) + 1)
  // Keep the selected filter even when the last member leaves that state.
  if (status && !counts.has(status)) counts.set(status, 0)
  const visible = status ? matches.filter((m) => m.status === status) : matches
  return { visible, counts }
}

// Only the preview belongs to the board. Fetch another page while the user
// is reviewing a live request, and drop it when that request disappears.
export function approvalReader(item, load, publish) {
  const controller = new AbortController()
  let current = { page: 0, detail: item.detail }
  let busy = false
  async function read(page) {
    if (busy || controller.signal.aborted || page < 0 || page >= item.detailPages) return
    busy = true
    publish({ ...current, busy })
    try {
      const { detail } = page === 0 ? item : await load({ id: item.id, page }, controller.signal)
      if (controller.signal.aborted) return
      current = { page, detail }
      publish(current)
    } catch (error) {
      if (!controller.signal.aborted) publish({ ...current, error: error.message })
    } finally {
      busy = false
    }
  }
  return { read, close: () => controller.abort() }
}
