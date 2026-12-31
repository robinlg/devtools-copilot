import { snapshot } from '../core/quote.mjs'

// Serialized into the DevTools Network panel together with the shared snapshot functions.
export async function summarize(req, pageOrigin, context = {}) {
  const timing = {}
  const ms = (value) => Math.round(value * 10000) / 10
  if (Number.isFinite(context.base)) {
    for (const [name, time] of [
      ['queuedAtMs', req.issueTime?.()],
      ['startedAtMs', req.startTime],
    ]) {
      if (Number.isFinite(time) && time >= 0) timing[name] = ms(time - context.base)
    }
  }
  for (const { name, start, end } of context.ranges || []) {
    if (
      !/^[a-z][a-z-]{0,40}$/.test(name) ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end < start
    )
      continue
    timing[name + 'Ms'] = ms(end - start)
  }
  const id =
    req.requestHeaderValue('X-Request-ID') || req.responseHeaderValue?.('X-Request-ID') || ''
  const time =
    typeof req.pseudoWallTime === 'function'
      ? req.pseudoWallTime(req.issueTime())
      : typeof req.wallTime === 'function'
        ? req.wallTime()
        : req.wallTime
  return snapshot({
    url: req.url(), method: req.requestMethod, pageOrigin, allowSummary: context.allowSummary,
    initiators: context.urls, timing, wallTime: time, elapsedMs: req.duration * 1000,
    requestId: id, status: req.statusCode, finished: req.finished, mimeType: req.mimeType,
    requestHeaders: req.requestHeaders?.() || [], responseHeaders: req.responseHeaders,
    formParameters: () => req.formParameters(),
    readPayload: () => req.requestFormData(),
    readResponse: () => req.requestContentData(),
  })
}
