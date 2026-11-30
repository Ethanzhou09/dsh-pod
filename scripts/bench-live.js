// Optional. Uses the locally authenticated Pi model and a fresh, read-only fixture.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { textTurn } from '../src/adapters/process.js'
import { Room } from '../src/room.js'
import { readConfig } from '../src/config.js'
import { once } from 'node:events'

const root = mkdtempSync(join(tmpdir(), 'pod-live-'))
const home = join(root, 'state'),
  cwd = join(root, 'workspace')
mkdirSync(cwd)
writeFileSync(join(cwd, 'east.json'), '[125,47,51,209]')
writeFileSync(join(cwd, 'west.json'), '[31,165,12,7]')
const config = readConfig(home)
config.defaultAgent = 'pi'
config.adapters.pi = {
  ...config.adapters.pi,
  args: [
    '--mode',
    'rpc',
    '--no-session',
    '--no-mcp',
    '--no-context-files',
    '--no-extensions',
    '--tools',
    'read',
    '--thinking',
    'off',
  ],
}
const task =
  'Read east.json and west.json in this directory. Calculate each total and the overall total. Return all three integer totals. Do not edit files.'
const mixed = process.argv.includes('--mixed')
const split =
  ' Assign east and west to separate workers. Use Pi for east and ' +
  (mixed ? 'agy' : 'Pi') +
  ' for west. Each sends its result to the verifier, who checks both source files before passing. The coordinator reports the three totals.'
async function pod(mission) {
  const room = new Room({ task: mission, cwd, home, config })
  const signal = AbortSignal.timeout(240_000)
  try {
    while (room.state.run.status === 'active') {
      await once(room, 'change', { signal })
      const failed = Object.values(room.state.members).find((m) => m.status === 'paused')
      if (failed) throw new Error(failed.id + ' paused: ' + failed.error)
      if (Object.values(room.state.requests).some((r) => r.status === 'pending'))
        throw new Error('The read-only fixture needs tool approval in this runtime')
    }
    const runtimes = Object.values(room.state.members)
      .filter((m) => m.role === 'worker')
      .map((m) => m.agent)
    if (mission.endsWith(split)) {
      assert.ok(runtimes.length >= 2, 'Expected multiple workers')
      if (mixed) assert.ok(runtimes.includes('agy'), 'Expected an actual agy worker')
    }
    console.log('  Mode:', room.state.run.mode || 'team', '· workers:', runtimes.join(', ') || 'none')
    return room.state.run.result
  } finally {
    room.close()
    while (room.running.size) await new Promise((r) => setTimeout(r, 10))
  }
}
try {
  for (const [label, run] of [
    [
      'Single Pi',
      () =>
        textTurn(
          { ...config.adapters.pi, args: ['--print', ...config.adapters.pi.args.slice(2)] },
          { cwd, prompt: task, signal: AbortSignal.timeout(120_000) },
        ),
    ],
    ['Adaptive pod', () => pod(task)],
    [mixed ? 'Pi + agy team' : 'Explicit Pi team', () => pod(task + split)],
  ]) {
    const start = performance.now(),
      result = await run()
    for (const total of [432, 215, 647]) assert.match(result, new RegExp('\\b' + total + '\\b'))
    console.log(label, ((performance.now() - start) / 1000).toFixed(2) + ' s', result.replace(/\s+/g, ' '))
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
