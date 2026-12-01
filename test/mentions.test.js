import test from 'node:test'
import assert from 'node:assert/strict'
import { mentionAtCaret, mentionChoices } from '../src/web/mentions.js'
import { dictionaries } from '../src/desktop/locale.js'
import { mentionedNames } from '../src/journal-view.js'
import { Room } from '../src/room.js'

test('only the mention under a collapsed caret opens suggestions', () => {
  assert.deepEqual(mentionAtCaret('请 @ve，确认', 5, 5), { start: 2, end: 5, query: 've' })
  assert.deepEqual(mentionAtCaret('先@one 再＠验证', 10, 10), { start: 7, end: 10, query: '验证' })
  assert.deepEqual(mentionAtCaret('hi @scout-2!', 7, 7), { start: 3, end: 11, query: 'sco' })
  for (const text of ['dev@work', 'name+part@work', 'first.last@work', '@scout ', '@one\n']) {
    assert.equal(mentionAtCaret(text, text.length, text.length), null)
  }
  assert.equal(mentionAtCaret('@scout', 2, 4), null)
})

test('each suggested handle routes to live recipients, including groups and valid trailing hyphens', () => {
  const members = Object.fromEntries(
    [
      ['coordinator', 'coordinator'],
      ['verifier', 'verifier'],
      ['monitor', 'monitor'],
      ['scout-1', 'worker', 'scout'],
      ['scout-2', 'worker', 'scout'],
      ['retired', 'worker', 'old', 'retired'],
      ['docs-', 'worker'],
    ].map(([id, role, group, status = 'waiting']) => [id, { id, role, group, status, agent: 'pi' }]),
  )
  const t = (key) => dictionaries.zh[key]
  const ids = (query) => mentionChoices(members, query, t).map(({ id }) => id)
  assert.deepEqual(ids('SCOUT'), ['scout-1', 'scout-2', 'scout'])
  assert.deepEqual(ids('验证'), ['verifier'])
  assert.deepEqual(ids(''), ['coordinator', 'verifier', 'scout-1', 'scout-2', 'docs-', 'scout', 'all'])
  for (const id of ids('')) {
    const text = '请＠' + id + '，确认'
    assert.deepEqual(mentionedNames(text), [id])
    const recipients = Room.prototype.recipients.call({ state: { members } }, 'user', [], text)
    if (id === 'scout') assert.deepEqual(recipients, ['scout-1', 'scout-2'])
    else if (id === 'all')
      assert.deepEqual(recipients, ['coordinator', 'verifier', 'scout-1', 'scout-2', 'docs-'])
    else assert.deepEqual(recipients, [id])
  }
  members['scout-1'].status = 'retired'
  members['scout-2'].status = 'retired'
  assert.deepEqual(ids('scout'), [])
})
