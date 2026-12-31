import { requestTarget, snapshot, quoteText } from '../../packages/core/quote.mjs'

const originals = new WeakMap()
const network = 'codebuddy.browser.network'
const headers = (map) => Object.entries(map ?? {}).map(([name, value]) => ({ name, value }))
const requestId = (list) => list.find(h => /^x-request-id$/i.test(h.name))?.value

function pageOrigin(url) {
  const page = new URL(url)
  if (!['http:', 'https:'].includes(page.protocol) || page.username || page.password) throw Error()
  return page.origin
}

// Keep URLs with query strings inside the adapter. Only sanitized labels reach the UI.
export async function listRequests(run) {
  const tabs = await run('codebuddy.browser.listTabs')
  if (!tabs?.ok || !Array.isArray(tabs.tabs)) throw Error()
  const pages = tabs.tabs.filter(t => t.viewId && /^https?:\/\//i.test(t.url))
  const lists = await Promise.all(pages.map(async tab => {
    try {
      const page = await run(network, { action: 'list', viewId: tab.viewId, limit: 200 })
      if (!page?.ok || page.viewId !== tab.viewId || !Array.isArray(page.requests)) return
      const origin = pageOrigin(page.url)
      const rows = []
      for (const r of page.requests) {
        if (!r?.requestId || !Number.isFinite(r.startedAt)) continue
        try {
          const { cleanPath, u } = requestTarget(r.url, r.method)
          const row = {
            viewId: page.viewId, origin, generation: page.recordingSince,
            id: r.requestId, method: r.method, time: r.startedAt,
            host: u.host, target: u.host + cleanPath, path: cleanPath, status: r.status, failed: !!r.failed,
            duration: r.durationMs, type: r.resourceType,
          }
          originals.set(row, r.url)
          rows.push(row)
        } catch {} // Skip unsupported schemes, sign-in endpoints and malformed URLs.
      }
      return rows
    } catch {} // A tab can disappear during enumeration.
  }))
  const rows = lists.filter(Boolean).flat().sort((a, b) => b.time - a.time)
  return { rows, pages: pages.length, unavailable: lists.filter(x => !x).length }
}

export async function readQuote(run, row) {
  if (!originals.has(row)) throw Error('unknown')
  const result = await run(network, {
    action: 'detail', viewId: row.viewId, requestId: row.id, maxBodyBytes: 65536,
  })
  const d = result?.detail
  const r = d?.request
  if (!result?.ok || !r || result.viewId !== row.viewId || pageOrigin(result.url) !== row.origin ||
      result.recordingSince !== row.generation || r.requestId !== row.id ||
      r.url !== originals.get(row) || r.method !== row.method || r.startedAt !== row.time) throw Error('stale')

  const sent = headers(d.requestHeaders)
  const received = headers(d.responseHeaders)
  const data = await snapshot({
    url: r.url, method: r.method, status: r.status, pageOrigin: row.origin,
    wallTime: r.startedAt / 1000, elapsedMs: r.durationMs, mimeType: r.mimeType,
    requestId: requestId(sent) || requestId(received) || '',
    requestHeaders: sent, responseHeaders: received,
    finished: Number.isFinite(r.durationMs) || typeof d.body === 'string',
    payloadNote: ['GET', 'HEAD'].includes(r.method) ? undefined : 'IDE 未提供请求体',
    // Never try to parse or quote a partial document, or expose raw host error messages.
    responseNote: r.failed ? '请求失败' : d.bodyTruncated ? '超过 64 KiB，已省略响应正文'
      : d.bodyBase64 ? '二进制响应未引用' : d.bodyError ? '无法读取响应正文' : undefined,
    readResponse: () => ({ text: d.body }),
  })
  return formatQuote(data)
}

export function formatQuote(data) {
  if (data.summaryOnly) return quoteText(data)
  // Derive the example solely from the filtered snapshot, never from the raw URL.
  const query = new URLSearchParams(data.query).toString()
  const url = data.site + data.path + (query ? '?' + query : '')
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
  const flags = Object.entries(data.requestHeaders)
    .filter(([name]) => name === 'accept' || name === 'content-type')
    .map(([name, value]) => '-H ' + quote(name + ': ' + value))
  const curl = ['curl', '--globoff', '-X', data.method, ...flags, quote(url)].join(' ')
  return quoteText(data, curl)
}
