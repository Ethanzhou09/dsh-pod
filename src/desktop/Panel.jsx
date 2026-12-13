import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Board } from './Board.jsx'
import { Requests } from './Requests.jsx'
import { Graph } from './Graph.jsx'
import { MemberDetail, Members } from './Members.jsx'
import { Action, Confirm } from './common.jsx'
import { RuntimeCheck } from './RuntimeCheck.jsx'
import { MissionHeader } from './MissionHeader.jsx'
import { CopyAction, History } from './History.jsx'
import { applyBatch } from './live.js'
import { createDrafts } from '../web/interaction.js'

// The outer panel scrolls independently of the message feed. A member can
// open another member, but Back always returns to the original list or post.
function useMemberNavigation(view) {
  const [member, select] = useState(null)
  const nav = useRef(null)
  const origin = useRef(null)
  const openMember = useCallback((id, post) => {
    const panel = nav.current.closest('.dsh-pod-panel')
    origin.current ??= { id, post, top: panel.scrollTop }
    select(id)
  }, [])
  useLayoutEffect(() => {
    const panel = nav.current.closest('.dsh-pod-panel')
    const source = origin.current
    if (member) {
      panel.scrollTop = 0
      const heading = panel.querySelector('.pod-detail h3')
      heading?.focus({ preventScroll: true })
      if (heading && heading.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom)
        heading.scrollIntoView({ block: 'center' })
    } else if (source) {
      origin.current = null
      const post = source.post && panel.querySelector('[data-post="' + source.post + '"]')
      const memberButton = '[data-member="' + CSS.escape(source.id) + '"]'
      const target = source.post
        ? post?.querySelector(memberButton) || post?.querySelector('.pod-recipients summary')
        : panel.querySelector(memberButton)
      panel.scrollTop = source.top
      const control = target || nav.current.querySelector('[aria-current]')
      control?.focus({ preventScroll: true })
    } else panel.scrollTop = 0
  }, [member, view])
  return {
    member,
    nav,
    openMember,
    back: () => select(null),
    reset: () => {
      origin.current = null
      select(null)
    },
  }
}

