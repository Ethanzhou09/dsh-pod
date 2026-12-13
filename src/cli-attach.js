// A standalone CLI can explicitly request its legacy loopback transport. The native panel never uses it.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, watch, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const marker = 'cli-host'
const request = 'cli-request'

export function enableCliAttach(room) {
  const directory = room.directory
  let opening,
    board,
    closed = false
  const trigger = join(directory, request)
  // macOS file watchers can coalesce creation with an immediate write on
  // Node 22. Watch the directory and let only an explicit CLI create the file.
  const watcher = watch(directory, { persistent: false }, (_, file) => {
    if (closed || board || opening || (file && file !== request)) return
    if (!existsSync(trigger)) return
    opening = import('./server.js')
      .then(async ({ serve }) => {
        board = await serve(room)
        watcher.close()
        if (closed) board.close()
      })
      .catch((error) => {
        if (!closed) console.error('DSH Pod CLI attachment:', error.message)
      })
      .finally(() => {
        opening = undefined
      })
  })
  watcher.on('error', (error) => {
    if (!closed) console.error('DSH Pod CLI attachment:', error.message)
  })
  const path = join(directory, marker)
  try {
    writeFileSync(path, String(process.pid), { mode: 0o600 })
  } catch (error) {
    watcher.close()
    throw error
  }
  return () => {
    closed = true
    watcher.close()
    rmSync(path, { force: true })
    board?.close()
  }
}

export async function requestCliBoard(directory) {
  const address = join(directory, 'board.url')
  let pid
  try {
    pid = Number(readFileSync(join(directory, marker), 'utf8'))
    if (!Number.isSafeInteger(pid) || pid < 1) return
    process.kill(pid, 0)
  } catch {
    return
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(retry)
      watcher.close()
      if (error) reject(error)
      else resolve(value)
    }
    const check = () => {
      try {
        const url = readFileSync(address, 'utf8')
        if (url) finish(null, url)
      } catch (error) {
        if (error.code !== 'ENOENT') finish(error)
      }
    }
    const notify = () => {
      try {
        check()
        if (!settled) writeFileSync(join(directory, request), randomUUID(), { mode: 0o600 })
      } catch (error) {
        finish(error)
      }
    }
    const watcher = watch(directory, (_, file) => {
      if (!file || file === 'board.url') check()
    })
    // An OS may also merge or drop directory notifications. Only the CLI
    // waiting for this explicit attachment retries, never the idle host.
    const retry = setInterval(notify, 250)
    const timer = setTimeout(() => finish(), 2500)
    watcher.on('error', finish)
    notify()
  })
}
