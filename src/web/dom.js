export const $ = (id) => document.getElementById(id)

export function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}
export function button(text, act, cls) {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = act
  return b
}

// Retain focused inputs and unchanged rows during unrelated live updates.
export function reconcile(container, nodes) {
  const keep = new Set(nodes)
  for (const child of [...container.children]) if (!keep.has(child)) child.remove()
  nodes.forEach((node, index) => {
    if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null)
  })
}

const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hour12: false })
export const time = (v) => clock.format(v)
