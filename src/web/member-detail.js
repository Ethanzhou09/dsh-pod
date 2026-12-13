import { $, button, el, reconcile, time } from '/dom.js'
import { feedWindow } from '/interaction.js'
import { t } from '/language.js'
import { tracePreview, traceReader } from '/trace-reader.js'

export function createMemberDetail({ getState, request, action, message, displayDraft }) {
  let focused
  let historyReader, conversation

  function memberConversation(member) {
    const node = el('section', 'detail-section history')
    node.setAttribute('aria-label', t('conversation'))
    const heading = el('h3')
    const toolbar = el('div', 'conversation-tools')
    const search = el('input')
    search.type = 'search'
    search.placeholder = t('searchConversation')
    search.setAttribute('aria-label', search.placeholder)
    let privateOnly = false,
      limit = 80,
      until,
      size = -1,
      rows = new Map()
    const direct = button(t('privateOnly'), () => {
      privateOnly = !privateOnly
      reset()
    })
    const earlier = button('', () => {
      limit += 80
      until ??= getState().posts.at(-1).n
      update(true)
    })
    const incoming = button('', reset)
    const list = el('div')
    toolbar.append(search, direct)
    node.append(heading, toolbar, incoming, earlier, list)
    search.oninput = reset
    function reset() {
      limit = 80
      until = undefined
      rows.clear()
      update(true)
    }
    function update(force = false) {
      const { posts } = getState()
      if (!force && size === posts.length) return
      size = posts.length
      const query = search.value
      const page = feedWindow(posts, { member, privateOnly, query, until, limit })
      heading.textContent = t('conversation') + ' · ' + page.total
      direct.setAttribute('aria-pressed', String(privateOnly))
      earlier.hidden = !page.earlier
      earlier.textContent = t('earlier') + ' · ' + page.earlier
      incoming.hidden = !page.incoming
      incoming.textContent = page.incoming + ' ' + t('incoming')
      const next = new Map()
      for (const post of page.visible) {
        let row = rows.get(post)
        if (!row) {
          row = message(post, query, null, false, member)
          if (post.private) row.querySelector('.route')?.prepend(t('direct') + ' · ')
        }
        next.set(post, row)
      }
      rows = next
      reconcile(list, rows.size ? [...rows.values()] : [el('p', 'empty', t('empty'))])
    }
    return { node, update }
  }
  function traceRow(entry) {
    const row = el('div')
    const preview = tracePreview(entry, t)
    const heading = t('turn') + ' ' + entry.turn + ' · ' + t(entry.kind) + ' · ' + time(entry.time)
    const note = entry.originalLength
      ? t(entry.kind === 'reply' ? 'savedTail' : 'savedStart') +
        ' · ' +
        entry.text.length +
        ' / ' +
        entry.originalLength +
        '\n'
      : ''
    row.append(el('p', 'copy', heading + '\n' + note + preview))
    if (preview !== entry.text) {
      const raw = el('details', 'raw')
      raw.append(el('summary', '', t(entry.originalLength ? 'savedReply' : 'rawReply')))
      raw.ontoggle = () => {
        if (raw.open && !raw.lastElementChild.matches('pre')) {
          const text = el('pre', 'copy', entry.text)
          text.tabIndex = 0
          raw.append(text)
        }
        if (!raw.open) raw.querySelector('pre')?.remove()
      }
      row.append(raw)
    }
    return row
  }
  function turnHistory(id) {
    historyReader?.close()
    historyReader = undefined
    const details = el('details', 'detail-section')
    const content = el('div')
    details.append(el('summary'), content)
    details.ontoggle = () => {
      if (!details.isConnected || focused !== id) return
      historyReader?.close()
      historyReader = undefined
      content.replaceChildren()
      if (!details.open || !$('detail').open) return
      let rows = new Map()
      historyReader = traceReader(
        (range, signal) => request('traces', { memberId: id, ...range }, signal),
        ({ start, records, busy, error, held }) => {
          const nodes = []
          if (held) {
            const latest = button(t('latestTraces'), () => historyReader.latest())
            latest.disabled = busy
            nodes.push(latest)
          }
          if (start > 0) {
            const earlier = button(t('earlier'), () => historyReader.earlier())
            earlier.disabled = busy
            nodes.push(earlier)
          }
          if (error)
            nodes.push(
              el('p', 'copy', error),
              button(t('retry'), () => historyReader.retry()),
            )
          if (busy && !records) nodes.push(el('p', 'copy', t('loadingHistory')))
          const next = new Map()
          for (const entry of records || []) {
            const row = rows.get(entry) || traceRow(entry)
            next.set(entry, row)
            nodes.push(row)
          }
          rows = next
          reconcile(content, nodes)
        },
      )
      if (!getState().traceCounts[id]) content.replaceChildren(el('p', 'copy', t('noHistory')))
      historyReader.update(getState().traceCounts[id] || 0)
    }
    return details
  }
  $('detail').onclose = () => {
    if ($('detail').open) return
    historyReader?.close()
    historyReader = undefined
    conversation = undefined
    $('detail-logs').replaceChildren()
  }
  function runtimeCheck(memberId) {
    const details = el('details', 'runtime-check')
    const content = el('div')
    let controller
    async function check() {
      controller?.abort()
      if (!details.open) return
      controller = new AbortController()
      const { signal } = controller
      content.replaceChildren(el('p', '', t('checkingRuntimes')))
      try {
        const entries = await request('runtimes', { memberId }, signal)
        if (signal.aborted || !details.isConnected) return
        content.replaceChildren()
        for (const { id, protocol, isDefault, status } of entries) {
          const line = el('div', 'runtime-line')
          const state = el('span', status === 'found' ? 'available' : 'warn', t(status))
          line.append(
            el('strong', '', id),
            el('span', '', protocol + (isDefault ? ' · ' + t('defaultAgent') : '')),
            state,
          )
          content.append(line)
        }
        if (entries.some((r) => r.status !== 'found')) content.append(el('p', '', t('configTip')))
      } catch (error) {
        if (signal.aborted || !details.isConnected) return
        content.replaceChildren(el('p', 'warn', error.message))
      }
      content.append(button(t('recheck'), check))
    }
    details.append(el('summary', '', t('checkRuntimes')), el('p', '', t('runtimeInfo')), content)
    details.ontoggle = check
    return details
  }
  function openMember(id) {
    focused = id
    conversation = memberConversation(id)
    const d = $('detail')
    if (!d.open) d.showModal()
    d.scrollTop = 0
    $('direct-notice').textContent = ''
    const meta = el('div', 'detail-meta')
    meta.append(el('span'))
    const { members } = getState()
    const source = members[id].forkContext?.from
    if (source && Object.hasOwn(members, source))
      meta.append(
        ' ',
        button(t('forkedFrom') + ' @' + source, () => openMember(source)),
      )
    $('detail-body').replaceChildren(meta, el('p', 'copy'), el('div', 'detail-section controls'))
    $('detail-logs').replaceChildren(turnHistory(id), conversation.node)
    updateMember(true)
  }
  function updateMember(reset = false, snapshot = false) {
    const state = getState()
    const m = state.members[focused],
      body = $('detail-body')
    $('detail-title').textContent = m.id
    body.children[0].firstChild.textContent = [
      t(m.role),
      m.agent,
      ...(m.group ? [t('mentionGroup') + ' · @' + m.group] : []),
      m.activeModel || m.model || t('default'),
      t(m.status),
      t('turns') + ' · ' + m.turns,
    ].join(' · ')
    body.children[1].textContent = [m.brief, m.error, m.worktree, m.activity !== m.brief ? m.activity : '']
      .filter(Boolean)
      .join('\n')
    const controls = body.children[2],
      active = state.run.status === 'active' && !state.archive
    const signature = [active, m.status, m.agent, m.model, m.turns].join('|')
    if (reset || controls.dataset.state !== signature) {
      controls.dataset.state = signature
      controls.replaceChildren()
      if (active && m.status === 'paused') {
        const turn = m.turns
        const retry = button(t('retryTurn'), () => action({ op: 'retry', id: m.id, turn }), 'primary')
        retry.title = t('retryHint')
        controls.append(el('p', 'retry-hint', t('retryHint')), retry)
      }
      if (active && m.role !== 'monitor' && ['waiting', 'paused'].includes(m.status)) {
        const select = el('select')
        select.setAttribute('aria-label', t('runtime'))
        select.append(...state.adapters.map((a) => new Option(a, a)))
        select.value = m.agent
        const model = el('input')
        model.placeholder = t('model') + ' (' + t('default') + ')'
        model.setAttribute('aria-label', t('model'))
        model.value = m.model
        const catalog = el('datalist')
        catalog.id = 'model-options'
        catalog.append(...(m.choices || []).map((c) => new Option(c.name, c.id)))
        model.setAttribute('list', catalog.id)
        select.onchange = () => {
          model.value = ''
          if (select.value === m.agent) model.setAttribute('list', catalog.id)
          else model.removeAttribute('list')
        }
        controls.append(
          select,
          model,
          catalog,
          button(t('switch'), () =>
            action({ op: 'switch', id: m.id, agent: select.value, model: model.value }),
          ),
          runtimeCheck(m.id),
        )
      }
      if (active && m.role === 'worker' && m.status !== 'retired')
        controls.append(
          button(t('retire'), () => {
            if (confirm(t('confirmRetire') + ' @' + m.id)) action({ op: 'retire', id: m.id })
          }),
        )
    }
    const total = state.traceCounts[m.id] || 0
    const logs = $('detail-logs')
    logs.children[0].firstChild.textContent = t('history') + ' · ' + total
    historyReader?.update(total)
    displayDraft()
    conversation.update(reset || snapshot)
  }
  $('close-detail').onclick = () => $('detail').close()

  return {
    get id() {
      return focused
    },
    open: openMember,
    update(snapshot) {
      if ($('detail').open && focused) updateMember(false, snapshot)
    },
  }
}
