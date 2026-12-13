import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpSession } from '../src/adapters/acp.js'
import { textTurn } from '../src/adapters/process.js'
import { serve } from '../src/server.js'
import { Room } from '../src/room.js'
import { readConfig } from '../src/config.js'
import { apply } from '../src/plugin.js'
import { lineDecoder } from '../src/journal-view.js'

const acpFixture = `
const { createInterface }=require('node:readline')
let ask, model
function send(o) { process.stdout.write(JSON.stringify({jsonrpc:'2.0',...o})+'\\n') }
createInterface({input:process.stdin}).on('line',s=>{
 const p=JSON.parse(s)
 if(p.method==='initialize')send({id:p.id,result:{protocolVersion:1}})
 if(p.method==='session/new')send({id:p.id,result:{sessionId:'demo',configOptions:[{id:'model',category:'model'}]}})
 if(p.method==='session/set_config_option'){model=p.params.value;send({id:p.id,result:{}})}
 if(p.method==='session/prompt'){ask=p.id;send({id:77,method:'session/request_permission',params:{toolCall:{title:'Read fixture'},options:[{optionId:'once',name:'Allow once'}]}})}
 if(p.id===77){send({method:'session/update',params:{update:{sessionUpdate:'tool_call',title:'Read fixture'}}});send({method:'session/update',params:{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:model+' '+p.result.outcome.optionId}}}});send({id:ask,result:{stopReason:'end_turn'}})}
})`
test('ACP keeps a native session through two mentions and forwards model, activity and permission', async () => {
  const seen = []
  const acp = new AcpSession(
    { command: process.execPath, args: ['-e', acpFixture] },
    process.cwd(),
    async (params) => params.options[0].optionId,
    (activity) => seen.push(activity),
  )
  try {
    for (const model of ['one', 'two'])
      assert.equal(await acp.turn('read fixture', model, AbortSignal.timeout(4000)), model + ' once')
    assert.deepEqual(seen, ['Read fixture', 'Read fixture'])
  } finally {
    acp.close()
  }
})
test('process adapter passes input on stdin and handles failed/missing commands and cancellation', async () => {
  const input = { cwd: process.cwd(), prompt: 'line 1\n$HOME; literal', signal: AbortSignal.timeout(4000) }
  assert.equal(
    await textTurn({ command: process.execPath, args: ['-e', 'process.stdin.pipe(process.stdout)'] }, input),
    input.prompt,
  )
  await assert.rejects(textTurn({ command: 'no-such-pod-fixture-command', args: [] }, input), /ENOENT/)
  await assert.rejects(
    textTurn(
      { command: process.execPath, args: ['-e', 'console.error("exhausted quota");process.exit(2)'] },
      input,
    ),
    /exhausted quota/,
  )
  await assert.rejects(
    textTurn(
      { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] },
      { ...input, signal: AbortSignal.timeout(40) },
    ),
    /timed out|timeout/i,
  )
})
test('agent frame limits include the last chunk even when it ends with a newline', () => {
  const decode = lineDecoder(6)
  assert.deepEqual([...decode('abc\n\n😄')], ['abc', ''])
  assert.deepEqual([...decode('')], [])
  assert.deepEqual([...decode('1234\nxyz\nabcdef')], ['😄1234', 'xyz'])
  assert.throws(() => [...decode('!\n')], /Oversized/)
  assert.throws(() => [...decode('xxxxxxx')], /Oversized/)
  assert.throws(() => [...decode('1234567\n')], /Oversized/)
  assert.deepEqual([...decode('valid\n')], ['valid'])
})

