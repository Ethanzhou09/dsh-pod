import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { formatDuration, publicRoute } from '../journal-view.js'
import {
  deliveryFeedback,
  draftPost,
  matchParts,
  messageLimit,
  revealComposer,
  submitShortcut,
} from '../web/interaction.js'
import { attachMentionPicker } from '../web/mentions.js'

export function Duration({ start, end, deadline, label, title = label }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (end != null) return
    const tick = () => {
      if (!document.hidden) setNow(Date.now())
    }
    const timer = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [end])
  const ms = deadline != null ? Math.ceil((deadline - now) / 1000) * 1000 : (end ?? now) - start
  return (
    <span title={title}>
      {label} {formatDuration(ms)}
    </span>
  )
}

export function Action({ children, ...props }) {
  return (
    <Button variant="outline" size="sm" {...props}>
      {children}
    </Button>
  )
}

export function Confirm({ label, perform, t }) {
  const [armed, arm] = useState(false)
  if (!armed) return <Action onClick={() => arm(true)}>{label}</Action>
  return (
    <span className="pod-actions">
      <Action
        onClick={() => {
          arm(false)
          perform()
        }}
      >
        {t('confirm')} · {label}
      </Action>
      <Action onClick={() => arm(false)}>{t('cancel')}</Action>
    </span>
  )
}

function MentionMenu({ input, members, t, onInsert }) {
  const id = useId()
  const popup = useRef(null)
  const picker = useRef(null)
  const roster = useRef(members)
  useLayoutEffect(() => {
    roster.current = members
    picker.current?.refresh()
  }, [members])
  useLayoutEffect(() => {
    const controller = attachMentionPicker(input.current, popup.current, () => roster.current, t, onInsert)
    picker.current = controller
    return () => {
      controller.dispose()
      picker.current = null
    }
  }, [input, t, onInsert])
  return (
    <div ref={popup} className="pod-mention-menu" hidden>
      <div id={id} role="listbox" aria-label={t('mentionRecipients')} />
      <div role="status">{t('noMentions')}</div>
    </div>
  )
}

export function useDraft(drafts, scope) {
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(scope))
  const edit = useCallback((value) => drafts.edit(scope, value), [drafts, scope])
  return { ...draft, edit }
}

export function Composer({ label, placeholder, submit, t, members, drafts, recipient, readOnly, paused }) {
  const scope = recipient ? 'dm:' + recipient : 'board'
  const { text, sending, edit } = useDraft(drafts, scope)
  const input = useRef(null)
  const id = useId()
  // A mission may finish, or a member retire, while the user is typing.
  // Keep the draft available for copying, scoped to that exact conversation.
  if (readOnly) {
    if (!text.trim()) return null
    return (
      <div className="pod-compose">
        <label htmlFor={id} role="status">
          {label}
          {recipient && ' · @' + recipient} · {t(sending ? 'sending' : 'unsent')}
        </label>
        <textarea id={id} readOnly value={text} rows={2} onFocus={(e) => e.target.select()} />
      </div>
    )
  }
  const route = !recipient && text.length <= messageLimit && text.trim() ? publicRoute(members, text) : null
  const { valid, warning, hint, groupPreview } = deliveryFeedback(
    { text, members, route, recipient, paused },
    t,
  )
  const canSend = !sending && valid
  return (
    <form
      className="pod-compose"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) void drafts.send(scope, (value, id) => submit(draftPost(value, id, route, recipient)))
      }}
    >
      <div className="pod-address">
        <label htmlFor={id}>
          {label}
          {recipient && ' · @' + recipient}
          {!groupPreview &&
            route?.recipients.length > 0 &&
            ' · ' + t('notify') + ' @' + route.recipients.join(', @')}
        </label>
        {groupPreview && (
          <details onToggle={revealComposer}>
            <summary id={id + '-targets'}>{groupPreview.summary}</summary>
            <div tabIndex={0}>{groupPreview.names}</div>
          </details>
        )}
      </div>
      <div className="pod-mention-field">
        <textarea
          ref={input}
          id={id}
          aria-autocomplete={!recipient ? 'list' : undefined}
          aria-haspopup={!recipient ? 'listbox' : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          aria-describedby={(groupPreview ? id + '-targets ' : '') + id + '-hint'}
          value={text}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => submitShortcut(e.nativeEvent)}
          rows={2}
          aria-invalid={text.length > messageLimit || undefined}
          placeholder={placeholder}
        />
        {!recipient && <MentionMenu input={input} members={members} t={t} onInsert={edit} />}
      </div>
      <div className="pod-send-row">
        <span id={id + '-hint'} role="status" data-warning={warning}>
          {hint}
        </span>
        <Action type="submit" variant="primary" disabled={!canSend}>
          {t(sending ? 'sending' : 'send')}
        </Action>
      </div>
    </form>
  )
}

const time = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hour12: false })
export const formatTime = (value) => time.format(value)

function Recipients({ post, current, openMember, t }) {
  const [open, expand] = useState(false)
  const many = post.to.length > 3
  const names =
    (!many || open) &&
    post.to.map((id, i) => (
      <Fragment key={id}>
        {i > 0 && ', '}
        {id === 'user' || id === current ? (
          id
        ) : (
          <button
            type="button"
            data-member={id}
            aria-label={t('openMember') + ' @' + id}
            onClick={() => openMember(id, post.n)}
          >
            {id}
          </button>
        )}
      </Fragment>
    ))
  if (!many) return <span className="pod-recipients">→ {names}</span>
  return (
    <details className="pod-recipients" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        → {post.to.length} {t('recipients')}
      </summary>
      <div>{names}</div>
    </details>
  )
}

// Posts are immutable. A tool update on a member does not change their earlier messages.
export const Post = memo(function Post({ post, role, openMember, current, t, query, inspect, selected }) {
  return (
    <article className="pod-post" data-post={post.n} aria-current={selected || undefined}>
      <div className="pod-byline">
        {role && current !== post.from ? (
          <button
            type="button"
            className="pod-name"
            data-member={post.from}
            data-role={role}
            onClick={() => openMember(post.from, post.n)}
          >
            {post.from}
          </button>
        ) : (
          <strong data-role={role}>{post.from}</strong>
        )}
        {post.private && <small>{t('direct')}</small>}
        {['brief', 'verified', 'result', 'question'].includes(post.kind) && (
          <span className="pod-kind" data-kind={post.kind}>
            {t(post.kind)}
          </span>
        )}
        {post.to.length > 0 && <Recipients post={post} current={current} openMember={openMember} t={t} />}
        <time dateTime={new Date(post.time).toISOString()}>
          #{post.n} · {formatTime(post.time)}
        </time>
        {inspect && (
          <button
            className="pod-context"
            type="button"
            aria-label={t('context') + ' #' + post.n}
            onClick={() => inspect(post.n)}
          >
            {t('context')}
          </button>
        )}
      </div>
      <p>
        {query
          ? matchParts(post.text, query).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
          : post.text}
      </p>
    </article>
  )
})
