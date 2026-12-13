import { emitKeypressEvents } from 'node:readline'
import { createInterface } from 'node:readline/promises'
import { packetDecoder, publicRoute, reduceEvent } from './journal-view.js'
import { chooseRequest, inspectRequest } from './terminal-request.js'
import { clean, fit, wrap, writeLine } from './terminal-text.js'
import { messageLimit, postMatcher } from './web/interaction.js'

const ESC = '\x1b['
export async function terminalBoard(address, signal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error('Use a terminal for the interactive board')
  if (signal?.aborted) return
  const url = new URL(address),
    token = url.hash.slice(1)
  const controller = new AbortController(),
    stop = () => controller.abort()
  signal?.addEventListener('abort', stop, { once: true })
  let state,
    pane = 1,
    zoom = false,
    follow = true,
    memberIndex = 0,
    postIndex = 0,
    memberFilter,
    query = '',
    scroll = 0,
    conversation
  let editing = false,
    notice = ''
  let help = false,
    sending = false,
    maxScroll = 0
  let cache, detail, reviewing
  function visible() {
    if (
      cache?.source !== state.posts ||
      cache.memberFilter !== memberFilter ||
      cache.conversation !== conversation ||
      cache.query !== query
    )
      cache = {
        source: state.posts,
        memberFilter,
        conversation,
        query,
        match: postMatcher(query),
        count: 0,
        posts: [],
      }
    while (cache.count < state.posts.length) {
      const post = state.posts[cache.count++]
      const involves = (id) => post.from === id || post.to.includes(id)
      if (
        (conversation ? involves(conversation) : !post.private) &&
        (!memberFilter || involves(memberFilter)) &&
        cache.match(post)
      )
        cache.posts.push(post)
    }
    return cache.posts
  }
  function render() {
    if (!state || editing || controller.signal.aborted) return
    const w = Math.max(4, (process.stdout.columns || 80) - 1)
    const height = Math.max(1, (process.stdout.rows || 24) - 5)
    const members = Object.values(state.members),
      posts = visible()
    memberIndex = Math.max(0, Math.min(memberIndex, members.length - 1))
    if (follow) postIndex = posts.length - 1
    postIndex = Math.max(0, Math.min(postIndex, posts.length - 1))
    const post = posts[postIndex]
    const single = zoom || w < 81
    const left = Math.floor(w * 0.21),
      middle = Math.floor(w * 0.35)
    const widths = [left, middle, w - left - middle - 2]
    const selectedWidth = single ? w : widths[2]
    if (!detail || detail.post !== post || detail.width !== selectedWidth || detail.query !== query) {
      if (detail?.post !== post) scroll = 0
      const text = post
        ? post.from +
          ' → ' +
          (post.to.join(', ') || 'board') +
          (post.private ? ' · Direct' : '') +
          '\n' +
          post.text
        : query
          ? 'No matching posts'
          : 'Waiting for a post'
      detail = { post, query, width: selectedWidth, lines: wrap(text, selectedWidth) }
    }
    maxScroll = Math.max(0, detail.lines.length - height)
    scroll = Math.min(scroll, maxScroll)
    const memberStart = Math.max(0, memberIndex - height + 1)
    const postStart = Math.max(0, postIndex - height + 1)
    const titles = ['Roster', 'Posts', 'Message']
    const panes = single ? [pane] : [0, 1, 2]
    const line = (values) => panes.map((i) => fit(values[i] || '', single ? w : widths[i], !single)).join('│')
    const waiting = Object.values(state.requests).filter((r) => r.status === 'pending').length
    const title = state.run.dispatchPaused ? 'Scheduling paused' : state.run.status
    const rows = [
      fit((state.run.demo ? 'Offline demo · ' : '') + title + ' · ' + state.run.task, w),
      fit(
        notice ||
          [
            query && posts.length + ' matches · /' + query,
            waiting + ' requests',
            conversation ? '@' + conversation + ' conversation' : posts.length + ' posts',
            'Follow ' + (follow ? 'on' : 'off'),
            memberFilter && '@' + memberFilter,
          ]
            .filter(Boolean)
            .join(' · '),
        w,
      ),
      line(titles.map((value, i) => (i === pane ? '● ' : '  ') + value)),
    ]
    // Format only visible rows, even when a journal has thousands of posts.
    for (let j = 0; j < height; j++) {
      const m = members[memberStart + j],
        p = posts[postStart + j]
      rows.push(
        line([
          m && (memberStart + j === memberIndex ? '› ' : '  ') + m.id + ' · ' + m.status,
          p && (postStart + j === postIndex ? '› ' : '  ') + '#' + p.n + ' ' + p.from + ' ' + p.text,
          detail.lines[scroll + j],
        ]),
      )
    }
    rows.push(
      fit('Tab panes · ? help · q close · / find · b post · m DM · a requests · s pause/resume · r retry', w),
    )
    if (help) {
      rows.splice(
        0,
        rows.length,
        ...wrap(
          [
            'DSH Pod · Terminal controls',
            'Tab / Shift+Tab   Change pane',
            'j/k or arrows    Move or scroll',
            'g/G              First / last',
            'Enter            Open details',
            '[ / ]            Previous / next post',
            'f / p            Toggle follow / filter',
            '/                Find text, @member or #number',
            'z / o            Zoom / member conversation',
            'b                Post to the public board',
            'a / m            Answer request / direct message',
            's                Pause or resume scheduling',
            'r                Retry selected paused member',
            'Esc              Back',
            '? / q            Close help',
          ].join('\n'),
          w,
        ).slice(0, height + 4),
      )
    }
    process.stdout.write(ESC + 'H' + ESC + 'J' + rows.join('\r\n'))
  }
  async function submit(payload, method = 'control', signal = controller.signal) {
    const res = await fetch(new URL('/api/' + method, url), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) throw new Error((await res.json()).error)
    if (res.status !== 204) return res.json()
  }
  async function toggleDispatch() {
    if (sending || state.archive || state.run.status !== 'active') return
    sending = true
    try {
      await submit({ op: state.run.dispatchPaused ? 'resume' : 'pause' })
    } catch (error) {
      notice = error.message
    } finally {
      sending = false
      render()
    }
  }
  async function interact(mode) {
    if (editing || !state) return
    if (mode !== 'search' && (state.archive || state.run.status !== 'active')) {
      notice = 'Read-only board'
      render()
      return
    }
    const pending = Object.values(state.requests).filter((r) => r.status === 'pending')
    const id = (pane !== 0 && conversation) || Object.values(state.members)[memberIndex]?.id
    const target = state.members[id]
    if (mode === 'retry' && target?.status !== 'paused') {
      notice = 'Select a paused member in the roster to retry'
      render()
      return
    }
    if (mode === 'message' && (!target || target.role === 'monitor' || target.status === 'retired')) {
      notice = 'Choose a member who can receive direct messages'
      render()
      return
    }
    if (mode === 'answer' && !pending.length) {
      notice = 'No requests waiting'
      render()
      return
    }
    editing = true
    process.stdin.setRawMode(false)
    process.stdout.write(ESC + 'H' + ESC + 'J' + ESC + '?25h')
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    const edit = new AbortController()
    const inputSignal = AbortSignal.any([controller.signal, edit.signal])
    reader.on('SIGINT', () => edit.abort())
    try {
      let payload
      if (mode === 'search') {
        query = (
          await reader.question('Search posts, @member or #number (blank clears): ', { signal: inputSignal })
        ).trim()
        pane = 1
        follow = true
        scroll = 0
        return
      } else if (mode === 'board') {
        const text = (
          await reader.question('Public board message (blank cancels): ', { signal: inputSignal })
        ).trim()
        if (!text) return
        if (text.length > messageLimit) throw new Error('Message exceeds 64,000 characters')
        const { to, recipients, unmatched, picking } = publicRoute(state.members, text)
        if (picking) throw new Error('Choose a recipient or remove the final @')
        if (!recipients.length)
          throw new Error('No active recipient. Check the handle or include @coordinator.')
        if (unmatched.length) writeLine('Unavailable: @' + clean(unmatched.join(', @')))
        const paused = recipients.filter((name) => state.members[name].status === 'paused')
        if (paused.length) writeLine('Sending also retries @' + clean(paused.join(', @')))
        const confirm = await reader.question(
          'Post publicly and notify @' + clean(recipients.join(', @')) + '? [y/N] ',
          { signal: inputSignal },
        )
        if (!/^y(es)?$/i.test(confirm.trim())) return
        payload = { op: 'post', to, text, expectedRecipients: recipients }
      } else if (mode === 'retry') {
        const turn = target.turns
        writeLine(clean(target.error))
        const value = await reader.question('Retry @' + clean(id) + ' turn ' + turn + '? [y/N] ', {
          signal: inputSignal,
        })
        if (!/^y(es)?$/i.test(value.trim())) return
        payload = { op: 'retry', id, turn }
      } else if (mode === 'answer') {
        const ask = (prompt) => reader.question(prompt, { signal: inputSignal })
        const item = await chooseRequest(pending, ask)
        if (!item) return
        if (state.requests[item.id]?.status !== 'pending')
          throw new Error('Request already handled or expired')
        reviewing = { id: item.id, edit }
        if (!(await inspectRequest(item, ask, (args) => submit(args, 'approval', inputSignal)))) return
        item.options.forEach((o, i) => writeLine(i + 1, clean(o.name)))
        const value = await ask(
          item.freeText ? 'Reply (blank cancels): ' : 'Choose a number (blank cancels): ',
        )
        let choice = null
        if (value.trim()) {
          choice = item.freeText ? value : item.options[Number(value) - 1]?.id
          if (!choice) throw new Error('Invalid option')
        }
        reviewing = undefined
        payload = { op: 'answer', id: item.id, choice }
      } else {
        if (target.status === 'paused') writeLine('Sending also retries the failed turn.')
        const value = await reader.question('Direct message to @' + clean(id) + ' (blank cancels): ', {
          signal: inputSignal,
        })
        if (!value.trim()) return
        payload = { op: 'post', to: [id], text: value, private: true }
      }
      await submit(payload)
      // A control acknowledgement can beat its event on the live connection.
      // Do not offer the same decision again while the event is in flight.
      if (payload.op === 'answer' && state.requests[payload.id])
        state.requests[payload.id].status = 'resolved'
      notice = mode === 'retry' ? 'Retry queued for @' + id : 'Sent'
    } catch (error) {
      notice =
        edit.signal.reason === 'resolved'
          ? 'Request already handled or expired'
          : edit.signal.aborted
            ? 'Input cancelled'
            : error.message
    } finally {
      reviewing = undefined
      reader.close()
      editing = false
      if (!controller.signal.aborted) {
        process.stdin.setRawMode(true)
        process.stdin.resume()
        process.stdout.write(ESC + '?25l')
        render()
      }
    }
  }
  function key(str, k = {}) {
    if (editing) return
    if (k.ctrl && k.name === 'c') return stop()
    if (!state) return
    if (str === '?' || help) {
      if (str === '?' || str === 'q' || k.name === 'escape') help = !help
      render()
      return
    }
    notice = ''
    if (str === '/') return void interact('search')
    if (str === 'b') return void interact('board')
    if (str === 's') return void toggleDispatch()
    if (str === 'r') return void interact('retry')
    if (str === 'a' || (k.meta && k.name === 'j') || (k.ctrl && k.name === 'k')) {
      void interact('answer')
      return
    }
    if (str === 'm') {
      void interact('message')
      return
    }
    if (str === 'q') return stop()
    const posts = visible(),
      members = Object.values(state.members)
    if (k.name === 'tab') pane = (pane + (k.shift ? 2 : 1)) % 3
    else if (k.name === 'escape') {
      if (zoom) zoom = false
      else if (query) query = ''
      else if (conversation) conversation = undefined
      else if (memberFilter) memberFilter = undefined
      else if (pane === 2) pane = 1
      else return stop()
    } else if (str === 'z') zoom = !zoom
    else if (str === 'f') follow = !follow
    else if (str === 'o') {
      conversation = pane === 0 ? members[memberIndex]?.id : posts[postIndex]?.from
      memberFilter = undefined
      pane = 1
      follow = true
    } else if (str === 'p') {
      memberFilter = memberFilter ? undefined : pane === 0 ? members[memberIndex]?.id : posts[postIndex]?.from
    } else if (k.name === 'return' || str === ' ') {
      if (pane === 0) {
        conversation = members[memberIndex]?.id
        pane = 1
      } else {
        pane = pane === 2 ? 1 : 2
        scroll = 0
      }
    } else {
      const delta =
        ['j', ']'].includes(str) || k.name === 'down'
          ? 1
          : ['k', '['].includes(str) || k.name === 'up'
            ? -1
            : 0
      const clamp = (index, max) =>
        Math.min(Math.max(str === 'g' ? 0 : str === 'G' ? max : index + delta, 0), Math.max(0, max))
      if (pane === 0) memberIndex = clamp(memberIndex, members.length - 1)
      else if (pane === 1 || ['[', ']'].includes(str)) {
        follow = false
        postIndex = clamp(postIndex, posts.length - 1)
        scroll = 0
      } else scroll = clamp(scroll, maxScroll)
    }
    render()
  }
  try {
    const connect = (path) =>
      fetch(new URL(path, url), {
        headers: { Authorization: 'Bearer ' + token },
        signal: controller.signal,
      })
    let res = await connect('/api/live?view=board')
    if (res.status === 404) res = await connect('/api/live')
    if (!res.ok) throw new Error('Board is unavailable')
    process.stdout.write(ESC + '?1049h' + ESC + '?25l')
    emitKeypressEvents(process.stdin)
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('keypress', key)
    process.stdout.on('resize', render)
    const decode = packetDecoder()
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      let changed = false
      for (const packet of decode(part)) {
        if (packet.snapshot) {
          state = packet.snapshot
          changed = true
        } else {
          if (!state || packet.event.seq !== state.seq + 1)
            throw new Error('Board updates arrived out of order')
          const { type, data } = packet.event
          reduceEvent(state, packet.event)
          if (type === 'member' ? data.status : ['run', 'post', 'request'].includes(type)) changed = true
        }
      }
      if (reviewing && (state.requests[reviewing.id]?.status !== 'pending' || state.run.status !== 'active'))
        reviewing.edit.abort('resolved')
      if (changed) render()
    }
    if (state?.archive && !controller.signal.aborted)
      await new Promise((resolve) => controller.signal.addEventListener('abort', resolve, { once: true }))
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    controller.abort()
    signal?.removeEventListener('abort', stop)
    process.stdin.off('keypress', key)
    process.stdout.off('resize', render)
    process.stdin.setRawMode(false)
    process.stdin.pause()
    process.stdout.write(ESC + '?25h' + ESC + '?1049l')
  }
}
