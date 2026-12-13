import { startRoom, status } from './service.js'
import { enableCliAttach } from './cli-attach.js'
import { podHome, readConfig } from './config.js'
import { inspectRuntimes, formatRuntimes } from './runtimes.js'
import { applyCommand } from './control.js'
import { PodConversation, registerConversation } from './conversation.js'
import { NativeBoard, registerBoardRoutes, rememberRoom, restoreRoom } from './native-board.js'

export const name = 'dsh-pod'
export const inject = ['commands', 'connection', 'llm', 'attachments']
const help =
  '/pod <mission> · /pod solo <task> · /pod demo [zh] · /pod doctor · /pod board · /pod history · /pod status · /pod tell @member <message> · /pod pause · /pod resume · /pod retry @member · /pod stop'

export function apply(ctx) {
  const sessions = new Map()
  const archives = new Map()
  const home = podHome()
  const boardFor = (id, runId) => {
    const current = sessions.get(id)
    if (current && (!runId || current.room.state.run.id === runId)) return current
    const archive = restoreRoom(home, id, runId, archives)
    return archive && new NativeBoard(archive)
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
    archives.clear()
  })
  registerBoardRoutes(ctx, boardFor, home, (id) => sessions.get(id))
  ctx.commands.register({
    name: 'pod',
    description: 'Start a mixed-agent pod or open its war room',
    input: {
      hint: '<mission> | solo <task> | doctor | board | history | status | tell @member <message> | pause | resume | retry @member | stop | demo [zh]',
    },
    handler({ agent, rawInput }) {
      const input = rawInput.trim()
      const { id, header } = agent.session
      try {
        if (!input) return { kind: 'success', text: help }
        if (input === 'doctor') {
          return inspectRuntimes(readConfig(home), { cwd: header?.cwd }).then(
            (entries) => ({
              kind: 'success',
              text:
                'Local executables for new missions. Sign-in was not checked.\n' + formatRuntimes(entries),
            }),
            (error) => ({ kind: 'error', text: error.message }),
          )
        }
        // Only a live session can receive a new instruction. Starting a new
        // mission must not replay an older (possibly damaged) journal.
        const current = sessions.get(id)
        let room = current?.room
        // A restored backup can contain intact journals without a bookmark.
        // Open the directory directly until the operator chooses a record.
        if (input === 'history' && !room) return { kind: 'success', text: 'DSH Pod · History' }
        if (
          ['board', 'history', 'status', 'stop', 'pause', 'resume'].includes(input) ||
          /^(tell|retry)(?:\s|$)/.test(input)
        ) {
          room ??= boardFor(id)?.room
          if (!room) throw new Error('Start a mission with /pod <mission> or try /pod demo.')
          if (input === 'board' || input === 'history')
            return {
              kind: 'success',
              text: 'DSH Pod · ' + (input === 'history' ? 'History' : 'War room') + ' · ' + room.state.run.id,
            }
          if (input === 'status') return { kind: 'success', text: status(room) }
          if (!room.on) throw new Error('This mission is archived')
          if (/^retry(?:\s|$)/.test(input)) {
            const match = /^retry\s+@(\S+)$/.exec(input)
            if (!match) throw new Error('Use /pod retry @member')
            applyCommand(room, { op: 'retry', id: match[1] })
          } else if (/^tell(?:\s|$)/.test(input)) {
            const match = /^tell\s+@(\S+)\s+([\s\S]+)/.exec(input)
            if (!match) throw new Error('Use /pod tell @member <message>')
            applyCommand(room, { op: 'post', to: [match[1]], text: match[2], private: true })
          } else applyCommand(room, { op: input })
          return { kind: 'success', text: status(room) }
        }
        const demo = /^demo(?:\s+(zh|en))?$/i.exec(input)
        if (room?.state.run.status === 'active') {
          if (demo)
            throw new Error(
              'A mission is active. Use /pod board or start the offline demo in another conversation.',
            )
          // An active mission command steers the coordinator, just like
          // ordinary chat. Quoting @all must not start a broadcast.
          room.post('user', ['coordinator'], input, { private: true, kind: 'conversation' })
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
          demo: !!demo,
          demoLanguage: demo?.[1]?.toLowerCase(),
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
