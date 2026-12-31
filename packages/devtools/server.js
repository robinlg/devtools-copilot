import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from '../../vendor/ws/wrapper.mjs'
import { customize } from './network.js'

const listen = (server) =>
  new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + server.address().port))
  })

export async function serve(site, expired, { target, bridge, asset }, { title, customizeDock, allowSummary } = {}) {
  const network = customize(
    (await asset('devtools/panels/network/network.js')).data.toString(),
    site,
    title,
    allowSummary,
  )
  const base = '/' + randomUUID() + '/'
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' || req.headers.host !== host || !req.url.startsWith(base))
        return res.writeHead(404).end()
      const file = req.url.slice(base.length).split('?')[0]
      if (!/^devtools\/[a-zA-Z0-9_./-]+$/.test(file) || file.includes('..'))
        return res.writeHead(404).end()
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      if (file === 'devtools/panels/network/network.js')
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(network)
      const r = await asset(file)
      if (customizeDock && file === 'devtools/entrypoints/main/main.js' && r.status === 200)
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(customizeDock(r.data.toString()))
      res.writeHead(r.status, { 'Content-Type': r.type || 'application/octet-stream' }).end(r.data)
    } catch {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    }
  })
  const origin = await listen(server),
    host = new URL(origin).host
  const relay = new WebSocketServer({ noServer: true })
  let client,
    upstream,
    closed = false
  const close = () => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    client?.terminate()
    upstream?.terminate()
    bridge?.close()
    relay.close()
    server.close()
    server.closeAllConnections()
    expired()
  }
  const timer = setTimeout(close, 30000)
  server.on('upgrade', (req, sock, head) => {
    if (
      closed ||
      client ||
      req.url !== base + 'target' ||
      req.headers.host !== host ||
      req.headers.origin !== origin
    )
      return sock.destroy()
    relay.handleUpgrade(req, sock, head, (ws) => {
      client = ws
      clearTimeout(timer)
      if (bridge) {
        const send = (packet) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(packet))
        }
        ws.on('error', close)
        ws.on('close', close)
        bridge.subscribe(send)
        ws.on('message', (buf) => {
          let msg
          try {
            msg = JSON.parse(String(buf))
          } catch {
            return close()
          }
          const { id, sessionId } = msg
          if (!Number.isSafeInteger(id) || typeof msg.method !== 'string') return close()
          bridge.send(msg).then(
            (result) => send({ id, sessionId, result: result ?? {} }),
            (e) => send({ id, sessionId, error: { code: -32000, message: e.message } }),
          )
        })
        return
      }
      upstream = new WebSocket(target, { handshakeTimeout: 3000 })
      ws.pause()
      upstream.on('open', () => ws.resume())
      for (const [src, dest] of [
        [ws, upstream],
        [upstream, ws],
      ]) {
        src.on('error', close)
        src.on('close', close)
        src.on('message', (buf, binary) => {
          if (dest.readyState === WebSocket.OPEN) dest.send(buf, { binary })
        })
      }
    })
  })
  return {
    url: origin + base + 'devtools/devtools_app.html?ws=' + host + base + 'target&panel=network',
    close,
  }
}
