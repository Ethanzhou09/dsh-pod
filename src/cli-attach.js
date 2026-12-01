// A standalone CLI can explicitly request its legacy loopback transport. The native panel never uses it.
import { randomUUID } from 'node:crypto'
import { readFileSync, watch, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const marker = 'cli-host'
const request = 'cli-request'

export function enableCliAttach(room) {
  const directory = room.directory
  let opening,
    board,
    closed = false
  const trigger = join(directory, request)
  writeFileSync(trigger, '', { mode: 0o600 })
  const watcher = watch(trigger, { persistent: false }, () => {
    if (closed || board || opening) return
    opening = import('./server.js')
      .then(async ({ serve }) => {
        board = await serve(room)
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
    const finish = (error, value) => {
      clearTimeout(timer)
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
    const watcher = watch(directory, (_, file) => {
      if (!file || file === 'board.url') check()
    })
    const timer = setTimeout(() => finish(), 2500)
    watcher.on('error', finish)
    try {
      writeFileSync(join(directory, request), randomUUID(), { mode: 0o600 })
      check()
    } catch (error) {
      finish(error)
    }
  })
}
