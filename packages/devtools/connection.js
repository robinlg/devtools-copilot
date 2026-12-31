import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WebSocket } from '../../vendor/ws/wrapper.mjs'
import { serve } from './server.js'

export function validateOrigin(site) {
  const url = new URL(site)
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== site)
    throw Error('请在浏览器打开 HTTP 或 HTTPS 网页')
}

// connect(onClose) supplies asset, send, subscribe and close for one authorized tab.
export async function attachBridge(site, expired, connect, options) {
  validateOrigin(site)
  let attached,
    ended = false
  const bridge = await connect(() => {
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
    }, options)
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

export async function attachLocal(site, time, expired, profile, options) {
  validateOrigin(site)
  if (!Number.isFinite(time)) throw Error('等待页面加载完成后重试')
  if (!profile) throw Error('未提供本机调试配置目录')
  const portFile = await readFile(join(profile, 'DevToolsActivePort'), 'utf8')
  const port = Number(portFile.split('\n')[0])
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
  }, options)
}
