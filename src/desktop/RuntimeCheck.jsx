import { useEffect, useState } from 'react'
import { Action } from './common.jsx'

export function RuntimeCheck({ request, runId, memberId, t }) {
  const [open, expand] = useState(false)
  const [generation, refresh] = useState(0)
  const [{ entries, error }, display] = useState({})
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    display({})
    request('runtimes', { runId, memberId }, signal).then(
      (value) => {
        if (!signal.aborted) display({ entries: value })
      },
      (problem) => {
        if (!signal.aborted) display({ error: problem.message })
      },
    )
    return () => controller.abort()
  }, [open, generation, request, runId, memberId])
  return (
    <details className="pod-runtimes" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>{t('checkRuntimes')}</summary>
      <p>{t('runtimeInfo')}</p>
      {error && <p role="alert">{error}</p>}
      {!entries && !error && <p role="status">{t('checkingRuntimes')}</p>}
      {entries?.map(({ id, protocol, isDefault, status }) => (
        <div className="pod-runtime" key={id}>
          <strong>{id}</strong>
          <span>
            {protocol}
            {isDefault && ' · ' + t('defaultAgent')}
          </span>
          <span data-available={status === 'found'}>{t(status)}</span>
        </div>
      ))}
      {entries?.some((r) => r.status !== 'found') && <p>{t('configTip')}</p>}
      {(entries || error) && (
        <Action type="button" onClick={() => refresh((n) => n + 1)}>
          {t('recheck')}
        </Action>
      )}
    </details>
  )
}
