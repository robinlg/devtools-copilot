import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { quoteText } from '../../packages/core/quote.mjs'
const settings = new Map([['devtool-bridge.dock.v1', JSON.stringify({ side: 'left', left: 36 })]])
const preferences = runInNewContext(
  readFileSync(new URL('../../packages/dock/layout.js', import.meta.url), 'utf8') + '\n' +
  readFileSync(new URL('../../plugins/dsh/client/dock.js', import.meta.url), 'utf8') + ';dockPreferences',
  { localStorage: { getItem: key => settings.get(key) } },
)
assert.equal(preferences().side, 'left')
assert.equal(preferences().left, 36)
settings.set('devtools-copilot.dock.v1', JSON.stringify({ side: 'right' }))
assert.equal(preferences().side, 'right')
console.log('PASS · retain legacy dock preferences until new preferences are saved')

const insertRequest = runInNewContext(
  readFileSync(new URL('../../plugins/dsh/client/cards.js', import.meta.url), 'utf8') + ';insertRequest', { quoteText },
)
const readNetworkQuote = runInNewContext(
  readFileSync(new URL('../../plugins/dsh/client/preview.js', import.meta.url), 'utf8') + ';readNetworkQuote',
)
import { summarize } from '../../packages/devtools/request.js'
import { validateOrigin } from '../../packages/devtools/connection.js'

const page = 'https://shop.example:9443'
for (const site of [
  page,
  'http://localhost:3000',
  'https://[::1]:444',
  'http://192.0.2.4:65535',
  'https://example.org',
  'http://intranet',
]) {
  assert.doesNotThrow(() => validateOrigin(site))
}
for (const invalid of [
  'file:///tmp/test',
  'about:blank',
  'data:text/plain,x',
  'https://user:pw@test.example',
  'http://example.org?key=x',
  'http://localhost:65536',
  'http://host/path',
]) {
  assert.throws(() => validateOrigin(invalid))
}
function request(url, method = 'POST') {
  return {
    url: () => url,
    requestMethod: method,
    mimeType: 'application/json',
    requestHeaderValue: (n) => {
      assert.equal(n, 'X-Request-ID')
      return '458e5f12-fc57-4659-9d08-597bc5c398b3'
    },
    requestFormData: async () => '{"page":2,"password":"demo-password"}',
    resourceSize: 108,
    finished: true,
    statusCode: 200,
    duration: 0.48,
    wallTime: 1784953502,
    requestContentData: async () => ({
      text: JSON.stringify({ code: 50002, msg: 'failed', data: { accessToken: 'demo-token', count: 3 } }),
    }),
  }
}
for (const path of [
  '/v1/user-center/auth/refresh-token',
  '/login',
  '/user-center/captcha',
  '/api/password',
  '/api/%6cogin',
  '/sign-in',
  '/user/api-key',
  '/bad%ab',
]) {
  await assert.rejects(summarize(request(page + path), page))
}
for (const url of [
  'data:text/plain,hello',
  'file:///tmp/test',
  'http://name:password@site.example/path',
]) {
  await assert.rejects(summarize(request(url), page))
}
for (const [target, path, method] of [
  [page, '/api/v2/products', 'GET'],
  ['http://localhost:31337', '/orders', 'OPTIONS'],
  ['https://api.example', '/graphql', 'POST'],
  ['http://[::1]:9999', '/', 'HEAD'],
  ['https://shop.example:8443', '/data', 'PATCH'],
]) {
  const quoted = await summarize(request(target + path + '?token=demo-query#HIDDEN', method), page)
  assert.equal(quoted.businessCode, method === 'HEAD' ? undefined : 50002)
  assert.equal(quoted.elapsedMs, 480)
  assert.equal(quoted.pageOrigin, page)
  assert.equal(quoted.site, target)
  assert.equal(quoted.method, method)
  assert.equal(quoted.path, path)
  assert(!JSON.stringify(quoted).includes('HIDDEN'))
  const calls = []
  assert(insertRequest({ insertQuote: (text, summary) => calls.push({ text, summary }) }, quoted))
  assert.equal(calls.length, 1)
  const { text, summary } = calls[0]
  const payload = JSON.parse(text)
  assert.equal(JSON.stringify(readNetworkQuote(text)), JSON.stringify(payload))
  assert.deepEqual(Object.keys(payload), [
    'Request',
    'Response',
    'Timing',
    'Request initiator chain',
  ])
  assert.equal(payload.Request.url, target + path)
  assert.deepEqual(payload.Request.query, [['token', '[已隐藏]']])
  if (method !== 'GET' && method !== 'HEAD') assert.equal(payload.Request.payload.password, '[已隐藏]')
  if (method !== 'HEAD') assert.equal(payload.Response.body.data.accessToken, '[已隐藏]')
  assert.equal(payload.Response.businessCode, quoted.businessCode)
  if (method !== 'HEAD') assert.equal(payload.Response.body.data.count, 3)
  assert.equal(summary.body.slice(summary.body.indexOf('\n\n') + 2), text)
  assert.equal(payload.Timing.elapsedMs, 480)
  assert.deepEqual(payload['Request initiator chain'], [target + path])
  assert(!text.includes('HIDDEN'))
  assert.equal(summary.label, path.split('/').pop() || '/')
  assert.equal(summary.detail, target + path)
  assert.match(summary.body, /480 ms/)
  assert(!JSON.stringify(summary).includes('HIDDEN'))
}
console.log('PASS · HTTP(S) origins, IPv6, ports, cross-origin request metadata, redaction')
const sample = {
  ...request(page + '/sync?token=demo-query'),
  requestHeaders: () => [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'User-Agent', value: 'Demo token=PRIVATE' },
    { name: 'Cookie', value: 'session=PRIVATE' },
    { name: 'Authorization', value: 'Bearer PRIVATE' },
    { name: 'X-Api-Key', value: 'PRIVATE' },
  ],
  responseHeaders: [
    { name: 'Vary', value: 'Authorization, Cookie' },
    { name: 'Cache-Control', value: 'secret=PRIVATE' },
    { name: 'Set-Cookie', value: 'id=PRIVATE' },
    { name: 'Content-Length', value: '108' },
    { name: 'Location', value: 'https://example.org/PRIVATE' },
  ],
  issueTime: () => 5.012,
  startTime: 5.013,
}
const detail = await summarize(sample, page, {
  base: 5,
  ranges: [{ name: 'sending', start: 5.013, end: 5.0135 }],
  urls: [page + '/login/PRIVATE', page + '/app.js?v=PRIVATE#PRIVATE', 'data:text/plain,PRIVATE'],
})
insertRequest(
  {
    insertQuote(text, summary) {
      const content = JSON.parse(text)
      assert.equal(readNetworkQuote(text).Timing.sendingMs, 0.5)
      assert.equal(readNetworkQuote(summary.body), undefined)
      for (const invalid of [
        '普通引用', '{"Request":"example"}', text.slice(0, -1), text + text,
        JSON.stringify({ ...content, Response: null }),
        JSON.stringify({ ...content, Timing: { elapsedMs: 'unknown' } }),
        JSON.stringify({ ...content, 'Request initiator chain': [null] }),
      ]) assert.equal(readNetworkQuote(invalid), undefined)
      assert.deepEqual(content.Request.headers, { 'content-type': 'application/json' })
      assert.deepEqual(content.Response.headers, { vary: 'Authorization, Cookie', 'content-length': '108' })
      assert.equal(content.Timing.queuedAtMs, 12)
      assert.equal(content.Timing.startedAtMs, 13)
      assert.equal(content.Timing.sendingMs, 0.5)
      assert.deepEqual(content['Request initiator chain'], [page + '/app.js', page + '/sync'])
      assert(!/HIDDEN|PRIVATE|abcdeabcdeabcdea/.test(text))
      assert(!/HIDDEN|PRIVATE/.test(summary.body))
      assert.equal(summary.label, 'sync')
      return true
    },
  },
  detail,
  'abcdeabcdeabcdea',
)
console.log(
  'PASS · four quote sections, selected headers, timing, sanitized chain and local-only reference',
)

