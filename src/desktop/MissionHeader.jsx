import { useState } from 'react'
import { Action, Duration, formatTime } from './common.jsx'

export function MissionHeader({
  run,
  archive,
  returnToLatest,
  roster,
  posts,
  act,
  openMember,
  showMembers,
  showActivity,
  t,
}) {
  const [expanded, expand] = useState(false)
  const active = run.status === 'active' && !archive
  const paused = active && run.dispatchPaused
  const working = roster.filter((m) => m.status === 'working')
  const queued = roster.filter((m) => m.status === 'queued')
  const long = run.task.length > 90 || run.task.includes('\n')
  return (
    <header className="pod-header">
      <div className="pod-meta">
        <span data-status={paused ? 'paused' : run.status}>{t(paused ? 'dispatchPaused' : run.status)}</span>
        {run.demo && <span>{t('demo')}</span>}
        {archive && <span>{t('archive')}</span>}
        <time title={new Date(run.started).toLocaleString()}>{formatTime(run.started)}</time>
        {(active || run.ended != null) && (
          <Duration start={run.started} end={run.ended} label={t('elapsed')} />
        )}
        {returnToLatest && (
          <Action className="pod-schedule" onClick={returnToLatest}>
            {t('backToLatest')}
          </Action>
        )}
        {active && (
          <Action
            className="pod-schedule"
            variant={paused ? 'primary' : 'outline'}
            aria-label={t(paused ? 'resumeDispatch' : 'pauseDispatch')}
            title={t('scheduleHint')}
            onClick={() => act({ op: paused ? 'resume' : 'pause' })}
          >
            {t(paused ? 'resumeDispatch' : 'pauseDispatch')}
          </Action>
        )}
      </div>
      <h2 className={long && !expanded ? 'pod-clamp' : undefined}>{run.task}</h2>
      <div className="pod-meta">
        {long && (
          <button
            type="button"
            className="pod-name"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            {t(expanded ? 'collapse' : 'expandTask')}
          </button>
        )}
        <button type="button" className="pod-name" onClick={() => showMembers()}>
          {roster.length} {t('membersCount')}
        </button>
        <span>
          {posts.length} {t('posts')}
        </span>
        {active && queued.length > 0 && (
          <button type="button" className="pod-name" onClick={() => showMembers('queued')}>
            {queued.length} {t('queued')}
          </button>
        )}
      </div>
      {paused && (
        <p className="pod-hold" role="status">
          {t('scheduleHint')}
        </p>
      )}
      {active && showActivity && working.length > 0 && (
        <div className="pod-activity">
          {working.slice(0, 2).map((m) => (
            <button key={m.id} type="button" data-member={m.id} onClick={() => openMember(m.id)}>
              <strong data-role={m.role}>@{m.id}</strong>
              <span>
                {t('working')} · {m.activity || m.brief}
              </span>
            </button>
          ))}
          {working.length > 2 && (
            <button type="button" onClick={() => showMembers('working')}>
              {t('working')} · {working.length} {t('membersCount')}
            </button>
          )}
        </div>
      )}
    </header>
  )
}
