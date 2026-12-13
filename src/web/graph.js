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
// Posts are append-only within a snapshot. Forward playback adds just the
// new paths. Seeking backwards or reconnecting rebuilds from the new prefix.
export function handoffIndex() {
  const active = new Set()
  const paths = new Map()
  let through = 0,
    last
  return (members, posts, count = posts.length) => {
    if (through > count || last !== posts[through - 1]) {
      active.clear()
      paths.clear()
      through = 0
    }
    for (; through < count; through++) {
      const post = posts[through]
      if (post.private) continue
      active.add(post.from)
      for (const to of post.to) {
        active.add(to)
        if (!members[post.from] || !members[to]) continue
        const key = post.from + ' ' + to
        const weight = (paths.get(key)?.weight ?? 0) + 1
        paths.delete(key)
        paths.set(key, { from: post.from, to, weight, n: post.n })
      }
    }
    last = posts[through - 1]
    const roster = Object.values(members)
    const shown = roster.filter((m) => active.has(m.id))
    if (!shown.length && roster.length) shown.push(roster[0])
    return { shown, paths: [...paths.values()].reverse(), current: last?.n }
  }
}

function drawDiagram(root, { shown, paths, current }, compact, { open, t, suffix }) {
  const width = compact ? 250 : 580
  const height = Math.max(compact ? 245 : 330, shown.length * (compact ? 26 : 32))
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('class', 'diagram')
  svg.setAttribute('aria-label', t('directedGraph'))
  svg.setAttribute('role', 'group')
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
  const defs = shape('defs', {}, svg)
  const marker = shape(
    'marker',
    {
      id: 'arrow-' + suffix,
      viewBox: '0 0 8 8',
      markerUnits: 'userSpaceOnUse',
      markerWidth: compact ? 10 : 13,
      markerHeight: compact ? 10 : 13,
      refX: 7,
      refY: 4,
      orient: 'auto',
    },
    defs,
  )
  shape('path', { d: 'M0 0 L8 4 L0 8Z', fill: '#76acaa' }, marker)
  for (const { from, to, weight, n } of paths) {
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
        stroke: current === n ? '#a6efce' : '#76acaa',
        opacity: current === n ? 1 : 0.75,
        'stroke-width': Math.min(1 + 0.75 * Math.log2(weight), compact ? 3.5 : 5),
        'marker-end': 'url(#arrow-' + suffix + ')',
      },
      svg,
    )
    shape('title', {}, path).textContent = `${from} → ${to} · ${weight} ${t('posts')}`
  }
  for (const m of shown) {
    const { x, y } = positions.get(m.id),
      color = colors[m.role]
    const group = shape(
      'g',
      { role: 'button', tabindex: 0, 'aria-label': t('openMember') + ' @' + m.id },
      svg,
    )
    group.dataset.member = m.id
    shape('circle', { cx: x, cy: y, r: 18, fill: 'transparent' }, group)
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
        x:
          Math.abs(y - cy) < 1
            ? x +
              Math.sign(x - cx) *
                Math.max(0, Math.min(18, width * 0.19 - m.id.length * (compact ? 3.6 : 4.5)))
            : x,
        y: y < cy - 1 ? y - (compact ? 16 : 22) : y + (compact ? 26 : 34),
        'font-size': compact ? 11 : 14,
        'text-anchor': 'middle',
        stroke: '#10212d',
        'stroke-width': 4,
        'paint-order': 'stroke',
      },
      group,
    )
    label.textContent = m.id
  }
  root.replaceChildren(svg)
}

function node(tag, text) {
  const item = document.createElement(tag)
  if (text != null) item.textContent = text
  return item
}

// Long handles and large teams cannot fit legibly on the same ellipse.
// Keep the same directions, weights and member navigation in a list.
function pathList({ open, locate, t, mini }) {
  const container = node('div')
  container.className = 'pod-routes'
  const toolbar = node('div')
  const title = node('span')
  const select = node('select')
  select.setAttribute('aria-label', t('all'))
  toolbar.append(title, select)
  const list = node('ol')
  list.setAttribute('aria-label', t('routes'))
  if (!mini) container.append(toolbar)
  container.append(list)
  let paths = [],
    limit = 40,
    names
  const roles = new Map()
  function member(id) {
    const button = node('button', '@' + id)
    button.dataset.member = id
    button.dataset.role = roles.get(id)
    button.type = 'button'
    button.onclick = () => open(id)
    return button
  }
  function display() {
    const matches = paths.filter(
      (path) => !select.value || path.from === select.value || path.to === select.value,
    )
    title.textContent = t('routes') + ' · ' + matches.length
    const rows = []
    for (const { from, to, weight, n } of matches.slice(0, mini ? 3 : limit)) {
      const row = node('li')
      const route = node('div')
      route.append(member(from), node('span', '→'), member(to))
      const count = node('span', weight + ' ' + t(weight === 1 ? 'onePath' : 'pathCount'))
      const jump = node('button', '#' + n)
      jump.type = 'button'
      jump.title = t('locatePost') + ' #' + n
      jump.setAttribute('aria-label', jump.title)
      jump.onclick = () => locate(n)
      row.append(route, count, jump)
      rows.push(row)
    }
    if (!matches.length) rows.push(node('li', t('noHand')))
    if (!mini && matches.length > limit) {
      const more = node('button', t('earlier') + ' · ' + (matches.length - limit))
      more.type = 'button'
      more.onclick = () => {
        limit += 40
        display()
      }
      const row = node('li')
      row.append(more)
      rows.push(row)
    }
    select.title = select.value ? '@' + select.value : t('all')
    list.replaceChildren(...rows)
  }
  select.onchange = () => {
    limit = 40
    list.scrollTop = 0
    display()
  }
  return ({ shown, paths: next }) => {
    paths = next
    for (const m of shown) roles.set(m.id, m.role)
    const ids = shown.map((m) => m.id)
    if (!mini && names !== ids.join(' ')) {
      const previous = select.value
      names = ids.join(' ')
      select.replaceChildren(new Option(t('all'), ''), ...ids.map((id) => new Option('@' + id, id)))
      if (ids.includes(previous)) select.value = previous
    }
    display()
    return container
  }
}

export function createGraph(root, options) {
  const index = handoffIndex()
  const list = pathList(options)
  const compact = () => options.mini || root.clientWidth < 480
  let small = compact()
  let data, last, cursor, size
  function draw() {
    const { shown } = data
    if (shown.length > (small ? 6 : 8) || shown.some((m) => m.id.length > (small ? 12 : 20))) {
      const table = list(data)
      if (root.firstChild !== table) root.replaceChildren(table)
    } else drawDiagram(root, data, small, options)
  }
  const resize = new ResizeObserver(() => {
    if (small === compact()) return
    small = compact()
    if (data) draw()
  })
  resize.observe(root)
  return {
    update(members, posts, count = posts.length) {
      const total = Object.keys(members).length
      if (data && last === posts[count - 1] && cursor === count && size === total) return
      size = total
      last = posts[count - 1]
      cursor = count
      data = index(members, posts, count)
      draw()
    },
    close: () => resize.disconnect(),
  }
}
