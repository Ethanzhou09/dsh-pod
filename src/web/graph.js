const ns = 'http://www.w3.org/2000/svg'
const colors = {
  coordinator: '#a6efce',
  verifier: '#c3b5f2',
  worker: '#8ac9f3',
  monitor: '#f2ce8c',
  user: '#a1b4be',
}
function shape(name, attrs, parent) {
  const node = document.createElementNS(ns, name)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  parent.append(node)
  return node
}
export function drawGraph(root, members, posts, compact, open) {
  const roster = Object.values(members)
  const active = new Set(posts.flatMap((p) => [p.from, ...p.to]))
  const shown = roster.filter((m) => active.has(m.id))
  if (shown.length === 0) shown.push(...roster.slice(0, 1))
  const width = compact ? 250 : 580
  const height = Math.max(compact ? 245 : 330, shown.length * (compact ? 26 : 32))
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('class', 'diagram')
  svg.setAttribute('aria-label', 'Directed mentions weighted by post count')
  const cx = width / 2,
    cy = height / 2 - 6,
    rx = width * 0.31,
    ry = height * 0.32
  const positions = new Map(
    shown.map((m, i) => {
      const angle = (i * 2 * Math.PI) / shown.length - Math.PI / 2
      return [m.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) }]
    }),
  )
  for (const scale of [0.61, 1])
    shape(
      'ellipse',
      { cx, cy, rx: rx * scale, ry: ry * scale, fill: 'none', stroke: '#2c4350', 'stroke-dasharray': '2 6' },
      svg,
    )
  const defs = shape('defs', {}, svg),
    suffix = compact ? 'mini' : 'full'
  const marker = shape(
    'marker',
    {
      id: 'arrow-' + suffix,
      viewBox: '0 0 8 8',
      markerWidth: 5,
      markerHeight: 5,
      refX: 7,
      refY: 4,
      orient: 'auto',
    },
    defs,
  )
  shape('path', { d: 'M0 0 L8 4 L0 8Z', fill: '#76acaa' }, marker)
  const weights = new Map()
  for (const post of posts)
    for (const to of post.to) {
      if (!positions.has(post.from) || !positions.has(to)) continue
      const key = post.from + ' ' + to
      weights.set(key, (weights.get(key) || 0) + 1)
    }
  for (const [key, weight] of weights) {
    const [from, to] = key.split(' ')
    const a = positions.get(from),
      b = positions.get(to),
      dx = b.x - a.x,
      dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1,
      x = dx / len,
      y = dy / len
    const path = shape(
      'path',
      {
        d: `M${a.x + x * 14} ${a.y + y * 14} Q${(a.x + b.x) / 2 - y * 20} ${(a.y + b.y) / 2 + x * 20} ${b.x - x * 17} ${b.y - y * 17}`,
        fill: 'none',
        stroke: '#76acaa',
        'stroke-width': Math.min(1 + Math.log2(weight), 6),
        'marker-end': 'url(#arrow-' + suffix + ')',
      },
      svg,
    )
    shape('title', {}, path).textContent = `${from} → ${to} · ${weight} posts`
  }
  for (const m of shown) {
    const { x, y } = positions.get(m.id),
      color = colors[m.role]
    const group = shape('g', { role: 'button', tabindex: 0, 'aria-label': 'Open ' + m.id }, svg)
    group.onclick = () => open(m.id)
    group.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        open(m.id)
      }
    }
    shape(
      'circle',
      { cx: x, cy: y, r: compact ? 10 : 14, fill: '#112631', stroke: color, 'stroke-width': 1.4 },
      group,
    )
    shape('circle', { cx: x, cy: y, r: compact ? 3 : 4, fill: color }, group)
    const label = shape(
      'text',
      {
        x,
        y: y + (compact ? 24 : 31),
        'font-size': compact ? 11 : 14,
        'text-anchor': 'middle',
        stroke: '#10212d',
        'stroke-width': 4,
        'paint-order': 'stroke',
      },
      group,
    )
    label.textContent = m.id.length > 16 && compact ? m.id.slice(0, 15) + '…' : m.id
  }
  root.replaceChildren(svg)
}
