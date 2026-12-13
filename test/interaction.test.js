import assert from 'node:assert/strict'
import test from 'node:test'
import { publicRoute } from '../src/journal-view.js'
import {
  approvalReader,
  createDrafts,
  deliveryFeedback,
  feedWindow,
  matchParts,
  memberDirectory,
  postContext,
  submitShortcut,
} from '../src/web/interaction.js'

test('drafts are scoped to a mission and recipient, including concurrent sends and failures', async () => {
  const drafts = createDrafts()
  const changed = []
  const off = drafts.subscribe((key) => changed.push(key))
  drafts.edit('board', ' Public draft ')
  drafts.edit('dm:worker', 'Private draft')
  drafts.edit('dm:board', 'Private draft for a worker named board')
  assert.equal(createDrafts().read('board').text, '')
  assert.equal(drafts.read('dm:other').text, '')
  const reply = Promise.withResolvers()
  const sending = drafts.send('board', (text) => {
    assert.equal(text, 'Public draft')
    return reply.promise
  })
  assert.equal(drafts.read('board').sending, true)
  assert.equal(await drafts.send('board', assert.fail), false)
  drafts.edit('board', 'Follow-up while sending')
  reply.resolve(true)
  await sending
  assert.deepEqual(drafts.read('board'), { text: 'Follow-up while sending', sending: false })
  assert.equal(await drafts.send('dm:worker', () => false), false)
  await assert.rejects(
    drafts.send('dm:worker', async () => {
      throw new Error('Disconnected')
    }),
  )
  assert.deepEqual(drafts.read('dm:worker'), { text: 'Private draft', sending: false })
  assert.equal(await drafts.send('dm:worker', () => true), true)
  assert.equal(drafts.read('dm:worker').text, '')
  assert.match(drafts.read('dm:board').text, /worker named board/)
  off()
  const count = changed.length
  drafts.edit('board', '')
  assert.equal(changed.length, count)
})

test('editing a draft creates a new delivery even if its text matches an earlier in-flight send', async () => {
  const drafts = createDrafts()
  const pending = Promise.withResolvers()
  const ids = []
  const send = (result) =>
    drafts.send('dm:author', (value, id) => {
      ids.push(id)
      return result
    })
  drafts.edit('dm:author', 'test')
  const first = send(pending.promise)
  drafts.edit('dm:author', '')
  drafts.edit('dm:author', 'test')
  pending.resolve(true)
  await first
  assert.equal(drafts.read('dm:author').text, 'test')
  await send(false)
  await send(true)
  assert.notEqual(ids[0], ids[1])
  assert.equal(ids[1], ids[2])
  assert.equal(drafts.read('dm:author').text, '')
})

test('recipient previews exclude retired members and flag unmatched mentions without waking a fallback', () => {
  const roster = {
    coordinator: { id: 'coordinator', role: 'coordinator' },
    doc: { id: 'doc', role: 'worker', group: 'writers' },
    qa: { id: 'qa', role: 'worker', status: 'retired', group: 'writers' },
    monitor: { id: 'monitor', role: 'monitor' },
  }
  assert.deepEqual(publicRoute(roster, '联系 help@example.com').recipients, ['coordinator'])
  assert.deepEqual(publicRoute(roster, '请 @writers ＠doc 核实 @qa 和 @gone'), {
    to: [],
    recipients: ['doc'],
    unmatched: ['qa', 'gone'],
  })
  assert.deepEqual(publicRoute(roster, '@monitor @mistyped').recipients, [])
  assert.deepEqual(publicRoute(roster, '@all').recipients, ['coordinator', 'doc'])
})

test('paused feeds preserve a window across arrivals, count only matching posts and find exact board numbers', () => {
  const posts = Array.from({ length: 20 }, (_, i) => ({
    n: i * 2 + 1,
    from: i % 2 ? 'author' : 'coordinator',
    to: ['review'],
    text: 'Check file #' + i,
  }))
  const filter = { query: 'CHECK', member: 'author', limit: 3, until: 23 }
  const before = feedWindow(posts.slice(0, 12), filter)
  const after = feedWindow(posts, filter)
  assert.equal(after.incoming, 4)
  assert.equal(after.earlier, 3)
  assert.deepEqual(before.visible, after.visible)
  assert.deepEqual(
    after.visible.map((p) => p.n),
    [15, 19, 23],
  )
  assert.equal(feedWindow(posts, { ...filter, until: null }).visible.at(-1).n, 39)
  assert.deepEqual(feedWindow(posts, { ...filter, member: 'review', query: '#3' }).visible, [posts[1]])
  assert.equal(feedWindow(posts, { ...filter, query: 'missing' }).total, 0)
})

