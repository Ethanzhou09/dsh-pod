import { applyCommand, controlBodyLimit } from './control.js'
import { memberRuntimes } from './runtimes.js'
import { boardEvent, boardSnapshot, tracePage } from './board-data.js'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const assets = new Map(
  Object.entries({
    '/': ['index.html', 'text/html'],
    '/feed.js': ['feed.js', 'text/javascript'],
    '/member-detail.js': ['member-detail.js', 'text/javascript'],
    '/dom.js': ['dom.js', 'text/javascript'],
    '/requests.js': ['requests.js', 'text/javascript'],
    '/app.js': ['app.js', 'text/javascript'],
    '/connection.js': ['connection.js', 'text/javascript'],
    '/journal-view.js': ['../journal-view.js', 'text/javascript'],
    '/style.css': ['style.css', 'text/css'],
    '/graph.js': ['graph.js', 'text/javascript'],
    '/graph.css': ['graph.css', 'text/css'],
    '/mentions.js': ['mentions.js', 'text/javascript'],
    '/trace-reader.js': ['trace-reader.js', 'text/javascript'],
    '/interaction.js': ['interaction.js', 'text/javascript'],
    '/report.js': ['../report.js', 'text/javascript'],
    '/language.js': ['language.js', 'text/javascript'],
    '/mentions.css': ['mentions.css', 'text/css'],
    '/locale.js': ['../desktop/locale.js', 'text/javascript'],
    '/fonts/dm-sans.woff2': ['fonts/dm-sans.woff2', 'font/woff2'],
    '/mark.svg': ['mark.svg', 'image/svg+xml'],
    '/state.js': ['../journal-view.js', 'text/javascript'],
  }),
)

export async function serve(room, { archive = false } = {}) {
  const token = randomBytes(32).toString('base64url')
  const streams = new Map()
  const broadcast = (event) => {
    let full, compact
    for (const [res, { view, initial }] of streams) {
      if (res.writableLength - initial > 1_000_000) res.destroy()
      else if (view === 'board')
        res.write((compact ??= JSON.stringify({ event: boardEvent(event, view) }) + '\n'))
      else res.write((full ??= JSON.stringify({ event }) + '\n'))
    }
  }
  room.on?.('change', broadcast)
  const server = createServer(async (req, res) => {
    const fail = (status, error) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error }))
    }
    try {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      )
      const host = '127.0.0.1:' + server.address().port
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
        return fail(403, 'Invalid origin')
      const asset = assets.get(req.url)
      if (asset && req.method === 'GET') {
        const body = await readFile(new URL('./web/' + asset[0], import.meta.url))
        res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' })
        res.end(body)
        return
      }
      if (req.headers.authorization !== 'Bearer ' + token)
        return fail(401, 'Open the full board link from /pod board')
      if (req.method === 'GET' && req.url === '/api/run') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ id: room.state.run.id, status: room.state.run.status }))
        return
      }
      if (req.method === 'GET' && req.url === '/api/state') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(boardSnapshot(room, archive)))
        return
      }
      if (req.method === 'GET' && (req.url === '/api/live' || req.url === '/api/live?view=board')) {
        const view = req.url === '/api/live' ? undefined : 'board'
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        const first = JSON.stringify({ snapshot: boardSnapshot(room, archive, view) }) + '\n'
        if (archive) {
          res.end(first)
          return
        }
        // The initial snapshot can exceed the slow-client threshold on its
        // own. Limit only the delta backlog while that first write drains.
        const stream = { view, initial: 0 }
        res.write(first, () => {
          stream.initial = 0
        })
        stream.initial = res.writableLength
        streams.set(res, stream)
        res.on('close', () => streams.delete(res))
        return
      }
      if (
        req.method === 'POST' &&
        (req.url === '/api/traces' ||
          (!archive && ['/api/control', '/api/approval', '/api/runtimes'].includes(req.url)))
      ) {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          if (body.length > controlBodyLimit) return fail(413, 'Message too large')
        }
        const payload = JSON.parse(body)
        if (req.url !== '/api/control') {
          const page =
            req.url === '/api/approval'
              ? room.approvalPage(payload)
              : req.url === '/api/runtimes'
                ? await memberRuntimes(room, payload.memberId)
                : tracePage(room, payload)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(page))
          return
        }
        applyCommand(room, payload)
        res.writeHead(204)
        res.end()
        return
      }
      fail(404, 'Unknown route')
    } catch (error) {
      if (!res.headersSent) fail(400, error.message)
      else res.destroy()
    }
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const url = `http://127.0.0.1:${server.address().port}/#${token}`
    if (!archive) {
      const address = join(room.directory, 'board.url')
      writeFileSync(address + '.tmp', url, { mode: 0o600 })
      renameSync(address + '.tmp', address)
    }
    return {
      url,
      close() {
        room.off?.('change', broadcast)
        for (const res of streams.keys()) res.end()
        server.closeAllConnections()
        server.close()
      },
    }
  } catch (error) {
    room.off?.('change', broadcast)
    server.close()
    throw error
  }
}
