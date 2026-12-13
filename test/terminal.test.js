import assert from 'node:assert/strict'
import { on } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { setImmediate as nextTick } from 'node:timers/promises'
import { readConfig } from '../src/config.js'
import { Room } from '../src/room.js'
import { serve } from '../src/server.js'
import { terminalBoard } from '../src/terminal.js'
import { clean, fit, wrap } from '../src/terminal-text.js'

for (const [kind, reply, expected] of [
  ['approval', '', null],
  ['question', '   ', null],
  ['approval', '1', 'once'],
  ['question', 'Use v2', 'Use v2'],
]) {
  test(`terminal ${kind} ${expected === null ? 'dismissal' : 'answer'} reaches the waiting member`, async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'pod-terminal-'))
    let permission
    const room = new Room({
      task: 'Terminal fixture',
      cwd: home,
      home,
      config: readConfig(home),
      runner: async ({ member }) => {
        if (member.turns === 1) {
          if (kind === 'question') return '{"op":"ask","text":"Which version?"}'
          permission = await room.permission(member.id, {
            toolCall: { title: 'Read fixture?' },
            options: [{ optionId: 'once', name: 'Allow once' }],
          })
        }
        return '{"actions":[]}'
      },
    })
    const board = await serve(room)
    const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
    const stdout = Object.assign(new PassThrough(), { isTTY: true })
    t.mock.getter(process, 'stdin', () => stdin)
    t.mock.getter(process, 'stdout', () => stdout)
    const chunks = on(stdout, 'data', { signal: AbortSignal.timeout(3000) })
    async function waitForText(text) {
      for (;;) {
        const {
          value: [chunk],
        } = await chunks.next()
        if (chunk.includes(text)) return
      }
    }
    const controller = new AbortController()
    const live = terminalBoard(board.url, controller.signal)
    try {
      await waitForText('Tab panes')
      stdin.write('a')
      await waitForText('blank cancels')
      if (kind === 'approval' && expected !== null) {
        stdin.write('2\r')
        await waitForText('Invalid option')
        assert.equal(room.hasPendingRequests(), true)
        stdin.write('a')
        await waitForText('blank cancels')
      }
      stdin.write(reply + '\r')
      await waitForText('Tab panes')

      const [request] = Object.values(room.state.requests)
      assert.equal(request.status, 'resolved')
      assert.equal(request.choice, expected)
      if (kind === 'approval') assert.equal(permission, expected)
      else assert.equal(room.state.posts.at(-1).text, expected ?? 'Question dismissed.')
    } finally {
      controller.abort()
      await live
      await chunks.return()
      board.close()
      room.close()
      await nextTick()
      rmSync(home, { recursive: true, force: true })
    }
  })
}

test('terminal columns preserve CJK, emoji clusters, combining marks, and blank lines', () => {
  assert.equal(fit('A中文B', 4, true), 'A中 ')
  assert.equal(fit('🍏🧑🏽‍💻🙂', 4), '🍏🧑🏽‍💻')
  assert.equal(fit('e\u0301👍', 1), 'e\u0301')
  assert.deepEqual(wrap('查找\n\n中文，A👩‍💻文本', 4), ['查找', '', '中文', '，A', '👩‍💻文', '本'])
  assert.deepEqual(wrap('abc\ndefg', 3), ['abc', 'def', 'g'])
  assert.equal(clean('\x1b[31mred\x1b[0m\r\n你好'), 'red  你好')
})

