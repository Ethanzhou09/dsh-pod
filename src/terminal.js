import { emitKeypressEvents } from 'node:readline'
import { createInterface } from 'node:readline/promises'
import { stripVTControlCharacters } from 'node:util'
import { reduceEvent } from './journal-view.js'

const clean = (value) => stripVTControlCharacters(String(value)).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
const ESC = '\x1b['
const fit = (s, width) => clean(s).slice(0, Math.max(width - 1, 0))
function wrap(text, width) {
  const lines = []
  for (const line of String(text).split('\n')) {
    const safe = clean(line)
    for (let i = 0; i < Math.max(safe.length, 1); i += width) lines.push(safe.slice(i, i + width))
  }
  return lines
}
export async function terminalBoard(address, signal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error('Use a terminal for the interactive board')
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
    scroll = 0,
    conversation
  let editing = false,
    notice = ''
  const visible = () =>
    state.posts.filter(
      (p) =>
        (conversation ? p.from === conversation || p.to.includes(conversation) : !p.private) &&
        (!memberFilter || p.from === memberFilter || p.to.includes(memberFilter)),
    )
  function render() {
    if (!state || editing) return
    const w = Math.max(30, process.stdout.columns || 80),
      h = Math.max(8, (process.stdout.rows || 24) - 5)
    const members = Object.values(state.members),
      posts = visible()
    memberIndex = Math.min(memberIndex, members.length - 1)
    if (follow) postIndex = posts.length - 1
    postIndex = Math.max(0, Math.min(postIndex, posts.length - 1))
    const p = posts[postIndex]
    const widths = [
      Math.max(14, Math.floor(w * 0.21)),
      Math.max(15, Math.floor(w * 0.35)),
      Math.max(15, w - Math.floor(w * 0.21) - Math.floor(w * 0.35) - 5),
    ]
    const single = zoom || w < 82
    const selectedWidth = single ? w - 2 : widths[2]
    const lists = [
      members.map((m, i) => (i === memberIndex ? '› ' : '  ') + m.id + ' · ' + m.status),
      posts.map((v, i) => (i === postIndex ? '› ' : '  ') + '#' + v.n + ' ' + v.from + ' ' + v.text),
      wrap(
        p ? p.from + ' → ' + (p.to.join(', ') || 'board') + '\n' + p.text : 'Waiting for a post',
        selectedWidth,
      ),
    ]
    const starts = [Math.max(0, memberIndex - h + 2), Math.max(0, postIndex - h + 2), scroll]
    const titles = ['Roster', 'Posts', 'Message']
    const panes = single ? [pane] : [0, 1, 2]
    const line = (vals) =>
      panes
        .map((i) => fit(vals[i] || '', single ? w - 1 : widths[i]).padEnd(single ? 0 : widths[i]))
        .join('│')
    const rows = [
      fit(state.run.task + ' · ' + state.run.status, w),
      fit(
        (conversation ? '@' + conversation + ' conversation' : posts.length + ' posts') +
          ' · Follow ' +
          (follow ? 'on' : 'off') +
          (memberFilter ? ' · @' + memberFilter : '') +
          ' · ' +
          Object.values(state.requests).filter((r) => r.status === 'pending').length +
          ' approvals',
        w,
      ),
      line(titles.map((v, i) => (i === pane ? '● ' : '  ') + v)),
    ]
    for (let j = 0; j < h - 1; j++) rows.push(line(lists.map((list, i) => list[starts[i] + j])))
    rows.push(
      fit(
        'Tab panes · j/k move · g/G ends · Enter details · f follow · p filter · a requests · m message · q close',
        w,
      ),
    )
    if (notice) rows[1] = fit(notice, w)
    process.stdout.write(ESC + 'H' + ESC + 'J' + rows.join('\r\n'))
  }
  async function interact(requestMode) {
    if (editing || !state || state.archive || state.run.status !== 'active') return
    const pending = Object.values(state.requests).find((r) => r.status === 'pending')
    if (requestMode && !pending) {
      notice = 'No requests waiting'
      render()
      return
    }
    editing = true
    process.stdin.setRawMode(false)
    process.stdout.write(ESC + 'H' + ESC + 'J' + ESC + '?25h')
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    try {
      let payload
      if (requestMode) {
        console.log(clean(pending.member) + ' · ' + clean(pending.title) + '\n' + clean(pending.detail))
        pending.options.forEach((o, i) => console.log(i + 1, clean(o.name)))
        const value = await reader.question(
          pending.freeText ? 'Reply (blank cancels): ' : 'Choose a number (blank cancels): ',
          { signal: controller.signal },
        )
        let choice = null
        if (value.trim()) {
          choice = pending.freeText ? value : pending.options[Number(value) - 1]?.id
          if (!choice) throw new Error('Invalid option')
        }
        payload = { op: 'answer', id: pending.id, choice }
      } else {
        const id = conversation || Object.values(state.members)[memberIndex]?.id || 'coordinator'
        const value = await reader.question('Direct message to @' + clean(id) + ' (blank cancels): ', {
          signal: controller.signal,
        })
        if (!value.trim()) return
        payload = { op: 'post', to: [id], text: value, private: true }
      }
      const res = await fetch(new URL('/api/control', url), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (!res.ok) throw new Error((await res.json()).error)
      notice = 'Sent'
    } catch (error) {
      notice = error.message
    } finally {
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
    if (editing || !state) return
    notice = ''
    if (str === 'a' || (k.meta && k.name === 'j') || (k.ctrl && k.name === 'k')) {
      void interact(true)
      return
    }
    if (str === 'm') {
      void interact(false)
      return
    }
    if (str === 'q' || (k.ctrl && k.name === 'c')) return stop()
    const posts = visible(),
      members = Object.values(state.members)
    if (k.name === 'tab') pane = (pane + (k.shift ? 2 : 1)) % 3
    else if (k.name === 'escape') {
      if (zoom) zoom = false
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
      } else
        scroll = clamp(
          scroll,
          wrap(posts[postIndex]?.text || '', Math.max(15, Math.floor((process.stdout.columns || 80) * 0.4)))
            .length,
        )
    }
    render()
  }
  try {
    const res = await fetch(new URL('/api/live', url), {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
    })
    if (!res.ok) throw new Error('Board is unavailable')
    process.stdout.write(ESC + '?1049h' + ESC + '?25l')
    emitKeypressEvents(process.stdin)
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.on('keypress', key)
    process.stdout.on('resize', render)
    let buffer = ''
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += part
      let pos
      while ((pos = buffer.indexOf('\n')) >= 0) {
        const packet = JSON.parse(buffer.slice(0, pos))
        buffer = buffer.slice(pos + 1)
        if (packet.snapshot) state = packet.snapshot
        else reduceEvent(state, packet.event)
      }
      render()
    }
    if (state?.archive && !controller.signal.aborted)
      await new Promise((resolve) => controller.signal.addEventListener('abort', resolve, { once: true }))
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    signal?.removeEventListener('abort', stop)
    process.stdin.off('keypress', key)
    process.stdout.off('resize', render)
    process.stdin.setRawMode(false)
    process.stdin.pause()
    process.stdout.write(ESC + '?25h' + ESC + '?1049l')
  }
}
