import { startRoom, status } from './service.js'
import { enableCliAttach } from './cli-attach.js'
import { podHome } from './config.js'
import { PodConversation, registerConversation } from './conversation.js'
import { NativeBoard, registerBoardRoutes, rememberRoom, restoreRoom } from './native-board.js'

export const name = 'dsh-pod'
export const inject = ['commands', 'connection', 'llm', 'attachments']
const help =
  '/pod <mission> · /pod solo <task> · /pod demo · /pod board · /pod status · /pod tell @member <message> · /pod stop'

export function apply(ctx) {
  const sessions = new Map()
  const home = podHome()
  const boardFor = (id, runId) => {
    if (!sessions.has(id)) {
      const room = restoreRoom(home, id)
      if (room) sessions.set(id, new NativeBoard(room))
    }
    const current = sessions.get(id)
    if (runId && current?.room.state.run.id !== runId) {
      const archive = restoreRoom(home, id, runId)
      return archive && new NativeBoard(archive)
    }
    return current
  }
  registerConversation(ctx, (id) => sessions.get(id)?.chat)
  ctx.on('agent/disposed', ({ agent }) => {
    const board = sessions.get(agent.session.id)
    if (board?.chat?.agent !== agent) return
    sessions.delete(agent.session.id)
    board.close()
  })
  ctx.on('dispose', () => {
    for (const board of sessions.values()) board.close()
    sessions.clear()
  })
  registerBoardRoutes(ctx, boardFor)
  ctx.commands.register({
    name: 'pod',
    description: 'Start a mixed-agent pod or open its war room',
    input: { hint: '<mission> | solo <task> | board | status | tell @member <message> | stop | demo' },
    handler({ agent, rawInput }) {
      const input = rawInput.trim()
      const { id, header } = agent.session
      try {
        if (!input) return { kind: 'success', text: help }
        const current = boardFor(id)
        let room = current?.room
        if (input === 'board' || input === 'status' || input === 'stop' || /^tell(?:\s|$)/.test(input)) {
          if (!room) throw new Error('Start a mission with /pod <mission> or try /pod demo.')
          if (input === 'board') return openBoard(room)
          if (input === 'stop') {
            if (!room.end) throw new Error('This mission is archived')
            room.end('stopped', 'Stopped by operator')
          } else if (/^tell(?:\s|$)/.test(input)) {
            const match = /^tell\s+@(\S+)\s+([\s\S]+)/.exec(input)
            if (!match) throw new Error('Use /pod tell @member <message>')
            if (!room.post) throw new Error('This mission is archived')
            room.post('user', [match[1]], match[2], { private: true })
          }
          return { kind: 'success', text: status(room) }
        }
        if (room?.state.run.status === 'active') {
          room.post('user', ['coordinator'], input)
          return { kind: 'success', text: 'Sent to the coordinator.' }
        }
        if (!header?.cwd) throw new Error('Open a workspace session before starting a pod.')
        const selection = agent.model?.current() ?? agent.options
        const hostModel =
          selection?.provider && selection.model
            ? JSON.stringify([selection.provider, selection.model])
            : undefined
        const solo = /^solo(?:\s|$)/.test(input)
        room = startRoom({
          task: solo ? input.slice(4).trim() : input,
          solo,
          hostModel,
          home,
          cwd: header.cwd,
          demo: input === 'demo',
          sessionId: id,
        })
        let board
        try {
          board = new NativeBoard(room, enableCliAttach(room))
          board.chat = new PodConversation(room, agent, ctx.attachments)
          current?.chat?.flush()
          sessions.set(id, board)
          board.chat.start()
          rememberRoom(home, id, room)
        } catch (error) {
          if (current) sessions.set(id, current)
          else sessions.delete(id)
          if (board) board.close()
          else room.close()
          throw error
        }
        current?.close()
        return { kind: 'success', text: 'DSH Pod · Mission · ' + room.state.run.id }
      } catch (error) {
        return { kind: 'error', text: error.message }
      }
    },
  })
}

function openBoard(room) {
  return { kind: 'success', text: 'DSH Pod · War room · ' + room.state.run.id }
}
