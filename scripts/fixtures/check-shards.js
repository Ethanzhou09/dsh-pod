// Deterministic agent substitute: identical data work on each shard, plus 150 ms
// of controllable service latency per independent lookup.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
const shards = ['alpha', 'bravo', 'charlie', 'delta']
const digest = (data) => createHash('sha256').update(data).digest('hex')
async function check(id) {
  await delay(150)
  const data = await readFile(id + '.txt')
  await writeFile(id + '.sha', digest(data))
}
async function verify() {
  for (const id of shards) {
    try {
      if ((await readFile(id + '.sha', 'utf8')) !== digest(await readFile(id + '.txt'))) return false
    } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
  }
  return true
}
if (process.argv[2] === 'single') {
  for (const id of shards) await check(id)
  if (!(await verify())) throw new Error('Single verification failed')
  console.log('Verified all shards')
} else {
  let prompt = ''
  for await (const part of process.stdin) prompt += part
  const { you, incoming } = JSON.parse(prompt.trim().split('\n').at(-1))
  const actions = []
  if (you === 'coordinator') {
    if (incoming.some((p) => p.from === 'verifier'))
      actions.push({ op: 'finish', text: 'Verified all shards' })
    else for (const id of shards) actions.push({ op: 'spawn', id, brief: 'Check ' + id })
  } else if (you === 'verifier') {
    if (await verify()) actions.push({ op: 'pass', text: 'All four outputs independently verified' })
  } else {
    await check(you)
    actions.push({ op: 'post', to: ['verifier'], text: 'Digest written for ' + you })
  }
  console.log(JSON.stringify({ actions }))
}
