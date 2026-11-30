import { openSync, writeSync, closeSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Single writer per run. Every record is visible to a tailing reader before notification.
export class Journal {
  constructor(dir) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.fd = openSync(join(dir, 'events.ndjson'), 'wx', 0o600)
  }
  append(event) {
    const bytes = Buffer.from(JSON.stringify(event) + '\n')
    for (let offset = 0; offset < bytes.length;) offset += writeSync(this.fd, bytes, offset)
  }
  close() {
    if (this.fd != null) closeSync(this.fd)
    this.fd = null
  }
}

export function readJournal(path) {
  const lines = readFileSync(path, 'utf8').split('\n')
  lines.pop() // An interrupted final append has no newline.
  return lines.map((line) => JSON.parse(line))
}

export { emptyState, reduceEvent } from './journal-view.js'
