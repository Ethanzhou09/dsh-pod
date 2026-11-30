import { startChild, terminate } from './process.js'

export class JsonLineProcess {
  constructor(adapter, cwd, onPermission, onActivity, onModels = () => {}) {
    this.pending = new Map()
    this.nextId = 1
    this.onPermission = onPermission
    this.onActivity = onActivity
    this.onModels = onModels
    this.cwd = cwd
    this.child = startChild(adapter.command, adapter.args, cwd)
    this.output = ''
    let buffer = '',
      stderr = ''
    this.child.stdout.setEncoding('utf8').on('data', (chunk) => {
      buffer += chunk
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        try {
          if (line.trim()) this.receive(JSON.parse(line))
        } catch (error) {
          this.close(error)
          return
        }
      }
      if (buffer.length > 4_000_000) this.close(new Error('Oversized agent frame'))
    })
    this.child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-3000)
    })
    this.child.stdin.on('error', (error) => this.close(error))
    this.child.once('error', (error) => this.close(error))
    this.child.once('close', (code) => this.close(new Error(stderr.trim() || `Agent exited (${code})`)))
  }
  write(message) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + '\n')
  }
  exchange(id, message) {
    if (this.closed) return Promise.reject(this.closed)
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write(message)
    })
  }
  settle(id, value, error) {
    const request = this.pending.get(id)
    if (!request) return
    this.pending.delete(id)
    if (error) request.reject(new Error(error))
    else request.resolve(value)
  }
  close(reason = new Error('Session closed')) {
    if (this.closed) return
    this.closed = reason
    for (const slot of this.pending.values()) slot.reject(reason)
    this.pending.clear()
    this.finished?.reject(reason)
    terminate(this.child)
  }
}