function Mission({ state, request, act, t, openBoard, drafts, initialView }) {
  const [view, setView] = useState(initialView)
  const { member, nav, openMember, back, reset } = useMemberNavigation(view)
  const [cursor, setCursor] = useState(null)
  const [reading, setReading] = useState({ query: '', member: '', until: null, limit: 80 })
  const boardTop = useRef(0)
  const [memberFilter, setMemberFilter] = useState({ query: '', status: '' })
  const posts = useMemo(() => state.posts.filter((p) => !p.private), [state.posts])
  const roster = Object.values(state.members)
  const blocked = roster.filter((m) => m.status === 'paused')
  const { run } = state
  function navigate(key) {
    reset()
    setView(key)
  }
  function showMembers(status = '') {
    setMemberFilter({ query: '', status })
    navigate('members')
  }
  return (
    <>
      <MissionHeader
        run={run}
        archive={state.archive}
        returnToLatest={state.hasNewerMission ? () => openBoard() : undefined}
        roster={roster}
        posts={posts}
        act={act}
        t={t}
        showActivity={!member && view === 'board'}
        openMember={openMember}
        showMembers={showMembers}
      />
      {run.status === 'active' && blocked.length > 0 && (
        <div className="pod-warning">
          {t('blocked')} ·{' '}
          {blocked.length > 3 ? (
            <Action onClick={() => showMembers('paused')}>
              {t('paused')} · {blocked.length} {t('membersCount')}
            </Action>
          ) : (
            blocked.map((m) => (
              <Action key={m.id} data-member={m.id} onClick={() => openMember(m.id)}>
                {m.id}
              </Action>
            ))
          )}
        </div>
      )}
      <Requests state={state} act={act} request={request} t={t} drafts={drafts} />
      {run.result && (
        <details className="pod-result">
          <summary>{t('outcome')}</summary>
          <p>{run.result}</p>
          <CopyAction state={state} outcome t={t} />
        </details>
      )}
      <nav ref={nav} aria-label={t('title')} className="pod-nav">
        {['board', 'members', 'graph', 'missions'].map((key) => (
          <Action
            key={key}
            variant="ghost"
            aria-current={!member && view === key ? 'page' : undefined}
            onClick={() => navigate(key)}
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
          request={request}
          drafts={drafts}
          act={act}
          t={t}
          openMember={openMember}
          back={back}
        />
      ) : view === 'members' ? (
        <Members
          members={state.members}
          openMember={openMember}
          t={t}
          filter={memberFilter}
          setFilter={setMemberFilter}
        />
      ) : view === 'missions' ? (
        <History
          run={run}
          request={request}
          t={t}
          select={(id) => {
            if (id !== run.id) openBoard(id)
            navigate('board')
          }}
        />
      ) : view === 'graph' ? (
        <Graph
          members={state.members}
          posts={posts}
          openMember={openMember}
          t={t}
          cursor={cursor}
          setCursor={setCursor}
          locate={(n) => {
            setReading({ query: '#' + n, member: '', until: null, limit: 80 })
            navigate('board')
          }}
        />
      ) : (
        <Board
          state={state}
          posts={posts}
          openMember={openMember}
          act={act}
          t={t}
          drafts={drafts}
          reading={reading}
          setReading={setReading}
          boardTop={boardTop}
        />
      )}
      <footer className="pod-actions">
        <CopyAction state={state} t={t} />
        {run.status === 'active' && <Confirm t={t} label={t('stop')} perform={() => act({ op: 'stop' })} />}
      </footer>
    </>
  )
}

function LiveMission({ request, sessionId, runId, t, openBoard, draftFor, initialView, onLaunch }) {
  const [state, publish] = useState(null)
  const [empty, setEmpty] = useState(false)
  const [problem, report] = useState('')
  const [actionError, setActionError] = useState('')
  const [generation, retry] = useState(0)
  const [newMission, setNewMission] = useState(null)
  useEffect(
    () =>
      onLaunch((id) => {
        if (runId) {
          if (id !== runId) setNewMission(id)
          return
        }
        // A tab opened from the host's tool guide follows the latest mission.
        // Explicit historical links stay on the mission the user selected.
        setEmpty(false)
        publish(null)
        report('')
        setActionError('')
        retry((n) => n + 1)
      }),
    [runId, onLaunch],
  )
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let current, timer
    let retries = 0
    async function watch() {
      do {
        let batch
        try {
          batch = await request('watch', { runId, cursor: current?.seq, view: 'board' }, signal)
        } catch (error) {
          if (signal.aborted) return
          if (error.status === 404 && !runId && !current) {
            setEmpty(true)
            return
          }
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
        try {
          current = applyBatch(current, batch)
        } catch (error) {
          // Discard a broken cursor once and recover with an authoritative snapshot.
          if (!current || batch.snapshot) throw error
          current = undefined
          continue
        }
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
      setActionError('')
      return true
    } catch (error) {
      setActionError(
        action.op === 'post' && error instanceof TypeError ? t('postUnconfirmed') : error.message,
      )
      return false
    }
  }
  return (
    <section className="dsh-pod-panel" aria-label={t('title')}>
      {newMission && !state?.hasNewerMission && (
        <div className="pod-actions">
          <span role="status">{t('newMission')}</span>
          <Action onClick={() => openBoard(newMission)}>{t('viewMission')}</Action>
          <Action variant="ghost" onClick={() => setNewMission(null)}>
            {t('dismiss')}
          </Action>
        </div>
      )}
      {actionError && (
        <div className="pod-warning" role="alert">
          {actionError} <Action onClick={() => setActionError('')}>{t('dismiss')}</Action>
        </div>
      )}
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
          {!state && runId && <Action onClick={() => openBoard()}>{t('backToLatest')}</Action>}
          {!state && <Action onClick={() => openBoard(undefined, 'missions')}>{t('missions')}</Action>}
        </div>
      )}
      {empty ? (
        <div className="pod-welcome">
          <h2>{t('welcome')}</h2>
          <p>{t('firstMission')}</p>
          <div className="pod-actions">
            <code>{t('demoCommand')}</code>
            <CopyAction command={t('demoCommand')} t={t} />
          </div>
          <p>{t('startGuide')}</p>
          <RuntimeCheck request={request} t={t} />
          <Action onClick={() => openBoard(undefined, 'missions')}>{t('missions')}</Action>
          <Action
            onClick={() => {
              setEmpty(false)
              retry((n) => n + 1)
            }}
          >
            {t('refresh')}
          </Action>
        </div>
      ) : state ? (
        <Mission
          key={state.run.id}
          state={state}
          request={request}
          act={act}
          t={t}
          openBoard={openBoard}
          drafts={draftFor(state.run.id)}
          initialView={initialView}
        />
      ) : (
        !problem && <p role="status">{t('loading')}</p>
      )}
    </section>
  )
}

export function Panel({ sessionId, useTabInfo, request, t, openBoard, onLaunch }) {
  const { tab } = useTabInfo()
  const runId = tab.navigation.params?.runId
  const initialView = tab.navigation.params?.view === 'missions' ? 'missions' : 'board'
  const draftFor = useMemo(() => {
    const missions = new Map()
    return (id) => {
      if (!missions.has(id)) missions.set(id, createDrafts())
      return missions.get(id)
    }
  }, [sessionId])
  if (initialView === 'missions' && !runId)
    return (
      <section className="dsh-pod-panel" aria-label={t('title')}>
        <header className="pod-actions">
          <h2>{t('missions')}</h2>
          <Action onClick={() => openBoard()}>{t('openBoard')}</Action>
        </header>
        <History key={sessionId} request={request} t={t} select={openBoard} onLaunch={onLaunch} />
      </section>
    )
  return (
    <LiveMission
      key={sessionId + '/' + (runId || '') + '/' + initialView}
      initialView={initialView}
      sessionId={sessionId}
      runId={runId}
      request={request}
      openBoard={openBoard}
      onLaunch={onLaunch}
      draftFor={draftFor}
      t={t}
    />
  )
}