const { workDevToolAdapter, nativeDevToolAdapter } = runInNewContext(
  readFileSync(new URL('../../plugins/dsh/client/adapters.js', import.meta.url), 'utf8') +
    ';({workDevToolAdapter,nativeDevToolAdapter})',
)
let count = 0
const view = {
  executeJavaScript: async (code) => {
    assert.equal(code, 'performance.timeOrigin')
    return 123
  },
}
const workAdapter = workDevToolAdapter({
  view,
  available: () => true,
  authorize: async () => ({ token: ++count }),
})
assert.equal(workAdapter.view, view)
assert.equal(workAdapter.available(), true)
assert.equal((await workAdapter.prepare()).token, 1)
assert.equal((await workAdapter.prepare()).token, 2)
assert.equal(nativeDevToolAdapter(null), null)
assert.equal((await nativeDevToolAdapter(view).prepare()).time, 123)
console.log('PASS · work and native debug adapters')

const expanded = await summarize({
  ...request(page + '/orders?tag=a&tag=b&access_token=PRIVATE_QUERY'),
  requestFormData: async () =>
    '{"id":9007199254740993,"user":{"password":"PRIVATE_PASSWORD","name":"demo"},"auth":"workspace-role"}',
  resourceSize: 600000,
  requestContentData: async () => ({
    text: JSON.stringify({
      code: 200,
      data: [
        { api_key: 'PRIVATE_KEY', refreshToken: 'PRIVATE_TOKEN' },
        { name: 'Authorization', value: 'PRIVATE_AUTH' },
        { message: 'Bearer PRIVATE_BEARER', log: 'https://demo.example?token=PRIVATE_URL&ok=1' },
        { extra: '{"clientSecret":"PRIVATE_SECRET"}', cookie: 'PRIVATE_COOKIE' },
        { body: 'x'.repeat(550000), last: 'end-of-response' },
      ],
    }),
  }),
}, page)
assert.doesNotMatch(JSON.stringify(expanded), /PRIVATE_/)
insertRequest({
  insertQuote(text, summary) {
    const sent = readNetworkQuote(text)
    assert.equal(summary.body.slice(summary.body.indexOf('\n\n') + 2), text)
    assert.equal(sent.Request.payload.user.name, 'demo')
    assert.equal(sent.Request.payload.id, '9007199254740993')
    assert.equal(sent.Request.query[1][1], 'b')
    assert.equal(sent.Response.body.data.at(-1).body.length, 550000)
    assert.equal(sent.Response.body.data.at(-1).last, 'end-of-response')
    assert.equal(sent.Request.query[2][1], '[已隐藏]')
    assert.equal(sent.Request.payload.user.password, '[已隐藏]')
    assert.equal(sent.Request.payload.auth, 'workspace-role')
    assert.equal(sent.Response.body.data[0].api_key, '[已隐藏]')
    assert.equal(sent.Response.body.data[0].refreshToken, '[已隐藏]')
    assert.equal(sent.Response.body.data[1].value, '[已隐藏]')
    assert.equal(sent.Response.body.data[2].message, '[已隐藏]')
    assert.equal(sent.Response.body.data[3].cookie, '[已隐藏]')
    return true
  },
}, expanded, '0000000000000000')
const form = await summarize({
  ...request(page + '/orders'),
  requestHeaders: () => [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
  requestFormData: async () => 'tag=one&tag=two&user%5Bpassword%5D=PRIVATE_PASS',
  mimeType: 'text/plain',
  requestContentData: async () => ({ text: 'line one\nAuthorization: Basic PRIVATE_AUTH\nline three' }),
}, page)
assert.deepEqual(form.payload[2], ['user[password]', '[已隐藏]'])
assert.equal(form.responseBody, 'line one\nAuthorization: [已隐藏]\nline three')
assert.deepEqual(form.payload.slice(0, 2), [['tag', 'one'], ['tag', 'two']])
assert.match(form.responseBody, /line three$/)
const missing = await summarize({
  ...request(page + '/orders'),
  requestFormData: async () => { throw Error('PRIVATE_FAILURE') },
  requestContentData: async () => ({ error: 'PRIVATE_FAILURE' }),
}, page)
assert(missing.payloadNote && missing.responseNote)
assert.doesNotMatch(JSON.stringify(missing), /PRIVATE_/)
console.log('PASS · identical draft and sent snapshots, large response, filtered form fields and filtered headers')

const business = {
  key: 'scope', sid: 'job-a', auth: 'workspace', signature: 'signed', publicKey: 'public',
  id: 20, requestId: 'req', tokenCount: 42, tokenLimit: 100, passwordPolicy: 'strict',
  secretName: 'config', name: 'example', phone: '123', email: 'demo@example.org',
}
const nested = await summarize({
  ...request(page + '/api/job/GetJobList?key=scope&sid=job-a&Access_Token=PRIVATE_QUERY'),
  requestFormData: async () => JSON.stringify({
    filters: [{ key: 'scope', values: ['own'] }, { key: 'api-key', values: ['PRIVATE_KEY'] }],
    ...business, credentials: { password: 'PRIVATE_PASSWORD' },
  }),
  requestContentData: async () => ({
    text: JSON.stringify({
      data: { list: [business, { sid: 'job-b', accessToken: 'PRIVATE_ACCESS', 令牌: 'PRIVATE_TOKEN' }] },
      note: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature',
      pem: '-----BEGIN RSA PRIVATE KEY-----\nPRIVATE_CONTENT\n-----END RSA PRIVATE KEY-----',
      field: 'API-KEY', old_password: 'PRIVATE_OLD', 'Session-ID': 'PRIVATE_SESSION',
    }),
  }),
}, page)
assert.deepEqual(nested.query, [['key', 'scope'], ['sid', 'job-a'], ['Access_Token', '[已隐藏]']])
assert.deepEqual(nested.payload.filters, [
  { key: 'scope', values: ['own'] }, { key: 'api-key', values: ['[已隐藏]'] },
])
assert.deepEqual(nested.responseBody.data.list[0], business)
assert.equal(nested.responseBody.data.list[1].sid, 'job-b')
assert.equal(nested.responseBody.note, '[已隐藏]')
assert.equal(nested.responseBody.pem, '[已隐藏]')
assert.doesNotMatch(JSON.stringify(nested), /PRIVATE_/)
console.log('PASS · preserve GetJobList filter keys, sids and business fields; mask exact credentials')
