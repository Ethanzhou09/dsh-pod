import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const url = 'http://127.0.0.1:40231/#' + 'a'.repeat(43)

function mount(dshDesktop) {
  const tabs = []
  let listener
  const ctx = {
    on(name, fn) {
      assert.equal(name, 'command/executed')
      listener = fn
    },
    sidebarRight: { openTabIn: (session, kind, options) => tabs.push([session, kind, options.params.url]) },
  }
  const loader = {
    load(entry) {
      assert.equal(entry.id, 'dsh-pod')
      entry.factory().apply(ctx)
    },
  }
  runInNewContext(source, { window: { __ModuleLoader__: loader }, dshDesktop })
  return { listener, tabs }
}

test('the desktop command opens the war room in its originating conversation', () => {
  const { listener, tabs } = mount({ protocolVersion: 1, browser: {} })
  for (const id of ['a', 'b']) listener(id, 'pod', { kind: 'success', text: 'Example mission\nWar room: ' + url })
  assert.deepEqual(tabs, [['a', 'browser', url], ['b', 'browser', url]])
  assert.equal(mount(undefined).listener, undefined)
})

test('other commands, errors, mission text and arbitrary URLs cannot open a desktop tab', () => {
  const { listener, tabs } = mount({ protocolVersion: 1, browser: {} })
  listener('a', 'other', { kind: 'success', text: 'War room: ' + url })
  listener('a', 'pod', { kind: 'error', text: 'War room: ' + url })
  for (const text of [
    'War room: ' + url + '\n3 posts\n' + url, url, 'War room: https://example.org', undefined,
    'War room: ' + url.replace('40231', '99999'), 'War room: ' + url.slice(0, -1),
  ]) listener('a', 'pod', { kind: 'success', text })
  assert.deepEqual(tabs, [])
})
