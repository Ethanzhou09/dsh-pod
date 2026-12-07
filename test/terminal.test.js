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
        const { value: [chunk] } = await chunks.next()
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
