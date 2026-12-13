import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import test, { after, before } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from './fixture.js'

let browser
before(async () => {
  const executablePath = process.env.DSH_POD_CHROME
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
})
after(async () => browser?.close())

test('Harness restores the roster row, focus and position after opening another member deep in a conversation', async (t) => {
  const { page, room, open, button } = await fixture(t, browser, true)
  room.setDispatchPaused(true)
  await room.spawnWorkers({ id: 'review', count: 40, brief: '测试检索排序' })
  for (let i = 0; i < 85; i++) room.post('coordinator', ['review-40'], '验证 ' + i, { wake: false })
  await open()
  const panel = page.locator('.dsh-pod-panel')
  const top = () => panel.evaluate((node) => node.scrollTop)
  const row = page.locator('.pod-directory .pod-member').last()
  const detail = page.locator('.pod-detail h3')
  await button('成员').click()
  await row.focus()
  const scrolled = await top()
  assert.ok(scrolled > 1500)
  await row.press('Enter')
  assert.equal(await detail.textContent(), 'review-40')
  assert.equal(await top(), 0)
  await page.locator('.pod-detail .pod-post .pod-name').last().click()
  assert.equal(await detail.textContent(), 'coordinator')
  assert.equal(await top(), 0)
  await button('返回').click()
  assert.equal(await top(), scrolled)
  assert.ok(await row.evaluate((el) => el === document.activeElement))
  await row.press('Enter')
  await detail.press('Escape')
  assert.ok(await row.evaluate((el) => el === document.activeElement))
  assert.equal(await top(), scrolled)
  await button('40 排队中').click()
  assert.equal(await page.locator('.pod-directory select').inputValue(), 'queued')
  assert.equal(await page.locator('.pod-member').count(), 40)
})

