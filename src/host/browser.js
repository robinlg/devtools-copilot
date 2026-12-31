import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WebSocket, WebSocketServer } from '../../vendor/ws/wrapper.mjs'
import { summarize } from './quote.js'

// Only an origin is needed to identify the attached page. CDP always uses
// the local port of this DSH instance, never a user-provided network endpoint.
export function validateOrigin(site) {
  const url = new URL(site)
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== site)
    throw Error('请在原生浏览器打开 HTTP 或 HTTPS 网页')
}
// Serialized into the Network panel. Store weak references to the actual
// requests so two calls to the same URL can never highlight each other.
function networkLinks(summarize, pageOrigin) {
  const links = new Map()
  // Key events inside the DevTools frame do not bubble to the DSH window.
  window.addEventListener('keydown', event => {
    if (event.key !== 'F12' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) parent.postMessage({ type: 'web-devtool:close' }, '*')
  }, true)
  window.addEventListener('message', async (event) => {
    if (event.source !== parent || event.data?.type !== 'web-devtool:locate') return
    const ref = event.data.ref
    const link = links.get(ref)
    if (!link) return
    const request = link.request.deref()
    const view = link.view.deref()
    let found = false
    try {
      if (request && view?.nodeForRequest(request)) {
        const ui = await import('../../ui/legacy/legacy.js')
        await ui.ViewManager.ViewManager.instance().showView('network')
        const row = view.nodeForRequest(request)
        if (row?.dataGrid) {
          view.revealAndHighlightRequest(request)
          found = true
        }
      }
    } catch {} // The tab or record may have disappeared.
    parent.postMessage({ type: 'web-devtool:located', ref, found }, event.origin)
  })
  return async (node) => {
    const req = node.requestInternal
    const view = node.parentView()
    const context = { urls: [] }
    try {
      const clock = await import('../../models/network_time_calculator/network_time_calculator.js')
      context.base = view.timeCalculator().minimumBoundary()
      context.ranges = clock.calculateRequestTimeRanges(req, context.base)
    } catch {} // Older frontends still provide wall time and total duration.
    try {
      const logs = await import('../../models/logs/logs.js')
      const graph = logs.NetworkLog.NetworkLog.instance().initiatorGraphForRequest(req)
      context.urls = [...graph.initiators]
        .filter((r) => r !== req)
        .reverse()
        .map((r) => r.url())
    } catch {}
    const initiator = req.initiator?.()
    const caller = initiator?.stack?.callFrames?.find((f) => f.url)?.url || initiator?.url
    if (caller) context.urls.push(caller)
    const detail = await summarize(req, pageOrigin, context)
    const ref = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
    if (links.size >= 256) links.delete(links.keys().next().value)
    links.set(ref, { request: new WeakRef(req), view: new WeakRef(view) })
    const owner = location.ancestorOrigins[0]
    if (!owner || owner === 'null') throw Error('无法确认引用接收窗口')
    parent.postMessage({ type: 'web-devtool:quote', ref, detail }, owner)
  }
}
export function customize(source, site) {
  const anchor = 'createAiButtonIfAvailable(){',
    i = source.indexOf(anchor)
  const tail = i < 0 ? null : source.slice(i, i + 1200).match(/(\w+)\.appendChild\((\w+)\),\1\}\}/)
  if (!tail) throw Error('当前 DevTools 模块与插件不兼容，请更新插件')
  const old = source.slice(i, i + tail.index + tail[0].length)
  if (!old.includes('drjones.network-floating-button')) throw Error('DevTools 按钮版本已变更')
  const setup = `const dshNetworkQuote=(${networkLinks})(${summarize},${JSON.stringify(site)});\n`
  const handler =
    'dshNetworkQuote(this).catch(e=>parent.postMessage({type:"web-devtool:error",message:e.message},"*"))'
  const next = old
    .replace(/if\(.*?\)\{(?:let|const) \w+=.*?,(\w+)=document/, '{const $1=document')
    .replace(/\w+\.title\(\)/, '"添加到 DSH 当前会话"')
    .replace(/this\.select\(\),\w+\.execute\(\)/, () => handler)
  if (
    !next.includes(handler) ||
    next.includes('drjones.network-floating-button') ||
    next.includes('e.title()')
  )
    throw Error('DevTools 按钮版本已变更')
  return setup + source.replace(old, () => next)
}
// Reuse Chromium's localized main-menu row, icons and keyboard navigation.
// Enabling can_dock globally would make DevTools lay out another inspected
// page inside the iframe. DSH owns that layout, so only redirect this menu.
export function customizeDock(source) {
  const start = /if\((\w+)\.canDock\(\)\)\{[^{}]*?"location-menu"/.exec(source)
  if (!start) return source
  const tail = source.slice(start.index)
  const handler = /\w+\.once\("AfterDockSideChanged"\)\.then\(\(\)=>(\w+)\.focus\(\)\),\w+\.setDockSide\((\w+)\),(\w+)\.discard\(\)/.exec(tail)
  if (!handler || handler.index > 10000) return source
  const original = tail.slice(0, handler.index + handler[0].length)
  if (!['undock', 'left', 'bottom', 'right'].every(key => original.includes('current-dock-state-' + key)))
    return source
  const [, focus, side, menu] = handler
  const row = original
    .replace('if(' + start[1] + '.canDock())', '')
    .replace(/title=\$\{[^>]+placementOfDevtoolsRelativeToThe[^>]+/, '')
    .replace(/\w+\(\w+\.undockIntoSeparateWindow\)/g,
      'document.documentElement.lang.startsWith("zh") ? "在 DSH 内浮动" : "Float in DSH"')
    .replaceAll(start[1] + '.dockSide()', 'dshDockSide')
    .replace(handler[0], () => `
      ${menu}.discard()
      ${focus}.focus()
      if (['undocked', 'left', 'bottom', 'right'].includes(${side})) {
        dshDockSide = ${side}
        parent.postMessage({type:'web-devtool:dock',side:dshDockSide}, '*')
      }
    `)
  const init = `let dshDockSide = new URLSearchParams(location.search).get('dshDock')
    if (!['undocked', 'left', 'right'].includes(dshDockSide)) dshDockSide = 'bottom'
  `
  return init + source.replace(original, () => row)
}

const listen = (server) =>
  new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + server.address().port))
  })
