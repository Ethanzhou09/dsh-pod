import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setImmediate as tick } from 'node:timers/promises'
import { build } from 'esbuild'
import { NativeBoard, registerBoardRoutes } from '../../src/native-board.js'
import { readConfig } from '../../src/config.js'
import { serve } from '../../src/server.js'
import { startRoom } from '../../src/service.js'

const harness = await build({
  entryPoints: [fileURLToPath(new URL('harness.jsx', import.meta.url))],
  write: false,
  bundle: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const renderer = readFileSync(new URL('../../dist/client.js', import.meta.url))

async function hostPanel(page, room, home) {
  const board = new NativeBoard(room)
  const routes = new Map()
  const register = ({ path, fetch }) => routes.set(path, fetch)
  registerBoardRoutes(
    { connection: { fetch: { register } } },
    (id) => (id === 'browser-test' ? board : null),
    home,
  )
  const lifetime = new AbortController()
  await page.route('**/*', async (route) => {
    const source = route.request()
    const { origin, pathname } = new URL(source.url())
    if (origin !== 'https://pod.test') return route.abort()
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<!doctype html><meta charset="UTF-8"><style>body{font:14px sans-serif;margin:0}main{height:100vh}</style>' +
          '<main></main><script src="/harness.js"></script><script src="/client.js"></script>',
      })
    if (pathname === '/harness.js' || pathname === '/client.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: pathname === '/client.js' ? renderer : harness.outputFiles[0].text,
      })
    const handler = routes.get(pathname)
    if (!handler) return route.fulfill({ status: 404 })
    const response = await handler(
      new Request(source.url(), {
        method: 'POST',
        headers: source.headers(),
        body: source.postData(),
        signal: lifetime.signal,
      }),
    )
    if (!lifetime.signal.aborted)
      await route.fulfill({
        status: response.status,
        contentType: 'application/json',
        body: await response.text(),
      })
  })
  // Deliberately exercise the manual copy fallback without touching a system clipboard.
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  return {
    url: 'https://pod.test/',
    close() {
      lifetime.abort()
      board.close()
    },
  }
}

export async function fixture(t, browser, native) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pod-ui-'))
  const errors = []
  const config = readConfig(home)
  const room = startRoom({
    task: '测试检索结果排序',
    sessionId: 'browser-test',
    home,
    cwd: home,
    config,
    runner: async () => '{"actions":[]}',
  })
  let api, page
  t.after(async () => {
    api?.close()
    room.close()
    await page?.close()
    await tick()
    rmSync(home, { recursive: true, force: true })
    assert.deepEqual(errors, [])
  })
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: native ? 360 : 375, height: 854 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => errors.push(error.message))
  api = native ? await hostPanel(page, room, home) : await serve(room)
  if (!native) {
    const origin = new URL(api.url).origin
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
  }
  const feed = page.locator(native ? '.pod-feed' : '#feed')
  async function open() {
    await page.goto(api.url)
    await feed.locator('article').first().waitFor()
  }
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  return { page, room, open, button, feed }
}
