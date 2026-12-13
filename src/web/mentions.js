// Only the token under the caret is replaced. A selection or an email address is ordinary text.
export function mentionAtCaret(text, start, end) {
  if (start !== end) return null
  const match = /(?<![A-Za-z0-9_.+-])[@＠]([\p{L}\p{N}\p{M}-]*)$/u.exec(text.slice(0, start))
  if (!match) return null
  const suffix = /^[A-Za-z0-9-]*/.exec(text.slice(end))[0]
  return { start: match.index, end: end + suffix.length, query: match[1] }
}

export function mentionChoices(members, query, t) {
  const choices = new Map()
  const groups = new Set()
  for (const member of Object.values(members)) {
    if (member.role === 'monitor' || member.status === 'retired') continue
    const detail = [t(member.role), member.agent].filter(Boolean).join(' · ')
    choices.set(member.id, { id: member.id, detail })
    if (member.group) groups.add(member.group)
  }
  for (const id of groups) choices.set(id, { id, detail: t('mentionGroup') })
  if (choices.size) choices.set('all', { id: 'all', detail: t('all') })
  const term = query.toLowerCase()
  const matches = [...choices.values()].filter(
    ({ id, detail }) => id.includes(term) || detail.toLowerCase().includes(term),
  )
  return matches.sort((a, b) => Number(b.id.startsWith(term)) - Number(a.id.startsWith(term)))
}

export function insertMention(input, token, id) {
  const next = input.value[token.end]
  const space = next === undefined || /[\p{L}\p{N}@＠]/u.test(next) ? ' ' : ''
  const replacement = '@' + id + space
  if (
    input.maxLength >= 0 &&
    input.value.length - (token.end - token.start) + replacement.length > input.maxLength
  )
    return false
  input.setRangeText(replacement, token.start, token.end, 'end')
  if (next === ' ') input.setSelectionRange(input.selectionEnd + 1, input.selectionEnd + 1)
  return true
}

// Both board renderers keep their textarea and its focus. This controller owns only the popup.
export function attachMentionPicker(input, popup, getMembers, t, onInsert = () => {}) {
  const list = popup.querySelector('[role="listbox"]')
  const empty = popup.querySelector('[role="status"]')
  const listeners = new AbortController()
  const listen = (node, name, handler) => node.addEventListener(name, handler, { signal: listeners.signal })
  let token,
    choices = [],
    active = 0,
    dismissed,
    composing = false

  function close() {
    if (popup.hidden) return
    popup.hidden = true
    input.removeAttribute('aria-activedescendant')
    input.removeAttribute('aria-controls')
    token = null
  }
  function highlight(index) {
    list.children[active]?.setAttribute('aria-selected', 'false')
    active = index
    const row = list.children[active]
    if (!row) return
    row.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', row.id)
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }
  function refresh() {
    if (input.readOnly || input !== input.ownerDocument.activeElement || composing) return close()
    const next = mentionAtCaret(input.value, input.selectionStart, input.selectionEnd)
    if (!next) {
      dismissed = null
      return close()
    }
    if (dismissed?.start === next.start && dismissed.query === next.query) return close()
    dismissed = null
    const sameQuery = token?.start === next.start && token.query === next.query
    const options = mentionChoices(getMembers(), next.query, t)
    token = next
    if (
      sameQuery &&
      options.length === choices.length &&
      options.every((item, i) => item.id === choices[i].id && item.detail === choices[i].detail)
    )
      return
    const selectedId = sameQuery && choices[active]?.id
    choices = options
    list.replaceChildren(
      ...choices.map(({ id, detail }) => {
        // Harness keeps focus in the composer when the pointer lands on an interactive control.
        const row = document.createElement('button')
        row.type = 'button'
        row.tabIndex = -1
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', 'false')
        row.id = list.id + '-' + id
        row.dataset.id = id
        const name = document.createElement('strong')
        name.textContent = '@' + id
        const description = document.createElement('small')
        description.textContent = detail
        row.append(name, description)
        return row
      }),
    )
    popup.hidden = false
    empty.hidden = choices.length > 0
    list.hidden = !choices.length
    input.removeAttribute('aria-activedescendant')
    input.setAttribute('aria-controls', list.id)
    highlight(
      Math.max(
        0,
        choices.findIndex(({ id }) => id === selectedId),
      ),
    )
  }
  function choose(id) {
    if (!token || !insertMention(input, token, id)) return
    dismissed = mentionAtCaret(input.value, input.selectionStart, input.selectionEnd)
    close()
    onInsert(input.value)
  }

  listen(input, 'input', () => {
    dismissed = null
    refresh()
  })
  listen(input, 'focus', refresh)
  listen(input, 'blur', () => {
    dismissed = null
    close()
  })
  listen(input, 'selectionchange', refresh)
  listen(input, 'compositionstart', () => {
    composing = true
    close()
  })
  listen(input, 'compositionend', () => {
    composing = false
    refresh()
  })
  listen(input, 'keydown', (event) => {
    if (
      !token ||
      composing ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return
    if (event.key === 'Escape') {
      dismissed = token
      close()
    } else if (choices.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      const delta = event.key === 'ArrowDown' ? 1 : -1
      highlight((active + delta + choices.length) % choices.length)
    } else if (choices.length && event.key === 'Enter' && !event.shiftKey) {
      choose(choices[active].id)
    } else return
    event.preventDefault()
    event.stopPropagation()
  })
  listen(list, 'mousedown', (event) => {
    if (event.target.closest('[role="option"]')) event.preventDefault()
  })
  listen(list, 'click', (event) => {
    const row = event.target.closest('[role="option"]')
    if (row) choose(row.dataset.id)
  })
  return {
    refresh,
    dispose() {
      listeners.abort()
      close()
    },
  }
}
