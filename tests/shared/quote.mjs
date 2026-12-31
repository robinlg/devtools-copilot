import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { snapshot } from '../../packages/core/quote.mjs'
import { customize } from '../../packages/devtools/network.js'

const origin = 'http://localhost:8080'
// The Network adapter is serialized into Chromium, not imported there by Node.
const fake = 'createAiButtonIfAvailable(){if(x){const y="drjones.network-floating-button",a=document.createElement("div");a.title=e.title();this.select(),b.execute();a.appendChild(z),a}}'
const source = customize(fake, origin)
const init = source.slice(0, source.indexOf('createAiButtonIfAvailable'))
const events = []
const quote = runInNewContext(init + ';devtoolsNetworkQuote', {
  window: { addEventListener() {} }, location: { ancestorOrigins: [origin] },
  parent: { postMessage: msg => events.push(msg) }, crypto: { randomUUID: () => 'abc' }, URL,
})
await quote({ parentView: () => ({}), requestInternal: {
  url: () => origin + '/items?token=PRIVATE', requestMethod: 'GET',
  requestHeaderValue() {}, statusCode: 200, finished: true,
  requestContentData: () => ({ text: '{"token":"PRIVATE","code":42}' }),
} })
assert.equal(events[0].detail.businessCode, 42)
assert.doesNotMatch(JSON.stringify(events), /PRIVATE/)
console.log('PASS · serialized DevTools Network adapter uses shared redaction')

const ids = await snapshot({
  url: origin, method: 'GET', finished: true, requestHeaders: [],
  readResponse: () => ({ text: '{"id":-9007199254740993,"count":2,"exp":1.2500000000000000e2,"label":"id 9007199254740993"}' }),
})
assert.deepEqual(ids.responseBody, { id: '-9007199254740993', count: 2, exp: 125, label: 'id 9007199254740993' })

const withSummaries = customize(fake, origin, '引用', true)
const push = runInNewContext(withSummaries.slice(0, withSummaries.indexOf('createAiButtonIfAvailable')) +
  ';devtoolsNetworkQuote', {
    window: { addEventListener() {} }, location: { ancestorOrigins: [origin] },
    parent: { postMessage: msg => events.push(msg) }, crypto: { randomUUID: () => 'abc' }, URL,
  })
const { formatQuote } = await import('../../plugins/workbuddy/network.mjs')
for (const path of ['/api/v1/gateway/get-license', '/api/v1/user-center/captcha', '/auth/login',
  '/api/%6cogin', '/token/PRIVATE', '/PRIVATE/session/PRIVATE']) {
  let reads = 0
  const row = { parentView: () => ({}), requestInternal: {
    url: () => origin + path + '?code=PRIVATE#PRIVATE', requestMethod: 'POST',
    requestHeaderValue: () => '1234567890abcdef1234567890abcdef',
    requestHeaders: () => [{ name: 'accept', value: 'PRIVATE' }],
    responseHeaders: [{ name: 'content-type', value: 'PRIVATE' }],
    statusCode: 401, duration: 0.042, finished: true,
    requestFormData() { reads++; return 'PRIVATE' },
    requestContentData() { reads++; return { text: 'PRIVATE' } },
  } }
  await assert.rejects(quote(row), /已排除/)
  await push(row)
  const detail = events.at(-1).detail
  assert.equal(detail.summaryOnly, true)
  assert.equal(reads, 0)
  assert.doesNotMatch(JSON.stringify(detail), /PRIVATE|1234567890abcdef/)
  const { Request, Response, Timing } = JSON.parse(formatQuote(detail))
  assert.equal(Request.method, 'POST')
  assert.equal(Response.httpStatus, 401)
  assert.equal(Timing.elapsedMs, 42)
  assert.equal(Request.curl, undefined)
  assert.equal(Request.payload, undefined)
  assert.equal(Response.body, undefined)
}
for (const url of ['file:///login', 'https://demo:PRIVATE@localhost/login', origin + '/%xy'])
  await assert.rejects(snapshot({url, method:'GET', allowSummary:true}))
console.log('PASS · sensitive summaries omit identifiers, bodies, headers and query before leaving DevTools')
