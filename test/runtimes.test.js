import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { readConfig } from '../src/config.js'
import { inspectRuntimes, memberRuntimes } from '../src/runtimes.js'

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'pod-doctor-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const file = join(home, 'config.json')
  const local = (command) => ({ command, args: ['private-argument'], protocol: 'text' })
  const adapters = {
    dsh: local(process.execPath),
    agy: local('directory'),
    pi: local('denied'),
    custom: local('./check'),
    service: local('check'),
  }
  mkdirSync(join(home, 'directory'))
  for (const [name, mode] of [
    ['check', 0o700],
    ['denied', 0o600],
  ]) {
    writeFileSync(join(home, name), '#!/bin/sh\ntouch marker\n', { mode })
  }
  writeFileSync(file, JSON.stringify({ adapters }))
  return { home, file, adapters, config: readConfig(home) }
}

test('runtime checks resolve the workspace and PATH without launching commands or exposing configuration', async (t) => {
  const { home, config } = setup(t)
  const result = await inspectRuntimes(config, { cwd: home, search: home })
  const status = Object.fromEntries(result.map((r) => [r.id, r.status]))
  assert.equal(status.dsh, 'found')
  assert.equal(result.find((r) => r.id === 'dsh').isDefault, true)
  assert.equal(status.agy, 'missing')
  if (process.platform !== 'win32') {
    assert.equal(status.pi, 'notExecutable')
    assert.equal(status.custom, 'found')
    assert.equal(status.service, 'found')
  }
  const unbound = await inspectRuntimes(config, { search: home })
  assert.equal(unbound.find((r) => r.id === 'custom').status, 'needsWorkspace')
  assert.equal(existsSync(join(home, 'marker')), false)
  assert.doesNotMatch(JSON.stringify(result), /private-argument|pod-doctor/)
  assert.ok(result.every((r) => !('command' in r) && !('args' in r)))
  await assert.rejects(inspectRuntimes(config, { cwd: home, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  })
})

test('member runtime checks use its own worktree and reject stale or missing members', async (t) => {
  const { home, config } = setup(t)
  const room = {
    config,
    state: {
      run: { status: 'active', cwd: join(home, 'directory') },
      members: {
        lead: {},
        author: { worktree: home },
      },
    },
  }
  const custom = async (id) => (await memberRuntimes(room, id)).find((r) => r.id === 'custom').status
  if (process.platform !== 'win32') assert.equal(await custom('author'), 'found')
  assert.equal(await custom('lead'), 'missing')
  assert.throws(() => memberRuntimes(room, 'toString'), /Unknown member/)
  room.state.run.status = 'complete'
  assert.throws(() => memberRuntimes(room, 'author'), /ended/)
})

test('CLI doctor JSON has a failing exit status only for the missing default and keeps arguments private', (t) => {
  const { home, file, adapters } = setup(t)
  const bin = fileURLToPath(new URL('../bin/pod.js', import.meta.url))
  const run = () =>
    spawnSync(process.execPath, [bin, 'doctor', '--json'], {
      env: { ...process.env, DSH_POD_HOME: home, PATH: home },
      cwd: home,
      encoding: 'utf8',
    })
  const result = run()
  assert.equal(result.status, 0)
  assert.equal(JSON.parse(result.stdout).find((entry) => entry.isDefault).id, 'dsh')
  assert.doesNotMatch(result.stdout, /private-argument|pod-doctor/)
  writeFileSync(file, JSON.stringify({ adapters, defaultAgent: 'agy' }))
  const missing = run()
  assert.equal(missing.status, 1)
  assert.equal(JSON.parse(missing.stdout).find((entry) => entry.isDefault).status, 'missing')
  writeFileSync(file, '{ "invalid":private-argument }')
  assert.throws(() => readConfig(home), { message: 'Invalid JSON in config.json' })
  assert.doesNotMatch(run().stderr, /private-argument/)
})
