import { spawn } from 'node:child_process'

export function startChild(command, args, cwd) {
  return spawn(command, args, {
    cwd,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })
}

export function terminate(child) {
  if (!child.pid) return
  const kill = (signal) => {
    try {
      if (process.platform === 'win32') child.kill(signal)
      else process.kill(-child.pid, signal)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  kill('SIGTERM')
  const escalation = setTimeout(() => kill('SIGKILL'), 1200)
  escalation.unref()
  child.once('close', () => clearTimeout(escalation))
}

export function textTurn(adapter, { cwd, model, prompt, signal }) {
  signal.throwIfAborted()
  const args = [...adapter.args]
  if (model) {
    if (!adapter.modelFlag) throw new Error('This adapter has no modelFlag configured')
    args.push(adapter.modelFlag, model)
  }
  return new Promise((resolve, reject) => {
    const child = startChild(adapter.command, args, cwd)
    let stdout = '',
      stderr = ''
    let stopped = false
    const stop = (reason) => {
      // More chunks can arrive after a timeout or size error and before
      // the child exits. Tear down the process and its listeners only once.
      if (stopped) return
      stopped = true
      stdout = ''
      signal.removeEventListener('abort', abort)
      terminate(child)
      reject(reason)
    }
    const abort = () => stop(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    child.stdout.setEncoding('utf8').on('data', (part) => {
      if (stopped) return
      stdout += part
      if (stdout.length > 1_000_000) stop(new Error('Agent output exceeded 1,000,000 characters'))
    })
    child.stderr.setEncoding('utf8').on('data', (part) => {
      if (!stopped) stderr = (stderr + part).slice(-4000)
    })
    child.once('error', stop)
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') stop(error)
    })
    child.once('close', (code) => {
      if (stopped) return
      signal.removeEventListener('abort', abort)
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(stderr.trim() || `${adapter.command} exited with code ${code}`))
    })
    child.stdin.end(prompt)
  })
}
