#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, accessSync, existsSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { podHome, readConfig } from '../src/config.js'
import { startRoom } from '../src/service.js'
import { requestCliBoard } from '../src/cli-attach.js'
import { serve } from '../src/server.js'
import { emptyState, readJournal, reduceEvent } from '../src/journal.js'
import { terminalBoard } from '../src/terminal.js'

const usage = `dsh-pod start <mission>    Start agents in this workspace
dsh-pod solo <task>        Run one member without delegation
dsh-pod demo               Open an offline sample mission
dsh-pod board [run-id]     Print the live link or serve an archived board
dsh-pod tui [run-id]       Open the terminal war room
dsh-pod list               List local runs
dsh-pod doctor             Check configured executables`
function runs() {
  const root = join(podHome(), 'runs')
  let list
  try {
    list = readdirSync(root, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  return list
    .filter((d) => d.isDirectory() && /^[a-f\d-]{36}$/.test(d.name))
    .map((d) => ({ id: d.name, dir: join(root, d.name), time: statSync(join(root, d.name)).birthtimeMs }))
    .sort((a, b) => b.time - a.time)
}
function shutdown(close) {
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
async function locate(id) {
  const run = runs().find((r) => !id || r.id === id)
  if (!run) throw new Error('No matching mission. Use dsh-pod list.')
  try {
    const url = existsSync(join(run.dir, 'board.url'))
      ? readFileSync(join(run.dir, 'board.url'), 'utf8') : await requestCliBoard(run.dir)
    const address = new URL(url)
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1')
      throw new Error('Invalid local address')
    const res = await fetch(new URL('/api/state', address), {
      headers: { Authorization: 'Bearer ' + address.hash.slice(1) },
      signal: AbortSignal.timeout(1000),
      redirect: 'error',
    })
    if (res.ok && (await res.json()).run.id === run.id) return { url }
  } catch {
    /* Closed hosts retain their journals. */
  }
  const state = readJournal(join(run.dir, 'events.ndjson')).reduce(reduceEvent, emptyState())
  if (state.run.status === 'active') {
    // A native desktop mission may still be running on Harness's own connection.
    state.run.status = state.run.sessionId ? 'snapshot' : 'interrupted'
  }
  const board = await serve({ state }, { archive: true })
  shutdown(() => board.close())
  return board
}
async function main([command, ...args]) {
  if (!command || ['help', '--help', '-h'].includes(command)) return console.log(usage)
  if (command === 'doctor') {
    const config = readConfig()
    for (const [name, adapter] of Object.entries(config.adapters)) {
      const paths = adapter.command.includes('/')
        ? [adapter.command]
        : (process.env.PATH || '').split(delimiter).map((p) => join(p, adapter.command))
      const available = paths.some((path) => {
        try {
          accessSync(path, constants.X_OK)
          return true
        } catch {
          return false
        }
      })
      console.log(name.padEnd(14), available ? 'available' : 'missing', adapter.protocol, adapter.command)
      if (name === config.defaultAgent && !available) process.exitCode = 1
    }
    return
  }
  if (command === 'list') {
    for (const r of runs()) console.log(r.id, new Date(r.time).toISOString())
    return
  }
  if (command === 'board' || command === 'tui') {
    const board = await locate(args[0])
    if (command === 'tui') {
      try {
        await terminalBoard(board.url)
      } finally {
        board.close?.()
      }
    } else console.log(board.url)
    return
  }
  if (!['start', 'solo', 'demo'].includes(command)) throw new Error(usage)
  const room = startRoom({
    task: args.join(' '),
    cwd: process.cwd(),
    demo: command === 'demo',
    solo: command === 'solo',
  })
  let board
  try {
    board = await serve(room)
  } catch (error) {
    room.close()
    throw error
  }
  const close = () => { room.close(); board.close() }
  console.log(board.url)
  console.log('Run', room.state.run.id, '· Ctrl+C closes this host.')
  shutdown(close)
  room.on('change', ({ type, data }) => {
    if (type === 'post') console.log('#' + data.n, data.from, '→', data.to.join(', ') || 'board')
    if (type === 'run' && data.result) console.log(data.status, data.result)
  })
  if (process.stdin.isTTY && process.stdout.isTTY) {
    console.log('Press Alt+S for the terminal board. Press q to return.')
    const menu = () => {
      process.stdin.setRawMode(true)
      process.stdin.resume()
      const input = async (buf) => {
        if (buf.includes(3)) {
          process.stdin.off('data', input)
          process.stdin.setRawMode(false)
          process.stdin.pause()
          close()
          return
        }
        if (!buf.toString().includes('\x1bs')) return
        process.stdin.off('data', input)
        try {
          await terminalBoard(board.url)
        } finally {
          menu()
        }
      }
      process.stdin.on('data', input)
    }
    menu()
  }
}
main(process.argv.slice(2)).catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
