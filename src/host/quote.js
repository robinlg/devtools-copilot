// This function is also serialized into the in-memory DevTools module.
// Never copy arbitrary header sets, query strings, bodies or page text into a draft.
export async function summarize(req, pageOrigin, context = {}) {
  const u = new URL(req.url())
  const method = req.requestMethod
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    u.username ||
    u.password ||
    !/^[A-Z][A-Z0-9-]{0,30}$/.test(method)
  )
    throw Error('仅支持不含账号密码的 HTTP(S) 请求')
  let path
  try {
    path = decodeURIComponent(u.pathname)
  } catch {
    throw Error('请求路径编码异常，已跳过引用')
  }
  const sensitive =
    /log[-_]?in|log[-_]?out|sign[-_]?in|auth|passwd|password|captcha|token|session|credential|secret|otp|sms|verify.?code|verification|sso|private.?key|reset.?pwd|change.?pwd|access.?key|api.?key|two.?factor|mfa|register|license/i
  if (sensitive.test(path)) throw Error('已排除可能含登录信息、安全凭据或验证码的请求')
  const sanitize = (path) =>
    path
      .split('/')
      .map((s) =>
        /^[a-zA-Z][a-zA-Z0-9_.-]{0,55}$/.test(s) &&
        !/[a-f\d]{14,}/i.test(s) &&
        !/[A-Z0-9a-z]{25,}/.test(s)
          ? s
          : s
            ? '[id]'
            : '',
      )
      .join('/')
      .slice(0, 240)
  const cleanPath = sanitize(path)
  function headers(list, response) {
    const allowed = response
      ? /^(content-type|content-length|content-encoding|cache-control|date|vary|access-control-allow-(headers|methods)|retry-after)$/i
      : /^(accept|accept-encoding|content-type|content-length|user-agent|sec-fetch-(site|mode|dest))$/i
    const result = {}
    for (const { name, value } of Array.isArray(list) ? list : []) {
      if (!allowed.test(name) || typeof value !== 'string' || value.length > 300) continue
      if (/[\r\n]|bearer\s|https?:\/\/|[?@]|[a-z0-9_-]{40}/i.test(value)) continue
      result[name.toLowerCase()] = value
    }
    return result
  }
  const chain = []
  for (const raw of (context.urls || []).slice(-10)) {
    try {
      const source = new URL(raw)
      if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password)
        continue
      const path = decodeURIComponent(source.pathname)
      if (sensitive.test(path)) continue
      const url = source.origin + sanitize(path)
      if (url !== chain.at(-1)) chain.push(url)
    } catch {} // Discard malformed initiator URLs.
  }
  if (chain.at(-1) !== u.origin + cleanPath) chain.push(u.origin + cleanPath)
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
  const okId =
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-f\d]{32})$/i.test(id)
  const time =
    typeof req.pseudoWallTime === 'function'
      ? req.pseudoWallTime(req.issueTime())
      : typeof req.wallTime === 'function'
        ? req.wallTime()
        : req.wallTime
  const detail = {
    pageOrigin,
    site: u.origin,
    method,
    path: cleanPath,
    requestHeaders: headers(req.requestHeaders?.(), false),
    responseHeaders: headers(req.responseHeaders, true),
    timing,
    chain,
    requestId: okId ? id : null,
    startedAt: time > 1000000000 && time < 1e11 ? new Date(time * 1000).toISOString() : undefined,
    httpStatus: Number(req.statusCode) || 0,
    elapsedMs: req.duration >= 0 ? Math.round(req.duration * 1000) : undefined,
  }
  if (req.finished && req.resourceSize < 524288 && /json/i.test(req.mimeType)) {
    try {
      const { text } = await req.requestContentData()
      if (text && text.length < 524288) {
        const code = JSON.parse(text)?.code
        if (Number.isSafeInteger(code) && Math.abs(code) < 100000) detail.businessCode = code
      }
    } catch {} // Some cached responses have no body. The request metadata is still useful.
  }
  return detail
}
