import { setTimeout as delay } from 'node:timers/promises'

// Both offline examples use the same scheduler, handoffs and review checks
// as live missions. The operator can steer the UI without calling a model.
export const demoTask = 'Prepare the search index for release'
export const demoTaskZh = '发布前检查搜索结果排序'

const english = {
  index: 'Rebuild the lookup index and preserve the order of equal-ranked results.',
  fixtures: 'Build a release fixture for duplicate titles and empty queries.',
  plan: 'I’ll coordinate the release check. Indexer owns the ranking logic. Fixtures owns the regression cases.',
  ready: 'Added the duplicate-title and empty-query fixtures. Both are ready for the release check.',
  initial: 'The lookup index is ready. Please check the duplicate-title fixture before sign-off.',
  defect:
    'The duplicate-title case reverses equal-ranked results. Keep insertion order as the final tie-breaker and send it back for review.',
  fix: 'Applied the stable tie-breaker. The duplicate-title case now returns both entries in insertion order.',
  review: 'Verified the stable ordering and empty-query behavior against both release fixtures.',
  result: 'The search index preserves equal-ranked results. Both regression cases passed independent review.',
  followup:
    'This offline demo follows a fixed example. The verifier checks the sort order and empty queries. Open the handoff graph to replay the review.',
}
const chinese = {
  index: '重建搜索索引，确保同分结果保留原始顺序。',
  fixtures: '准备两个回归用例，分别覆盖标题重复和搜索词为空的情况。',
  plan: '我来协调发布前的检查。indexer 负责排序逻辑，fixtures 负责回归用例。',
  ready: '已准备好重复标题和空搜索词的样本，可以开始复核。',
  initial: '索引已重建。请在验收前用重复标题的样本检查排序。',
  defect: '两条同分结果的标题相同，返回顺序却反了。请在同分时按原始位置排序，修复后再提交复核。',
  fix: '已增加按原始位置排序的规则。重复标题的两条结果现在按输入顺序返回。',
  review: '独立复核通过。同分结果保留了输入顺序，空搜索词的返回值也符合预期。',
  result: '搜索索引已保留同分结果的原始顺序。重复标题和空搜索词两个回归用例均通过独立复核。',
  followup: '离线演示按固定样例运行。验证者会检查同分排序和空搜索词，打开交接图可以回看返修过程。',
}

export function demoRunner(delayMs = 700, language = 'en') {
  const copy = language === 'zh' ? chinese : english
  let requestedFix = false
  let corrected = false
  let reviewed = false
  return async ({ member, inbox, signal }) => {
    await delay(delayMs * (member.id === 'indexer' ? 1.6 : 1), undefined, { signal })
    const actions = []
    const report = (to, text) => actions.push({ op: 'post', to: [to], text })
    if (member.id === 'coordinator') {
      if (member.turns === 1) {
        actions.push(
          { op: 'spawn', id: 'indexer', agent: 'pi', group: 'search', brief: copy.index },
          { op: 'spawn', id: 'fixtures', agent: 'agy', group: 'search', brief: copy.fixtures },
          { op: 'post', to: [], text: copy.plan },
        )
      }
      if (inbox.some((p) => p.from === 'user' && p.kind !== 'mission')) report('user', copy.followup)
      if (reviewed) actions.push({ op: 'finish', text: copy.result })
    } else if (member.id === 'fixtures') report('verifier', copy.ready)
    else if (member.id === 'indexer') {
      corrected = requestedFix
      report('verifier', corrected ? copy.fix : copy.initial)
    } else if (member.id === 'verifier') {
      if (!requestedFix && inbox.some((p) => p.from === 'indexer')) {
        requestedFix = true
        report('indexer', copy.defect)
      } else if (corrected) {
        // A follow-up may invalidate a review that was already in progress.
        reviewed = true
        actions.push({ op: 'pass', text: copy.review })
      }
    }
    return JSON.stringify({ actions })
  }
}
