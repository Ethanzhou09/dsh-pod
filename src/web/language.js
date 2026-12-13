import { dictionaries } from '/locale.js'

// Match the browser language. The host sidebar uses the same bilingual
// vocabulary through Harness, without needing this DOM adapter.
const zh = /^zh\b/i.test(navigator.language)
const shared = dictionaries[zh ? 'zh' : 'en']
const labels = {
  room: ['War room', '战情室'],
  connecting: ['Connecting…', '正在连接…'],
  connected: ['Connected', '已连接'],
  exportReport: ['Export report', '导出报告'],
  podMembers: ['Pod members', '团队成员'],
  boardViews: ['War room views', '战情室视图'],
  graphFull: ['Handoff graph', '交接关系图'],
  filterBy: ['Filter by member', '按成员筛选'],
  directory: ['Member directory', '成员名册'],
  expandGraph: ['Expand handoff graph', '展开交接图'],
  expand: ['Expand', '展开'],
  closeDetails: ['Close details', '关闭成员详情'],
  single: ['Single-member answer', '单成员任务'],
  local: ['Local workspace', '本地工作区'],
  started: ['Started', '开始于'],
  shared: ['Shared posts', '共享留言'],
  handoffs: ['Member handoffs', '成员交接'],
  agentTurns: ['Agent turns', '执行轮次'],
  latest: ['Latest post', '最新留言'],
  waitingPost: ['Waiting for the first post.', '等待第一条留言。'],
  teamIdle: ['Team is idle', '团队暂时空闲'],
  readMonitor: ['Read monitor post', '查看监控者留言'],
  turn: ['Turn', '轮次'],
  confirmRetire: ['Retire this member?', '确认退役这位成员？'],
  confirmStop: ['Stop the mission and cancel pending requests?', '确认停止任务并取消所有待处理请求？'],
  failed: ['Request failed. Try again.', '请求失败，请重试。'],
  linkRequired: ['Link required', '需要完整链接'],
  linkExpired: ['Link expired', '链接已过期'],
  linkHelp: ['Open the full link printed by dsh-pod board.', '请使用 dsh-pod board 输出的完整链接。'],
  beforeFirst: ['Before the first post', '第一条留言之前'],
  noConnection: ['Waiting for the board connection.', '正在等待战情室连接。'],
  stale: [
    'Showing the last received update. Drafts stay here while the board reconnects.',
    '当前显示上次收到的内容，重连期间会保留草稿。',
  ],
}
export const t = (key) => shared[key] ?? labels[key]?.[zh ? 1 : 0] ?? key

export function localize() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  for (const node of document.querySelectorAll('[data-label]')) node.textContent = t(node.dataset.label)
  for (const node of document.querySelectorAll('[data-aria]'))
    node.setAttribute('aria-label', t(node.dataset.aria))
  for (const node of document.querySelectorAll('[data-placeholder]'))
    node.placeholder = t(node.dataset.placeholder)
}
