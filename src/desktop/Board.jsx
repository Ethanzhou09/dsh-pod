import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { mentionedNames } from '../journal-view.js'
import { Action, Composer, Post } from './common.jsx'

export function Board({ state, posts, openMember, act, t }) {
  const [query, search] = useState('')
  const [member, filter] = useState('')
  const [follow, setFollow] = useState(true)
  const [limit, setLimit] = useState(80)
  const feed = useRef(null)
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase()
    return posts.filter(
      (post) =>
        (!member || post.from === member || post.to.includes(member)) &&
        (!term || [post.text, post.from, ...post.to].join(' ').toLowerCase().includes(term)),
    )
  }, [posts, query, member])
  const visible = matches.slice(-limit)
  const unread = member && visible.find((post) => post.n > state.members[member]?.lastRead)
  useEffect(() => {
    if (follow && feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [follow, matches])
  return (
    <>
      <div className="pod-tools">
        <Input
          type="search"
          value={query}
          aria-label={t('search')}
          placeholder={t('search')}
          onChange={(e) => search(e.target.value)}
        />
        <select value={member} aria-label={t('all')} onChange={(e) => filter(e.target.value)}>
          <option value="">{t('all')}</option>
          {Object.keys(state.members).map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
        <Action aria-pressed={follow} onClick={() => setFollow(!follow)}>
          {t('follow')}
        </Action>
      </div>
      <div ref={feed} role="region" aria-label={t('posts')} tabIndex={0} className="pod-feed">
        {matches.length > limit && (
          <Action
            onClick={() => {
              setFollow(false)
              setLimit(limit + 80)
            }}
          >
            {t('earlier')}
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
            <Post post={post} members={state.members} openMember={openMember} t={t} />
          </Fragment>
        ))}
      </div>
      {state.run.status === 'active' && (
        <Composer
          t={t}
          members={state.members}
          label={t('message')}
          placeholder={t('target')}
          submit={(text) => act({ op: 'post', text, to: mentionedNames(text).length ? [] : ['coordinator'] })}
        />
      )}
    </>
  )
}

function Request({ item, act, t }) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  async function send(choice) {
    if (busy) return
    setBusy(true)
    try {
      await act({ op: 'answer', id: item.id, choice })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="pod-request">
      <strong>
        {item.member} · {t('waitingFor')}
      </strong>
      <p>{item.title}</p>
      {item.detail && <pre>{item.detail}</pre>}
      {item.freeText && (
        <textarea
          aria-label={item.title}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          maxLength={64000}
        />
      )}
      <div className="pod-actions">
        {item.freeText && (
          <Action disabled={busy || !answer.trim()} onClick={() => send(answer)}>
            {t('reply')}
          </Action>
        )}
        {item.options.map((option) => (
          <Action key={option.id} disabled={busy} onClick={() => send(option.id)}>
            {option.name}
          </Action>
        ))}
        <Action disabled={busy} onClick={() => send(null)}>
          {t('dismiss')}
        </Action>
      </div>
    </section>
  )
}

export function Requests({ state, act, t }) {
  if (state.run.status !== 'active') return null
  return Object.values(state.requests)
    .filter((item) => item.status === 'pending')
    .map((item) => <Request key={item.id} item={item} act={act} t={t} />)
}