test('a text adapter exceeding its output budget detaches cancellation immediately', async () => {
  const signal = AbortSignal.timeout(4000)
  const input = { cwd: process.cwd(), prompt: 'test', signal }
  const source = "process.stdin.resume(); process.stdout.write('x'.repeat(2000000))"
  await assert.rejects(
    textTurn({ command: process.execPath, args: ['-e', source] }, input),
    /Agent output exceeded/,
  )
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('local API requires the room token and validates origins, actions and direct recipients', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-http-'))
  const room = new Room({
    task: 'Fixture',
    cwd: home,
    home,
    config: readConfig(home),
    runner: async () => '{"actions":[]}',
  })
  const board = await serve(room)
  t.after(() => {
    board.close()
    room.close()
    rmSync(home, { recursive: true, force: true })
  })
  const url = new URL(board.url),
    authorization = 'Bearer ' + url.hash.slice(1)
  const request = (path, init = {}) => fetch(new URL(path, url), init)
  assert.equal((await request('/api/state')).status, 401)
  assert.equal(
    (await request('/api/state', { headers: { authorization, origin: 'https://elsewhere.invalid' } })).status,
    403,
  )
  assert.equal(
    (await (await request('/api/state', { headers: { authorization } })).json()).run.task,
    'Fixture',
  )
  const post = (body) =>
    request('/api/control', { method: 'POST', headers: { authorization }, body: JSON.stringify(body) })
  assert.equal((await post({ op: 'post', to: ['missing'], text: 'hello', private: true })).status, 400)
  assert.equal((await post({ op: 'post', to: ['verifier'], text: 'hello', private: true })).status, 204)
  assert.equal(room.state.posts.at(-1).private, true)
  const abort = new AbortController()
  const stream = await request('/api/live', { headers: { authorization }, signal: abort.signal })
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.equal(JSON.parse((await reader.read()).value.trim()).snapshot.run.task, 'Fixture')
  await post({ op: 'post', text: 'ping' })
  assert.match((await reader.read()).value, /"text":"ping"/)
  abort.abort()
  assert.equal((await post({ op: 'stop' })).status, 204)
  assert.equal((await post({ op: 'post', text: 'too late' })).status, 400)
})
test('Harness slash command binds to the session workspace and keeps different sessions separate', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-plugin-')),
    previous = process.env.DSH_POD_HOME
  process.env.DSH_POD_HOME = home
  let command, dispose
  apply({
    connection: { fetch: { register() {} } },
    commands: {
      register(def) {
        command = def
      },
    },
    on(_, fn) {
      dispose = fn
    },
  })
  t.after(async () => {
    await dispose()
    if (previous) process.env.DSH_POD_HOME = previous
    else delete process.env.DSH_POD_HOME
    rmSync(home, { recursive: true, force: true })
  })
  const execute = (id, rawInput, cwd = home) =>
    command.handler({ rawInput, agent: { followup() {}, session: { id, header: { cwd } } } })
  assert.equal(command.name, 'pod')
  assert.equal((await execute('empty', 'demo', '')).kind, 'error')
  const result = await execute('first', 'demo')
  const board = await execute('first', 'board')
  assert.match(board.text, /^DSH Pod · War room · [a-f\d-]{36}$/)
  assert.equal(result.text.replace(' · Mission · ', ' · War room · '), board.text)
  assert.equal((await execute('second', 'board')).kind, 'error')
  const status = await execute('first', 'status')
  assert.match(status.text, /coordinator/)
  assert.notEqual(status.text.split('\n').at(-1), board.text)
  assert.equal((await execute('first', 'tell @unknown hi')).kind, 'error')
  assert.match((await execute('first', 'stop')).text, /stopped/)
})
test('Pi RPC waits for settlement, keeps the session and relays extension confirmations', async () => {
  const { PiSession } = await import('../src/adapters/pi.js')
  const script = `
  const lines=require('node:readline').createInterface({input:process.stdin})
  const send=o=>console.log(JSON.stringify(o))
  let turns=0
  lines.on('line',line=>{
    const q=JSON.parse(line),ack=data=>send({type:'response',id:q.id,success:true,data})
    if(q.type==='get_state')ack({model:{provider:'test',id:'fast'}})
    if(q.type==='prompt'){
      turns++;ack({disposition:'started'});send({type:'agent_end'})
      send({type:'extension_ui_request',id:'permission',method:'confirm',title:'Read fixture?'})
    }
    if(q.type==='extension_ui_response'){
      send({type:'message_end',message:{role:'assistant',content:[{type:'text',text:turns+':'+q.confirmed}]}})
      send({type:'agent_settled',aborted:false})
    }
  })`
  const session = new PiSession(
    { command: process.execPath, args: ['-e', script] },
    process.cwd(),
    async (req) => req.options[0].optionId,
    () => {},
  )
  try {
    assert.equal(await session.turn('first', '', AbortSignal.timeout(4000)), '1:true')
    assert.equal(await session.turn('second', '', AbortSignal.timeout(4000)), '2:true')
  } finally {
    session.close()
  }
})

test('repeated ACP updates preserve tool events but change the visible activity once and mark long excerpts', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pod-activity-'))
  const config = readConfig(home)
  const script = `
    const send = (data) => console.log(JSON.stringify({jsonrpc:'2.0', ...data}))
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {method, id} = JSON.parse(line)
      if (method === 'initialize') send({ id, result: {protocolVersion: 1} })
      if (method === 'session/new') send({ id, result: {sessionId: 'fixture'} })
      if (method !== 'session/prompt') return
      const update = (value) => send({method: 'session/update', params: {update: value}})
      const title = '查'.repeat(239) + '🐋' + 'y'.repeat(158) + '🐋' + 'z'.repeat(51)
      for (let i = 0; i < 30; i++) update({sessionUpdate: i ? 'tool_call_update' : 'tool_call', title})
      update({sessionUpdate: 'agent_message_chunk', content: {type: 'text', text: 'head🐋' + 'x'.repeat(31_999)}})
      send({id, result: {stopReason: 'end_turn'}})
    })
  `
  config.adapters.dsh = { protocol: 'acp', command: process.execPath, args: ['-e', script] }
  const room = new Room({ task: 'Run the fixture', home, cwd: home, config, solo: true })
  t.after(() => {
    room.close()
    rmSync(home, { recursive: true, force: true })
  })
  const labels = []
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('No ACP result')), 5000)
    room.on('change', ({ type, data }) => {
      if (type === 'member' && data.activity?.startsWith('查')) labels.push(data.activity)
      if ((type === 'run' && data.status === 'complete') || (type === 'member' && data.status === 'paused')) {
        clearTimeout(timeout)
        setImmediate(resolve)
      }
    })
  })
  assert.equal(room.state.run.status, 'complete', room.member('coordinator').error)
  assert.deepEqual(labels, ['查'.repeat(239)])
  const history = room.state.traces.coordinator
  assert.equal(history.filter((entry) => entry.kind === 'tool').length, 30)
  assert.ok(history.every((entry) => entry.text.isWellFormed()))
  assert.equal(history[0].text.length, 399)
  assert.equal(history[0].originalLength, 452)
  assert.equal(history.at(-1).text, 'x'.repeat(31_999))
  assert.equal(history.at(-1).originalLength, 32_005)
  assert.equal(room.state.run.result, 'head🐋' + 'x'.repeat(31_999))
})
