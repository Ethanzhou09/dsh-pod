import { useEffect, useMemo, useState } from 'react'
import { Board, Requests } from './Board.jsx'
import { Graph } from './Graph.jsx'
import { MemberDetail, Members } from './Members.jsx'
import { Action, Confirm, formatTime } from './common.jsx'
import { applyBatch } from './live.js'

function Mission({ state, act, t }) {
  const [view, setView] = useState('board')
  const [member, openMember] = useState(null)
  const posts = useMemo(() => state.posts.filter((p) => !p.private), [state.posts])
  const roster = Object.values(state.members)
  const blocked = roster.filter((m) => m.status === 'paused')
  const { run } = state
  return (
    <>
      <header className="pod-header">
        <div className="pod-meta">
          <span data-status={run.status}>{t(run.status)}</span>
          {run.demo && <span>{t('demo')}</span>}
          {state.archive && <span>{t('archive')}</span>}
          <time>{formatTime(run.started)}</time>
        </div>
        <h2>{run.task}</h2>
        <div className="pod-meta">
          <span>
            {roster.length} {t('membersCount')}
          </span>
          <span>
            {posts.length} {t('posts')}
          </span>
        </div>
      </header>
      {blocked.length > 0 && (
        <div className="pod-warning">
          {t('blocked')} ·{' '}
          {blocked.map((m) => (
            <Action key={m.id} onClick={() => openMember(m.id)}>
              {m.id}
            </Action>
          ))}
        </div>
      )}
      <Requests state={state} act={act} t={t} />
      {run.result && (
        <details className="pod-result">
          <summary>{t('outcome')}</summary>
          <p>{run.result}</p>
        </details>
      )}
      <nav aria-label={t('title')} className="pod-nav">
        {['board', 'members', 'graph'].map((key) => (
          <Action
            key={key}
            variant="ghost"
            aria-current={!member && view === key ? 'page' : undefined}
            onClick={() => {
              openMember(null)
              setView(key)
            }}
          >
            {t(key)}
          </Action>
        ))}
      </nav>
      {member && state.members[member] ? (
        <MemberDetail
          key={member}
          member={state.members[member]}
          state={state}
          act={act}
          t={t}
          openMember={openMember}
          back={() => openMember(null)}
        />
      ) : view === 'members' ? (
        <Members members={state.members} openMember={openMember} t={t} />
      ) : view === 'graph' ? (
        <Graph members={state.members} posts={posts} openMember={openMember} t={t} />
      ) : (
        <Board state={state} posts={posts} openMember={openMember} act={act} t={t} />
      )}
      {run.status === 'active' && (
        <footer>
          <Confirm t={t} label={t('stop')} perform={() => act({ op: 'stop' })} />
        </footer>
      )}
    </>
  )
}

function LiveMission({ request, sessionId, runId, t }) {
  const [state, publish] = useState(null)
  const [problem, report] = useState('')
  const [generation, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let current, timer
    let retries = 0
    async function watch() {
      do {
        let batch
        try {
          batch = await request('watch', { runId, cursor: current?.seq }, signal)
        } catch (error) {
          if (signal.aborted) return
          if (!(error instanceof TypeError) && !(error.status >= 500)) throw error
          report(t('reconnecting'))
          timer = setTimeout(
            () => {
              void watch().catch(onError)
            },
            Math.min(8000, 500 * 2 ** Math.min(retries++, 4)),
          )
          return
        }
        if (retries) {
          retries = 0
          report('')
        }
        if (signal.aborted) return
        current = applyBatch(current, batch)
        publish(current)
        if (batch.done) return
      } while (!signal.aborted)
    }
    const onError = (e) => {
      if (!signal.aborted) report(e.message)
    }
    void watch().catch(onError)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [sessionId, runId, generation, request])
  async function act(action) {
    try {
      await request('control', { runId: state.run.id, action })
      report('')
      return true
    } catch (error) {
      report(error.message)
      return false
    }
  }
  return (
    <section className="dsh-pod-panel" aria-label={t('title')}>
      {problem && (
        <div className="pod-warning" role="alert">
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
      {state ? (
        <Mission key={state.run.id} state={state} act={act} t={t} />
      ) : (
        !problem && <p role="status">{t('loading')}</p>
      )}
    </section>
  )
}

export function Panel({ sessionId, useTabInfo, request, t }) {
  const { tab } = useTabInfo()
  const runId = tab.navigation.params?.runId
  return (
    <LiveMission
      key={sessionId + '/' + (runId || '')}
      sessionId={sessionId}
      runId={runId}
      request={request}
      t={t}
    />
  )
}