for (const native of [true, false]) {
  const surface = native ? 'Harness renderer' : 'standalone web'
  test(
    surface + ' previews group delivery, flags retries and filters paused members without losing the draft',
    async (t) => {
      const { room, page, button, open } = await fixture(t, browser, native)
      room.setDispatchPaused(true)
      await room.spawnWorkers({ id: 'review', count: 12, brief: '核对样本' })
      for (let i = 1; i <= 6; i++) room.emitData('member', { id: 'review-' + i, status: 'paused' })
      await page.setViewportSize({ width: 340, height: 700 })
      await open()
      const input = page.locator(native ? '.pod-compose textarea' : '#message')
      const preview = page.locator('.pod-address details')
      const draft = '请 @review 核对变更'
      await input.fill(draft)
      await preview.locator('summary').click()
      await page.waitForFunction(
        (input) => {
          const rect = input.form.getBoundingClientRect()
          return rect.top >= -1 && rect.bottom <= innerHeight + 1
        },
        await input.elementHandle(),
      )
      assert.equal(await preview.locator('summary').textContent(), '通知 12 名收件人')
      const names = (await preview.locator('div').innerText()).split('\n')
      assert.equal(names.length, 12)
      assert.equal(names[0], '@review-1 · 已暂停')
      assert.equal(names.at(-1), '@review-12')
      const warning = page.locator(native ? '.pod-send-row [role="status"]' : '#send-hint')
      assert.match(await warning.textContent(), /发送将重试失败轮次 · 6 名成员/)
      await button('已暂停 · 6 名成员').click()
      const filter = page.locator(native ? '.pod-directory select' : '#directory-status')
      assert.equal(await filter.inputValue(), 'paused')
      assert.equal(await page.locator(native ? '.pod-member' : '#directory .person').count(), 6)
      await button('留言板').click()
      assert.equal(await input.inputValue(), draft)
      room.emitData('member', { id: 'review-1', status: 'waiting' })
      await button('已暂停 · 5 名成员').waitFor()
      assert.match(await warning.textContent(), /发送将重试失败轮次 · 5 名成员/)
      await input.fill('请 @review-1 核对')
      await preview.waitFor({ state: 'hidden' })
      assert.match(await page.locator('.pod-address label').textContent(), /通知 @review-1/)
      assert.doesNotMatch(await warning.textContent(), /重试/)
    },
  )

  test(surface + ' opens the recipient and lazily expands broadcast targets', async (t) => {
    const { room, page, feed, button, open } = await fixture(t, browser, native)
    room.setDispatchPaused(true)
    await room.spawnWorkers({ id: 'review', count: 32, brief: '核对样本', fork: 'coordinator' })
    const one = room.post('coordinator', ['review-1'], '第一组样本', { wake: false })
    const many = room.post('user', ['review'], '交叉检查', { wake: false })
    const quoted = room.post('coordinator', [], '发给 ＠review-1，另见 @review-10', { wake: false })
    const other = room.post('coordinator', [], '发给 @review-10', { wake: false })
    await open()
    const row = (post) => feed.locator('[data-post="' + post.n + '"]')
    const heading = page.locator(native ? '.pod-detail h3' : '#detail-title')
    const back = button(native ? '返回' : '关闭成员详情')
    const direct = row(one).getByRole('button', { name: '查看成员 @review-1', exact: true })
    await direct.press('Enter')
    await heading.waitFor()
    assert.equal(await heading.textContent(), 'review-1')
    await back.click()
    assert.ok(await direct.evaluate((node) => node === document.activeElement))
    const route = row(many).locator('.pod-recipients')
    assert.equal(await route.locator('button').count(), 0)
    await route.locator('summary').click()
    const target = route.getByRole('button', { name: '查看成员 @review-32', exact: true })
    await target.waitFor()
    assert.equal(await route.locator('button').count(), 32)
    await target.click()
    assert.equal(await heading.textContent(), 'review-32')
    await button('分叉自 @coordinator').click()
    assert.equal(await heading.textContent(), 'coordinator')
    await back.click()
    assert.ok(await route.evaluate((node) => node.contains(document.activeElement)))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.locator(native ? '.pod-tools input' : '#search').fill('@review-1')
    await row(quoted).locator('mark').waitFor()
    assert.deepEqual(await row(quoted).locator('mark').allTextContents(), ['＠review-1'])
    assert.equal(await row(one).count(), 1)
    assert.equal(await row(other).count(), 0)
  })

  test(
    surface + ' retries a post after a lost acknowledgement without waking its recipient twice',
    async (t) => {
      const { page, room, open, feed } = await fixture(t, browser, native)
      room.setDispatchPaused(true)
      await page.addInitScript(() => {
        const send = window.fetch.bind(window)
        let drop = true
        window.fetch = async (url, init) => {
          const response = await send(url, init)
          if (drop && String(url).endsWith('/control') && response.ok) {
            drop = false
            throw new TypeError('Missing confirmation')
          }
          return response
        }
      })
      await open()
      const input = page.locator(native ? '.pod-compose textarea' : '#message')
      const text = '保留同分结果顺序'
      const messages = () => room.inboxes.get('coordinator').filter((p) => p.text === text)
      await input.fill(text)
      await input.press('Control+Enter')
      await feed.getByText(text, { exact: true }).waitFor()
      await page
        .getByText(/未收到发送确认/)
        .first()
        .waitFor()
      assert.equal(await input.inputValue(), text)
      await input.press('Control+Enter')
      await page.waitForFunction((el) => el.value === '', await input.elementHandle())
      assert.equal(messages().length, 1)
      await input.fill(text)
      await input.press('Control+Enter')
      await page.waitForFunction((el) => el.value === '', await input.elementHandle())
      assert.equal(messages().length, 2)
    },
  )

  test(surface + ' preserves search, drafts and the selected post across live handoffs', async (t) => {
    const { page, room, open, button, feed } = await fixture(t, browser, native)
    await room.spawnWorkers({ id: 'indexer', group: 'search', brief: '排序测试' })
    const post = (text) => room.post('indexer', ['verifier'], text, { wake: false })
    for (let i = 0; i < 165; i++) post('证据 ' + i)
    room.post('user', ['indexer'], 'private note', { private: true, wake: false })
    const hit = post('复核 [边界]. <img src="no">')
    for (let i = 0; i < 90; i++) post('已复核 ' + i)
    await open()
    const input = page.locator(native ? '.pod-compose textarea' : '#message')
    const search = page.locator(native ? '.pod-tools input' : '#search').first()
    const send = page.locator(native ? '.pod-compose [type=submit]' : '#composer button.primary')
    await input.fill('请 @')
    assert.ok(await send.isDisabled())
    await input.fill('请 @indexer 和 ＠')
    assert.ok(await send.isDisabled())
    await input.fill('请 @ind')
    await input.press('Enter')
    assert.equal(await input.inputValue(), '请 @indexer ')
    await input.fill('请 @indexer 测试')
    await search.fill('[边界].')
    await feed.locator('mark').first().waitFor()
    assert.equal(await feed.locator('img').count(), 0)
    await button('查看上下文 #' + hit.n).click()
    const selected = feed.locator('article[aria-current=true]')
    assert.equal(await selected.getAttribute('data-post'), String(hit.n))
    assert.equal(await feed.locator('article').count(), 25)
    const position = () =>
      selected.evaluate(
        (row) => row.getBoundingClientRect().top - row.parentElement.getBoundingClientRect().top,
      )
    const before = await position()
    assert.ok(before >= 0 && before < (await feed.evaluate((el) => el.clientHeight)))
    assert.doesNotMatch(await feed.innerText(), /private note/)
    post('又一条 [边界].')
    await button(/加载后续留言.*79/).waitFor()
    assert.equal(await position(), before)
    await button(/加载后续留言/).click()
    assert.equal(await feed.locator('article').count(), 65)
    await button('返回搜索结果').click()
    assert.equal(await search.inputValue(), '[边界].')
    assert.equal(await feed.locator('article').count(), 1)
    await button(/1 条新留言/).click()
    assert.equal(await feed.locator('article').count(), 2)
    assert.equal(await input.inputValue(), '请 @indexer 测试')
    await button('暂停调度').click()
    await button('恢复调度').waitFor()
    await input.press('Control+Enter')
    await page.waitForFunction((el) => el.value === '', await input.elementHandle())
    await button('清除筛选').click()
    await feed.getByText('请 @indexer 测试').waitFor()
    assert.deepEqual(room.state.posts.at(-1).to, ['indexer'])
    assert.equal(room.state.members.indexer.status, 'queued')
    await button('恢复调度').click()
    await button('暂停调度').waitFor()
  })

  test(
    surface + ' limits conversation searches to the open member and holds earlier direct messages',
    async (t) => {
      const { page, room, open, button, feed } = await fixture(t, browser, native)
      await room.spawnWorkers({ id: 'indexer', brief: '检查排序' })
      const direct = (id, text) => room.post('user', [id], text, { private: true, wake: false })
      const old = direct('indexer', '复核 [边界]. <img> 私信')
      direct('coordinator', '复核 [边界]. 协调者专用')
      for (let n = 0; n < 100; n++) direct('indexer', '内部记录 ' + n)
      room.post('indexer', ['coordinator'], '公开报告 [边界].', { wake: false })
      await open()
      assert.doesNotMatch(await feed.innerText(), /专用|私信|内部记录/)
      await feed.getByRole('button', { name: 'indexer', exact: true }).first().click()
      const conversation = page.getByRole('region', { name: '成员对话' })
      const search = conversation.getByRole('searchbox')
      const rows = conversation.locator('article')
      await search.fill('[边界].')
      await conversation.locator('mark').first().waitFor()
      assert.equal(await rows.count(), 2)
      assert.equal(await conversation.locator('img').count(), 0)
      await conversation.getByRole('button', { name: '仅看私信' }).click()
      assert.equal(await rows.count(), 1)
      assert.equal(await rows.first().getAttribute('data-post'), String(old.n))
      await search.fill('')
      await conversation.getByRole('button', { name: /加载更早记录/ }).click()
      assert.equal(await rows.count(), 101)
      direct('indexer', '新私信')
      await conversation.getByRole('button', { name: /1 条新留言/ }).waitFor()
      assert.equal(await rows.count(), 101)
      await conversation.getByRole('button', { name: /1 条新留言/ }).click()
      await conversation.getByText('新私信').waitFor()
      await button(native ? '返回' : '关闭成员详情').click()
      await feed.getByRole('button', { name: 'coordinator', exact: true }).first().click()
      await conversation.getByText(/协调者专用/).waitFor()
      assert.doesNotMatch(await conversation.innerText(), /内部记录|新私信/)
      assert.equal(await search.inputValue(), '')
    },
  )

  test(surface + ' reads tool input before answering and removes it after resolution', async (t) => {
    const { page, room, open, button } = await fixture(t, browser, native)
    room.runner = async ({ member }) => {
      await room.permission(member.id, {
        toolCall: { title: '是否允许？', rawInput: '汉'.repeat(23_999) + '🐋' + 'a'.repeat(24_000) + 'end' },
        options: [
          { optionId: 'allow', name: '本次允许' },
          { optionId: 'reject', name: '拒绝' },
        ],
      })
      return '{"actions":[]}'
    }
    room.post('user', ['coordinator'], '检查工具输入')
    await open()
    const preview = page.locator(native ? '.pod-request pre' : '.request pre')
    await preview.waitFor()
    assert.equal((await preview.textContent()).length, 23_999)
    await button('下一页').click()
    await page.getByText(/^🐋/).waitFor()
    await button('下一页').click()
    await page.getByText('aend', { exact: true }).waitFor()
    assert.equal(room.approvals.size, 1)
    await button('拒绝').click()
    await preview.waitFor({ state: 'detached' })
    assert.equal(Object.values(room.state.requests)[0].choice, 'reject')
    assert.equal(room.approvals.size, 0)
  })

  test(surface + ' pages through a member’s trace and exports only shared content', async (t) => {
    const { page, room, open, button, feed } = await fixture(t, browser, native)
    await room.spawnWorkers({ id: 'review', brief: '独立复核' })
    await tick() // The initial empty reply belongs before the 82 trace records.
    room.post('user', ['review'], 'hidden direct message', { private: true, wake: false })
    room.post('review', ['coordinator'], '公开验收通过', { wake: false })
    for (let i = 0; i < 82; i++)
      room.emitData('trace', {
        id: 'review',
        time: Date.now(),
        turn: i,
        text: 'tool-sample-' + i,
        kind: 'tool',
      })
    await open()
    const author = feed.getByRole('button', { name: 'review', exact: true }).first()
    await author.click()
    const details = page.locator(native ? '.pod-detail' : '#detail')
    const history = details.locator('details').filter({ hasText: '轮次记录' }).first()
    await history.locator('summary').click()
    await history.getByText(/tool-sample-81/).waitFor()
    assert.doesNotMatch(await history.innerText(), /tool-sample-1\b/)
    await history.getByRole('button', { name: '加载更早记录' }).click()
    await history.getByText(/tool-sample-2\b/).waitFor()
    await history.getByRole('button', { name: '加载更早记录' }).click()
    await history.getByText(/tool-sample-1\b/).waitFor()
    await button(native ? '返回' : '关闭成员详情').click()
    let report
    if (native) {
      await button('复制报告').click()
      report = await page.locator('.pod-manual-copy textarea').inputValue()
    } else {
      const download = page.waitForEvent('download')
      await button('导出报告').click()
      report = readFileSync(await (await download).path(), 'utf8')
    }
    assert.match(report, /公开验收通过/)
    assert.doesNotMatch(report, /hidden direct message|tool-sample-/)
  })
}
