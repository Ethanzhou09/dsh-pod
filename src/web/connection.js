import { packetDecoder, reduceEvent } from '../journal-view.js'

export function boardToken() {
  const token = location.hash.slice(1)
  try {
    if (!token) return sessionStorage.getItem('pod-token')
    sessionStorage.setItem('pod-token', token)
  } catch {
    // Storage can be disabled. The full link still works in this document.
  }
  if (token) history.replaceState(null, '', '/')
  return token
}

// Each connection starts from a snapshot. Never apply a delta across a gap
// or automatically resend an action whose outcome the client cannot know.
export function boardClient({ token, receive, status, t }) {
  let active,
    timer,
    attempts = 0,
    connected = false
  const headers = { Authorization: 'Bearer ' + token }
  async function request(path, payload, signal) {
    const res = await fetch('/api/' + path, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
      redirect: 'error',
    })
    if (!res.ok) throw new Error((await res.json()).error || t('failed'))
    if (res.status !== 204) return res.json()
  }
  async function control(payload) {
    if (!connected) throw new Error(t('noConnection'))
    await request('control', payload)
  }
  async function connect() {
    if (active) return
    if (!token) return status('linkRequired')
    clearTimeout(timer)
    timer = undefined
    const controller = new AbortController()
    active = controller
    let current, reader
    try {
      const res = await fetch('/api/live?view=board', {
        headers,
        signal: controller.signal,
        redirect: 'error',
      })
      if (res.status === 401 || res.status === 403) return status('linkExpired')
      if (!res.ok) throw new Error('Disconnected')
      reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      const decode = packetDecoder()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        for (const item of decode(value)) {
          if (item.snapshot) {
            current = item.snapshot
            connected = !current.archive
            attempts = 0
            status(current.archive ? 'archive' : 'connected')
            receive(current, 'snapshot')
          } else {
            if (!current || item.event.seq !== current.seq + 1) throw new Error('Missing event')
            reduceEvent(current, item.event)
            receive(current, item.event.type)
          }
        }
      }
      if (current?.archive) return
    } catch {
      // An interrupted transport gets a fresh snapshot after a bounded delay.
    } finally {
      connected = false
      if (reader) await reader.cancel().catch(() => {})
      active = undefined
    }
    if (controller.signal.aborted) return
    status('reconnecting')
    timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(attempts++, 4)))
  }
  return {
    connect,
    control,
    request,
    retry() {
      if (timer !== undefined) return connect()
    },
    close() {
      clearTimeout(timer)
      timer = undefined
      active?.abort()
    },
  }
}
