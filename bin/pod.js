#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { podHome, readConfig } from '../src/config.js'
import { inspectRuntimes, formatRuntimes } from '../src/runtimes.js'
import { startRoom } from '../src/service.js'
import { requestCliBoard } from '../src/cli-attach.js'
import { serve } from '../src/server.js'
import { openArchive } from '../src/journal.js'
import { findRun, listMissions, readReportState } from '../src/history.js'
import { missionReport } from '../src/report.js'
import { dictionaries } from '../src/desktop/locale.js'
import { stripVTControlCharacters } from 'node:util'
import { terminalBoard } from '../src/terminal.js'

const usage = `dsh-pod start <mission>    Start agents in this workspace
dsh-pod solo <task>        Run one member without delegation
dsh-pod demo [zh]          Open an offline sample mission in English or Chinese
dsh-pod board [run-id]     Print the live link or serve an archived board
dsh-pod tui [run-id]       Open the terminal war room
dsh-pod list [--json]      List local runs with status and mission
dsh-pod report [run-id]    Print a Markdown report of public activity
dsh-pod doctor [--json]    Check configured executables

Run IDs also accept an unambiguous prefix. Omit the ID for the latest run.`
function shutdown(close) {
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
async function locate(id) {
  const run = await findRun(podHome(), id)
  try {
    const url = existsSync(join(run.dir, 'board.url'))
      ? readFileSync(join(run.dir, 'board.url'), 'utf8')
      : await requestCliBoard(run.dir)
    const address = new URL(url)
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1')
      throw new Error('Invalid local address')
    const get = (path) =>
      fetch(new URL(path, address), {
        headers: { Authorization: 'Bearer ' + address.hash.slice(1) },
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      })
    let res = await get('/api/run')
    if (res.status === 404) res = await get('/api/state') // Pre-compact host
    if (res.ok) {
      const info = await res.json()
      if ((info.run ?? info).id === run.id) return { url }
    }
  } catch {
    /* Closed hosts retain their journals. */
  }
  const archive = openArchive(join(run.dir, 'events.ndjson'), { standalone: true })
  if (archive.state.run.id !== run.id || !archive.state.run.task) throw new Error('Invalid saved mission')
  const board = await serve(archive, { archive: true })
  shutdown(() => board.close())
  return board
}
async function main([command, ...args]) {
  if (!command || ['help', '--help', '-h'].includes(command)) return console.log(usage)
  if (command === 'doctor') {
    if (args.length > 1 || (args.length && args[0] !== '--json'))
      throw new Error('Use dsh-pod doctor [--json]')
    const entries = await inspectRuntimes(readConfig(), { cwd: process.cwd() })
    console.log(args[0] === '--json' ? JSON.stringify(entries, null, 2) : formatRuntimes(entries))
    if (entries.some((entry) => entry.isDefault && entry.status !== 'found')) process.exitCode = 1
    return
  }
  if (command === 'list') {
    if (args.length > 1 || (args.length && args[0] !== '--json')) throw new Error('Use dsh-pod list [--json]')
    const items = await listMissions(podHome())
    if (args[0] === '--json') console.log(JSON.stringify(items, null, 2))
    else if (!items.length) console.log('No local missions yet. Try dsh-pod demo.')
    else
      for (const r of items)
        console.log(
          r.id,
          new Date(r.started).toISOString(),
          r.status.padEnd(11),
          stripVTControlCharacters(r.task),
        )
    return
  }
  if (command === 'report') {
    if (args.length > 1) throw new Error('Use dsh-pod report [run-id]')
    const state = await readReportState(await findRun(podHome(), args[0]))
    const labels = /\p{Script=Han}/u.test(state.run.task) ? dictionaries.zh : dictionaries.en
    process.stdout.write(missionReport(state, (name) => labels[name]))
    return
  }
  if (command === 'board' || command === 'tui') {
    if (args.length > 1) throw new Error('Use dsh-pod ' + command + ' [run-id]')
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
  if (command === 'demo' && (args.length > 1 || (args.length && !/^(zh|en)$/i.test(args[0]))))
    throw new Error('Use dsh-pod demo [zh|en]')
  const room = startRoom({
    task: args.join(' '),
    cwd: process.cwd(),
    demo: command === 'demo',
    demoLanguage: command === 'demo' ? args[0]?.toLowerCase() : undefined,
    solo: command === 'solo',
  })
  let board
  try {
    board = await serve(room)
  } catch (error) {
    room.close()
    throw error
  }
  const shutdownSignal = new AbortController()
  let attached = false
  const close = () => {
    shutdownSignal.abort()
    room.close()
    board.close()
  }
  console.log(board.url)
  console.log('Run', room.state.run.id, '· Ctrl+C closes this host.')
  if (room.state.run.demo)
    console.log('Offline demo · Scripted results. No models run or project files change.')
  shutdown(close)
  room.on('change', ({ type, data }) => {
    if (attached) return
    if (type === 'post') console.log('#' + data.n, data.from, '→', data.to.join(', ') || 'board')
    if (type === 'request' && data.status === 'pending')
      console.log('Needs input from the board · @' + data.member, stripVTControlCharacters(data.title))
    if (type === 'member' && data.status === 'paused')
      console.log('@' + data.id, 'paused · Open member details to inspect or retry.')
    if (type === 'run' && data.result) console.log(data.status, stripVTControlCharacters(data.result))
  })
  if (process.stdin.isTTY && process.stdout.isTTY) {
    const hint = 'Press Alt+S for the terminal board. Press ? for help or q to return.'
    console.log(hint)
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
        attached = true
        try {
          await terminalBoard(board.url, shutdownSignal.signal)
        } catch (error) {
          console.error(error.message)
        } finally {
          attached = false
          if (!shutdownSignal.signal.aborted) {
            if (room.state.run.result)
              console.log(room.state.run.status, stripVTControlCharacters(room.state.run.result))
            console.log(hint)
            menu()
          }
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
