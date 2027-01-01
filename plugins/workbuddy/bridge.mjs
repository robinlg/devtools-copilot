// WorkBuddy exposes a snapshot of recent traffic, not a CDP event stream.
// Project completed requests onto a single Network target, with lazy body reads.
export async function connectNetwork({ run, viewId, site, asset, enabled, onNavigation }, end) {
  const records = new Map()
  let closed = false, timer, notify, generation
  const cdp = async (method, params = {}) => {
    if (closed || !enabled()) throw Error('浏览器连接已关闭')
    const reply = await run('cdp', { viewId, method, params })
    if (closed || !reply?.ok || !reply.result || reply.truncated) throw Error('浏览器未提供完整数据')
    return reply.result
  }
  const { frameTree: { frame } } = await cdp('Page.getFrameTree')
  if (new URL(frame.url).origin !== site) throw Error('页面已变化')
  const start = (await cdp('Runtime.evaluate', {
    expression: 'performance.timeOrigin', returnByValue: true,
  })).result.value
  if (!Number.isFinite(start)) throw Error('页面加载中')

  const emit = (method, params) => notify({ method: 'Network.' + method, params })
  const valid = page => page?.ok && page.viewId === viewId && page.url === frame.url &&
    page.recordingSince === generation
  const stop = () => {
    closed = true
    clearTimeout(timer)
  }
  async function poll() {
    if (closed) return
    try {
      if (!enabled()) throw Error()
      const page = await run('network', { action: 'list', viewId, limit: 200 })
      if (closed) return
      generation ??= page?.recordingSince
      if (!valid(page)) {
        if (page?.ok && page.viewId === viewId) onNavigation?.()
        throw Error()
      }
      const current = new Set(page.requests.map(r => r.requestId))
      for (const id of records.keys()) if (!current.has(id)) records.delete(id)
      const ready = page.requests.filter(r => r.requestId && Number.isFinite(r.startedAt) &&
        /^https?:\/\//i.test(r.url) && (r.failed || Number.isFinite(r.durationMs)) && !records.has(r.requestId))
      ready.sort((a, b) => a.startedAt - b.startedAt)
      for (const r of ready) {
        if (closed || !enabled()) break
        const { requestId, method, url, startedAt, status, mimeType, resourceType } = r
        const info = await run('network', { action: 'detail', viewId, requestId, maxBodyBytes: 1 })
        if (closed) return
        const d = info?.detail
        if (!valid(info) || d?.request?.requestId !== requestId || d.request.url !== url ||
            d.request.method !== method || d.request.startedAt !== startedAt) continue
        const timestamp = (startedAt - start) / 1000
        const common = { requestId, loaderId: frame.loaderId, frameId: frame.id, type: resourceType || 'Other' }
        const hasPostData = !['GET', 'HEAD'].includes(method)
        records.set(requestId, r)
        emit('requestWillBeSent', { ...common, documentURL: frame.url, timestamp, wallTime: startedAt / 1000,
          request: { url, method, headers: d.requestHeaders || {}, hasPostData }, initiator: { type: 'other' } })
        const finish = timestamp + (r.durationMs || 0) / 1000
        if (r.failed) {
          emit('loadingFailed', { requestId, timestamp: finish, type: common.type, errorText: '请求失败' })
          continue
        }
        emit('responseReceived', { ...common, timestamp: finish, response: {
          url, status, statusText: r.statusText || '', mimeType: mimeType || '', headers: d.responseHeaders || {},
        } })
        emit('loadingFinished', { requestId, timestamp: finish, encodedDataLength: r.encodedDataLength || 0 })
      }
    } catch {
      if (!closed) { stop(); end() }
    }
    if (!closed) timer = setTimeout(poll, 650)
  }
  return {
    asset,
    subscribe(fn) { notify = fn },
    async send({ method, params }) {
      if (method === 'Network.enable') {
        const result = await cdp(method)
        timer ??= setTimeout(poll, 100)
        return result
      }
      if (method === 'Page.getResourceTree' || method === 'Page.getFrameTree') return cdp(method)
      // Never proxy arbitrary CDP calls from the frontend.
      const requestId = params?.requestId
      const r = records.get(requestId)
      if (r && ['Network.getRequestPostData', 'Network.getResponseBody'].includes(method)) {
        const page = await run('network', { viewId, action: 'list', limit: 200 })
        if (!valid(page) || !page.requests.some(item => item.requestId === requestId &&
          item.url === r.url && item.startedAt === r.startedAt && item.method === r.method)) throw Error('请求已过期')
        const result = await cdp(method, { requestId })
        if (Buffer.byteLength(result.body ?? result.postData ?? '') > 65536) throw Error('正文超过 64 KiB')
        return result
      }
      throw Error('此面板仅支持查看网络请求')
    },
    close: stop,
  }
}
