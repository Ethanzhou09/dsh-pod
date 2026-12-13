import { realpathSync } from 'node:fs'
import { readConfig, podHome } from './config.js'
import { Room } from './room.js'
import { demoRunner, demoTask, demoTaskZh } from './demo.js'

export function startRoom({
  task,
  cwd,
  demo = false,
  demoLanguage = 'en',
  solo = false,
  home = podHome(),
  config = readConfig(home),
  hostModel,
  runner,
  sessionId,
}) {
  const room = new Room({
    task: demo ? (demoLanguage === 'zh' ? demoTaskZh : demoTask) : task,
    cwd: realpathSync(cwd),
    home,
    solo,
    config:
      hostModel && config.defaultAgent === 'dsh' && !config.defaultModel
        ? { ...config, defaultModel: hostModel }
        : config,
    runner: demo ? demoRunner(undefined, demoLanguage) : runner,
  })
  try {
    if (demo || sessionId)
      room.emitData('run', { ...(demo && { demo: true }), ...(sessionId && { sessionId }) })
    return room
  } catch (error) {
    room.close()
    throw error
  }
}
export function status(room) {
  const { run, members, posts } = room.state
  const pending =
    room.pendingRequests?.size ??
    Object.values(room.state.requests).filter((r) => r.status === 'pending').length
  return [
    `${run.task} · ${run.status}`,
    run.demo && 'Offline demo',
    run.dispatchPaused && 'Scheduling paused · /pod resume',
    pending && `${pending} waiting for input · /pod board`,
    ...Object.values(members).map((m) =>
      [
        '@' + m.id,
        m.agent,
        m.status,
        m.status === 'working' && m.activity && m.activity !== m.brief && m.activity,
        m.error,
        m.status === 'paused' && run.status === 'active' && '/pod retry @' + m.id,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    `${posts.length} posts`,
    run.result,
  ]
    .filter(Boolean)
    .join('\n')
}
