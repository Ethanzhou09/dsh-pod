import { Panel } from './Panel.jsx'
import { dictionaries } from './locale.js'
import style from './panel.css'
import mentionStyle from '../web/mentions.css'

const kind = 'dsh-pod'
const commandResult = /^DSH Pod · War room · ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/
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

export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(kind, dictionaries), 'dsh-pod labels')
  const t = ctx.locale.bind(kind)
  ctx.effect(() => {
    const sheet = document.createElement('style')
    sheet.textContent = style + '\n' + mentionStyle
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
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      {
        name: 'sidebar.right.pane.tab',
        key: kind,
        locale: kind,
        inject: (sessionId) => ({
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
  ctx.on('command/executed', (sessionId, command, result) => {
    if (command !== 'pod' || result.kind !== 'success' || typeof result.text !== 'string') return
    const match = commandResult.exec(result.text)
    if (match) ctx.sidebarRight.openTabIn(sessionId, kind, { params: { runId: match[1] } })
  })
}
