// Run with the installed Harness Electron binary in Node mode. All profile and mission data is temporary.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { applyBatch } from '../src/desktop/live.js'

if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE !== '1')
  throw new Error('Run this check with the DeepSeek Harness desktop executable in Electron Node mode.')
const root = mkdtempSync(join(tmpdir(), 'dsh-pod-desktop-'))
process.env.DSH_HOME = root
process.env.DSH_POD_HOME = join(root, 'pod')
const directory = join(root, 'profiles', 'desktop')
const anchor = join(process.resourcesPath, 'app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
const requireFromHost = createRequire(anchor)
const hostModule = (name) => import(pathToFileURL(requireFromHost.resolve(name)))
let ctx, handle
try {
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
    }),
  )
  writeFileSync(join(directory, 'cordis.yml'), '[]\n')
  writeFileSync(
    join(directory, 'cordis.patch.yml'),
    '- id: desktop-product-telemetry\n  disabled: true\n- id: product-analytics\n  disabled: true\n',
  )
  writeFileSync(
    join(directory, 'pnpm-workspace.yaml'),
    'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n',
  )
  // The caller supplies an npm-packed artifact so this check can run without registry access.
  const archive = process.argv[2]
  assert.ok(archive && existsSync(archive), 'Pass the absolute path to the npm pack tarball.')
  const cli = join(
    process.resourcesPath,
    'app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
  )
  execFileSync(
    process.execPath,
    ['--expose-internals', cli, 'plugin', '--profile', 'desktop', 'add', archive],
    { stdio: 'pipe', timeout: 60000 },
  )
  const { runProfile } = await hostModule('@deepseek-ai/dsh/profile-boot')
  const { loadLayeredEnv, loadProfileDirectory } = await hostModule('@deepseek-ai/dsh-app-boot')
  const profile = loadProfileDirectory('dsh', directory, anchor)
  ;({ ctx } = await runProfile({
    profile: 'desktop',
    environment: loadLayeredEnv('dsh'),
    resolvedProfile: { profile, installAnchor: anchor },
    patchFiles: [],
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  }))
  const graph = ctx.clientModules.graph()
  const row = graph.entries.find((entry) => entry.id === 'dsh-pod')
  assert.ok(row?.inject.includes('@deepseek-ai/dsh-client-ui-sidebar-right'))
  assert.ok(row.inject.includes('@deepseek-ai/dsh-client-ui-primitives'))
  handle = await ctx.agents.create({ sessionId: 'pod-test', meta: { cwd: root } })
  // There is deliberately no adapter for this route. Only locally relayed pod replies can succeed.
  handle.agent.model.select({ provider: 'pod-offline', model: 'fixture' })
  const command = async (line) =>
    (await ctx.commands.execute(handle.agent, '/pod ' + line, [], AbortSignal.timeout(12000))).result
  const doctor = await command('doctor')
  assert.equal(doctor.kind, 'success')
  assert.match(doctor.text, /dsh\s+available\s+acp/)
  assert.equal((await command('demo')).kind, 'success')
  // The demo is still running after the old 1.5 s launch acknowledgement.
  // The native turn must span that boundary and accept real-time steering.
  await delay(1800)
  assert.equal(handle.agent.status, 'running')
  assert.equal(handle.agent.session.deriveMessages().filter((m) => m.role === 'assistant').length, 0)
  handle.agent.steer({
    id: 'pod-follow-up',
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text: 'Check the edge cases too.' }],
  })
  const board = await command('board')
  const runId = board.text.split(' · ').at(-1)
  assert.match(runId, /^[\da-f-]{36}$/)
  const carrier = ctx.connection.createSharedFetchHandler('/api')
  const watch = (payload, peer = ctx.connection.browserPeer, method = 'watch') =>
    carrier.fetch(
      new Request('http://desktop.test/api/dsh-pod/' + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'pod-test', runId, ...payload }),
        signal: AbortSignal.timeout(12000),
      }),
      peer,
    )
  assert.equal((await watch({}, { principal: { kind: 'guest' } })).status, 403)
  assert.equal((await watch({ sessionId: 'other' })).status, 400)
  assert.equal((await watch({}, { principal: { kind: 'guest' } }, 'history')).status, 403)
  assert.equal(
    (await watch({ memberId: 'coordinator' }, { principal: { kind: 'guest' } }, 'traces')).status,
    403,
  )
  for (const route of ['runtimes', 'approval'])
    assert.equal((await watch({}, { principal: { kind: 'guest' } }, route)).status, 403)
  const runtimes = await (await watch({ memberId: 'coordinator' }, undefined, 'runtimes')).json()
  assert.equal(runtimes.find((entry) => entry.isDefault).status, 'found')
  assert.ok(runtimes.every((entry) => !('command' in entry) && !('args' in entry)))
  assert.equal((await command('history')).text, 'DSH Pod · History · ' + runId)
  assert.equal((await command('pause')).kind, 'success')
  const history = await (await watch({}, undefined, 'history')).json()
  assert.deepEqual(
    history.map((run) => run.id),
    [runId],
  )
  assert.equal(history[0].dispatchPaused, true)
  const initial = await watch({ view: 'board' })
  assert.equal(initial.status, 200)
  let state = applyBatch(null, await initial.json())
  assert.equal(state.run.dispatchPaused, true)
  assert.deepEqual(state.traces, {})
  assert.ok(state.traceCounts.coordinator > 0)
  // A valid message can be larger than 100 kB after JSON escaping.
  const longMessage = '查"\\'.repeat(21331) + '！最后一条要求'
  assert.equal(longMessage.length, 64_000)
  assert.ok(JSON.stringify(longMessage).length > 100_000)
  const send = (text) =>
    watch({ action: { op: 'post', text, to: ['coordinator'], private: true } }, undefined, 'control')
  assert.equal((await send(longMessage + '。')).status, 400)
  assert.equal((await send(longMessage)).status, 200)
  assert.equal((await command('resume')).kind, 'success')
  const control = await watch(
    { action: { op: 'post', text: 'Native board check @verifier', to: [], private: false } },
    undefined,
    'control',
  )
  assert.equal(control.status, 200)
  let done = false
  const deadline = Date.now() + 18000
  while (!done && Date.now() < deadline) {
    const batch = await (await watch({ cursor: state.seq, view: 'board' })).json()
    state = applyBatch(state, batch)
    done = batch.done
    await delay(1)
  }
  assert.ok(done)
  assert.equal(state.run.status, 'complete')
  assert.equal(state.run.dispatchPaused, false)
  assert.equal(Object.keys(state.traces).length, 0)
  const detail = await (await watch({ memberId: 'indexer' }, undefined, 'traces')).json()
  assert.equal(detail.total, state.traceCounts.indexer)
  assert.equal(detail.records.length, 2)
  assert.equal((await (await watch({}, undefined, 'history')).json())[0].status, 'complete')
  assert.ok(state.posts.some((p) => p.private && p.text === longMessage))
  assert.deepEqual(state.posts.find((p) => p.text === 'Native board check @verifier')?.to, ['verifier'])
  assert.ok(state.posts.some((p) => p.kind === 'verified'))
  assert.ok(
    state.posts.some((p) => p.kind === 'conversation' && p.private && p.text === 'Check the edge cases too.'),
  )
  await delay(50)
  await handle.agent.whenIdle()
  const replies = handle.agent.session
    .deriveMessages()
    .filter((m) => m.role === 'assistant')
    .map((m) => m.content.map((b) => b.text).join(''))
  assert.ok(
    replies.some((text) => text.includes('Offline demo started')),
    JSON.stringify(replies),
  )
  assert.ok(replies.some((text) => text.includes('@indexer')))
  assert.ok(replies.some((text) => text.includes(state.run.result)))
  // A fresh human prompt after completion must reach the original model route.
  let ordinaryCalls = 0
  const off = ctx.on('llm/stream', (request, next) => {
    if (request.sessionId !== 'pod-test' || request.purpose) return next()
    ordinaryCalls++
    return (async function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'ordinary conversation' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ordinary conversation' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  })
  try {
    handle.agent.followup({
      id: 'after-pod',
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'Next topic.' }],
    })
    await handle.agent.whenIdle()
    assert.equal(ordinaryCalls, 1)
    assert.equal(handle.agent.session.deriveMessages().at(-1).content[0].text, 'ordinary conversation')
  } finally {
    off()
  }
  assert.ok(!existsSync(join(process.env.DSH_POD_HOME, 'runs', runId, 'board.url')))
  const installed = JSON.parse(readFileSync(join(directory, 'node_modules/dsh-pod/package.json')))
  console.log(
    'PASS Harness Desktop loaded',
    installed.version,
    'and completed a native mission with',
    Object.keys(state.members).length,
    'members.',
  )
} finally {
  await handle?.dispose()
  await ctx?.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
}
