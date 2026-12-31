// This function is also serialized into the in-memory DevTools module.
// Keep the HTTP header allowlists separate from exact body field matching.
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
      if (/[\r\n]|\b(?:bearer|basic)\s|https?:\/\/|[?@]|[a-z0-9_-]{40}/i.test(value)) continue
      if (/(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|cookie|session[-_]?id)\s*[:=]/i.test(value)) continue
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
  // Read the selected Network record only. Never fetch or replay the URL.
  const masked = '[已隐藏]'
  const normalize = (name) => name.toLowerCase().replace(/[-_]/g, '')
  const fieldsToMask = new Set([
    'password', 'passwd', 'pwd', 'passphrase', 'oldPassword', 'newPassword', 'confirmPassword',
    'token', 'accessToken', 'refreshToken', 'idToken', 'authToken', 'jwt',
    'apiKey', 'secretKey', 'accessKeySecret', 'appSecret', 'clientSecret',
    'authorization', 'credential', 'credentials', 'bearerToken',
    'cookie', 'setCookie', 'sessionToken', 'sessionId', 'privateKey', 'privateKeyPem',
    'captcha', 'verifyCode', 'verificationCode', 'smsCode', 'otp',
    '密码', '密钥', '私钥', '令牌', '验证码',
  ].map(normalize))
  const sensitiveField = (name) => typeof name === 'string' && fieldsToMask.has(normalize(name))
  function redactText(text) {
    return text
      .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, masked)
      .replace(/\bBearer[ \t]+[a-z0-9._~+\/-]+=*/gi, masked)
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, masked)
      .replace(/^([ \t]*(?:authorization|cookie|set-cookie)[ \t]*:)[^\r\n]*/gim, '$1 ' + masked)
      .replace(/(?<![\w.-])(["']?([\w-]{1,80}|密码|令牌|密钥|私钥|验证码)["']?[ \t]*[:=][ \t]*)(?!\/\/)("(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[^\s&,;]+)/g,
        (all, label, name, value) => {
          if (!sensitiveField(name)) return all
          const quote = /^["']/.test(value) ? value[0] : ''
          return label + quote + masked + quote
        })
  }
  function params(entries) {
    // Keep duplicate fields in order. Treat user[password] as a nested field.
    return Array.from(entries, ([key, value]) => [
      key,
      key.split(/[.[\]]/).some(sensitiveField) ? masked : redactText(value),
    ])
  }
  function decode(text, type) {
    if (/application\/x-www-form-urlencoded/i.test(type)) return params(new URLSearchParams(text))
    if (/json/i.test(type) || /^\s*[[{]/.test(text)) {
      try {
        return JSON.parse(text, (key, value, context) => {
          if (sensitiveField(key)) return masked
          // Filter descriptors keep their key, even when the filter selects a credential.
          if (value && typeof value === 'object' &&
              (sensitiveField(value.key) || sensitiveField(value.name))) {
            if (Object.hasOwn(value, 'value')) value.value = masked
            if (Array.isArray(value.values)) value.values = value.values.map(() => masked)
          }
          // Large database IDs must survive the round trip through JavaScript.
          if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value))
            return context?.source ?? String(value)
          return typeof value === 'string' ? redactText(value) : value
        })
      } catch {
        // A server can return a plain error message with a JSON content type.
      }
    }
    return redactText(text)
  }
  const binary = (type) => /^(?:image\/(?!svg)|audio\/|video\/|font\/|application\/(?:octet-stream|pdf|zip|gzip|wasm|x-protobuf|protobuf))/i.test(type)
  if (u.search) detail.query = params(u.searchParams)
  const requestType = req.requestHeaders?.().find(h => /^content-type$/i.test(h.name))?.value || ''
  if (/^multipart\/form-data/i.test(requestType)) {
    try {
      const fields = await req.formParameters()
      if (!Array.isArray(fields)) throw Error()
      detail.payload = params(fields.map(({ name, value }) => [name, value ?? '']))
      detail.payloadNote = '仅引用表单文本，不含上传文件'
    } catch {
      detail.payloadNote = '无法读取上传表单，文件未引用'
    }
  } else if (binary(requestType) || /^multipart\//i.test(requestType)) {
    detail.payloadNote = '文件或二进制请求体未引用'
  } else if (method === 'GET' || method === 'HEAD') {
    detail.payloadNote = '无请求体'
  } else {
    try {
      const raw = await req.requestFormData()
      if (raw == null || raw === '') detail.payloadNote = '无请求体'
      else detail.payload = decode(raw, requestType)
    } catch {
      detail.payloadNote = '无法读取请求体'
    }
  }

  const responseType = req.mimeType || detail.responseHeaders['content-type'] || ''
  if (!req.finished) detail.responseNote = '引用时请求尚未结束'
  else if (method === 'HEAD' || [204, 205, 304].includes(detail.httpStatus))
    detail.responseNote = '无响应正文'
  else if (binary(responseType)) detail.responseNote = '二进制响应未引用'
  else {
    try {
      const content = await req.requestContentData()
      if (content?.isTextContent === false) detail.responseNote = '二进制响应未引用'
      else {
        const text = content?.text
        if (typeof text !== 'string') detail.responseNote = '无法读取响应正文'
        else if (!text) detail.responseNote = '无响应正文'
        else {
          detail.responseBody = decode(text, responseType)
          const code = detail.responseBody?.code
          if (Number.isSafeInteger(code) && Math.abs(code) < 100000) detail.businessCode = code
        }
      }
    } catch {
      detail.responseNote = '无法读取响应正文'
    }
  }
  return detail
}
