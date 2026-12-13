import { formatDuration } from '/journal-view.js'
import { approvalReader, sizeWarning, submitShortcut } from '/interaction.js'
import { $, button, el, reconcile } from '/dom.js'
import { t } from '/language.js'

export function refreshDeadlines() {
  for (const clock of $('approvals').querySelectorAll('[data-expires]')) {
    const remaining = Math.ceil((Number(clock.dataset.expires) - Date.now()) / 1000) * 1000
    clock.textContent = t('remaining') + ' ' + formatDuration(remaining)
  }
}
function toolInput(item, request) {
  const root = el('div')
  const preview = el('pre', '', item.detail)
  preview.tabIndex = 0
  root.append(preview)
  if (!item.detailPages) {
    if (item.detailTruncated) root.append(el('p', 'deadline', t('partialDetail')))
    return root
  }
  let index = 0
  const status = el('span', 'deadline')
  status.setAttribute('role', 'status')
  const failure = el('div', 'form-hint warn')
  failure.setAttribute('role', 'alert')
  const back = button(t('previousPage'), () => reader.read(index - 1))
  const next = button(t('nextPage'), () => reader.read(index + 1))
  const update = ({ page, detail, busy, error }) => {
    if (index !== page) {
      index = page
      preview.textContent = detail
      preview.scrollTop = 0
    }
    preview.setAttribute('aria-busy', String(Boolean(busy)))
    status.textContent = busy
      ? t('loadingPage')
      : t('toolInput') + ' · ' + (page + 1) + ' / ' + item.detailPages
    back.disabled = busy || page === 0
    next.disabled = busy || page + 1 === item.detailPages
    failure.textContent = error || ''
  }
  const reader = approvalReader(item, (args, signal) => request('approval', args, signal), update)
  root.dispose = reader.close
  root.append(status, back, next, failure)
  update({ page: 0, detail: item.detail })
  return root
}

function requestForm(item, control, request) {
  const box = el('form', 'request')
  box.dataset.request = item.id
  box.append(el('strong', '', item.member + ' · ' + t('waitingFor')))
  if (item.expiresAt) {
    const deadline = el('div', 'deadline')
    deadline.dataset.expires = item.expiresAt
    deadline.title = t('deadlineHint')
    box.append(deadline)
  }
  box.append(el('p', '', item.title))
  if (item.detail) {
    const details = toolInput(item, request)
    box.append(details)
    box.dispose = details.dispose
  }
  let input,
    reply,
    busy = false
  const failure = el('div', 'form-hint')
  const warning = el('div', 'form-hint warn')
  warning.setAttribute('role', 'status')
  failure.setAttribute('role', 'alert')
  const update = () => {
    if (input) {
      input.readOnly = busy
      warning.textContent = sizeWarning(input.value, t)
      input.setAttribute('aria-invalid', String(Boolean(warning.textContent)))
    }
    for (const b of box.querySelectorAll(':scope > button'))
      b.disabled = busy || (b === reply && (!input.value.trim() || Boolean(warning.textContent)))
  }
  async function answer(choice) {
    if (busy) return
    busy = true
    update()
    try {
      await control({ op: 'answer', id: item.id, choice })
    } catch (error) {
      failure.textContent = error.message
      busy = false
      update()
    }
  }
  if (item.freeText) {
    input = el('textarea')
    input.setAttribute('aria-label', item.title)
    input.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter')
    input.oninput = update
    input.onkeydown = submitShortcut
    reply = el('button', '', t('reply'))
    box.append(input, warning, reply)
  }
  box.onsubmit = (event) => {
    event.preventDefault()
    if (input?.value.trim() && !warning.textContent) void answer(input.value)
  }
  for (const option of item.options) box.append(button(option.name, () => answer(option.id)))
  box.append(
    button(t('dismiss'), () => answer(null)),
    failure,
  )
  update()
  return box
}
export function renderApprovals(state, control, request) {
  const root = $('approvals')
  const existing = new Map([...root.children].map((node) => [node.dataset.request, node]))
  const requests =
    state.run.status === 'active' && !state.archive
      ? Object.values(state.requests).filter((r) => r.status === 'pending')
      : []
  const pending = new Set(requests.map((item) => item.id))
  for (const [id, node] of existing) if (!pending.has(id)) node.dispose?.()
  reconcile(
    root,
    requests.map((item) => existing.get(item.id) || requestForm(item, control, request)),
  )
  refreshDeadlines()
}