// Compare the selected document's navigation clock, even when URLs are identical.
// Do not pass URLs, query parameters or page content from the guest to the plugin.
function matches(wsUrl, time) {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl, { handshakeTimeout: 2200 })
    const done = (ok) => {
      clearTimeout(timer)
      ws.terminate()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), 2800)
    ws.on('error', () => done(false))
    ws.once('open', () =>
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: {
            expression: 'performance.timeOrigin',
            returnByValue: true,
            throwOnSideEffect: true,
          },
        }),
      ),
    )
    ws.on('message', (buf) => {
      const msg = JSON.parse(String(buf))
      if (msg.id === 1) done(msg.result?.result?.value === time)
    })
  })
}
export async function attach(site, time, expired, provider, token) {
  validateOrigin(site)
  if (token) {
    if (provider?.version !== 1) throw Error('工作浏览器调试接口不可用，请检查插件版本')
    let attached,
      ended = false
    const bridge = await provider.connect({ token, site }, () => {
      ended = true
      attached?.close()
    })
    try {
      attached = await serve(site, expired, {
        bridge,
        asset: async (file) => {
          const resource = await bridge.asset(file)
          if (!resource) throw Error('资源不可用')
          return { type: resource.type, data: Buffer.from(resource.data, 'base64'), status: 200 }
        },
      })
      if (ended) {
        attached.close()
        throw Error('调试已取消')
      }
      return attached
    } catch (e) {
      bridge.close()
      throw e
    }
  }
  return nativeAttach(site, time, expired)
}
async function nativeAttach(site, time, expired) {
  validateOrigin(site)
  if (!Number.isFinite(time)) throw Error('等待页面加载完成后重试')
  if (!process.env.DSH_WEB_DEVTOOL_PROFILE)
    throw Error('原生浏览器未提供调试通道。可从左侧工作台打开网站，或使用原生调试启动入口。')
  const port = Number(
    (await readFile(join(process.env.DSH_WEB_DEVTOOL_PROFILE, 'DevToolsActivePort'), 'utf8')).split(
      '\n',
    )[0],
  )
  const remote = 'http://127.0.0.1:' + port
  const list = await (await fetch(remote + '/json/list')).json()
  const guests = list.filter(
    (t) => t.type === 'webview' && /^[0-9a-f]{32}$/i.test(t.id) && t.url.startsWith(site + '/'),
  )
  const sockets = guests.map((t) => 'ws://127.0.0.1:' + port + '/devtools/page/' + t.id)
  const valid = await Promise.all(sockets.map((s) => matches(s, time)))
  if (valid.filter(Boolean).length !== 1) throw Error('无法唯一匹配当前标签，等页面加载完成后再试')
  const target = sockets[valid.indexOf(true)]
  return serve(site, expired, {
    target,
    asset: async (file) => {
      const r = await fetch(remote + '/' + file, { redirect: 'error' })
      return {
        status: r.status,
        type: r.headers.get('content-type'),
        data: Buffer.from(await r.arrayBuffer()),
      }
    },
  })
}
async function serve(site, expired, { target, bridge, asset }) {
  const network = customize(
    (await asset('devtools/panels/network/network.js')).data.toString(),
    site,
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
      if (file === 'devtools/entrypoints/main/main.js' && r.status === 200)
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
