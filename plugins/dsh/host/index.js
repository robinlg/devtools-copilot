import { attach } from './browser.js'
export const inject = ['connection']
export function apply(ctx) {
  const active = new Map()
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/devtools-copilot',
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(req) {
          const reply = (data) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } })
          try {
            if (req.headers.get('content-type') !== 'application/json') throw Error('JSON only')
            const { op, key, site, time, token } = await req.json()
            if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) throw Error('Invalid key')
            if (op === 'stop') {
              ;(await active.get(key))?.close()
              return reply({})
            }
            if (op !== 'attach' || active.has(key) || active.size >= 6)
              throw Error('请先关闭其他工具面板')
            const clear = () => active.delete(key)
            const pending = attach(
              site,
              time,
              clear,
              token ? ctx.get('workBrowserBridge') : null,
              token,
            ).catch((e) => {
              clear()
              throw e
            })
            active.set(key, pending)
            return reply({ url: (await pending).url })
          } catch (e) {
            return reply({ error: e.message.split('\n')[0].slice(0, 130) })
          }
        },
      }),
    'DevTools Copilot routes',
  )
  ctx.effect(
    () => () => {
      for (const b of active.values()) b.then((v) => v.close()).catch(() => {})
      active.clear()
    },
    'DevTools Copilot cleanup',
  )
}
