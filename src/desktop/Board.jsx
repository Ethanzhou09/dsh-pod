import { Fragment, useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { centerPost, feedWindow, postContext } from '../web/interaction.js'
import { Action, Composer, Post } from './common.jsx'

export function Board({ state, posts, openMember, act, t, drafts, reading, setReading, boardTop }) {
  const { query, member, until, limit, context } = reading
  const following = until == null && !context
  const jump = useRef(null)
  const feed = useRef(null)
  const priorHeight = useRef(null)
  const { visible, incoming, earlier, later, total } = useMemo(
    () => feedWindow(posts, reading),
    [posts, reading],
  )
  const unread = !context && member && visible.find((post) => post.n > state.members[member]?.lastRead)
  const latest = posts.at(-1)?.n ?? 0
  const reset = (filter) => setReading({ query, member, until: null, limit: 80, ...filter })
  const inspect = useCallback(
    (n) => {
      jump.current = { post: n }
      const top = feed.current.scrollTop
      setReading((previous) => ({
        ...previous,
        until: previous.until ?? latest,
        context: postContext(n, top),
      }))
    },
    [latest, setReading],
  )
  function backToMatches() {
    boardTop.current = context.top
    jump.current = { back: context.n }
    setReading({ ...reading, context: null })
  }
  useLayoutEffect(() => {
    const node = feed.current
    if (priorHeight.current !== null) {
      boardTop.current += node.scrollHeight - priorHeight.current
      priorHeight.current = null
    }
    node.scrollTop = following ? node.scrollHeight : boardTop.current
    if (jump.current?.post) centerPost(node, jump.current.post)
    if (jump.current?.back)
      node
        .querySelector('[data-post="' + jump.current.back + '"] .pod-context')
        ?.focus({ preventScroll: true })
    jump.current = null
    boardTop.current = node.scrollTop
  }, [following, posts, reading, unread, boardTop])
  useLayoutEffect(() => {
    if (!following) return
    const node = feed.current
    let width = node.clientWidth,
      height = node.clientHeight
    const resize = new ResizeObserver(() => {
      if (node.clientWidth === width && node.clientHeight === height) return
      width = node.clientWidth
      height = node.clientHeight
      // Do not undo a scroll gesture whose event has not run yet.
      if (node.scrollTop < boardTop.current && node.scrollTop + height < node.scrollHeight - 12) return
      node.scrollTop = node.scrollHeight
      boardTop.current = node.scrollTop
    })
    resize.observe(node)
    return () => resize.disconnect()
  }, [following, boardTop])
  function scroll({ currentTarget: node }) {
    const nearEnd = node.scrollHeight - node.clientHeight - node.scrollTop <= 12
    if (following && !nearEnd) setReading({ ...reading, until: latest })
    else if (!context && !following && nearEnd && node.scrollTop > boardTop.current) reset()
    boardTop.current = node.scrollTop
  }
  return (
    <>
      {context ? (
        <div className="pod-filter-meta">
          <Action onClick={backToMatches}>{t('backToMatches')}</Action>
          <span role="status">
            {t('surrounding')} · #{context.n}
          </span>
        </div>
      ) : (
        <div className="pod-tools">
          <Input
            type="search"
            value={query}
            aria-label={t('search')}
            placeholder={t('search')}
            onChange={(e) => reset({ query: e.target.value })}
          />
          <select value={member} aria-label={t('all')} onChange={(e) => reset({ member: e.target.value })}>
            <option value="">{t('all')}</option>
            {Object.keys(state.members).map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
          <Action
            aria-pressed={following}
            className={incoming ? 'pod-incoming' : undefined}
            onClick={() => (following ? setReading({ ...reading, until: latest }) : reset())}
          >
            {incoming ? incoming + ' ' + t('incoming') : t('follow')}
          </Action>
        </div>
      )}
      {!context && (query || member) && (
        <div className="pod-filter-meta">
          <span role="status">
            {total} {t('matches')}
          </span>
          <Action variant="ghost" onClick={() => reset({ query: '', member: '' })}>
            {t('clearFilters')}
          </Action>
        </div>
      )}
      <div
        ref={feed}
        onScroll={scroll}
        onKeyDown={(event) => {
          if (context && event.key === 'Escape') {
            event.stopPropagation()
            backToMatches()
          }
        }}
        role="region"
        aria-label={t('posts')}
        tabIndex={0}
        className="pod-feed"
      >
        {earlier > 0 && (
          <Action
            onClick={() => {
              priorHeight.current = feed.current.scrollHeight
              setReading(
                context
                  ? { ...reading, context: { ...context, before: context.before + 40 } }
                  : { ...reading, until: until ?? latest, limit: limit + 80 },
              )
            }}
          >
            {t('earlier')} · {earlier}
          </Action>
        )}
        {!visible.length && <p className="pod-muted">{t('empty')}</p>}
        {visible.map((post) => (
          <Fragment key={post.n}>
            {unread === post && (
              <div className="pod-unread">
                {t('newFor')} · {member}
              </div>
            )}
            <Post
              post={post}
              role={state.members[post.from]?.role}
              openMember={openMember}
              t={t}
              query={query}
              selected={context?.n === post.n}
              inspect={!context && (query || member) ? inspect : null}
            />
          </Fragment>
        ))}
        {later > 0 && (
          <Action
            onClick={() => setReading({ ...reading, context: { ...context, after: context.after + 40 } })}
          >
            {t('later')} · {later}
          </Action>
        )}
      </div>
      <Composer
        readOnly={state.archive || state.run.status !== 'active'}
        paused={state.run.dispatchPaused}
        drafts={drafts}
        t={t}
        members={state.members}
        label={t('message')}
        placeholder={t('target')}
        submit={act}
      />
    </>
  )
}
