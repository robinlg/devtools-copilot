// node tests/workbuddy/cdp.cjs [path to the WorkBuddy Code executable]
// Use --vsix --draft to check the native addContext receipt in an isolated window.
// --internal --draft tests the older code attachment command without a receipt.
// Neither test submits a prompt.
// The debug instance prepares static assets, then exits before the internal test.
// Both profiles and all frontend files are temporary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { pathToFileURL } = require('node:url')
const { setTimeout: delay } = require('node:timers/promises')
const root = path.resolve(__dirname, '../..')
const profile = process.env.WB_CDP_TEST_PROFILE
const internal = profile && path.basename(profile) === 'internal'
const log = (...args) => console.log('WB-TEST', ...args)

if (require.main === module) {
  const { spawnSync } = require('node:child_process')
  const args = process.argv.slice(2)
  const index = args.includes('--index')
  const vsix = args.includes('--vsix')
  const draft = args.includes('--draft')
  const bridge = draft || args.includes('--internal')
  const executable = args.find(a => !a.startsWith('--')) || '/Applications/CodeBuddy CN.app/Contents/MacOS/Electron'
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wb-cdp.'))
  try {
    if (vsix) {
      const version = require('../../plugins/workbuddy/package.json').version
      const zip = path.join(root, 'release', 'devtools-copilot-' + version + '.vsix')
      require('node:child_process').execFileSync('unzip', ['-q', zip, '-d', dir])
      // Test-only copy. Exercise the real command and click, capturing the quote locally.
      const file = path.join(dir, 'extension/packages/devtools/server.js')
      const driver = '\n;(' + checkNetworkRow + ')()'
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('.end(network)',
        () => '.end(network + ' + JSON.stringify(driver) + ')'))
      const stub = path.join(dir, 'extension/plugins/workbuddy/chat-context.cjs')
      const send = 'const result = await commands.executeCommand(command, { extensionId, contexts: [item] })'
      const source = fs.readFileSync(stub, 'utf8')
      assert(source.includes(send))
      fs.writeFileSync(stub, source.replace(send, () => `
        if (command !== 'CodeBuddy.chat.addContext' || extensionId !== 'robinlg.devtools-copilot' ||
            item.label !== 'orders' || /TEST_QUERY|TEST_PASSWORD|TEST_RESPONSE/.test(item.content))
          throw Error('unexpected context')
        ${draft ? send : "const result = {accepted: true, handles: ['test']}"}
        if (result?.accepted && result.handles?.length === 1)
          require('node:fs').writeFileSync(require('node:path').join(process.env.WB_CDP_TEST_PROFILE, 'quote.json'), JSON.stringify(item))`))
    }
    for (const mode of vsix ? ['vsix'] : index ? ['debug'] : bridge ? ['debug', 'internal'] : ['normal', 'debug']) {
      const profile = path.join(dir, mode)
      fs.mkdirSync(path.join(profile, 'User'), { recursive: true })
      for (const folder of ['extensions', 'demo']) fs.mkdirSync(path.join(profile, folder))
      fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({
        'workbench.startupEditor': 'none', 'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off',
      }))
      const args = [
        '--user-data-dir=' + profile, '--extensions-dir=' + path.join(profile, 'extensions'),
        '--extensionDevelopmentPath=' + (vsix ? path.join(dir,'extension') : path.join(root, 'plugins/workbuddy')), '--extensionTestsPath=' + __filename,
        '--new-window', '--skip-welcome', '--skip-release-notes',
      ]
      if (mode === 'debug') args.push('--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0')
      const result = spawnSync(executable, [...args, path.join(profile, 'demo')], {
        env: { ...process.env, WB_CDP_TEST_PROFILE: profile,
          WB_CDP_TEST_ASSETS: (bridge || index) ? path.join(dir, 'assets') : '',
          WB_CDP_TEST_DRAFT: draft && (mode === 'internal' || vsix) ? '1' : '0' },
        encoding: 'utf8', timeout: 95000, maxBuffer: 8 * 1024 * 1024,
      })
      if (result.error) throw result.error
      const output = result.stdout + result.stderr
      for (const line of output.split('\n')) {
        if (/WB-TEST|cdp\.cjs:\d+/.test(line)) console.log(line.trim())
      }
      assert.equal(result.status, 0, mode + ' IDE test failed')
      assert(output.includes('WB-TEST PASS ' + mode), 'IDE did not finish ' + mode)
    }
    if (index) {
      require('./index-assets.cjs')(path.join(dir, 'assets'), executable)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

exports.run = async () => {
  const vscode = require('vscode')
  const assets = process.env.WB_CDP_TEST_ASSETS
  assert(profile && path.basename(path.dirname(profile)).startsWith('wb-cdp.'))
  const debug = path.basename(profile) === 'debug'
  const run = (id, args) => vscode.commands.executeCommand('codebuddy.browser.' + id, args)
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(`<!doctype html><title>CDP fixture</title><script>
        setInterval(()=>fetch('/fixture/orders?token=TEST_QUERY',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({product:'sample',password:'TEST_PASSWORD'})}),800)
      </script>`)
    } else if (req.url.startsWith('/fixture/orders?')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"code":200,"count":3,"token":"TEST_RESPONSE"}')
    } else { res.writeHead(404); res.end() }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  let tab, attached, panel
  try {
    const site = 'http://127.0.0.1:' + server.address().port
    tab = await run('newTab', { url: site + '/', position: 'active' })
    assert(tab?.ok, 'fixture tab did not open')
    if (path.basename(profile) === 'vsix') {
      const file = path.join(profile, 'quote.json')
      // A cold IDE can return from newTab before the HTTP tab is selectable.
      let ready = false
      for (let i = 0; i < 40 && !ready; i++) {
        await delay(250)
        const tabs = await run('listTabs')
        const fixture = tabs.tabs?.find(t => t.viewId && t.url === site + '/')
        if (!fixture) continue
        const traffic = await run('network', { viewId: fixture.viewId, action: 'list' })
        ready = traffic.requests?.some(r => r.url === site + '/fixture/orders?token=TEST_QUERY' && r.status === 200)
      }
      assert(ready, 'fixture request not recorded in the IDE')
      const ext = vscode.extensions.getExtension('robinlg.devtools-copilot')
      assert.equal(vscode.workspace.getConfiguration('workbench.browser').get('showInTitleBar'), true)
      assert(!ext.packageJSON.contributes.menus['editor/title'].some(item => item.command === 'devtoolsCopilot.openNative'))
      assert(ext.packageJSON.contributes.views['coding-copilot-chat'].some(item =>
        item.id === 'devtoolsCopilot.rightNetwork' && item.when === 'devtoolsCopilot.stacked'))
      for (const container of ['devtools-copilot', 'coding-copilot-chat'])
        assert.equal(ext.packageJSON.contributes.views[container][0].name, 'DevTools Copilot')
      assert(ext.packageJSON.contributes.menus['editor/title'].some(item => item.command === 'devtoolsCopilot.openNetwork'))
      // Only the native browser was opened. The extension must attach by itself.
      for (let i = 0; i < 60 && !fs.existsSync(file); i++) await delay(250)
      assert(!fs.existsSync(path.join(profile, 'DevToolsActivePort')))
      assert(fs.existsSync(file), 'no quote from VSIX')
      const text = fs.readFileSync(file,'utf8')
      assert.doesNotMatch(text, /TEST_QUERY|TEST_PASSWORD|TEST_RESPONSE/)
      const { kind, label, content } = JSON.parse(text)
      assert.equal(kind, 'code')
      assert.equal(label, 'orders')
      assert.match(content, /^POST  ·  200 OK/)
      assert.match(content, /请求正文[\s\S]*"product": "sample"/)
      assert.match(content, /响应正文[\s\S]*"count": 3/)
      assert.match(content, /curl --globoff -X POST/)
      assert.equal(vscode.window.tabGroups.all.length, 1, 'bottom view must not split editors')
      log('PASS vsix: bottom Network -> filtered request', process.env.WB_CDP_TEST_DRAFT === '1'
        ? '-> native draft accepted' : '-> simulated receipt', 'without remote debugging')
      return
    }
    if (debug || internal) {
      // Splitting the editor can recreate the guest target. Resolve it after layout settles.
      panel = vscode.window.createWebviewPanel('wbDevToolsTest', 'DevTools Copilot Network Test',
        vscode.ViewColumn.Beside, { enableScripts: true, localResourceRoots: [] })
      panel.webview.html = '<html><body>Preparing test</body></html>'
    }
    let start
    for (let i = 0; i < 30; i++) {
      await delay(300)
      const viewId = (await run('listTabs')).tabs.find(t => t.url === site + '/')?.viewId
      if (!viewId) continue
      tab.viewId = viewId
      const list = await run('network', { viewId, action: 'list' })
      if (!list.requests?.some(r => r.url === site + '/fixture/orders?token=TEST_QUERY')) continue
      const time = await run('cdp', { viewId, method: 'Runtime.evaluate',
        params: { expression: 'performance.timeOrigin', returnByValue: true } })
      start = time.result?.result?.value
      if (Number.isFinite(start)) break
    }
    assert(Number.isFinite(start), 'fixture did not become ready')
    const portFile = path.join(profile, 'DevToolsActivePort')
    if (!debug && !internal) {
      const enable = await run('cdp', { viewId: tab.viewId, method: 'Network.enable', params: {} })
      assert(enable?.ok)
      assert(!fs.existsSync(portFile))
      log('PASS normal: IDE CDP commands available, no DevToolsActivePort')
      return
    }
    assert.equal(fs.existsSync(portFile), debug)
    const { attachBridge, attachLocal } = await instrumentedHost(profile, debug && assets)
    if (internal) {
      const { connectNetwork } = await import('../../plugins/workbuddy/bridge.mjs')
      const asset = async file => JSON.parse(fs.readFileSync(path.join(assets, file + '.json'), 'utf8'))
      attached = await attachBridge(site, () => {}, end => connectNetwork({
        run, viewId: tab.viewId, site, asset, enabled: () => true,
      }, end))
    } else attached = await attachLocal(site, start, () => {}, profile)
    log('DevTools matched the guest and loaded the Network module')
    const detail = await verifyFrontend(attached.url, panel)
    if (internal) {
      log('Internal Network row -> quote, POST body, response, redaction')
      if (process.env.WB_CDP_TEST_DRAFT === '1')
        await require('./internal.cjs').draft(vscode, detail)
      assert(!fs.existsSync(portFile))
      log('PASS internal: no DevToolsActivePort')
    } else log('PASS debug: Network row -> quote, POST body, response, redaction')
  } catch (e) {
    log('FAIL', e.message)
    throw e
  } finally {
    attached?.close()
    panel?.dispose()
    server.close()
    server.closeAllConnections()
    if (tab?.ok) await run('closeTab', { viewId: tab.viewId })
  }
}

