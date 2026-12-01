import { reduceEvent, mentionedNames } from '/state.js'
import { drawGraph } from '/graph.js'
import { attachMentionPicker } from '/mentions.js'
import { dictionaries } from '/locale.js'

const $ = (id) => document.getElementById(id)
const token = location.hash.slice(1) || sessionStorage.getItem('pod-token')
if (location.hash) {
  sessionStorage.setItem('pod-token', token)
  history.replaceState(null, '', '/')
}
let state,
  view = 'board',
  follow = true,
  focused,
  frame,
  timer,
  replay = null,
  pageSize = 80,
  feedKey,
  graphKey
const mentions = attachMentionPicker($('message'), $('mention-menu'), () => state?.members ?? {}, (key) => dictionaries.en[key])
const icons = {
  coordinator: '<path d="m4 15 3-9 5 5 5-5 3 9M5 18h14"/>',
  verifier: '<path d="m12 3 7 3v5c0 4-3 8-7 10-4-2-7-6-7-10V6Z"/><path d="m8 11 3 3 5-6"/>',
  monitor: '<path d="M2 12h4l3-6 4 13 3-8 2 1h4"/>',
  worker: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 20c0-7 14-7 14 0"/>',
}
const labels = {
  working: 'Working',
  queued: 'Queued',
  waiting: 'Standing by',
  paused: 'Paused',
  retired: 'Retired',
  approval: 'Needs approval',
}
function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}
function button(text, act, cls) {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = act
  return b
}
function avatar(role) {
  const icon = el('span', 'avatar ' + (role || 'user'))
  icon.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    (icons[role] || icons.user) +
    '</svg>'
  return icon
}
const time = (v) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
let cachedPosts,
  publicCache = [],
  scanned = 0
