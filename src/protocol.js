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

// Keep accepted messages intact. Backlogs are split between turns, never
// within an instruction. An already accepted large message always makes progress.
export function takeInbox(mailbox) {
  let count = 0
  let length = 0
  while (count < mailbox.length && count < 16) {
    length += mailbox[count].text.length
    if (count && length > 64_000) break
    count++
  }
  return mailbox.splice(0, count)
}

function describePost({ n, from, to, kind, text }) {
  return { n, from, to, kind, text }
}

function recentBoard(room, member, inbox, limit) {
  const { run, members, posts } = room.state
  const recent = []
  const firstQueued = room.inboxes?.get(member.id)?.[0]
  let remaining = 24_000
  for (let i = firstQueued ? firstQueued.n - 2 : posts.length - 1; i >= 0 && recent.length < limit; i--) {
    const p = posts[i]
    if (inbox.includes(p) || (p.private && !p.to.includes(member.id))) continue
    // The mission and assigned briefs already appear in full in this prompt.
    if (p.kind === 'mission' && p.text === run.task) continue
    if (p.kind === 'brief' && p.text === members[p.to[0]]?.brief) continue
    const item = describePost(p)
    const size = Math.min(remaining, 9000)
    if (item.text.length > size) {
      const half = Math.floor(size / 2)
      item.text = item.text.slice(0, half) + '\n[… excerpt …]\n' + item.text.slice(-half)
    }
    recent.push(item)
    remaining -= item.text.length
    if (remaining < 256) break
  }
  return recent.reverse()
}

function previousReplies(history = [], limit = 4) {
  const replies = []
  for (let i = history.length - 1; i >= 0 && replies.length < limit; i--) {
    if (history[i].kind === 'reply') replies.push(history[i].text)
  }
  return replies.reverse()
}

export function buildPrompt(room, member, inbox) {
  const { run, members } = room.state
  const traces = room.traceIndex?.recent ?? room.state.traces
  if (run.mode === 'solo') {
    return [
      run.task,
      ...previousReplies(traces[member.id], 1),
      ...inbox.filter((p) => p.kind !== 'mission').map((p) => p.text),
    ].join('\n\n')
  }
  // A grouped spawn can repeat the same long brief dozens of times. Keep
  // one full copy in the roster and reference it only on exact matches.
  const owners = new Map()
  const roster = Object.values(members).map(({ id, role, agent, model, group, status, brief, worktree }) => {
    const briefFrom = owners.get(brief)
    if (!briefFrom && brief?.length > 256) owners.set(brief, id)
    return { id, role, agent, model, group, status, ...(briefFrom ? { briefFrom } : { brief }), worktree }
  })
  const warm = room.sessions?.get(member.id)
  const continuing = warm && !warm.closed
  const incoming = inbox.map(describePost)
  const recent = recentBoard(room, member, inbox, continuing ? 4 : 16)
  const rosterGuide = roster.some((entry) => entry.briefFrom)
    ? 'A roster entry with briefFrom has the identical brief as the named member. Each member keeps its own ID and ownership.'
    : ''
  const conversationGuide =
    member.role === 'coordinator' && run.sessionId
      ? 'You are the coordinator in the main Harness conversation. Answer operator questions and acknowledge changed priorities with a post to ["user"]. A conversation message is a follow-up, not a new mission. Discuss assignments, blockers and evidence from the board.'
      : ''
  if (continuing) {
    return (
      'Continue your existing board assignment. Return one JSON object with an actions array.\n' +
      (conversationGuide && conversationGuide + '\n') +
      (rosterGuide && rosterGuide + '\n') +
      JSON.stringify({
        mission: run.task,
        you: member.id,
        roster,
        incoming,
        recentBoard: recent,
      })
    )
  }
  const instructions = [
    'You are a member of a local software collaboration pod. Follow the user mission and your assigned ownership. Use your native tools when needed. Communicate in the language of the mission.',
    'Return exactly one JSON object {"actions":[...]} as your final answer. An empty actions array sleeps until mentioned. All public messages are visible. Use post to ask another member, hand off a result, or request a fix.',
    'Post: {"op":"post","to":["member-or-group"],"text":"evidence or question"}. Mention all to broadcast. Never send acknowledgements that need no action. Use {"op":"ask","text":"question"} when a decision needs the human operator.',
  ]
  if (conversationGuide) instructions.push(conversationGuide)
  if (rosterGuide) instructions.push(rosterGuide)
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
      previousTurns: previousReplies(traces[member.id]).map((text) => text.slice(-2000)),
      recentBoard: recent,
      incoming,
    })
  )
}
