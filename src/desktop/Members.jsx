import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { RuntimeCheck } from './RuntimeCheck.jsx'
import { feedWindow, memberDirectory } from '../web/interaction.js'
import { tracePreview, traceReader } from '../web/trace-reader.js'
import { Action, Composer, Confirm, Post, formatTime } from './common.jsx'

export function Members({ members, openMember, t, filter, setFilter }) {
  const { visible: roster, counts } = memberDirectory(Object.values(members), filter, t)
  return (
    <section className="pod-directory">
      <div className="pod-tools">
        <Input
          type="search"
          value={filter.query}
          placeholder={t('searchMembers')}
          aria-label={t('searchMembers')}
          onChange={(e) => setFilter({ ...filter, query: e.target.value })}
        />
        <select
          value={filter.status}
          aria-label={t('allStatuses')}
          onChange={(e) => setFilter({ ...filter, status: e.target.value })}
        >
          {[...counts].map(([status, count]) => (
            <option key={status} value={status}>
              {t(status || 'allStatuses')} · {count}
            </option>
          ))}
        </select>
      </div>
      {roster.map((m) => (
        <button
          type="button"
          className="pod-member"
          data-member={m.id}
          key={m.id}
          onClick={() => openMember(m.id)}
        >
          <span className="pod-role" data-role={m.role}>
            {t(m.role)}
          </span>
          <strong>{m.id}</strong>
          <span>
            {m.agent}
            {m.group && ' · @' + m.group}
          </span>
          <span data-status={m.status}>{t(m.status)}</span>
          <span className="pod-member-brief">{m.activity || m.brief}</span>
        </button>
      ))}
      {!roster.length && <p className="pod-muted">{t('noMembers')}</p>}
    </section>
  )
}

function SwitchRuntime({ member, adapters, act, t }) {
  const [agent, select] = useState(member.agent)
  const [model, setModel] = useState(member.model || '')
  const choices = useId()
  return (
    <form
      className="pod-tools"
      onSubmit={(e) => {
        e.preventDefault()
        void act({ op: 'switch', id: member.id, agent, model })
      }}
    >
      <select
        value={agent}
        aria-label={t('runtime')}
        onChange={(e) => {
          select(e.target.value)
          setModel('')
        }}
      >
        {adapters.map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
      <Input
        aria-label={t('model')}
        placeholder={t('model')}
        list={choices}
        value={model}
        onChange={(e) => setModel(e.target.value)}
      />
      <datalist id={choices}>
        {agent === member.agent &&
          member.choices?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </datalist>
      <Action type="submit">{t('switch')}</Action>
    </form>
  )
}

const Trace = memo(function Trace({ record, t }) {
  const [raw, reveal] = useState(false)
  const preview = useMemo(() => tracePreview(record, t), [record, t])
  return (
    <div>
      <p>
        <strong>
          #{record.turn} · {t(record.kind)} · {formatTime(record.time)}
        </strong>
        <br />
        {record.originalLength && (
          <span className="pod-trace-note">
            {t(record.kind === 'reply' ? 'savedTail' : 'savedStart')} · {record.text.length} /{' '}
            {record.originalLength}
          </span>
        )}
        {preview}
      </p>
      {preview !== record.text && (
        <details onToggle={(e) => reveal(e.currentTarget.open)}>
          <summary>{t(record.originalLength ? 'savedReply' : 'rawReply')}</summary>
          {raw && <pre tabIndex={0}>{record.text}</pre>}
        </details>
      )}
    </div>
  )
})

function TurnHistory({ memberId, state, request, t }) {
  const [open, setOpen] = useState(false)
  const [page, publish] = useState({})
  const reader = useRef(null)
  const runId = state.run.id
  const total = state.traceCounts?.[memberId] ?? state.traces[memberId]?.length ?? 0
  useEffect(() => {
    if (!open) return
    reader.current = traceReader(
      (range, signal) => request('traces', { runId, memberId, ...range }, signal),
      publish,
    )
    return () => reader.current.close()
  }, [open, request, runId, memberId])
  useEffect(() => {
    if (open) reader.current.update(total)
  }, [open, total, request])
  return (
    <details
      className="pod-traces"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return
        setOpen(e.currentTarget.open)
        if (!e.currentTarget.open) publish({})
      }}
    >
      <summary>
        {t('history')} · {total}
      </summary>
      {open && (
        <>
          {!total && <p className="pod-muted">{t('noHistory')}</p>}
          {page.held && (
            <Action disabled={page.busy} onClick={() => reader.current.latest()}>
              {t('latestTraces')}
            </Action>
          )}
          {page.start > 0 && (
            <Action disabled={page.busy} onClick={() => reader.current.earlier()}>
              {t('earlier')}
            </Action>
          )}
          {page.error && (
            <p role="alert">
              {page.error} <Action onClick={() => reader.current.retry()}>{t('retry')}</Action>
            </p>
          )}
          {page.busy && !page.records && <p role="status">{t('loadingHistory')}</p>}
          {page.records?.map((record, i) => (
            <Trace key={page.start + i} record={record} t={t} />
          ))}
        </>
      )}
    </details>
  )
}