// Append only the DOM test driver to the Network module served by a temporary
// copy of the shared DevTools server. Keep the actual button, click handler and CDP relay intact.
async function instrumentedHost(profile, capture) {
  const copy = path.join(profile, 'fixture-host')
  for (const dir of ['packages/devtools', 'packages/core', 'vendor/ws']) {
    fs.cpSync(path.join(root, dir), path.join(copy, dir), { recursive: true })
  }
  fs.writeFileSync(path.join(copy, 'package.json'), '{"type":"module"}')
  const filename = path.join(copy, 'packages/devtools/server.js')
  let host = fs.readFileSync(filename, 'utf8')
  if (capture) {
    const hook = 'const network = customize('
    assert(host.includes(hook))
    host = host.replace(hook, () => `asset = (${recordAssets})(asset)
      for (const icon of ['file-fetch-xhr', 'file-image', 'file-document', 'file-font', 'file-script',
        'file-stylesheet', 'file-other', 'file-media', 'file-websocket', 'file-wasm', 'file-manifest',
        'file', 'file-generic', 'smart-assistant', 'spark', 'copy', 'close', 'cross-circle', 'checkmark', 'warning',
        'triangle-right', 'chevron-right', 'chevron-down', 'refresh', 'plus', 'network', 'arrow-up',
        'arrow-down', 'arrow-drop-down-dark', 'gear-filled', 'record-start', 'filter-clear']) {
        await asset('devtools/Images/' + icon + '.svg')
      }
      ${hook}`)
  }
  assert(host.includes('.end(network)'))
  const driver = '\n;(' + checkNetworkRow + ')()'
  fs.writeFileSync(filename, host.replace('.end(network)', () => '.end(network + ' + JSON.stringify(driver) + ')'))
  return import(pathToFileURL(path.join(copy, 'packages/devtools/connection.js')).href)
}

