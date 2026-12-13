import { createFeed } from '/feed.js'
import { createMemberDetail } from '/member-detail.js'
import { $, el, button, reconcile, time } from '/dom.js'
import { refreshDeadlines, renderApprovals } from '/requests.js'
import { publicRoute, formatDuration } from '/journal-view.js'
import { boardClient, boardToken } from '/connection.js'
import { createGraph } from '/graph.js'
import { attachMentionPicker } from '/mentions.js'
import { t, localize } from '/language.js'
import { missionReport } from '/report.js'
import {
  createDrafts,
  deliveryFeedback,
  draftPost,
  matchParts,
  memberDirectory,
  messageLimit,
  revealComposer,
  submitShortcut,
} from '/interaction.js'

let state,
  view = 'board',
  frame,
  timer,
  replay = null,
  graphKey
localize()
let elapsedTimer
const drafts = createDrafts()
const mentions = attachMentionPicker(
  $('message'),
  $('mention-menu'),
  () => state?.members ?? {},
  t,
  () => {
    drafts.edit('board', $('message').value)
  },
)
const icons = {
  coordinator: '<path d="m4 15 3-9 5 5 5-5 3 9M5 18h14"/>',
  verifier: '<path d="m12 3 7 3v5c0 4-3 8-7 10-4-2-7-6-7-10V6Z"/><path d="m8 11 3 3 5-6"/>',
  monitor: '<path d="M2 12h4l3-6 4 13 3-8 2 1h4"/>',
  worker: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 20c0-7 14-7 14 0"/>',
}
function avatar(role) {
  const icon = el('span', 'avatar ' + (role || 'user'))
  icon.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    (icons[role] || icons.user) +
    '</svg>'
  return icon
}
let cachedPosts,
  publicCache = [],
  handoffs = 0,
  scanned = 0
