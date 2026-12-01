const actions = new Set(['post', 'spawn', 'retire', 'switch', 'pass', 'finish', 'answer', 'ask', 'wait'])
// ACP can concatenate commentary and the final JSON across tool calls without a
// newline. Match the last complete object, ignoring braces in quoted code or prose.
function finalObject(text) {
  if (!text.endsWith('}')) return
  let depth = 0
  let quoted = false
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text[i]
    if (c === '"') {
      let escapes = 0
      while (text[i - 1] === '\\') {
        escapes++
        i--
      }
      if (escapes % 2 === 0) quoted = !quoted
    } else if (!quoted && c === '}') depth++
    else if (!quoted && c === '{' && --depth === 0) {
      try {
        return JSON.parse(text.slice(i))
      } catch {
        return
      }
    }
  }
}

export function parseTurn(output, role) {
  const text = output
    .trim()
    .replace(/^\x60\x60\x60(?:json)?\s*/i, '')
    .replace(/\s*\x60\x60\x60$/, '')
  let reply = finalObject(text)
  if (!reply && role === 'worker' && text && !text.startsWith('{')) {
    return [{ op: 'post', to: ['verifier'], text }]
  }
  // Some native agents return the single action shown in their role instructions.
  // Normalize only the envelope so every action still goes through role and input validation.
  if (reply?.op && !Object.hasOwn(reply, 'actions')) reply = { actions: [reply] }
  if (!Array.isArray(reply?.actions) || reply.actions.length > 64)
    throw new Error('Expected a JSON object with an actions array (up to 64 entries)')
  for (const action of reply.actions) {
    if (!action || !actions.has(action.op)) throw new Error('Unknown board action')
    if (
      ['post', 'finish', 'answer', 'ask', 'pass'].includes(action.op) &&
      (typeof action.text !== 'string' || !action.text.trim() || action.text.length > 64_000)
    )
      throw new Error('Post text must contain 1–64000 characters')
    if (
      action.op === 'post' &&
      action.to != null &&
      (!Array.isArray(action.to) || !action.to.every((t) => typeof t === 'string'))
    )
      throw new Error('Expected a recipient list')
    if (['spawn', 'switch', 'retire', 'finish', 'answer'].includes(action.op) && role !== 'coordinator')
      throw new Error('Only the coordinator can manage the team')
    if (action.op === 'pass' && role !== 'verifier') throw new Error('Only the verifier can sign off')
  }
  return reply.actions
}

export function buildPrompt(room, member, inbox) {
  const { run, members, posts } = room.state
  if (run.mode === 'solo') {
    if (member.turns === 1) return run.task
    return [
      run.task,
      ...(room.state.traces[member.id] || [])
        .filter((t) => t.kind === 'reply')
        .slice(-1)
        .map((t) => t.text),
      ...inbox.filter((p) => p.kind !== 'mission').map((p) => p.text),
    ].join('\n\n')
  }
  const roster = Object.values(members).map((m) => ({
    id: m.id,
    role: m.role,
    agent: m.agent,
    model: m.model,
    group: m.group,
    status: m.status,
    brief: m.brief,
    worktree: m.worktree,
  }))
  const recent = []
  for (let i = posts.length - 1; i >= 0 && recent.length < 16; i--) {
    const p = posts[i]
    if (p.private && !p.to.includes(member.id)) continue
    if (!inbox.includes(p)) recent.push(p)
  }
  const format = (p) => ({ n: p.n, from: p.from, to: p.to, kind: p.kind, text: p.text.slice(0, 9000) })
  const warm = room.sessions?.get(member.id)
  const conversationGuide = member.role === 'coordinator' && run.sessionId
    ? 'You are the coordinator in the main Harness conversation. Answer operator questions and acknowledge changed priorities with a post to ["user"]. A conversation message is a follow-up, not a new mission. Discuss assignments, blockers and evidence from the board.'
    : ''
  if (warm && !warm.closed) {
    return (
      'Continue your existing board assignment. Return one JSON object with an actions array.\n' +
      (conversationGuide && conversationGuide + '\n') +
      JSON.stringify({
        mission: run.task,
        you: member.id,
        roster,
        incoming: inbox.map(format),
        recentBoard: recent.slice(0, 4).reverse().map(format),
      })
    )
  }
  const instructions = [
    'You are a member of a local software collaboration pod. Follow the user mission and your assigned ownership. Use your native tools when needed. Communicate in the language of the mission.',
    'Return exactly one JSON object {"actions":[...]} as your final answer. An empty actions array sleeps until mentioned. All public messages are visible. Use post to ask another member, hand off a result, or request a fix.',
    'Post: {"op":"post","to":["member-or-group"],"text":"evidence or question"}. Mention all to broadcast. Never send acknowledgements that need no action. Use {"op":"ask","text":"question"} when a decision needs the human operator.',
  ]
  if (conversationGuide) instructions.push(conversationGuide)
  if (member.role === 'coordinator')
    instructions.push(
      'Before delegating, decide if there is meaningful independent work. For a small question or single straightforward read-only check, use your own tools and return {"actions":[{"op":"answer","text":"the answer"}]}. Do this only when the user did not request multiple agents or independent verification. For a team mission, split independent work into named non-overlapping briefs. Pick agents only from the allowed adapter list. Create the smallest useful team. The verifier and idle monitor already exist. For single-piece work create one worker. Delegate implementation for team missions.',
      'Add: {"op":"spawn","id":"parser","brief":"scope and completion check","agent":"pi","model":"optional model ID","group":"optional group","count":1,"isolated":false,"fork":"optional member ID"}. Omit optional fields if unspecified. count>1 creates id-1 through id-N. Isolated members start from committed HEAD: arrange to integrate their changes before verification.',
      'Manage waiting members: {"op":"switch","id":"parser","agent":"agy","model":"model ID"} or {"op":"retire","id":"parser"}. Finish after verification with {"op":"finish","text":"final result for the user"}.',
    )
  if (member.role === 'worker')
    instructions.push(
      'Complete your assigned work. Report evidence and changed paths to verifier. Ask the owner of an overlapping file before editing it. For isolated work, report the worktree path and commit to integrate.',
    )
  if (member.role === 'verifier')
    instructions.push(
      'Independently check diffs and run relevant tests in the final workspace. Send specific defects to the responsible workers, then verify the fixes. When all briefs are satisfied, use {"op":"pass","text":"what you checked and the results"}.',
    )
  return (
    instructions.join('\n') +
    '\n' +
    JSON.stringify({
      mission: run.task,
      you: member.id,
      brief: member.brief,
      cwd: member.worktree || run.cwd,
      adapters: Object.keys(room.config.adapters),
      roster,
      forkContext: member.forkContext,
      previousTurns: (room.state.traces[member.id] || [])
        .filter((row) => row.kind === 'reply')
        .slice(-4)
        .map((row) => row.text.slice(-2000)),
      recentBoard: recent.reverse().map(format),
      incoming: inbox.map(format),
    })
  )
}
