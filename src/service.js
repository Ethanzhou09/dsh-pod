import { realpathSync } from 'node:fs'
import { readConfig, podHome } from './config.js'
import { Room } from './room.js'
import { demoRunner, demoTask } from './demo.js'

export function startRoom({
  task,
  cwd,
  demo = false,
  solo = false,
  home = podHome(),
  config = readConfig(home),
  hostModel,
  runner,
  sessionId,
}) {
  const room = new Room({
    task: demo ? demoTask : task,
    cwd: realpathSync(cwd),
    home,
    solo,
    config:
      hostModel && config.defaultAgent === 'dsh' && !config.defaultModel
        ? { ...config, defaultModel: hostModel }
        : config,
    runner: demo ? demoRunner() : runner,
  })
  try {
    if (demo || sessionId) room.emitData('run', { ...(demo && { demo: true }), ...(sessionId && { sessionId }) })
    return room
  } catch (error) {
    room.close()
    throw error
  }
}
export function status(room) {
  const { run, members, posts } = room.state
  return [
    `${run.task} · ${run.status}`,
    ...Object.values(members).map(
      (m) => `@${m.id} · ${m.agent} · ${m.status}${m.error ? ' · ' + m.error : ''}`,
    ),
    `${posts.length} posts`,
    run.result,
  ]
    .filter(Boolean)
    .join('\n')
}
