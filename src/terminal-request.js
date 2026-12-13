import { clean, fit, wrap, writeLine } from './terminal-text.js'

const width = () => Math.max(4, (process.stdout.columns || 80) - 1)
const due = (item) => (item.expiresAt ? ' · due ' + new Date(item.expiresAt).toLocaleTimeString() : '')

export async function chooseRequest(items, ask) {
  if (items.length === 1) return items[0]
  const order = items.toSorted((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))
  for (const [i, item] of order.entries()) {
    writeLine(fit(i + 1 + ' · @' + item.member + due(item) + ' · ' + item.title, width()))
  }
  const value = (await ask('Request number (blank goes back): ')).trim()
  if (!value) return
  if (!/^\d+$/.test(value) || !order[Number(value) - 1]) throw new Error('Invalid request number')
  return order[Number(value) - 1]
}

// The alternate screen has no reliable scrollback. Large approvals need
// their own pager, separate from the question that sends a decision.
export async function inspectRequest(item, ask, load) {
  const label = clean(item.member) + due(item)
  const parts = item.detailPages || 1
  const height = Math.max(1, (process.stdout.rows || 24) - 5)
  let part = 0,
    start = 0
  async function linesOf(page) {
    const text = page
      ? (await load({ id: item.id, page })).detail
      : [item.title, item.detail].filter(Boolean).join('\n')
    return wrap(text, width())
  }
  let lines = await linesOf(0)
  if (parts === 1 && lines.length + item.options.length <= height) {
    writeLine(label + '\n' + lines.join('\n'))
  } else {
    for (;;) {
      const position = ' · part ' + (part + 1) + '/' + parts + ' · line ' + (start + 1) + '/' + lines.length
      writeLine(
        '\x1b[H\x1b[J' +
          fit(label + position, width()) +
          '\n' +
          lines.slice(start, start + height).join('\n'),
      )
      const key = (await ask('n/p scroll · [/] part · g/G ends · Enter answer · q back: ')).trim()
      if (key === 'q') return false
      if (!key) break
      let next = part
      if (key === 'g') next = 0
      else if (key === 'G') next = parts - 1
      else if (key === ']' || (key === 'n' && start + height >= lines.length)) next++
      else if (key === '[' || (key === 'p' && !start)) next--
      else if (key === 'n' || key === 'p') start = Math.max(0, start + (key === 'n' ? height : -height))
      if (next < 0 || next >= parts) continue
      if (next !== part || key === 'g' || key === 'G') {
        if (part !== next) lines = await linesOf(next)
        part = next
        start = key === 'G' || key === 'p' ? Math.max(0, lines.length - height) : 0
      }
    }
    writeLine(fit(label + ' · ' + item.title, width()))
  }
  if (item.detailTruncated && !item.detailPages)
    writeLine('Preview only. Check the full request before deciding.')
  return true
}
