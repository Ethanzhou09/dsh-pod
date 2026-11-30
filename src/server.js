import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const assets = new Map(
  Object.entries({
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],
    '/style.css': ['style.css', 'text/css'],
    '/graph.js': ['graph.js', 'text/javascript'],
    '/fonts/dm-sans.woff2': ['fonts/dm-sans.woff2', 'font/woff2'],
    '/mark.svg': ['mark.svg', 'image/svg+xml'],
    '/state.js': ['../journal-view.js', 'text/javascript'],
  }),
)

function applyCommand(room, action) {
  if (room.state.run.status !== 'active') throw new Error('This mission has ended')
  switch (action.op) {
    case 'post':
      return room.post('user', action.to || ['coordinator'], action.text, {
        private: action.private === true,
      })
    case 'answer':
      return room.answer(action.id, action.choice)
    case 'switch':
      return room.switchMember(action.id, action)
    case 'retire':
      return room.retire(action.id)
    case 'stop':
      return room.end('stopped', 'Stopped by operator')
    default:
      throw new Error('Unknown operation')
  }
}

export async function serve(room, { archive = false } = {}) {
  const token = randomBytes(32).toString('base64url')
  const streams = new Set()
  const broadcast = (event) => {
    const line = JSON.stringify({ event }) + '\n'
    for (const res of streams) {
      if (res.writableLength > 1_000_000) res.destroy()
      else res.write(line)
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
      const snapshot = () => ({ ...room.state, archive, adapters: Object.keys(room.config?.adapters ?? {}) })
      if (req.method === 'GET' && req.url === '/api/state') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(snapshot()))
        return
      }
      if (req.method === 'GET' && req.url === '/api/live') {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        res.write(JSON.stringify({ snapshot: snapshot() }) + '\n')
        if (archive) {
          res.end()
          return
        }
        streams.add(res)
        res.on('close', () => streams.delete(res))
        return
      }
      if (req.method === 'POST' && req.url === '/api/control' && !archive) {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          if (body.length > 100_000) return fail(413, 'Message too large')
        }
        applyCommand(room, JSON.parse(body))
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
    if (!archive) writeFileSync(join(room.directory, 'board.url'), url, { mode: 0o600 })
    return {
      url,
      close() {
        room.off?.('change', broadcast)
        for (const res of streams) res.end()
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
