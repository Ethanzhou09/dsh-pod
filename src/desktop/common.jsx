import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'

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

export function Composer({ label, placeholder, submit, t }) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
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
      <label>
        <span>{label}</span>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          maxLength={64000}
          placeholder={placeholder}
          disabled={sending}
        />
      </label>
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
