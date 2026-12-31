import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { listRequests, readQuote } from '../../plugins/workbuddy/network.mjs'
import { createAttachments } from '../../plugins/workbuddy/attachment.cjs'

const origin = 'http://localhost:8080'
const page = { ok: true, viewId: 'a', recordingSince: 1000, url: origin + '/app?user=PRIVATE_PAGE' }
const request = {
  method: 'POST', status: 400, startedAt: 1798701000000, durationMs: 123, resourceType: 'Fetch',
  url: origin + '/orders/123456?tag=A&token=PRIVATE_QUERY&tag=B', requestId: 'second',
}
const detail = {
  request, requestHeaders: { Authorization: 'PRIVATE_HEADER', 'Content-Type': 'application/json' },
  responseHeaders: { 'Set-Cookie': 'PRIVATE_COOKIE' },
  body: '{"code":400,"password":"PRIVATE_BODY","nested":{"apiKey":"PRIVATE_KEY","name":"safe"}}',
}
let calls = 0
async function run(command, args) {
  if (command === 'codebuddy.browser.listTabs')
    return { ok: true, tabs: [page, { ...page, viewId: 'closed' }] }
  assert.equal(command, 'codebuddy.browser.network')
  if (args.viewId === 'closed') throw Error()
  if (args.action === 'list') return { ...page, requests: [
    { ...request, requestId: 'first', startedAt: request.startedAt - 1 },
    request, { ...request, url: origin + '/auth/login' }, { ...request, url: 'invalid' },
  ] }
  assert.deepEqual(args, { action: 'detail', viewId: 'a', requestId: 'second', maxBodyBytes: 65536 })
  calls++
  return { ...page, detail }
}
const { rows, unavailable } = await listRequests(run)
assert.equal(rows.length, 2)
assert.equal(unavailable, 1)
assert.equal(rows[0].id, 'second')
assert.equal(calls, 0)
assert.doesNotMatch(JSON.stringify(rows), /PRIVATE|123456/)
const text = await readQuote(run, rows[0])
assert.doesNotMatch(text, /PRIVATE|123456/)
const { Request, Response, Timing } = JSON.parse(text)
assert.deepEqual(Request.query, [['tag', 'A'], ['token', '[已隐藏]'], ['tag', 'B']])
assert.match(Request.curl, /^curl --globoff -X POST -H 'content-type: application\/json'/)
assert.equal(Request.payloadNote, 'IDE 未提供请求体')
assert.equal(Response.body.nested.name, 'safe')
assert.equal(Response.businessCode, 400)
assert.equal(Timing.elapsedMs, 123)
assert.equal(Timing.startedAt, new Date(request.startedAt).toISOString())
assert.equal(calls, 1)
for (const change of [{ viewId: 'another' }, { url: 'https://changed.example' },
  { recordingSince: 2000 }, { detail: { ...detail, request: { ...request, requestId: 'first' } } }]) {
  await assert.rejects(readQuote(async () => ({ ...page, detail, ...change }), rows[0]), /stale/)
}
await assert.rejects(readQuote(run, { ...rows[0] }), /unknown/)
for (const flag of ['bodyBase64', 'bodyTruncated', 'bodyError']) {
  const omitted = JSON.parse(await readQuote(async () =>
    ({ ...page, detail: { ...detail, [flag]: true } }), rows[0]))
  assert.equal(omitted.Response.body, undefined)
  assert(omitted.Response.bodyNote)
}
console.log('PASS · editor list, selected request, redacted cURL, missing bodies, stale tabs')

// Assert the entire command envelope without invoking a chat provider.
const sent = []
const vscode = {
  commands: {
    getCommands: async () => ['tencentcloud.codingcopilot.addToChat'],
    executeCommand: async (...args) => sent.push(args),
  },
  Uri: { file: fsPath => ({ scheme: 'file', fsPath }) },
}
const refs = createAttachments(vscode)
await refs.add('POST-orders', text)
assert.equal(sent.length, 1)
const [id, file, unused, clip] = sent[0]
assert.equal(id, 'tencentcloud.codingcopilot.addToChat')
assert.equal(file.scheme, 'file')
assert.equal(unused, undefined)
assert.deepEqual(Object.keys(clip).sort(), ['code', 'selection'])
assert.equal(clip.code, text)
assert.equal(clip.selection.end.line, text.split('\n').length)
assert.equal(await readFile(file.fsPath, 'utf8'), text)
assert.equal((await stat(file.fsPath)).mode & 0o077, 0)
await refs.close()
await assert.rejects(stat(file.fsPath), { code: 'ENOENT' })
vscode.commands.getCommands = async () => ['CodeBuddy.addToChat']
await assert.rejects(createAttachments(vscode).add('test', text), /unsupported/)
assert.equal(sent.length, 1)
console.log('PASS · local code attachment, no prompt or send fallback, cleanup')

// Exercise the same allowlist and navigation guard as the editor panel.
const { connectNetwork } = await import('../../plugins/workbuddy/bridge.mjs')
let activePage = page, finished, readBodies = 0
const received = new Promise(resolve => { finished = resolve })
const bridge = await connectNetwork({
  site: origin, viewId: page.viewId, enabled: () => true,
  async run(command, args) {
    assert.equal(args.viewId, page.viewId)
    if (command === 'network') return { ...activePage, requests: [request], detail }
    if (args.method === 'Page.getFrameTree') return { ok: true, result: { frameTree: { frame: { url: page.url } } } }
    if (args.method === 'Runtime.evaluate') return { ok: true, result: { result: { value: request.startedAt - 1000 } } }
    if (args.method === 'Network.enable') return { ok: true, result: {} }
    if (args.method === 'Network.getResponseBody') {
      readBodies++
      return { ok: true, result: { body: detail.body } }
    }
    assert.fail('unexpected CDP method')
  },
}, () => {})
try {
  bridge.subscribe(packet => { if (packet.method === 'Network.loadingFinished') finished(packet) })
  await bridge.send({method:'Network.enable'})
  const event = await received
  assert.equal(event.params.requestId, request.requestId)
  const body = { method:'Network.getResponseBody', params:{ requestId:request.requestId } }
  await assert.rejects(bridge.send({ method:'Page.navigate' }), /仅支持/)
  await assert.rejects(bridge.send({ ...body, params:{requestId:'unknown'} }), /仅支持/)
  assert.equal((await bridge.send(body)).body, detail.body)
  activePage = { ...page, recordingSince: page.recordingSince + 1 }
  await assert.rejects(bridge.send(body), /过期/)
  assert.equal(readBodies, 1)
} finally { bridge.close() }
console.log('PASS · Network panel only reads recorded requests from the current document')
