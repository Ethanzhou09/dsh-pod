// Explicitly select fields for a portable report. Never serialize the native
// state, which also contains private posts, tool requests and runtime logs.
export function missionReport({ run, members, posts }, t) {
  const lines = [
    '# DSH Pod · ' + t('report') + (run.demo ? ' · ' + t('demo') : ''),
    '',
    run.id,
    '',
    t(run.dispatchPaused && run.status === 'active' ? 'dispatchPaused' : run.status) +
      ' · ' +
      new Date(run.started).toISOString(),
  ]
  if (run.ended != null) lines.push(' → ' + new Date(run.ended).toISOString())
  function heading(title) {
    lines.push('', '## ' + title, '')
  }
  // Indent user and agent text as literal Markdown. Links and HTML stay inert.
  function block(text) {
    lines.push(
      String(text)
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
        .split('\n')
        .map((line) => '    ' + line)
        .join('\n'),
    )
  }
  heading(t('mission'))
  block(run.task)
  if (run.result) {
    heading(t('outcome'))
    block(run.result)
  }
  heading(t('members'))
  for (const m of Object.values(members)) {
    lines.push('- @' + m.id + ' · ' + t(m.role) + ' · ' + m.agent + ' · ' + t('turns') + ' ' + m.turns)
  }
  const shared = posts.filter(
    (p) => !p.private && ['brief', 'message', 'question', 'verified'].includes(p.kind),
  )
  if (shared.length) {
    heading(t('publicRecord'))
    for (const p of shared) {
      const route = p.to.length ? ' → ' + p.to.map((id) => '@' + id).join(', ') : ''
      const kind = p.kind === 'message' ? '' : t(p.kind) + ' · '
      lines.push('### ' + kind + '#' + p.n + ' · @' + p.from + route, '')
      block(p.text)
      lines.push('')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}
