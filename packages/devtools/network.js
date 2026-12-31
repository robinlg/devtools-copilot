import { requestTarget, snapshot } from '../core/quote.mjs'
import { summarize } from './request.js'

// Serialized into the Network panel. Store weak references to the actual
// requests so two calls to the same URL can never highlight each other.
function networkLinks(summarize, pageOrigin, allowSummary) {
  const links = new Map()
  // Key events inside the DevTools frame do not bubble to the host window.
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
    const context = { urls: [], allowSummary }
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
export function customize(source, site, title = '添加到当前会话', allowSummary = false) {
  const anchor = 'createAiButtonIfAvailable(){',
    i = source.indexOf(anchor)
  const tail = i < 0 ? null : source.slice(i, i + 1200).match(/(\w+)\.appendChild\((\w+)\),\1\}\}/)
  if (!tail) throw Error('当前 DevTools 模块与插件不兼容，请更新插件')
  const old = source.slice(i, i + tail.index + tail[0].length)
  if (!old.includes('drjones.network-floating-button')) throw Error('DevTools 按钮版本已变更')
  const setup = `const devtoolsNetworkQuote=(()=>{
    ${requestTarget}
    ${snapshot}
    return (${networkLinks})(${summarize},${JSON.stringify(site)},${allowSummary === true})
  })();\n`
  const handler =
    'devtoolsNetworkQuote(this).catch(e=>parent.postMessage({type:"web-devtool:error",message:e.message},"*"))'
  const next = old
    .replace(/if\(.*?\)\{(?:let|const) \w+=.*?,(\w+)=document/, '{const $1=document')
    .replace(/\w+\.title\(\)/, () => JSON.stringify(title))
    .replace(/this\.select\(\),\w+\.execute\(\)/, () => handler)
  if (
    !next.includes(handler) ||
    next.includes('drjones.network-floating-button') ||
    next.includes('e.title()')
  )
    throw Error('DevTools 按钮版本已变更')
  return setup + source.replace(old, () => next)
}