function publicPosts() {
  if (cachedPosts !== state.posts) {
    cachedPosts = state.posts
    publicCache = []
    handoffs = 0
    scanned = 0
  }
  while (scanned < cachedPosts.length) {
    const post = cachedPosts[scanned++]
    if (!post.private) {
      publicCache.push(post)
      if (state.members[post.from]) for (const id of post.to) if (state.members[id]) handoffs++
    }
  }
  return publicCache
}
const client = boardClient({
  token: boardToken(),
  t,
  receive(next, type) {
    state = next
    if (type === 'snapshot') graphKey = ''
    queueRender(type)
  },
  status(name) {
    const retrying = name === 'reconnecting'
    const missing = name === 'linkRequired' || name === 'linkExpired'
    $('connection').textContent = t(name)
    $('connection').classList.toggle('warn', retrying || missing)
    $('offline').hidden = !retrying && !missing
    $('retry-connection').hidden = !retrying
    $('connection-help').textContent = t(missing ? 'linkHelp' : state ? 'stale' : 'noConnection')
    $('workspace').hidden = !state && (missing || retrying)
    if (!state && (missing || retrying)) $('mission').textContent = t(name)
  },
})
const { request, control } = client
const getState = () => state
const detail = createMemberDetail({
  getState,
  request,
  action,
  message,
  displayDraft: () => displayDraft(true),
})
const openMember = detail.open
const { render: renderFeed, followLatest } = createFeed({
  getState,
  active: () => view === 'board',
  publicPosts,
  message,
})
function action(payload) {
  const notice = $($('detail').open ? 'direct-notice' : 'notice')
  notice.textContent = ''
  control(payload).catch((error) => {
    notice.textContent = error.message
  })
}
// Keep a roster row stable while its tools change. In particular, don't
// recreate every avatar or displace keyboard focus when one agent updates.
function memberRows() {
  const rows = new Map()
  return ({ id, role, agent, status, activity, group }) => {
    let row = rows.get(id)
    if (!row || row.role !== role) {
      const b = button('', () => openMember(id), 'person')
      const info = el('span')
      const meta = el('small')
      const dot = el('i')
      info.append(el('strong', '', id), meta)
      b.append(avatar(role), info, dot)
      row = { b, role, meta, info, dot, detail: el('small', 'activity') }
      rows.set(id, row)
    }
    const label = [agent, t(status), group && '@' + group].filter(Boolean).join(' · ')
    if (row.meta.textContent !== label) row.meta.textContent = label
    if (row.dot.className !== 'dot ' + status) row.dot.className = 'dot ' + status
    if (status === 'working' && activity) {
      if (row.detail.textContent !== activity) row.detail.title = row.detail.textContent = activity
      if (!row.detail.parentNode) row.info.append(row.detail)
    } else if (row.detail.parentNode) row.detail.remove()
    return row.b
  }
}
const rosterRow = memberRows()
const directoryRow = memberRows()
const groups = new Map()
const retired = el('details')
function recipients(to, current) {
  const many = to.length > 3
  const route = el(many ? 'details' : 'span', 'route pod-recipients')
  function names(parent) {
    to.forEach((id, i) => {
      if (i) parent.append(', ')
      if (id === current || !Object.hasOwn(state.members, id)) return parent.append(id)
      const open = button(id, () => openMember(id))
      open.setAttribute('aria-label', t('openMember') + ' @' + id)
      parent.append(open)
    })
  }
  if (many) {
    const list = el('div')
    route.append(el('summary', '', '→ ' + to.length + ' ' + t('recipients')), list)
    route.ontoggle = () => {
      list.replaceChildren()
      if (route.open) names(list)
    }
  } else {
    route.append('→ ')
    names(route)
  }
  return route
}
function message(p, query, inspect, selected, current) {
  const item = el('article', 'post ' + p.kind)
  item.dataset.post = p.n
  const body = el('div'),
    head = el('div', 'post-head')
  const sender = state.members[p.from]
  head.append(
    sender && current !== p.from
      ? button(p.from, () => openMember(p.from), 'author ' + sender.role)
      : el('strong', '', p.from),
  )
  if (['brief', 'result', 'verified', 'question'].includes(p.kind)) head.append(el('span', 'kind', t(p.kind)))
  if (p.to.length) head.append(recipients(p.to, current))
  head.append(el('span', 'stamp', '#' + p.n + ' · ' + time(p.time)))
  if (selected) item.setAttribute('aria-current', 'true')
  if (inspect) {
    const action = button(t('context'), () => inspect(p.n), 'context')
    action.setAttribute('aria-label', t('context') + ' #' + p.n)
    head.append(action)
  }
  const text = el('p')
  if (query) text.append(...matchParts(p.text, query).map((part, i) => (i % 2 ? el('mark', '', part) : part)))
  else text.textContent = p.text
  body.append(head, text)
  item.append(avatar(state.members[p.from]?.role), body)
  return item
}
function renderMembers(selectedStatus) {
  if (!state) return
  const q = $('member-search').value.toLowerCase().trim()
  const members = Object.values(state.members)
  const { visible } = memberDirectory(members, { query: q }, t)
  $('member-count').textContent = members.length
  const nodes = []
  for (const [title, fn] of [
    ['working', (m) => ['working', 'queued', 'approval'].includes(m.status)],
    ['paused', (m) => m.status === 'paused'],
    ['waiting', (m) => m.status === 'waiting'],
    ['retired', (m) => m.status === 'retired'],
    ['interrupted', (m) => m.status === 'interrupted'],
    ['stopped', (m) => m.status === 'stopped'],
    ['snapshot', (m) => m.status === 'snapshot'],
  ]) {
    const group = visible.filter(fn)
    if (!group.length) continue
    if (!groups.has(title))
      groups.set(title, el(title === 'retired' ? 'summary' : 'div', 'roster-group', t(title)))
    const label = groups.get(title)
    if (title === 'retired') {
      if (q) retired.open = true
      const name = t(title) + ' · ' + group.length
      if (label.textContent !== name) label.textContent = name
      reconcile(retired, [label, ...group.map(rosterRow)])
      nodes.push(retired)
    } else nodes.push(label, ...group.map(rosterRow))
  }
  const previous = document.activeElement?.closest('.person')
  reconcile($('members'), nodes.length ? nodes : [el('p', 'empty', t('noMembers'))])
  if (view === 'members') {
    const select = $('directory-status')
    const status = selectedStatus ?? select.value
    const filtered = memberDirectory(members, { query: $('directory-search').value, status }, t)
    const key = JSON.stringify([...filtered.counts])
    if (select.dataset.counts !== key) {
      select.dataset.counts = key
      select.replaceChildren(
        ...[...filtered.counts].map(
          ([name, count]) => new Option(t(name || 'allStatuses') + ' · ' + count, name),
        ),
      )
    }
    if (select.value !== status) select.value = status
    const matched = filtered.visible.map(directoryRow)
    reconcile($('directory'), matched.length ? matched : [el('p', 'empty', t('noMembers'))])
  }
  if (previous?.isConnected && previous !== document.activeElement) previous.focus({ preventScroll: true })
}
function locate(n) {
  $('filter').value = ''
  $('search').value = '#' + n
  setView('board')
  followLatest()
}
const mini = createGraph($('graph-mini'), { open: openMember, locate, t, mini: true, suffix: 'mini' })
const full = createGraph($('graph-full'), { open: openMember, locate, t, suffix: 'full' })
function renderGraph() {
  const posts = publicPosts(),
    limit = replay == null ? posts.length : Math.min(replay, posts.length)
  $('replay').max = posts.length
  $('replay').value = limit
  const key = [view, limit, posts.length, Object.keys(state.members).length].join('|')
  if (key === graphKey) return
  graphKey = key
  mini.update(state.members, posts)
  if (view === 'graph') {
    full.update(state.members, posts, limit)
    $('graph-count').textContent = limit + ' / ' + posts.length + ' ' + t('posts')
    const selected = posts[limit - 1]
    $('replay-post').textContent = selected
      ? '#' + selected.n + ' · ' + selected.from + ' — ' + selected.text
      : t('beforeFirst')
    $('locate').hidden = !selected
    if (selected) {
      $('locate').textContent = t('locatePost') + ' #' + selected.n
      $('locate').onclick = () => locate(selected.n)
    }
  }
}
function renderMission() {
  const { run, archive } = state
  const active = run.status === 'active' && !archive
  const paused = active && run.dispatchPaused
  $('mission').textContent = run.task
  document.title = run.task.slice(0, 120) + ' · DSH Pod'
  const expanded = $('expand-mission').getAttribute('aria-expanded') === 'true'
  const long = run.task.length > 90 || run.task.includes('\n')
  $('mission').classList.toggle('clamp', long && !expanded)
  $('expand-mission').hidden = !long
  $('expand-mission').textContent = t(expanded ? 'collapse' : 'expandTask')
  const path = run.cwd?.split(/[\\/]/).filter(Boolean).at(-1) || run.cwd
  $('meta').replaceChildren(
    ...[
      t(run.demo ? 'demo' : ['direct', 'solo'].includes(run.mode) ? 'single' : 'local'),
      path,
      t('started') + ' ' + time(run.started),
    ]
      .filter(Boolean)
      .map((label) => el('span', '', label)),
  )
  clearInterval(elapsedTimer)
  if (active || run.ended != null) {
    const elapsed = el('span')
    const refresh = () => {
      elapsed.textContent = t('elapsed') + ' ' + formatDuration((run.ended ?? Date.now()) - run.started)
      if ($('approvals').childElementCount) refreshDeadlines()
    }
    $('meta').append(elapsed)
    refresh()
    if (active) elapsedTimer = setInterval(refresh, 1000)
  }
  $('run-state').replaceChildren(
    el('span', 'status ' + (paused ? 'held' : run.status), t(paused ? 'dispatchPaused' : run.status)),
  )
  $('export').hidden = false
  $('export').title = t('reportHint')
  $('stop').hidden = $('schedule').hidden = !active
  $('schedule').title = t('scheduleHint')
  $('schedule').textContent = t(paused ? 'resumeDispatch' : 'pauseDispatch')
  $('schedule').classList.toggle('primary', !!paused)
  $('dispatch-note').hidden = !paused
  $('mobile-outcome').hidden = !run.result
  $('mobile-outcome').querySelector('p').textContent = run.result || ''
}
$('expand-mission').onclick = () => {
  const button = $('expand-mission')
  button.setAttribute('aria-expanded', button.getAttribute('aria-expanded') !== 'true')
  renderMission()
}
$('export').onclick = () => {
  const link = el('a')
  const blob = new Blob([missionReport(state, t)], { type: 'text/markdown;charset=utf-8' })
  link.download = 'dsh-pod-' + state.run.id + '.md'
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
$('schedule').onclick = () => action({ op: state.run.dispatchPaused ? 'resume' : 'pause' })
$('stop').onclick = () => {
  if (confirm(t('confirmStop'))) action({ op: 'stop' })
}
function renderBlockers() {
  const { run, members, posts } = state
  const blocked = Object.values(members).filter((m) => ['paused', 'approval'].includes(m.status))
  const stalled =
    !run.dispatchPaused &&
    posts.findLast((p) => p.kind !== 'error')?.kind === 'stall' &&
    !Object.values(members).some((m) => m.status === 'working')
  $('blockers').hidden = run.status !== 'active' || (!blocked.length && !stalled)
  if ($('blockers').hidden) return
  const actions =
    blocked.length > 3
      ? [...new Set(blocked.map((m) => m.status))].map((status) => {
          const count = blocked.filter((m) => m.status === status).length
          return button(t(status) + ' · ' + count + ' ' + t('membersCount'), () => {
            $('directory-search').value = ''
            setView('members', status)
            $('directory-status').focus()
          })
        })
      : blocked.map((m) => button(m.id + ' · ' + t(m.status), () => openMember(m.id)))
  $('blockers').replaceChildren(el('strong', '', t(blocked.length ? 'blocked' : 'teamIdle')), ...actions)
  if (stalled)
    $('blockers').append(
      button(t('readMonitor'), () => {
        setView('board')
        $('search').value = ''
        $('filter').value = 'monitor'
        followLatest()
      }),
    )
}

const dirty = new Set()
function render() {
  frame = null
  const { run, members } = state
  const changed = (...types) => dirty.has('snapshot') || types.some((key) => dirty.has(key))
  if (changed('run')) renderMission()
  if (changed('member', 'run', 'post')) renderBlockers()
  if (changed('member')) {
    renderMembers()
    const filter = $('filter')
    const keys = Object.keys(members)
    if (filter.length !== keys.length + 1 || dirty.has('snapshot')) {
      const old = filter.value
      filter.replaceChildren(new Option(t('all'), ''), ...keys.map((k) => new Option(k, k)))
      filter.value = keys.includes(old) ? old : ''
    }
    mentions.refresh()
  }
  if (changed('request', 'run')) renderApprovals(state, control, request)
  if (changed('member', 'post')) {
    renderFeed()
    renderGraph()
    const posts = publicPosts()
    const metrics = [
      [t('shared'), posts.length],
      [t('handoffs'), handoffs],
      [t('agentTurns'), Object.values(members).reduce((n, m) => n + m.turns, 0)],
    ]
    $('summary').replaceChildren(
      ...metrics.map(([key, val]) => {
        const r = el('div')
        r.append(el('span', '', key), el('b', '', val))
        return r
      }),
    )
  }
  if (changed('run', 'post')) {
    const last = publicPosts().at(-1)
    $('latest').replaceChildren(
      el('h2', '', t(run.result ? 'outcome' : 'latest')),
      el('p', '', run.result || last?.text || t('waitingPost')),
    )
  }
  if (changed('run', 'member')) displayDraft(false)
  detail.update(dirty.has('snapshot'))
  dirty.clear()
}
function queueRender(type) {
  dirty.add(type)
  if (!frame) frame = requestAnimationFrame(render)
}
function setView(value, memberStatus) {
  if (!state) return
  if (value !== 'graph') stopReplay()
  view = value
  for (const b of document.querySelectorAll('[data-view]')) {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
    $(b.dataset.view + '-view').hidden = b.dataset.view !== view
  }
  if (view === 'board') renderFeed(true)
  if (view === 'members') renderMembers(memberStatus)
  graphKey = ''
  renderGraph()
}
let previewRoute
const scope = (direct) => (direct ? 'dm:' + detail.id : 'board')
$('compose-group').ontoggle = revealComposer
function previewRecipients(route, group) {
  const details = $('compose-group')
  details.hidden = !group
  if (!group) details.open = false
  $('compose-targets').textContent = group?.summary || ''
  const list = $('compose-names')
  if (list.textContent !== (group?.names || '')) {
    list.textContent = group?.names || ''
    list.scrollTop = 0
  }
  $('message').setAttribute('aria-describedby', group ? 'compose-targets send-hint' : 'send-hint')
  $('compose-label').textContent =
    t('message') +
    (!group && route?.recipients.length ? ' · ' + t('notify') + ' @' + route.recipients.join(', @') : '')
}
function displayDraft(direct) {
  if (!state) return
  const form = $(direct ? 'direct' : 'composer')
  const input = form.querySelector('textarea')
  const send = form.querySelector('.primary')
  const { text, sending } = drafts.read(scope(direct))
  if (input.value !== text) input.value = text
  const member = direct && state.members[detail.id]
  const closed =
    state.archive ||
    state.run.status !== 'active' ||
    (direct && (!member || member.role === 'monitor' || member.status === 'retired'))
  form.hidden = closed && !text.trim()
  input.readOnly = send.hidden = closed
  if (closed) {
    send.disabled = true
    if (!direct) {
      mentions.refresh()
      previewRecipients()
      $('send-hint').classList.remove('warn')
    }
    $(direct ? 'direct-hint' : 'send-hint').textContent = t(sending ? 'sending' : 'unsent')
    return
  }
  const route =
    !direct && text.length <= messageLimit && text.trim() ? publicRoute(state.members, text) : null
  const { valid, warning, hint, groupPreview } = deliveryFeedback(
    {
      text,
      members: state.members,
      route,
      recipient: member?.id,
      paused: state.run.dispatchPaused,
    },
    t,
  )
  input.setAttribute('aria-invalid', String(text.length > messageLimit))
  send.disabled = sending || !valid
  send.textContent = t(sending ? 'sending' : 'send')
  const note = $(direct ? 'direct-hint' : 'send-hint')
  note.classList.toggle('warn', warning)
  note.textContent = hint
  if (direct) return
  previewRoute = route
  previewRecipients(route, groupPreview)
}
drafts.subscribe((key) => {
  if (key === 'board') displayDraft(false)
  if (key === scope(true)) displayDraft(true)
})
for (const direct of [false, true]) {
  const form = $(direct ? 'direct' : 'composer')
  const input = form.querySelector('textarea')
  input.oninput = () => drafts.edit(scope(direct), input.value)
  input.onfocus = () => {
    if (input.readOnly) input.select()
  }
  input.onkeydown = (event) => {
    if (!input.readOnly) submitShortcut(event)
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (!state || form.querySelector('.primary').disabled) return
    const key = scope(direct)
    const route = previewRoute
    const notice = $(direct ? 'direct-notice' : 'notice')
    notice.textContent = ''
    try {
      await drafts.send(key, async (text, messageId) => {
        await control(draftPost(text, messageId, route, direct ? detail.id : null))
        return true
      })
      if (!direct) mentions.refresh()
    } catch (error) {
      if (key === scope(direct))
        notice.textContent = error instanceof TypeError ? t('postUnconfirmed') : error.message
    }
  }
}
$('member-search').oninput = () => renderMembers()
$('directory-search').oninput = () => renderMembers()
$('directory-status').onchange = () => renderMembers()
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view)
$('open-graph').onclick = () => setView('graph')
function stopReplay() {
  clearInterval(timer)
  timer = null
  $('play').textContent = t('play')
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
  $('play').textContent = t('pause')
  timer = setInterval(() => {
    replay++
    renderGraph()
    if (replay >= publicPosts().length) stopReplay()
  }, 700)
}
$('retry-connection').onclick = client.retry
window.addEventListener('online', client.retry)
window.addEventListener('pagehide', client.close)
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void client.connect()
})
void client.connect()
