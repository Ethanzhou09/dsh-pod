import { useEffect, useRef, useState } from 'react'
import { approvalReader, sizeWarning, submitShortcut } from '../web/interaction.js'
import { Action, Duration, useDraft } from './common.jsx'

function ApprovalDetail({ item, request, runId, t }) {
  const [{ page, detail, busy, error }, display] = useState({ page: 0, detail: item.detail })
  const reader = useRef(null)
  useEffect(() => {
    if (!item.detailPages) return
    reader.current = approvalReader(
      item,
      (args, signal) => request('approval', { runId, ...args }, signal),
      display,
    )
    return () => reader.current.close()
  }, [item, request, runId])
  return (
    <>
      <pre key={page} tabIndex={0} aria-busy={!!busy}>
        {detail}
      </pre>
      {item.detailPages ? (
        <div className="pod-actions">
          <span role="status">
            {busy ? t('loadingPage') : t('toolInput') + ' · ' + (page + 1) + ' / ' + item.detailPages}
          </span>
          <Action type="button" disabled={busy || page === 0} onClick={() => reader.current.read(page - 1)}>
            {t('previousPage')}
          </Action>
          <Action
            type="button"
            disabled={busy || page + 1 === item.detailPages}
            onClick={() => reader.current.read(page + 1)}
          >
            {t('nextPage')}
          </Action>
        </div>
      ) : (
        item.detailTruncated && <p>{t('partialDetail')}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}

function Request({ item, act, request, runId, t, hidden, drafts }) {
  const { text: answer, edit: setAnswer } = useDraft(drafts, 'answer:' + item.id)
  const [busy, setBusy] = useState(false)
  const warning = sizeWarning(answer, t)
  async function send(choice) {
    if (busy) return
    setBusy(true)
    // Keep a successful decision disabled until the matching live update
    // removes this form. Failed sends remain editable and retryable.
    if (await act({ op: 'answer', id: item.id, choice })) setAnswer('')
    else setBusy(false)
  }
  return (
    <form
      className="pod-request"
      hidden={hidden}
      onSubmit={(e) => {
        e.preventDefault()
        if (item.freeText && !warning && answer.trim()) void send(answer)
      }}
    >
      <strong>
        {item.member} · {t('waitingFor')}
      </strong>
      {!hidden && item.expiresAt && (
        <div className="pod-deadline">
          <Duration deadline={item.expiresAt} label={t('remaining')} title={t('deadlineHint')} />
        </div>
      )}
      <p className="pod-question">{item.title}</p>
      {item.detail && <ApprovalDetail item={item} request={request} runId={runId} t={t} />}
      {item.freeText && (
        <textarea
          aria-label={item.title}
          value={answer}
          readOnly={busy}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          onKeyDown={(e) => submitShortcut(e.nativeEvent)}
          onChange={(e) => setAnswer(e.target.value)}
          aria-invalid={!!warning || undefined}
        />
      )}
      {warning && <span role="alert">{warning}</span>}
      <div className="pod-actions">
        {item.freeText && (
          <Action type="submit" disabled={busy || !!warning || !answer.trim()}>
            {t('reply')}
          </Action>
        )}
        {item.options.map((option) => (
          <Action type="button" key={option.id} disabled={busy} onClick={() => send(option.id)}>
            {option.name}
          </Action>
        ))}
        <Action type="button" disabled={busy} onClick={() => send(null)}>
          {t('dismiss')}
        </Action>
      </div>
    </form>
  )
}

export function Requests({ state, act, request, t, drafts }) {
  const [selected, select] = useState(null)
  if (state.archive || state.run.status !== 'active') return null
  const pending = Object.values(state.requests).filter((item) => item.status === 'pending')
  if (!pending.length) return null
  const index = Math.max(
    0,
    pending.findIndex((item) => item.id === selected),
  )
  const urgent = pending.reduce(
    (due, item) => (item.expiresAt < (due?.expiresAt ?? Infinity) ? item : due),
    null,
  )
  return (
    <section className="pod-requests" aria-label={t('requests')}>
      {pending.length > 1 && (
        <div className="pod-actions">
          <span role="status">
            {t('requests')} · {index + 1} / {pending.length}
          </span>
          {urgent && urgent !== pending[index] && (
            <Action onClick={() => select(urgent.id)} title={t('deadlineHint')}>
              <Duration deadline={urgent.expiresAt} label={'@' + urgent.member + ' · ' + t('remaining')} />
            </Action>
          )}
          <Action disabled={!index} onClick={() => select(pending[index - 1].id)}>
            {t('previous')}
          </Action>
          <Action disabled={index === pending.length - 1} onClick={() => select(pending[index + 1].id)}>
            {t('next')}
          </Action>
        </div>
      )}
      {pending.map((item, i) => (
        <Request
          key={item.id}
          item={item}
          request={request}
          runId={state.run.id}
          hidden={i !== index}
          act={act}
          t={t}
          drafts={drafts}
        />
      ))}
    </section>
  )
}
