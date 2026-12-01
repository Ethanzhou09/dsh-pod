import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { attachMentionPicker } from '../web/mentions.js'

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

export function Composer({ label, placeholder, submit, t, members }) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const input = useRef(null)
  const id = useId()
  return (
    <form
      className="pod-compose"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!draft.trim() || sending) return
        setSending(true)
        try {
          if (await submit(draft.trim())) setDraft('')
        } finally {
          setSending(false)
        }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="pod-mention-field">
        <textarea
          ref={input}
          id={id}
          aria-autocomplete={members ? 'list' : undefined}
          aria-haspopup={members ? 'listbox' : undefined}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          maxLength={64000}
          placeholder={placeholder}
          disabled={sending}
        />
        {members && <MentionMenu input={input} members={members} t={t} onInsert={setDraft} />}
      </div>
      <Action type="submit" variant="primary" disabled={sending || !draft.trim()}>
        {t('send')}
      </Action>
    </form>
  )
}

export function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function Post({ post, members, openMember, t }) {
  const sender = members[post.from]
  return (
    <article className="pod-post">
      <div className="pod-byline">
        {sender ? (
          <button
            type="button"
            className="pod-name"
            data-role={sender.role}
            onClick={() => openMember(sender.id)}
          >
            {sender.id}
          </button>
        ) : (
          <strong>{post.from}</strong>
        )}
        {post.private && <small>{t('direct')}</small>}
        {post.to.length > 0 && <span>→ {post.to.join(', ')}</span>}
        <time dateTime={new Date(post.time).toISOString()}>
          #{post.n} · {formatTime(post.time)}
        </time>
      </div>
      <p>{post.text}</p>
    </article>
  )
}