// Cache unmodified assets before the quote button and test driver are added.
function recordAssets(load) {
  return async (file) => {
    const resource = await load(file)
    if (resource.status === 200) {
      const fs = await import('node:fs')
      const path = await import('node:path')
      const out = path.join(process.env.WB_CDP_TEST_ASSETS, file + '.json')
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, JSON.stringify({ type: resource.type, data: resource.data.toString('base64') }))
    }
    return resource
  }
}

function checkNetworkRow() {
  const timer = setInterval(() => {
    const rows = []
    function visit(root) {
      rows.push(...root.querySelectorAll('tr'))
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot)
    }
    visit(document)
    const row = rows.find(r => r.textContent.includes('orders'))
    if (!row) return
    const button = row?.querySelector('devtools-floating-button')
    if (!button) return
    clearInterval(timer)
    button.click()
  }, 300)
}

async function verifyFrontend(url, panel) {
  let timeout, listener
  try {
    const result = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error('no quote from fixture')), 12000)
      listener = panel.webview.onDidReceiveMessage(message => {
        if (message.type === 'web-devtool:quote') resolve(message.detail)
        if (message.type === 'web-devtool:error') reject(Error(message.message))
      })
    })
    const origin = new URL(url).origin
    panel.webview.html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; script-src 'nonce-fixture'; style-src 'unsafe-inline'">
      <style>html,body,iframe{width:100%;height:100%;padding:0;border:0;margin:0}</style>
      <script nonce="fixture">
      const api=acquireVsCodeApi()
      window.addEventListener('message',e=>{
        if(e.origin===${JSON.stringify(origin)} && e.source===document.querySelector('iframe')?.contentWindow)
          api.postMessage(e.data)
      })
      </script><iframe src="${url}"></iframe>`
    const detail = await result
    assert.doesNotMatch(JSON.stringify(detail), /TEST_QUERY|TEST_PASSWORD|TEST_RESPONSE/)
    assert.equal(detail.method, 'POST')
    assert.equal(detail.path, '/fixture/orders')
    assert.equal(detail.httpStatus, 200)
    assert.equal(detail.payload.product, 'sample')
    assert.equal(detail.responseBody.count, 3)
    return detail
  } finally {
    clearTimeout(timeout)
    listener?.dispose()
  }
}
