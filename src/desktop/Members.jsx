import { useId, useMemo, useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { Action, Composer, Confirm, Post } from './common.jsx'

export function Members({ members, openMember, t }) {
  const [query, setQuery] = useState('')
  const roster = Object.values(members).filter((m) =>
    [m.id, m.agent, m.brief].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="pod-directory">
      <Input
        type="search"
        value={query}
        placeholder={t('searchMembers')}
        aria-label={t('searchMembers')}
        onChange={(e) => setQuery(e.target.value)}
      />
      {roster.map((m) => (
        <button type="button" className="pod-member" key={m.id} onClick={() => openMember(m.id)}>
          <span className="pod-role" data-role={m.role}>
            {t(m.role)}
          </span>
          <strong>{m.id}</strong>
          <span>{m.agent}</span>
          <span data-status={m.status}>{t(m.status)}</span>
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

export function MemberDetail({ member: m, state, act, openMember, back, t }) {
  const [limit, setLimit] = useState(80)
  const active = state.run.status === 'active'
  const posts = useMemo(
    () => state.posts.filter((p) => p.from === m.id || p.to.includes(m.id)),
    [state.posts, m.id],
  )
  const trace = state.traces[m.id] || []
  return (
    <section className="pod-detail">
      <Action onClick={back}>{t('back')}</Action>
      <h3>{m.id}</h3>
      <div className="pod-meta">
        <span data-role={m.role}>{t(m.role)}</span>
        <span>{m.agent}</span>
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
        <p role="alert" className="pod-warning">
          {m.error}
        </p>
      )}
      {active && m.role !== 'monitor' && ['waiting', 'paused'].includes(m.status) && (
        <SwitchRuntime key={m.agent + ':' + m.model} member={m} adapters={state.adapters} act={act} t={t} />
      )}
      {active && m.role === 'worker' && m.status !== 'retired' && (
        <Confirm t={t} label={t('retire')} perform={() => act({ op: 'retire', id: m.id })} />
      )}
      {active && m.role !== 'monitor' && m.status !== 'retired' && (
        <Composer
          t={t}
          label={t('direct')}
          placeholder={'@' + m.id}
          submit={(text) => act({ op: 'post', to: [m.id], private: true, text })}
        />
      )}
      <details className="pod-traces">
        <summary>
          {t('history')} · {trace.length}
        </summary>
        {trace.slice(-limit).map((record, i) => (
          <p key={i}>
            <strong>
              #{record.turn} · {record.kind}
            </strong>
            <br />
            {record.text}
          </p>
        ))}
        {trace.length > limit && <Action onClick={() => setLimit(limit + 80)}>{t('earlier')}</Action>}
      </details>
      <h4>
        {t('conversation')} · {posts.length}
      </h4>
      {posts.length > limit && <Action onClick={() => setLimit(limit + 80)}>{t('earlier')}</Action>}
      {posts.slice(-limit).map((p) => (
        <Post key={p.n} post={p} members={state.members} openMember={openMember} t={t} />
      ))}
    </section>
  )
}