function Conversation({ member, state, t, openMember }) {
  const [reading, setReading] = useState({ query: '', privateOnly: false, limit: 80 })
  const { query, privateOnly, limit, until } = reading
  const { visible, earlier, incoming, total } = useMemo(
    () => feedWindow(state.posts, { ...reading, member }),
    [state.posts, member, reading],
  )
  const reset = (filter) => setReading({ query, privateOnly, limit: 80, ...filter })
  return (
    <section className="pod-conversation" aria-label={t('conversation')}>
      <h4>
        {t('conversation')} · {total}
      </h4>
      <div className="pod-tools">
        <Input
          type="search"
          aria-label={t('searchConversation')}
          placeholder={t('searchConversation')}
          value={query}
          onChange={(e) => reset({ query: e.target.value })}
        />
        <Action aria-pressed={privateOnly} onClick={() => reset({ privateOnly: !privateOnly })}>
          {t('privateOnly')}
        </Action>
      </div>
      {incoming > 0 && (
        <Action onClick={() => reset()}>
          {incoming} {t('incoming')}
        </Action>
      )}
      {earlier > 0 && (
        <Action
          onClick={() =>
            setReading({
              ...reading,
              limit: limit + 80,
              until: until ?? visible.at(-1).n,
            })
          }
        >
          {t('earlier')} · {earlier}
        </Action>
      )}
      {!total && <p className="pod-muted">{t('empty')}</p>}
      {visible.map((p) => (
        <Post
          key={p.n}
          post={p}
          current={member}
          role={state.members[p.from]?.role}
          openMember={openMember}
          query={query}
          t={t}
        />
      ))}
    </section>
  )
}

export function MemberDetail({ member: m, state, request, act, openMember, back, t, drafts }) {
  const active = state.run.status === 'active'
  const source = m.forkContext?.from
  return (
    <section
      className="pod-detail"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.target.matches('textarea, input, select')) return
        e.stopPropagation()
        back()
      }}
    >
      <Action onClick={back}>{t('back')}</Action>
      <h3 tabIndex={-1}>{m.id}</h3>
      <div className="pod-meta">
        <span data-role={m.role}>{t(m.role)}</span>
        <span>{m.agent}</span>
        {source && Object.hasOwn(state.members, source) && (
          <button className="pod-name" type="button" onClick={() => openMember(source)}>
            {t('forkedFrom')} @{source}
          </button>
        )}
        {m.group && (
          <span>
            {t('mentionGroup')} · @{m.group}
          </span>
        )}
        <span>{m.activeModel || m.model || t('default')}</span>
        <span data-status={m.status}>{t(m.status)}</span>
        <span>
          {t('turns')} · {m.turns}
        </span>
      </div>
      <p>{m.brief}</p>
      {m.worktree && <code>{m.worktree}</code>}
      {m.activity && m.activity !== m.brief && (
        <p>
          {t('activity')} · {m.activity}
        </p>
      )}
      {m.error && (
        <div className="pod-warning" role="alert">
          <p>{m.error}</p>
          {active && m.status === 'paused' && (
            <>
              <p className="pod-retry-hint">{t('retryHint')}</p>
              <Action onClick={() => act({ op: 'retry', id: m.id, turn: m.turns })}>{t('retryTurn')}</Action>
            </>
          )}
        </div>
      )}
      {active && m.role !== 'monitor' && ['waiting', 'paused'].includes(m.status) && (
        <>
          <SwitchRuntime key={m.agent + ':' + m.model} member={m} adapters={state.adapters} act={act} t={t} />
          <RuntimeCheck request={request} runId={state.run.id} memberId={m.id} t={t} />
        </>
      )}
      {active && m.role === 'worker' && m.status !== 'retired' && (
        <Confirm t={t} label={t('retire')} perform={() => act({ op: 'retire', id: m.id })} />
      )}
      {m.role !== 'monitor' && (
        <Composer
          readOnly={!active || state.archive || m.status === 'retired'}
          drafts={drafts}
          recipient={m.id}
          members={state.members}
          paused={state.run.dispatchPaused}
          t={t}
          label={t('direct')}
          placeholder={'@' + m.id}
          submit={act}
        />
      )}
      <TurnHistory memberId={m.id} state={state} request={request} t={t} />
      <Conversation state={state} member={m.id} t={t} openMember={openMember} />
    </section>
  )
}
