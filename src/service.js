import { realpathSync } from 'node:fs'
import { readConfig, podHome } from './config.js'
import { Room } from './room.js'
import { serve } from './server.js'
import { demoRunner, demoTask } from './demo.js'

export async function launch({
  task,
  cwd,
  demo = false,
  solo = false,
  home = podHome(),
  config = readConfig(home),
  hostModel,
  runner,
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
    if (demo) room.emitData('run', { demo: true })
    const board = await serve(room)
    return {
      room,
      url: board.url,
      close() {
        room.close()
        board.close()
      },
    }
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
