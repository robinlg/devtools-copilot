// These two functions also run inside the DevTools frame. Keep them portable.
export function requestTarget(raw, method, allowSummary = false) {
  const u = new URL(raw)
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
  if (sensitive.test(path)) {
    if (!allowSummary) throw Error('已排除可能含登录信息、安全凭据或验证码的请求')
    // Never copy free-form path segments from a credential-bearing URL.
    const segment = /^(?:api|v\d{1,2}|gateway|user-center|auth|oauth2?|log[-_]?(?:in|out)|sign[-_]?in|captcha|token|refresh-token|session|verify-code|password|register|license|get-license|mfa|sso)$/i
    const cleanPath = path.split('/').map(s => !s || segment.test(s) ? s : '[id]').join('/').slice(0, 240)
    return { u, cleanPath, summaryOnly: true }
  }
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
  return { u, cleanPath: sanitize(path) }
}

// Adapters supply timing in milliseconds, wall time in seconds and lazy body readers.
export async function snapshot(req) {
  const { method, wallTime: time, requestId: id } = req
  const { u, cleanPath, summaryOnly } = requestTarget(req.url, method, req.allowSummary === true)
  const elapsedMs = Number.isFinite(req.elapsedMs) && req.elapsedMs >= 0 ? Math.round(req.elapsedMs) : undefined
  const startedAt = time > 1000000000 && time < 1e11 ? new Date(time * 1000).toISOString() : undefined
  if (summaryOnly) {
    // Do not read either body. Omit query, headers, identifiers and initiators too.
    return {
      summaryOnly, pageOrigin: req.pageOrigin, site: u.origin, method, path: cleanPath,
      httpStatus: Number(req.status) || 0, elapsedMs, startedAt,
      payloadNote: '敏感接口，仅引用摘要，已省略参数、请求头和请求体',
      responseNote: '已省略响应头和响应正文',
    }
  }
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
  for (const raw of (req.initiators || []).slice(-10)) {
    try {
      const source = requestTarget(raw, 'GET')
      const url = source.u.origin + source.cleanPath
      if (url !== chain.at(-1)) chain.push(url)
    } catch {} // Discard malformed or sensitive initiator URLs.
  }
  if (chain.at(-1) !== u.origin + cleanPath) chain.push(u.origin + cleanPath)
  const okId =
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-f\d]{32})$/i.test(id)
  const detail = {
    pageOrigin: req.pageOrigin,
    site: u.origin,
    method,
    path: cleanPath,
    requestHeaders: headers(req.requestHeaders, false),
    responseHeaders: headers(req.responseHeaders, true),
    timing: req.timing ?? {},
    chain,
    requestId: okId ? id : null,
    startedAt,
    httpStatus: Number(req.status) || 0,
    elapsedMs,
  }
  // Read the selected Network record only. Never fetch or replay the URL.
  const masked = '[已隐藏]'
  const normalize = (name) => name.toLowerCase().replace(/[-_]/g, '')
  const fieldsToMask = new Set([
    'password', 'passwd', 'pwd', 'passphrase', 'oldPassword', 'newPassword', 'confirmPassword',
    'token', 'accessToken', 'refreshToken', 'idToken', 'authToken', 'jwt',
    'apiKey', 'xApiKey', 'secret', 'csrfToken', 'xsrfToken', 'secretKey', 'accessKeySecret', 'appSecret', 'clientSecret',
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
        // Node 20 lacks reviver context.source. Preserve unquoted integer IDs before
        // parsing there, skipping string literals and decimal/exponent tokens.
        if (!JSON.parse('0', (_, __, ctx) => ctx?.source)) {
          text = text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token =>
            /^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token)) ? '"' + token + '"' : token)
        }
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
  const requestType = req.requestHeaders.find(h => /^content-type$/i.test(h.name))?.value || ''
  if (req.payloadNote) detail.payloadNote = req.payloadNote
  else if (/^multipart\/form-data/i.test(requestType)) {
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
      const raw = await req.readPayload()
      if (raw == null || raw === '') detail.payloadNote = '无请求体'
      else detail.payload = decode(raw, requestType)
    } catch {
      detail.payloadNote = '无法读取请求体'
    }
  }

  const responseType = req.mimeType || detail.responseHeaders['content-type'] || ''
  if (req.responseNote) detail.responseNote = req.responseNote
  else if (!req.finished) detail.responseNote = '引用时请求尚未结束'
  else if (method === 'HEAD' || [204, 205, 304].includes(detail.httpStatus))
    detail.responseNote = '无响应正文'
  else if (binary(responseType)) detail.responseNote = '二进制响应未引用'
  else {
    try {
      const content = await req.readResponse()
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

export function quoteText(r, curl) {
  const content = {
    Request: {
      pageOrigin: r.pageOrigin,
      method: r.method,
      url: r.site + r.path,
      curl,
      requestId: r.requestId,
      headers: r.requestHeaders,
      query: r.query,
      payload: r.payload,
      payloadNote: r.payloadNote,
    },
    Response: {
      httpStatus: r.httpStatus,
      headers: r.responseHeaders,
      businessCode: r.businessCode,
      body: r.responseBody,
      bodyNote: r.responseNote,
    },
    Timing: { startedAt: r.startedAt, elapsedMs: r.elapsedMs, ...r.timing },
    'Request initiator chain': r.chain,
  }
  return JSON.stringify(content, null, 2)
}
