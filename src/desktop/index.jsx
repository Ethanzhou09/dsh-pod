import { Panel } from './Panel.jsx'
import { Action } from './common.jsx'
import { dictionaries } from './locale.js'
import style from './panel.css'
import graphStyle from '../web/graph.css'
import mentionStyle from '../web/mentions.css'

const kind = 'dsh-pod'
const commandResult = /^DSH Pod · (Mission|War room|History) · ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/
function commandTarget(text) {
  if (text === 'DSH Pod · History') return { kind: 'History' }
  const match = commandResult.exec(text)
  if (match) return { kind: match[1], runId: match[2] }
}
export const inject = ['commandUi', 'locale', 'sidebarRight', 'sidebarRightTabs', 'slots']

function PodIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M3 11c4 .3 6-1 9-4 3 3 5 4.3 9 4-1 5-4 7-9 7s-8-2-9-7Z" />
      <path d="M8 12c1 1 2.3 1.5 4 1.5s3-.5 4-1.5" />
    </svg>
  )
}

function PodCommand({ node, openBoard, t }) {
  const result = node.outcome
  const match = result?.kind === 'success' && commandTarget(result.text ?? '')
  if (match) {
    const mission = node.args?.trim()
    const history = match.kind === 'History'
    const isBoardCommand = mission === 'board' || history
    const entry = (
      <Action
        className="pod-chat-entry"
        onClick={() => openBoard(match.runId, history ? 'missions' : 'board')}
      >
        <PodIcon />
        <span>{t(history ? 'missions' : 'openBoard')}</span>
        {mission && !isBoardCommand && (
          <span className="pod-chat-task" title={mission}>
            {mission}
          </span>
        )}
      </Action>
    )
    // Earlier plugin versions returned a War room marker even on launch.
    // Keep those historical links accessible under their original commands.
    if (match.kind !== 'Mission')
      return (
        <details>
          <summary>/pod {mission}</summary>
          {entry}
        </details>
      )
    return entry
  }
  if (!result?.text) return <code>/pod</code>
  return (
    <details open={result.kind === 'error' || node.args?.trim() === 'doctor'}>
      <summary>/pod {node.args}</summary>
      <p style={{ whiteSpace: 'pre-wrap' }}>{result.text}</p>
    </details>
  )
}

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(kind, dictionaries), 'dsh-pod labels')
  const t = ctx.locale.bind(kind)
  ctx.effect(() => {
    const sheet = document.createElement('style')
    sheet.textContent = style + '\n' + mentionStyle + '\n' + graphStyle
    document.head.append(sheet)
    return () => sheet.remove()
  }, 'dsh-pod panel styles')
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: kind,
        kind,
        priority: 'extension',
        title: () => t('title'),
        guide: [
          { id: kind, order: 55, title: () => t('title'), description: () => t('guide'), icon: PodIcon },
        ],
      }),
    'dsh-pod sidebar tab',
  )
  const launches = new Set()
  const openBoard = (sessionId, runId, view = 'board') =>
    ctx.sidebarRight.openTabIn(sessionId, kind, { params: { runId, view } })
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      {
        name: 'sidebar.right.pane.tab',
        key: kind,
        locale: kind,
        inject: (sessionId) => ({
          openBoard: (runId, view) => openBoard(sessionId, runId, view),
          onLaunch(listener) {
            const notify = (id, runId) => {
              if (id === sessionId) listener(runId)
            }
            launches.add(notify)
            return () => launches.delete(notify)
          },
          request: async (method, payload, signal) => {
            const response = await fetch(new URL('api/dsh-pod/' + method, document.baseURI), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...payload, sessionId }),
              signal,
            })
            if (!response.ok) {
              const detail = await response.json().catch(() => ({}))
              throw Object.assign(new Error(detail.error || 'Harness returned ' + response.status), {
                status: response.status,
              })
            }
            return response.json()
          },
        }),
      },
      Panel,
    ),
  )
  ctx.slots.inject('conversation.chat.commandview', () =>
    ctx.slots.register(
      {
        name: 'conversation.chat.commandview',
        key: 'pod',
        locale: kind,
        inject: (sessionId) => ({ openBoard: (runId, view) => openBoard(sessionId, runId, view) }),
      },
      PodCommand,
    ),
  )
  ctx.on('command/executed', (sessionId, command, result) => {
    if (command !== 'pod' || result.kind !== 'success' || typeof result.text !== 'string') return
    const match = commandTarget(result.text)
    if (match?.kind === 'Mission') {
      for (const notify of launches) notify(sessionId, match.runId)
    }
    if (match?.kind === 'War room') openBoard(sessionId, match.runId)
    if (match?.kind === 'History') openBoard(sessionId, match.runId, 'missions')
  })
}
