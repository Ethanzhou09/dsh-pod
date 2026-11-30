import { launch, status } from './service.js'

export const name = 'dsh-pod'
export const inject = ['commands']
const help =
  '/pod <mission> · /pod solo <task> · /pod demo · /pod board · /pod status · /pod tell @member <message> · /pod stop'

export function apply(ctx) {
  const sessions = new Map()
  ctx.on('dispose', async () => {
    await Promise.allSettled([...sessions.values()].map(async (pending) => (await pending).close()))
  })
  ctx.commands.register({
    name: 'pod',
    description: 'Start a mixed-agent pod or open its live war room',
    input: { hint: '<mission> | solo <task> | board | status | tell @member <message> | stop | demo' },
    async handler({ agent, rawInput }) {
      const input = rawInput.trim()
      const { id, header } = agent.session
      try {
        if (!input) return { kind: 'success', text: help }
        const existing = sessions.get(id)
        const current = existing && (await existing)
        if (input === 'board' || input === 'status' || input === 'stop' || /^tell(?:\s|$)/.test(input)) {
          if (!current) throw new Error('Start a mission with /pod <mission> or try /pod demo.')
          if (input === 'board') return { kind: 'success', text: 'War room: ' + current.url }
          if (input === 'stop') current.room.end('stopped', 'Stopped by operator')
          else if (/^tell(?:\s|$)/.test(input)) {
            const match = /^tell\s+@(\S+)\s+([\s\S]+)/.exec(input)
            if (!match) throw new Error('Use /pod tell @member <message>')
            current.room.post('user', [match[1]], match[2], { private: true })
          }
          return { kind: 'success', text: status(current.room) + '\n' + current.url }
        }
        if (current?.room.state.run.status === 'active') {
          current.room.post('user', ['coordinator'], input)
          return { kind: 'success', text: 'Sent to the coordinator.\n' + current.url }
        }
        if (!header?.cwd) throw new Error('Open a workspace session before starting a pod.')
        if (current) current.close()
        // Recheck after awaiting an old room: concurrent launches must share one room.
        if (existing !== sessions.get(id)) throw new Error('A new pod is starting. Open /pod board.')
        const hostModel =
          agent.options?.provider && agent.options.model
            ? JSON.stringify([agent.options.provider, agent.options.model])
            : undefined
        const solo = /^solo(?:\s|$)/.test(input)
        const pending = launch({
          task: solo ? input.slice(4).trim() : input,
          solo,
          hostModel,
          cwd: header.cwd,
          demo: input === 'demo',
        })
        sessions.set(id, pending)
        try {
          const running = await pending
          return {
            kind: 'success',
            text: `${running.room.state.run.task}\n/pod status · /pod tell @coordinator <message>\nWar room: ${running.url}`,
          }
        } catch (error) {
          if (sessions.get(id) === pending) sessions.delete(id)
          throw error
        }
      } catch (error) {
        return { kind: 'error', text: error.message }
      }
    },
  })
}
