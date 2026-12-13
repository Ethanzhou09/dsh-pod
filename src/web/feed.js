import { $, button, el, reconcile } from '/dom.js'
import { centerPost, feedWindow, postContext } from '/interaction.js'
import { t } from '/language.js'

// Keep the reader's position, filter and loaded rows local to this feed.
export function createFeed({ getState, active, publicPosts, message }) {
  let until = null,
    feedTop = 0,
    pageSize = 80,
    feedKey,
    source
  let feedRows = new Map(),
    context,
    rowStyle
  function inspectPost(n) {
    const feed = $('feed')
    until ??= publicPosts().at(-1)?.n ?? 0
    context = postContext(n, feed.scrollTop)
    renderFeed(true)
    centerPost(feed, n)
    feedTop = feed.scrollTop
  }
  function backToMatches() {
    const { n, top } = context
    feedTop = top
    context = null
    renderFeed(true)
    $('feed')
      .querySelector('[data-post="' + n + '"] .context')
      ?.focus({ preventScroll: true })
  }
  function renderFeed(force = false) {
    const state = getState()
    if (!state || !active()) return
    const feed = $('feed'),
      query = $('search').value.trim(),
      member = $('filter').value,
      posts = publicPosts()
    const key = JSON.stringify([
      posts.length,
      query,
      member,
      pageSize,
      until,
      context,
      member && state.members[member]?.lastRead,
    ])
    if (!force && key === feedKey && posts === source) return
    source = posts
    feedKey = key
    const { visible, earlier, later, incoming, total } = feedWindow(posts, {
      query,
      member,
      limit: pageSize,
      until,
      context,
    })
    const style = JSON.stringify([query, !!member, context?.n])
    if (style !== rowStyle) {
      feedRows.clear()
      rowStyle = style
    }
    $('board-toolbar').hidden = !!context
    $('follow').setAttribute('aria-pressed', until == null)
    $('follow').textContent = incoming ? incoming + ' ' + t('incoming') : t('follow')
    $('follow').classList.toggle('incoming', !!incoming)
    $('match-info').hidden = !query && !member
    $('matches').textContent = context ? t('surrounding') + ' · #' + context.n : total + ' ' + t('matches')
    $('clear-filters').textContent = t(context ? 'backToMatches' : 'clearFilters')
    const nodes = []
    if (earlier) {
      nodes.push(
        button(
          t('earlier') + ' · ' + earlier,
          () => {
            const oldHeight = feed.scrollHeight
            until ??= posts.at(-1)?.n ?? 0
            if (context) context.before += 40
            else pageSize += 80
            renderFeed()
            feed.scrollTop += feed.scrollHeight - oldHeight
            feedTop = feed.scrollTop
          },
          'paging',
        ),
      )
    }
    const rows = new Map()
    let divider = false
    for (const p of visible) {
      if (!context && member && !divider && p.n > state.members[member].lastRead) {
        nodes.push(el('div', 'unread', t('newFor') + ' · ' + member))
        divider = true
      }
      const node =
        feedRows.get(p) ||
        message(p, query, !context && (query || member) ? inspectPost : null, context?.n === p.n)
      nodes.push(node)
      rows.set(p, node)
    }
    if (later) {
      nodes.push(
        button(
          t('later') + ' · ' + later,
          () => {
            context.after += 40
            renderFeed()
          },
          'paging',
        ),
      )
    }
    feedRows = rows
    reconcile(feed, nodes.length ? nodes : [el('p', 'empty', t('empty'))])
    feed.scrollTop = until == null ? feed.scrollHeight : feedTop
    feedTop = feed.scrollTop
  }
  function followLatest() {
    context = null
    until = null
    pageSize = 80
    renderFeed(true)
  }
  $('feed').onkeydown = (event) => {
    if (event.key === 'Escape' && context) backToMatches()
  }
  $('feed').onscroll = ({ currentTarget: feed }) => {
    if (!getState() || !active()) return
    const nearEnd = feed.scrollHeight - feed.clientHeight - feed.scrollTop <= 12
    const down = feed.scrollTop > feedTop
    feedTop = feed.scrollTop
    if (!nearEnd && until == null) {
      until = publicPosts().at(-1)?.n ?? 0
      renderFeed()
    } else if (!context && until != null && nearEnd && down) followLatest()
  }
  new ResizeObserver(() => {
    if (!active() || until != null) return
    const feed = $('feed')
    if (feed.scrollTop < feedTop && feed.scrollTop + feed.clientHeight < feed.scrollHeight - 12) return
    feed.scrollTop = feed.scrollHeight
    feedTop = feed.scrollTop
  }).observe($('feed'))
  $('search').oninput = followLatest
  $('filter').onchange = followLatest
  $('clear-filters').onclick = () => {
    if (context) return backToMatches()
    $('search').value = $('filter').value = ''
    followLatest()
    $('search').focus()
  }
  $('follow').onclick = () => {
    if (!getState()) return
    if (until != null) return followLatest()
    until = publicPosts().at(-1)?.n ?? 0
    renderFeed()
  }

  return { render: renderFeed, followLatest }
}
