import { useEffect, useMemo, useRef, useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { missionReport } from '../report.js'
import { Action } from './common.jsx'

export function History({ request, run = {}, select, onLaunch, t }) {
  const [entries, update] = useState(null)
  const [problem, report] = useState('')
  const [generation, retry] = useState(0)
  const [query, search] = useState('')
  const [limit, show] = useState(40)
  useEffect(() => onLaunch?.(() => retry((n) => n + 1)), [onLaunch])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request('history', {}, signal).then(
      (items) => {
        if (!signal.aborted) {
          report('')
          update(items)
        }
      },
      (error) => {
        if (!signal.aborted) report(error.message)
      },
    )
    return () => controller.abort()
  }, [request, generation, run.status, run.dispatchPaused])
  const result = useMemo(() => {
    const term = query.trim().toLowerCase()
    return entries?.filter((entry) => entry.task.toLowerCase().includes(term) || entry.id.includes(term))
  }, [entries, query])
  return (
    <section className="pod-directory" aria-label={t('missions')}>
      <Input
        type="search"
        value={query}
        aria-label={t('findMission')}
        placeholder={t('findMission')}
        onChange={(event) => {
          search(event.target.value)
          show(40)
        }}
      />
      {problem && (
        <div role="alert" className="pod-warning">
          {problem}{' '}
          <Action
            onClick={() => {
              report('')
              retry((n) => n + 1)
            }}
          >
            {t('retry')}
          </Action>
        </div>
      )}
      {!result && !problem && <p role="status">{t('loading')}</p>}
      {!result?.length && entries && <p className="pod-muted">{t('noMissions')}</p>}
      {result?.slice(0, limit).map((entry) => (
        <button
          type="button"
          className="pod-history-row"
          key={entry.id}
          onClick={() => select(entry.id)}
          aria-current={entry.id === run.id ? 'page' : undefined}
        >
          <span className="pod-meta">
            <span data-status={entry.dispatchPaused ? 'paused' : entry.status}>
              {t(entry.dispatchPaused ? 'dispatchPaused' : entry.status)}
            </span>
            {entry.demo && <span>{t('demo')}</span>}
            <time>{new Date(entry.started).toLocaleString()}</time>
            <span title={entry.id}>{entry.id.slice(0, 8)}</span>
            {entry.id === run.id && <span>{t('currentMission')}</span>}
          </span>
          <strong>{entry.task}</strong>
        </button>
      ))}
      {result?.length > limit && <Action onClick={() => show(limit + 40)}>{t('earlier')}</Action>}
    </section>
  )
}

export function CopyAction({ state, outcome = false, command, t }) {
  const label = t(command ? 'copyCommand' : outcome ? 'copyOutcome' : 'copyReport')
  const [copied, done] = useState(false)
  const [fallback, display] = useState('')
  const manual = useRef(null)
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => done(false), 2000)
      return () => clearTimeout(timer)
    }
  }, [copied])
  useEffect(() => {
    if (fallback) manual.current?.select()
  }, [fallback])
  async function copy() {
    const text =
      command ||
      (outcome ? (state.run.demo ? t('demo') + '\n' : '') + state.run.result : missionReport(state, t))
    try {
      await navigator.clipboard.writeText(text)
      done(true)
    } catch {
      // Clipboard permission varies across Harness renderers.
      display(text)
    }
  }
  return (
    <>
      <Action aria-label={label} title={command || outcome ? label : t('reportHint')} onClick={copy}>
        <span aria-live="polite">{copied ? t('copied') : label}</span>
      </Action>
      {fallback && (
        <div className="pod-manual-copy">
          <label>
            {t('copyManual')}
            <textarea ref={manual} readOnly rows={5} value={fallback} />
          </label>
          <Action onClick={() => display('')}>{t('close')}</Action>
        </div>
      )}
    </>
  )
}
