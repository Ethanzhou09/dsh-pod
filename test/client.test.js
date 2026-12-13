import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { applyBatch } from '../src/desktop/live.js'
import { emptyState } from '../src/journal-view.js'

test('the shipped renderer registers a keyed Harness component and opens one tab per session', () => {
  const file = new URL('../dist/client.js', import.meta.url)
  const calls = [],
    slots = []
  let listener, definition, plugin
  const load = (descriptor) => {
    const element = (type, props) => ({ type, props })
    plugin = descriptor.factory((name) => {
      if (name === 'react/jsx-runtime') return { jsx: element, jsxs: element }
      if (name === 'react') return { memo: (component) => component }
      return {}
    })
  }
  runInNewContext(readFileSync(file, 'utf8'), {
    window: { __ModuleLoader__: { load } },
    document: {
      createElement() {
        return { remove() {} }
      },
      head: { append() {} },
    },
  })
  plugin.apply({
    effect(start) {
      start()
    },
    on(name, fn) {
      assert.equal(name, 'command/executed')
      listener = fn
    },
    locale: {
      register() {},
      bind() {
        return (key) => key
      },
    },
    sidebarRightTabs: {
      register(d) {
        definition = d
      },
    },
    sidebarRight: {
      openTabIn(...args) {
        calls.push(args)
      },
    },
    slots: {
      inject(_, mount) {
        mount()
      },
      register(info, component) {
        slots.push([info, component])
      },
    },
  })
  assert.equal(definition.kind, 'dsh-pod')
  assert.ok(!definition.multiple)
  assert.equal(slots[0][0].key, definition.id)
  assert.equal(slots[0][0].name, 'sidebar.right.pane.tab')
  assert.equal(typeof slots[0][1], 'function')
  const id = 'f570f644-4534-42d3-b88b-f3668fc45c5d'
  const result = { kind: 'success', text: 'DSH Pod · War room · ' + id }
  const [, render] = slots.find(([slot]) => slot.name === 'conversation.chat.commandview')
  let opened
  const commandRow = (marker, args, runId) =>
    render({
      node: { args, outcome: { kind: 'success', text: 'DSH Pod · ' + marker + ' · ' + runId } },
      openBoard: (id) => {
        opened = id
      },
      t: (key) => key,
    })
  const old = commandRow('War room', '分析旧项目', id)
  assert.equal(old.type, 'details')
  assert.ok(!old.props.open)
  old.props.children[1].props.onClick()
  assert.equal(opened, id)
  const currentId = 'f570f644-4534-42d3-b88b-f3668fc45c6e'
  const current = commandRow('Mission', '分析当前项目', currentId)
  assert.equal(current.props.children.at(-1).props.children, '分析当前项目')
  current.props.onClick()
  assert.equal(opened, currentId)
  const launched = []
  const off = slots[0][0].inject('one').onLaunch((id) => launched.push(id))
  const launch = { ...result, text: 'DSH Pod · Mission · ' + currentId }
  listener('one', 'pod', launch)
  listener('two', 'pod', launch)
  off()
  listener('one', 'pod', launch)
  assert.deepEqual(launched, [currentId])
  assert.equal(calls.length, 0)
  listener('one', 'pod', result)
  listener('two', 'pod', result)
  listener('two', 'pod', { ...result, text: 'DSH Pod · History · ' + id })
  assert.equal(calls.at(-1)[2].params.view, 'missions')
  listener('two', 'pod', { ...result, text: 'DSH Pod · History' })
  assert.equal(calls.at(-1)[2].params.view, 'missions')
  listener('two', 'else', result)
  listener('two', 'pod', { ...result, kind: 'error' })
  listener('two', 'pod', { ...result, text: 'Status\n' + result.text })
  assert.deepEqual(
    calls.map(([session, kind, options]) => [session, kind, options.params.runId]),
    [
      ['one', 'dsh-pod', id],
      ['two', 'dsh-pod', id],
      ['two', 'dsh-pod', id],
      ['two', 'dsh-pod', undefined],
    ],
  )
})

test('native batches keep prior React snapshots intact and reject missing sequences', () => {
  const state = emptyState()
  state.members.pi = { id: 'pi', status: 'queued' }
  state.traces.pi = []
  const next = applyBatch(state, {
    events: [
      { seq: 1, type: 'member', data: { id: 'pi', status: 'working' } },
      { seq: 2, type: 'trace', data: { id: 'pi', text: 'Ready' } },
      { seq: 3, type: 'post', data: { n: 1, text: 'Done' } },
    ],
  })
  assert.equal(state.members.pi.status, 'queued')
  assert.deepEqual(state.traces.pi, [])
  assert.equal(state.posts.length, 0)
  assert.equal(next.posts.length, 1)
  assert.equal(next.requests, state.requests)
  assert.equal(next.members.pi.status, 'working')
  assert.equal(applyBatch(null, { snapshot: state }), state)
  assert.throws(() => applyBatch(next, { events: [{ seq: 5 }] }), /order/)
})
