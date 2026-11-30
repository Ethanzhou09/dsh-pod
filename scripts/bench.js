import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir, platform, arch } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import { textTurn } from '../src/adapters/process.js'
import { readConfig } from '../src/config.js'
import { Room } from '../src/room.js'

const root = mkdtempSync(join(tmpdir(), 'pod-bench-'))
const program = fileURLToPath(new URL('./fixtures/check-shards.js', import.meta.url))
const adapter = { protocol: 'text', command: process.execPath, args: [program] }
const config = { ...readConfig(root), adapters: { fixture: adapter }, defaultAgent: 'fixture' }
const shards = ['alpha', 'bravo', 'charlie', 'delta']
const result = { single: [], pod: [] }
async function trial(mode, i) {
  const cwd = join(root, mode + i)
  mkdirSync(cwd)
  for (const id of shards) writeFileSync(join(cwd, id + '.txt'), (id + '-' + i + '\n').repeat(12000))
  const start = performance.now(),
    signal = AbortSignal.timeout(8000)
  if (mode === 'single') {
    await textTurn({ ...adapter, args: [program, 'single'] }, { cwd, prompt: '', signal })
  } else {
    const room = new Room({ task: 'Validate the four independent shards.', cwd, home: root, config })
    try {
      while (room.state.run.status === 'active') await once(room, 'change', { signal })
      assert.equal(room.state.run.result, 'Verified all shards')
    } finally {
      room.close()
    }
  }
  const elapsed = performance.now() - start
  for (const id of shards)
    assert.equal(
      readFileSync(join(cwd, id + '.sha'), 'utf8'),
      createHash('sha256')
        .update(readFileSync(join(cwd, id + '.txt')))
        .digest('hex'),
    )
  return elapsed
}
try {
  for (let i = 0; i < 8; i++) {
    for (const mode of i % 2 ? ['pod', 'single'] : ['single', 'pod']) {
      const elapsed = await trial(mode, i)
      if (i) result[mode].push(elapsed)
    }
  }
  const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]
  console.log(process.version, platform(), arch(), '· 7 measured pairs after one warm-up')
  for (const [mode, times] of Object.entries(result))
    console.log(
      mode,
      'p50',
      percentile(times, 0.5).toFixed(1),
      'ms · p95',
      percentile(times, 0.95).toFixed(1),
      'ms',
    )
  const gain = percentile(result.single, 0.5) / percentile(result.pod, 0.5)
  console.log('Median speedup', gain.toFixed(2) + '×')
  if (process.argv.includes('--check'))
    assert.ok(gain > 1, 'The parallel median must beat the single-process median on this workload')
} finally {
  rmSync(root, { recursive: true, force: true })
}
