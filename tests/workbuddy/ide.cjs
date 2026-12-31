// Run only in a disposable extension development host. No prompt or chat commands.
const assert = require('node:assert/strict')
const http = require('node:http')
const vscode = require('vscode')
const { setTimeout: delay } = require('node:timers/promises')

exports.run = async () => {
  const extension = vscode.extensions.getExtension('robinlg.devtools-copilot')
  assert(extension)
  await extension.activate()
  const run = (id, ...args) => vscode.commands.executeCommand(id, ...args)
  await vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')?.activate()
  const commands = await vscode.commands.getCommands(true)
  assert(commands.includes('devtoolsCopilot.pick'))

  const entry = require('node:path').dirname(extension.packageJSON.main)
  const source = vscode.Uri.joinPath(extension.extensionUri, entry, 'network.mjs')
  const { listRequests, readQuote } = await import(source.toString())
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<title>Network Quote Test</title><script>fetch("/demo/orders?token=TEST_QUERY",{method:"POST",body:"test"})</script>')
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"code":200,"count":3,"password":"TEST_RESPONSE"}')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let tab
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/'
    tab = await run('codebuddy.browser.newTab', { url })
    assert(tab?.ok, 'Cannot open fixture tab')
    for (let i = 0; i < 30; i++) {
      await delay(250)
      const list = await listRequests(run)
      const row = list.rows.find(r => r.viewId === tab.viewId && r.path === '/demo/orders' && r.status === 200)
      if (!row) continue
      const text = await readQuote(run, row)
      assert.doesNotMatch(text, /TEST_QUERY|TEST_RESPONSE/)
      const data = JSON.parse(text)
      assert.equal(data.Response.body?.count, 3)
      assert.equal(data.Request.method, 'POST')
      assert.equal(data.Request.payloadNote, 'IDE 未提供请求体')
      assert.match(data.Request.curl, /curl --globoff -X POST/)
      await run('devtoolsCopilot.refresh')
      await run('devtoolsCopilot.preview', row)
      const preview = vscode.window.activeTextEditor?.document
      assert.equal(preview?.uri.scheme, 'devtools-copilot')
      assert.equal(preview.getText(), text)
      for (let j = 0; j < 30; j++) {
        if ((await vscode.commands.getCommands(true)).includes('tencentcloud.codingcopilot.addToChat')) break
        await delay(250)
      }
      const available = await vscode.commands.getCommands(true)
      console.log('Quote commands: ' + available.filter(x => /addToChat/i.test(x)).join(','))
      assert(available.includes('tencentcloud.codingcopilot.addToChat'))
      console.log('PASS WorkBuddy IDE: extension, POST, body, redaction, refresh, preview')
      return
    }
    assert.fail('Test request not found')
  } finally {
    server.close()
    if (tab?.ok) await run('codebuddy.browser.closeTab', { viewId: tab.viewId })
  }
}
