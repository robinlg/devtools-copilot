import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
const insertRequest = runInNewContext(
  readFileSync(new URL('../src/cards.js', import.meta.url), 'utf8') + ';insertRequest',
)
import { summarize } from '../src/host/quote.js'
import { validateOrigin } from '../src/host/browser.js'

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
    requestFormData: () => {
      throw Error('unexpected request body')
    },
    resourceSize: 108,
    finished: true,
    statusCode: 200,
    duration: 0.48,
    wallTime: 1784953502,
    requestContentData: async () => ({
      text: JSON.stringify({ code: 50002, msg: 'HIDDEN', data: 'HIDDEN' }),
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
  const quoted = await summarize(request(target + path + '?token=HIDDEN#HIDDEN', method), page)
  assert.equal(quoted.businessCode, 50002)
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
  assert.deepEqual(Object.keys(payload), [
    'Request',
    'Response',
    'Timing',
    'Request initiator chain',
  ])
  assert.equal(payload.Request.url, target + path)
  assert.equal(payload.Response.businessCode, 50002)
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
  ...request(page + '/sync?token=PRIVATE'),
  requestHeaders: () => [
    { name: 'Content-Type', value: 'application/json' },
    { name: 'Cookie', value: 'session=PRIVATE' },
    { name: 'Authorization', value: 'Bearer PRIVATE' },
    { name: 'X-Api-Key', value: 'PRIVATE' },
  ],
  responseHeaders: [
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
      assert.deepEqual(content.Request.headers, { 'content-type': 'application/json' })
      assert.deepEqual(content.Response.headers, { 'content-length': '108' })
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
  readFileSync(new URL('../src/adapters.js', import.meta.url), 'utf8') +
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
