// A reproducible, offline mission, using the same scheduler and board as live agents.
export const demoTask = 'Prepare the search index for release'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export function demoRunner(delay = 700) {
  let fixes = 0
  return async ({ member, inbox }) => {
    await sleep(delay * (member.id === 'indexer' ? 1.6 : 1))
    const actions = []
    if (member.id === 'coordinator' && member.turns === 1)
      actions.push(
        {
          op: 'spawn',
          id: 'indexer',
          agent: 'pi',
          brief: 'Rebuild the lookup index and preserve the order of equal-ranked results.',
        },
        {
          op: 'spawn',
          id: 'fixtures',
          agent: 'agy',
          brief: 'Build a release fixture for duplicate titles and empty queries.',
        },
        {
          op: 'post',
          to: [],
          text: 'I’ll coordinate the release check. Indexer owns the ranking logic. Fixtures owns the regression cases.',
        },
      )
    else if (member.id === 'fixtures')
      actions.push({
        op: 'post',
        to: ['verifier'],
        text: 'Added the duplicate-title and empty-query fixtures. Both are ready for the release check.',
      })
    else if (member.id === 'indexer')
      actions.push({
        op: 'post',
        to: ['verifier'],
        text: fixes
          ? 'Applied the stable tie-breaker. The duplicate-title case now returns both entries in insertion order.'
          : 'The lookup index is ready. Please check the duplicate-title fixture before sign-off.',
      })
    else if (member.id === 'verifier') {
      if (inbox.some((p) => p.from === 'indexer')) {
        if (!fixes++)
          actions.push({
            op: 'post',
            to: ['indexer'],
            text: 'The duplicate-title case reverses equal-ranked results. Keep insertion order as the final tie-breaker and send it back for review.',
          })
        else
          actions.push({
            op: 'pass',
            text: 'Verified the stable ordering and empty-query behavior against both release fixtures.',
          })
      }
    } else if (member.id === 'coordinator' && inbox.some((p) => p.kind === 'verified'))
      actions.push({
        op: 'finish',
        text: 'The search index preserves equal-ranked results. Both regression cases passed independent review.',
      })
    return JSON.stringify({ actions })
  }
}