function publicPosts() {
  if (cachedPosts !== state.posts) {
    cachedPosts = state.posts
    publicCache = []
    scanned = 0
  }
  while (scanned < cachedPosts.length) {
    const post = cachedPosts[scanned++]
    if (!post.private) publicCache.push(post)
  }
  return publicCache
}
function showNotice(message) {
  $('notice').textContent = message
}
async function control(payload) {
  const res = await fetch('/api/control', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error((await res.json()).error || 'Request failed')
}
function action(payload) {
  control(payload).catch((e) => showNotice(e.message))
}
function row(m) {
  const b = button('', () => openMember(m.id), 'person')
  b.append(avatar(m.role))
  const info = el('span')
  info.append(el('strong', '', m.id), el('small', '', m.agent + ' · ' + labels[m.status]))
  b.append(info, el('i', 'dot ' + m.status))
  return b
}
function message(p) {
  const item = el('article', 'post ' + p.kind)
  const body = el('div'),
    head = el('div', 'post-head')
  head.append(el('strong', '', p.from))
  if (p.to.length) head.append(el('span', 'route', '→ ' + p.to.join(', ')))
  head.append(el('span', 'stamp', '#' + p.n + ' · ' + time(p.time)))
  body.append(head, el('p', '', p.text))
  item.append(avatar(state.members[p.from]?.role), body)
  return item
}
function renderFeed(force = false) {
  const feed = $('feed'),
    query = $('search').value.trim().toLowerCase(),
    id = $('filter').value
  const key = [state.posts.length, query, id, pageSize, id && state.members[id]?.lastRead].join('|')
  if (!force && key === feedKey) return
  feedKey = key
  const oldTop = feed.scrollTop
  const list = publicPosts().filter(
    (p) =>
      (!id || p.from === id || p.to.includes(id)) &&
      (!query || [p.text, p.from, ...p.to].join(' ').toLowerCase().includes(query)),
  )
  const items = list.slice(-pageSize),
    nodes = []
  if (list.length > items.length)
    nodes.push(
      button(
        'Load earlier posts',
        () => {
          pageSize += 80
          renderFeed(true)
        },
        'paging',
      ),
    )
  let divider = false
  for (const p of items) {
    if (id && !divider && p.n > state.members[id].lastRead) {
      nodes.push(el('div', 'unread', 'New for ' + id))
      divider = true
    }
    nodes.push(message(p))
  }
  feed.replaceChildren(...(nodes.length ? nodes : [el('p', 'empty', 'No posts match this view.')]))
  feed.scrollTop = follow ? feed.scrollHeight : oldTop
}
function renderMembers() {
  const q = $('member-search').value.toLowerCase(),
    members = Object.values(state.members)
  $('member-count').textContent = members.length
  const nodes = []
  for (const [title, fn] of [
    ['Working', (m) => ['working', 'queued', 'approval'].includes(m.status)],
    ['Paused', (m) => m.status === 'paused'],
    ['Standing by', (m) => m.status === 'waiting'],
    ['Retired', (m) => m.status === 'retired'],
  ]) {
    const group = members.filter((m) => fn(m) && (m.id + ' ' + m.agent).toLowerCase().includes(q))
    if (!group.length) continue
    if (title === 'Retired') {
      const det = el('details')
      det.append(el('summary', 'roster-group', title + ' · ' + group.length), ...group.map(row))
      nodes.push(det)
    } else nodes.push(el('div', 'roster-group', title), ...group.map(row))
  }
  $('members').replaceChildren(...nodes)
  $('directory').replaceChildren(
    ...members
      .filter((m) => m.id.toLowerCase().includes(($('directory-search')?.value || '').toLowerCase()))
      .map(row),
  )
}
function renderApprovals() {
  const requests = Object.values(state.requests).filter((r) => r.status === 'pending')
  const key = requests.map((r) => r.id).join(',')
  if ($('approvals').dataset.pending === key) return
  $('approvals').dataset.pending = key
  const nodes = requests.map((r) => {
    const box = el('section', 'request')
    box.append(
      el('strong', '', r.member + (r.kind === 'question' ? ' has a question' : ' needs input')),
      el('p', '', r.title),
      el('pre', '', r.detail),
    )
    if (r.freeText) {
      const input = el('textarea')
      input.setAttribute('aria-label', r.title)
      input.maxLength = 64000
      box.append(
        input,
        button('Reply', () => action({ op: 'answer', id: r.id, choice: input.value })),
      )
    }
    for (const option of r.options)
      box.append(button(option.name, () => action({ op: 'answer', id: r.id, choice: option.id })))
    box.append(button('Dismiss', () => action({ op: 'answer', id: r.id, choice: null })))
    return box
  })
  $('approvals').replaceChildren(...nodes)
}
function renderGraph() {
  const posts = publicPosts(),
    limit = replay == null ? posts.length : Math.min(replay, posts.length)
  $('replay').max = posts.length
  $('replay').value = limit
  const key = [view, limit, posts.length, Object.keys(state.members).length].join('|')
  if (key === graphKey) return
  graphKey = key
  drawGraph($('graph-mini'), state.members, posts, true, openMember)
  if (view === 'graph') {
    drawGraph($('graph-full'), state.members, posts.slice(0, limit), false, openMember)
    $('graph-count').textContent = limit + ' / ' + posts.length + ' posts'
    $('replay-post').textContent = limit
      ? '#' + posts[limit - 1].n + ' · ' + posts[limit - 1].from + ' — ' + posts[limit - 1].text
      : 'Before the first post'
  }
}
function render() {
  frame = null
  const { run, members } = state
  $('mission').textContent = run.task
  document.title = run.task + ' · DSH Pod'
  const path = run.cwd.split(/[\\/]/).filter(Boolean).at(-1) || run.cwd
  $('meta').replaceChildren(
    ...[
      run.demo
        ? 'Offline demo'
        : ['direct', 'solo'].includes(run.mode)
          ? 'Single-member answer'
          : 'Local workspace',
      path,
      'Started ' + time(run.started),
    ].map((t) => el('span', '', t)),
  )
  $('run-state').replaceChildren(
    el(
      'span',
      'status ' + run.status,
      { active: 'In session', complete: 'Complete', stopped: 'Stopped', interrupted: 'Interrupted' }[
        run.status
      ] || run.status,
    ),
  )
  const blocked = Object.values(members).filter((m) => ['paused', 'approval'].includes(m.status))
  const lastStall = state.posts.findLast((p) => p.kind === 'stall')
  const stalled =
    lastStall &&
    !state.posts.some((p) => p.n > lastStall.n && p.kind !== 'error') &&
    !Object.values(members).some((m) => m.status === 'working')
  $('blockers').hidden = run.status !== 'active' || (!blocked.length && !stalled)
  $('blockers').replaceChildren(
    el('strong', '', blocked.length ? 'Needs attention' : 'Team is idle'),
    ...blocked.map((m) => button(m.id + ' · ' + labels[m.status], () => openMember(m.id))),
  )
  if (stalled)
    $('blockers').append(
      button('Read monitor post', () => {
        setView('board')
        $('filter').value = 'monitor'
        renderFeed(true)
      }),
    )
  $('mobile-outcome').hidden = !run.result
  $('mobile-outcome').querySelector('p').textContent = run.result || ''
  renderMembers()
  const filter = $('filter'),
    keys = Object.keys(members)
  if (filter.length !== keys.length + 1) {
    const old = filter.value
    filter.replaceChildren(new Option('All members', ''), ...keys.map((k) => new Option(k, k)))
    filter.value = old
  }
  renderApprovals()
  renderFeed()
  renderGraph()
  const posts = publicPosts(),
    handoffs = posts.reduce((n, p) => n + p.to.filter((to) => members[to] && members[p.from]).length, 0)
  const metrics = [
    ['Shared posts', posts.length],
    ['Member handoffs', handoffs],
    ['Agent turns', Object.values(members).reduce((n, m) => n + m.turns, 0)],
  ]
  $('summary').replaceChildren(
    ...metrics.map(([key, val]) => {
      const r = el('div')
      r.append(el('span', '', key), el('b', '', val))
      return r
    }),
  )
  const last = posts.at(-1)
  $('latest').replaceChildren(
    el('h2', '', run.result ? 'Outcome' : 'Latest post'),
    el('p', '', run.result || last?.text || 'Waiting for the first post.'),
  )
  $('composer').hidden = run.status !== 'active' || state.archive
  mentions.refresh()
  if ($('detail').open && focused) updateMember()
}
function queueRender() {
  if (!frame) frame = requestAnimationFrame(render)
}
function setView(value) {
  view = value
  for (const b of document.querySelectorAll('[data-view]')) {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
    $(b.dataset.view + '-view').hidden = b.dataset.view !== view
  }
  graphKey = ''
  renderGraph()
}
function openMember(id) {
  focused = id
  const d = $('detail')
  if (!d.open) d.showModal()
  $('private-text').value = ''
  $('detail-body').replaceChildren(
    el('div', 'detail-meta'),
    el('p', 'copy'),
    el('div', 'detail-section controls'),
    el('div', 'detail-section history'),
  )
  updateMember(true)
}
function updateMember(reset = false) {
  const m = state.members[focused],
    body = $('detail-body')
  $('detail-title').textContent = m.id
  body.children[0].textContent = [
    m.role,
    m.agent,
    m.activeModel || m.model || 'profile default',
    labels[m.status],
    m.turns + ' turns',
  ].join(' · ')
  body.children[1].textContent = [m.brief, m.error, m.worktree, m.activity !== m.brief ? m.activity : '']
    .filter(Boolean)
    .join('\n')
  const controls = body.children[2],
    active = state.run.status === 'active' && !state.archive
  const signature = [active, m.status, m.agent, m.model].join('|')
  if (reset || controls.dataset.state !== signature) {
    controls.dataset.state = signature
    controls.replaceChildren()
    if (active && m.role !== 'monitor' && ['waiting', 'paused'].includes(m.status)) {
      const select = el('select')
      select.setAttribute('aria-label', 'Agent adapter')
      select.append(...state.adapters.map((a) => new Option(a, a)))
      select.value = m.agent
      const model = el('input')
      model.placeholder = 'Model ID (default)'
      model.setAttribute('aria-label', 'Model ID')
      model.value = m.model
      const catalog = el('datalist')
      catalog.id = 'model-options'
      catalog.append(...(m.choices || []).map((c) => new Option(c.name, c.id)))
      model.setAttribute('list', catalog.id)
      controls.append(
        select,
        model,
        catalog,
        button('Switch runtime', () =>
          action({ op: 'switch', id: m.id, agent: select.value, model: model.value }),
        ),
      )
    }
    if (active && m.role === 'worker' && m.status !== 'retired')
      controls.append(
        button('Retire member', () => {
          if (confirm('Retire ' + m.id + ' from this mission?')) action({ op: 'retire', id: m.id })
        }),
      )
  }
  const history = state.posts.filter((p) => p.from === m.id || p.to.includes(m.id))
  body.children[3].replaceChildren(
    el('h3', '', 'Conversation'),
    ...history.map((p) => {
      const node = message(p)
      if (p.private) node.querySelector('.route')?.prepend('Direct · ')
      return node
    }),
  )
  const trace = state.traces?.[m.id] || []
  let native = body.children[4]
  if (!native) {
    native = el('details', 'detail-section')
    body.append(native)
  }
  const summary = el('summary', '', 'Turn history · ' + trace.length)
  native.replaceChildren(
    summary,
    ...trace
      .slice(-80)
      .map((entry) => el('p', 'copy', 'Turn ' + entry.turn + ' · ' + entry.kind + ' · ' + entry.text)),
  )
  $('direct').hidden = !active || m.role === 'monitor' || m.status === 'retired'
}
async function sendForm(event, direct) {
  event.preventDefault()
  const input = $(direct ? 'private-text' : 'message')
  const value = input.value.trim()
  if (!value) return
  const targets = direct ? [focused] : mentionedNames(value).length ? [] : ['coordinator']
  try {
    await control({ op: 'post', to: targets, text: value, private: direct })
    input.value = ''
    if (!direct) mentions.refresh()
    showNotice('')
  } catch (error) {
    showNotice(error.message)
    if (direct) $('detail').close()
  }
}
$('composer').onsubmit = (e) => sendForm(e, false)
$('direct').onsubmit = (e) => sendForm(e, true)
$('search').oninput = () => renderFeed(true)
$('filter').onchange = () => renderFeed(true)
$('member-search').oninput = renderMembers
$('directory-search').oninput = renderMembers
$('follow').onclick = () => {
  follow = !follow
  $('follow').setAttribute('aria-pressed', follow)
  renderFeed(true)
}
$('close-detail').onclick = () => $('detail').close()
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view)
$('open-graph').onclick = () => setView('graph')
function stopReplay() {
  clearInterval(timer)
  timer = null
  $('play').textContent = 'Play'
}
$('replay').oninput = () => {
  stopReplay()
  replay = Number($('replay').value)
  renderGraph()
}
$('live').onclick = () => {
  stopReplay()
  replay = null
  renderGraph()
}
$('play').onclick = () => {
  if (timer) {
    stopReplay()
    return
  }
  const total = publicPosts().length
  if (replay == null || replay >= total) replay = 0
  renderGraph()
  $('play').textContent = 'Pause'
  timer = setInterval(() => {
    replay++
    renderGraph()
    if (replay >= publicPosts().length) stopReplay()
  }, 700)
}
async function connect() {
  if (!token) {
    $('connection').textContent = 'Link required'
    showNotice('Open the full link from /pod board.')
    return
  }
  for (;;) {
    try {
      const res = await fetch('/api/live', { headers: { Authorization: 'Bearer ' + token } })
      if (res.status === 401) {
        $('connection').textContent = 'Link expired'
        showNotice('Reopen /pod board to get the current link.')
        return
      }
      if (!res.ok) throw new Error('Disconnected')
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        let end
        while ((end = buffer.indexOf('\n')) >= 0) {
          const item = JSON.parse(buffer.slice(0, end))
          buffer = buffer.slice(end + 1)
          if (item.snapshot) {
            state = item.snapshot
            feedKey = graphKey = ''
            $('connection').textContent = state.archive ? 'Archive' : 'Connected'
          } else reduceEvent(state, item.event)
          queueRender()
        }
      }
      if (state?.archive) return
    } catch {
      /* Reconnect with a fresh snapshot after a host or network interruption. */
    }
    $('connection').textContent = 'Reconnecting…'
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
}
connect()