test('send shortcut leaves plain Enter, key repeats and IME composition untouched', () => {
  let sends = 0
  const press = (keys) =>
    submitShortcut({
      key: 'Enter',
      preventDefault() {},
      stopPropagation() {},
      target: {
        form: {
          requestSubmit() {
            sends++
          },
        },
      },
      ...keys,
    })
  for (const flags of [{}, { isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { repeat: true }])
    press({ ctrlKey: Object.keys(flags).length > 0, ...flags })
  assert.equal(sends, 0)
  press({ ctrlKey: true })
  press({ metaKey: true })
  assert.equal(sends, 2)
})

test('handoffs increment weights once per public recipient and reset on rewind or replacement', async () => {
  const { handoffIndex } = await import('../src/web/graph.js')
  const indexed = handoffIndex()
  const members = Object.fromEntries(['lead', 'worker', 'qa'].map((id) => [id, { id }]))
  const posts = [
    { n: 1, from: 'user', to: ['lead'] },
    { n: 2, from: 'lead', to: ['worker', 'qa'] },
    { n: 3, from: 'qa', to: ['worker'], private: true },
    { n: 4, from: 'lead', to: ['worker'] },
    { n: 5, from: 'worker', to: ['qa'] },
  ]
  const before = indexed(members, posts, 2)
  assert.deepEqual(indexed(members, posts, 3).paths, before.paths)
  assert.deepEqual(indexed(members, posts).paths, [
    { from: 'worker', to: 'qa', weight: 1, n: 5 },
    { from: 'lead', to: 'worker', weight: 2, n: 4 },
    { from: 'lead', to: 'qa', weight: 1, n: 2 },
  ])
  assert.equal(before.paths.find((p) => p.to === 'worker').weight, 1)
  for (const cursor of [2, 1, 0, 4, 4, 5])
    assert.deepEqual(indexed(members, posts, cursor), handoffIndex()(members, posts, cursor))
  const replacement = posts.map((p) => ({ ...p, to: [] }))
  assert.deepEqual(indexed(members, replacement).paths, [])
})

test('composers flag a full paste, an implicit retry and messages waiting for dispatch', () => {
  const members = {
    coordinator: { id: 'coordinator', role: 'coordinator' },
    writer: { id: 'writer', role: 'worker', status: 'paused' },
  }
  const feedback = (text, extra) =>
    deliveryFeedback({ text, members, route: publicRoute(members, text), ...extra }, (key) => key)
  const long = '检索'.repeat(32000)
  assert.equal(feedback(long).valid, true)
  assert.equal(feedback(long + '尾').hint, 'tooLong 1')
  assert.equal(feedback(long + '尾').valid, false)
  assert.equal(feedback('@all').hint, 'retryOnSend @writer')
  assert.equal(feedback('@nobody').valid, false)
  assert.match(
    feedback('Check', { recipient: 'writer', paused: true }).hint,
    /retryOnSend @writer.*deliverOnResume/,
  )
})

test('member search understands groups, active filters and translated status labels', () => {
  const roster = [
    { id: 'lead', role: 'coordinator', status: 'working' },
    { id: 'front', group: 'app', role: 'worker', status: 'waiting' },
    { id: 'server', group: 'app', role: 'worker', status: 'paused' },
  ]
  const find = (query, status = '') =>
    memberDirectory(roster, { query, status }, (s) => (s === 'paused' ? '已暂停' : s))
  assert.deepEqual(find('＠APP').visible, roster.slice(1))
  assert.deepEqual(find('@app', 'waiting').visible, [roster[1]])
  assert.equal(find('@app', 'waiting').counts.get(''), 2)
  assert.deepEqual(find('已暂停').visible, [roster[2]])
  roster[2].status = 'working'
  assert.equal(find('@app', 'paused').counts.get('paused'), 0)
  assert.deepEqual(find('@app', 'paused').visible, [])
})

test('handle search and highlights agree on address boundaries, full-width @ and mail addresses', () => {
  const body = '给＠Review-1，抄送 @review-12 和 test@review-1.org'
  const posts = [
    { from: 'review-1', to: [], text: 'sent' },
    { from: 'user', to: ['review-1'], text: 'addressed' },
    { from: 'user', to: [], text: body },
    { from: 'user', to: [], text: '核实 @review-1。' },
    { from: 'review-10', to: ['review-12'], text: '收到 @review-10' },
    { from: 'user', to: [], text: 'not@review-1.net and @review-1_other' },
  ]
  for (const query of ['@review-1', '＠REVIEW-1']) {
    assert.deepEqual(feedWindow(posts, { query, limit: 80 }).visible, posts.slice(0, 4))
    assert.deepEqual(matchParts(body, query), ['给', '＠Review-1', '，抄送 @review-12 和 test@review-1.org'])
  }
})

test('literal searches stay inside one field and accept a pasted passage longer than a pattern', () => {
  const passage = 'a[.*]'.repeat(15000)
  const posts = [
    { text: 'Note [.*]', from: 'review-1', to: ['editor'] },
    { text: passage, from: 'editor', to: ['review-1'] },
  ]
  const find = (query) => feedWindow(posts, { query, limit: 80 }).visible
  assert.deepEqual(find('EDITOR'), posts)
  assert.deepEqual(find('note [.*]'), [posts[0]])
  assert.deepEqual(find('[.*] review-1'), [])
  assert.deepEqual(find(passage.toUpperCase()), [posts[1]])
  assert.deepEqual(matchParts(passage, passage), [passage])
})

test('matching marks are literal, case-insensitive and bounded without losing text', () => {
  const text = 'A[BC]. <tag> a[bc].'
  assert.deepEqual(matchParts(text, ' a[bc]. '), ['', 'A[BC].', ' <tag> ', 'a[bc].', ''])
  for (const literal of ['.*', '周', '🐋', '[', '\\', '$', '{', '|', '^', ']']) {
    const original = literal.repeat(2_000)
    const parts = matchParts(original, literal)
    assert.equal(parts.join(''), original)
    assert.equal(parts.length, 49)
    assert.equal(parts[1], literal)
  }
  assert.deepEqual(matchParts('The post #22', '#22'), ['The post #22'])
})

test('surrounding posts follow shared positions despite gaps, arriving messages or other filters', () => {
  const posts = Array.from({ length: 180 }, (_, i) => ({ n: i * 3 + 1 }))
  const context = postContext(202, 553)
  const read = (list, overrides) =>
    feedWindow(list, { member: 'reviewer', query: '#202', context: { ...context, ...overrides } })
  const result = read(posts)
  assert.equal(result.visible[12].n, 202)
  assert.equal(result.visible.length, 25)
  assert.equal(result.earlier, 55)
  assert.equal(result.later, 100)
  assert.deepEqual(read(posts.slice(0, -5)).visible, result.visible)
  assert.equal(read(posts, { after: 52 }).later, 60)
  assert.equal(read(posts, { before: 52 }).earlier, 15)
  assert.deepEqual(read(posts, { n: 2 }).visible, [])
  assert.equal(read(posts, { n: 1 }).visible[0], posts[0])
  assert.equal(read(posts, { n: posts.at(-1).n }).later, 0)
})

test('approval paging avoids duplicate reads, keeps the preview on failure and ignores late responses', async () => {
  const item = { id: 'decision', detail: 'start', detailPages: 3 }
  const pages = []
  let calls = 0,
    finish
  const reader = approvalReader(
    item,
    async ({ id, page }, signal) => {
      assert.equal(id, item.id)
      if (++calls === 1) throw new Error('disconnected')
      if (page === 1) return { detail: 'middle' }
      return new Promise((resolve) => {
        finish = () => {
          assert.equal(signal.aborted, true)
          resolve({ detail: 'last' })
        }
      })
    },
    (value) => pages.push(value),
  )
  await reader.read(1)
  assert.deepEqual(pages.at(-1), { page: 0, detail: 'start', error: 'disconnected' })
  await reader.read(1)
  assert.equal(pages.at(-1).detail, 'middle')
  await reader.read(0)
  assert.equal(pages.at(-1).detail, 'start')
  assert.equal(calls, 2)
  const reading = reader.read(2)
  await reader.read(1)
  assert.equal(calls, 3)
  reader.close()
  finish()
  await reading
  assert.equal(pages.at(-1).detail, 'start')
})

test('a pending mention, a role search or a malformed handle cannot default to the coordinator', () => {
  const members = { coordinator: { id: 'coordinator' }, verifier: { id: 'verifier' } }
  for (const text of ['请 @', '＠', '请 @验证', 'tell @VERIFIER', 'ask @no_name', 'ask @42']) {
    const route = publicRoute(members, text)
    assert.deepEqual(route.recipients, [])
    assert.equal(deliveryFeedback({ text, members, route }, (k) => k).valid, false)
  }
  assert.deepEqual(publicRoute(members, '请@verifier复核').recipients, ['verifier'])
  assert.deepEqual(publicRoute(members, 'Use a@foo.bar for the test').recipients, ['coordinator'])
  assert.deepEqual(publicRoute(members, '@coordinator Keep the final @').recipients, ['coordinator'])
})