test('TUI pauses, confirms a retry, resumes, and reaches the last wrapped row without scrolling past it', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-tty-control-'))
  const room = new Room({
    task: '中文终端 👩‍💻',
    cwd: home,
    home,
    config: readConfig(home),
    runner: async ({ member }) => {
      if (member.turns === 1) throw new Error('Quota')
      return JSON.stringify({ op: 'answer', text: '中文测试'.repeat(200) + '\nLast row' })
    },
  })
  const board = await serve(room)
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 90, rows: 15 })
  t.mock.getter(process, 'stdin', () => stdin)
  t.mock.getter(process, 'stdout', () => stdout)
  const chunks = on(stdout, 'data', { signal: AbortSignal.timeout(5000) })
  async function waitFor(text) {
    for (;;) {
      const {
        value: [chunk],
      } = await chunks.next()
      if (chunk.includes(text)) return chunk.toString()
    }
  }
  const controller = new AbortController()
  const live = terminalBoard(board.url, controller.signal)
  try {
    await waitFor('Tab panes')
    stdin.write('?')
    await waitFor('Terminal controls')
    stdin.write('q')
    await waitFor('Tab panes')
    stdin.write('s')
    await waitFor('Scheduling paused')
    stdin.write('r')
    await waitFor('Retry @coordinator turn 1?')
    stdin.write('\r')
    await waitFor('Tab panes')
    assert.equal(room.member('coordinator').status, 'paused')
    stdin.write('r')
    await waitFor('Retry @coordinator turn 1?')
    stdin.write('y\r')
    await waitFor('Retry queued')
    assert.equal(room.member('coordinator').turns, 1)
    assert.equal(room.member('coordinator').status, 'queued')
    stdin.write('s')
    await waitFor('complete ·')
    assert.equal(room.member('coordinator').turns, 2)
    stdin.write('\r')
    await waitFor('● Message')
    stdin.write('G')
    await waitFor('Last row')
    stdin.write('j')
    await waitFor('Last row')
    stdout.columns = 49
    stdout.emit('resize')
    await waitFor('● Message')
    stdin.write('G')
    await waitFor('Last row')
    stdin.write('q')
    await live
    assert.equal(stdin.listenerCount('keypress'), 0)
    assert.equal(stdout.listenerCount('resize'), 0)
  } finally {
    controller.abort()
    await live
    await chunks.return()
    board.close()
    room.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('terminal searches within the current privacy scope and confirms public delivery against a fresh roster', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-terminal-search-'))
  const room = new Room({
    task: 'Terminal search',
    cwd: home,
    home,
    config: readConfig(home),
    runner: async () => '{"actions":[]}',
  })
  room.setDispatchPaused(true)
  await room.spawnWorkers({ id: 'index', group: 'qa', brief: 'Check files' })
  room.post('user', ['index'], '过期记录', { private: true })
  const board = await serve(room)
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 125, rows: 17 })
  t.mock.getter(process, 'stdin', () => stdin)
  t.mock.getter(process, 'stdout', () => stdout)
  const output = on(stdout, 'data', { signal: AbortSignal.timeout(5000) })
  const abort = new AbortController()
  const live = terminalBoard(board.url, abort.signal)
  const waitFor = async (text) => {
    for (;;) {
      const {
        value: [chunk],
      } = await output.next()
      if (chunk.includes(text)) return chunk.toString()
    }
  }
  const enter = async (key, value, prompt, expected) => {
    stdin.write(key)
    await waitFor(prompt)
    stdin.write(value + '\r')
    return waitFor(expected)
  }
  try {
    await waitFor('Tab panes')
    await enter('/', '过期', 'Search posts', '0 matches')
    await enter('/', '#2', 'Search posts', '1 matches')
    await enter('/', '@index', 'Search posts', '1 matches')
    await enter('/', '', 'Search posts', '2 posts')
    await enter('b', '@missing check', 'Public board message', 'No active recipient')
    await enter('b', '请 @qa 检查', 'Public board message', 'notify @index?')
    stdin.write('\r')
    await waitFor('Tab panes')
    assert.equal(room.state.posts.length, 3)
    await enter('b', '请 @qa 检查', 'Public board message', 'notify @index?')
    await room.spawnWorkers({ id: 'extra', group: 'qa', brief: 'Check more' })
    stdin.write('y\r')
    await waitFor('Recipients changed')
    assert.equal(room.state.posts.length, 4)
    await enter('b', '请 @qa 检查', 'Public board message', 'notify @index, @extra?')
    stdin.write('y\r')
    await waitFor('Sent')
    assert.deepEqual(room.state.posts.at(-1).to, ['index', 'extra'])
    assert.equal(room.state.posts.at(-1).private, false)
    assert.equal(room.state.posts.at(-1).text, '请 @qa 检查')
    room.end('stopped', 'Stopped')
    await waitFor('stopped ·')
    await enter('/', '#5', 'Search posts', '1 matches')
    stdin.write('b')
    await waitFor('Read-only board')
  } finally {
    abort.abort()
    await live
    await output.return()
    board.close()
    room.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('terminal selects a pending request, reads its final page and handles resolution elsewhere', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-terminal-review-'))
  const room = new Room({
    task: 'Read the complete input',
    cwd: home,
    home,
    config: readConfig(home),
    runner: async ({ member }) => {
      const ask = (title, rawInput) =>
        room.permission(member.id, {
          toolCall: { title, rawInput },
          options: [
            { optionId: 'allow', name: 'Allow once' },
            { optionId: 'deny', name: 'Reject' },
          ],
        })
      await Promise.all([
        ask('Small request', 'sample'),
        ask('Big request', '段'.repeat(50_000) + '\nFinal line 🐋'),
      ])
      return '{"actions":[]}'
    },
  })
  const board = await serve(room)
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 83, rows: 16 })
  t.mock.getter(process, 'stdin', () => stdin)
  t.mock.getter(process, 'stdout', () => stdout)
  const chunks = on(stdout, 'data', { signal: AbortSignal.timeout(4000) })
  async function until(text) {
    for (;;) {
      const {
        value: [chunk],
      } = await chunks.next()
      if (chunk.includes(text)) return chunk.toString()
    }
  }
  const controller = new AbortController()
  const live = terminalBoard(board.url, controller.signal)
  try {
    await until('2 requests')
    const [small, big] = Object.values(room.state.requests)
    stdin.write('a')
    await until('Request number')
    stdin.write('2\r')
    await until('Enter answer')
    stdin.write('G\r')
    assert.match(await until('Final line 🐋'), /part 3\/3/)
    await until('Enter answer')
    assert.equal(big.status, 'pending')
    stdin.write('g\r')
    await until('part 1/3')
    await until('Enter answer')
    stdin.write('\r')
    await until('Choose a number')
    stdin.write('2\r')
    await until('Tab panes')
    assert.equal(big.choice, 'deny')
    assert.equal(small.status, 'pending')
    stdin.write('a')
    await until('Choose a number')
    room.answer(small.id, null)
    await until('already handled or expired')
    assert.equal(small.choice, null)
  } finally {
    controller.abort()
    await live
    await chunks.return()
    board.close()
    room.close()
    await nextTick()
    rmSync(home, { recursive: true, force: true })
  }
})
