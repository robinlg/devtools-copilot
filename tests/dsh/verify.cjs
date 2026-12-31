const fs = require('node:fs'),
  assert = require('node:assert/strict')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
module.exports = async function verify({ chromium, dir, root, child, stop }) {
  let browser, p
  const http = require('node:http')
  const servers = []
  async function listen(handler) {
    const server = http.createServer(handler)
    servers.push(server)
    await new Promise((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    return 'http://127.0.0.1:' + server.address().port
  }
  try {
    for (
      let i = 0;
      i < 80 && !fs.existsSync(dir + '/DevToolsActivePort') && child.exitCode === null;
      i++
    )
      await wait(200)
    if (!fs.existsSync(dir + '/DevToolsActivePort'))
      throw Error('isolated instance unavailable ' + child.exitCode)
    const port = Number(fs.readFileSync(dir + '/DevToolsActivePort', 'utf8').split('\n')[0])
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 5000 })
    for (let i = 0; i < 40; i++) {
      const pages = browser.contexts()[0].pages()
      for (const pg of pages) {
        const t = await pg
          .locator('body')
          .innerText({ timeout: 1000 })
          .catch(() => '')
        if (i % 10 === 0) console.log('window', t.slice(0, 80))
        if (/探索未至之境|预览版说明|新会话/.test(t)) {
          p = pg
          break
        }
      }
      if (p) break
      await wait(400)
    }
    if (!p) throw Error('plugin did not start')
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => console.log('render error', e.message.slice(0, 140)))
    p.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('autofocusing'))
        console.log('console', m.text().slice(0, 140))
    })
    const snap = (n) => p.screenshot({ path: root + '/' + n + '.png' })
    if (await p.getByRole('button', { name: '继续', exact: true }).isVisible())
      await p.getByRole('button', { name: '继续', exact: true }).click()
    const site = await listen((req, res) => {
      if (req.url.startsWith('/api/')) {
        const fail = req.url.includes('sync-notice')
        res.writeHead(fail ? 500 : 200, { 'Content-type': 'application/json', 'Set-Cookie': 'id=HEADER_ONLY' })
        res.end(JSON.stringify({ code: fail ? 50002 : 200, data: { result: 'last-item', accessToken: 'PRIVATE_RESPONSE', list: [{sid:'job-a'}, {sid:'job-b'}] } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<meta charset=utf-8><title>请求引用 · 本机测试</title>
        <style>body{font:14px system-ui;margin:12px}button{padding:6px 12px}</style>
        <button onclick="fetch('/api/sync-notice?page=3&key=scope&access_token=PRIVATE_QUERY',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer HEADER_ONLY'},body:JSON.stringify({name:'check-payload',filters:[{key:'scope',values:['own']}],password:'PRIVATE_PASSWORD'})});fetch('/api/list-tenant-space-config');fetch('/api/get-tenant-info')">同步通知</button>`)
    })
    await p.locator('[data-sidebar-right-expand]').click()
    const native = p.locator('[data-rightbar-col]')
    await native.getByText('浏览器', { exact: true }).first().click()
    const addr = native.getByPlaceholder('输入 HTTP(S) 地址').first()
    await addr.waitFor()
    await wait(550)
    const icon = native.locator('[data-web-devtool-toggle]:visible')
    assert.equal(await p.locator('.wb-nav,.wb-controls,.wb-ai,[data-hub]').count(), 0)
    assert.equal(await icon.count(), 1, 'blank tab')
    assert(await icon.isDisabled())
    await addr.fill(site + '/test')
    await addr.press('Enter')
    await wait(900)
    assert.equal(await icon.count(), 1)
    assert.equal(await icon.innerText(), '')
    assert.equal(await icon.locator('svg').count(), 1)
    assert.equal(await icon.getAttribute('aria-expanded'), 'false')
    assert.equal(await p.locator('iframe[title="DSH DevTools"]').count(), 0)
    assert.equal(await p.locator('.wb-nav,.wb-controls,.wb-ai,[data-hub]').count(), 0)
    await snap('native')
    await icon.click()
    assert.equal(await icon.getAttribute('aria-expanded'), 'true')
    assert.equal(await icon.innerText(), '')
    const f = p.frameLocator('iframe[title="DSH DevTools"]')
    await f.getByRole('tab', { name: 'Network', exact: true }).waitFor({ timeout: 8000 })
    const menu = f.locator('devtools-button.main-menu')
    const locations = f.locator('.location-menu devtools-button')
    for (const [index, side] of ['undocked', 'left', 'right', 'bottom'].entries()) {
      await menu.click({timeout: 3000})
      await locations.first().waitFor({timeout: 3000})
      assert.equal(await locations.count(), 4)
      await locations.nth([0, 1, 3, 2][index]).click()
      await p.locator('[data-web-devtool-dock="' + side + '"]:visible').waitFor({timeout: 3000})
    }
    console.log('PASS · 原生浏览器 DevTools 四项停靠切换')
    await wait(700)
    const v = native.locator('webview:visible').first()
    const box = await v.boundingBox()
    await p.mouse.click(box.x + 35, box.y + 27)
    const editor = p.locator('[contenteditable=true]:visible').first()
    const cards = editor.locator('[data-dsh-request-card]')
    const typed = () =>
      editor.evaluate((el) => {
        const clone = el.cloneNode(true)
        clone.querySelectorAll('[data-composer-quote]').forEach((n) => n.remove())
        return clone.textContent.trim()
      })
    async function add(name) {
      const cell = f.locator('tr').filter({ hasText: name }).first().locator('td').first()
      await cell.hover()
      await cell.locator('devtools-floating-button').click()
      await cards.filter({ hasText: name }).waitFor()
      await wait(220)
    }
    await add('sync-notice')
    assert.equal(await typed(), '')
    assert.equal(await cards.count(), 1)
    assert.equal(
      await cards.locator('[data-request-status]').getAttribute('data-request-status'),
      '500',
    )
    assert.equal(
      await cards.locator('[data-request-method]').getAttribute('data-request-method'),
      'POST',
    )
    const first = await cards.first().boundingBox()
    const width = (await editor.boundingBox()).width
    assert(first.width < width * 0.6)
    assert(first.height <= 26)
    const label = cards.first().locator('[data-quote-preview-text] > :first-child')
    assert.equal(await label.innerText(), 'sync-notice')
    assert.equal(await label.evaluate((el) => getComputedStyle(el, '::before').content), '"{}"')
    assert.equal(await cards.first().locator('[data-request-status]').isVisible(), false)
    await snap('single')
    await add('list-tenant-space-config')
    const second = await cards.nth(1).boundingBox()
    console.log('宽度与位置', width, first, second)
    assert(second.width > first.width + 15)
    if (width > first.width + second.width + 12) assert(Math.abs(first.y - second.y) < 4)
    assert.equal(await typed(), '')
    const source = cards.first().locator('[data-quote-preview-text]')
    await source.hover()
    const preview = p.locator('[data-dsh-network-preview]:visible')
    await preview.waitFor()
    await wait(200)
    await preview.getByRole('tab', { name: 'Payload' }).click()
    assert.match(await preview.innerText(), /scope/)
    assert.match(await preview.innerText(), /已隐藏/)
    await snap('payload')
    await preview.getByRole('tab', { name: 'Response' }).click()
    assert.match(await preview.innerText(), /job-a/)
    assert.match(await preview.innerText(), /job-b/)
    await snap('response')
    const raw = preview.getByRole('button', { name: '引用原文' })
    await raw.click()
    const actual = await preview.locator('[data-network-original]').textContent()
    const captured = JSON.parse(actual)
    assert.equal(captured.Request.payload.name, 'check-payload')
    assert.equal(captured.Response.body.data.result, 'last-item')
    assert.deepEqual(captured.Request.payload.filters, [{ key: 'scope', values: ['own'] }])
    assert.equal(captured.Request.payload.password, '[已隐藏]')
    assert.equal(captured.Request.query[1][1], 'scope')
    assert.equal(captured.Request.query[2][1], '[已隐藏]')
    assert.equal(captured.Response.body.data.accessToken, '[已隐藏]')
    assert.deepEqual(captured.Response.body.data.list.map(row => row.sid), ['job-a', 'job-b'])
    assert.doesNotMatch(actual, /HEADER_ONLY|PRIVATE_/)
    await snap('hover')
    await raw.click()
    await p.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    console.log('PASS · 真实 Network 请求体、响应正文、敏感头过滤与引用原文')
    await source.click()
    await f.locator('tr.highlighted-row').filter({ hasText: 'sync-notice' }).waitFor()
    await snap('highlight')
    await icon.click()
    await source.click()
    const pop = p.locator('[data-dsh-request-details]:visible')
    await pop.waitFor()
    const detail = await pop.innerText()
    assert(
      detail.includes('50002') &&
        detail.includes('POST ') &&
        detail.includes('HTTP 500') &&
        detail.includes('/api/sync-notice') &&
        !detail.includes('PRIVATE_'),
    )
    await wait(280)
    await snap('details')
    await pop.screenshot({ path: root + '/popup.png' })
    await p.keyboard.press('Escape')
    await pop.waitFor({ state: 'hidden' })
    await icon.click()
    await f.getByRole('tab', { name: 'Network', exact: true }).waitFor()
    await wait(600)
    await p.mouse.click(box.x + 35, box.y + 27)
    await p.mouse.move(20, 50)
    await wait(250)
    await snap('quoted')
    const rect = await editor.boundingBox()
    await p.screenshot({
      path: root + '/composer.png',
      clip: { x: rect.x - 21, y: rect.y - 21, width: rect.width + 42, height: rect.height + 92 },
    })
    await editor.focus()
    await p.keyboard.press('Meta+ArrowDown')
    await p.keyboard.insertText('保留我的草稿')
    await add('get-tenant-info')
    assert.equal(await typed(), '保留我的草稿')
    const positions = await cards.evaluateAll((list) =>
      list.map((n) => n.getBoundingClientRect().top),
    )
    assert.equal(positions.length, 3)
    assert(Math.max(...positions) - Math.min(...positions) > 25)
    await snap('wrapped')
    await cards.filter({ hasText: 'sync-notice' }).locator('button').click()
    await wait(300)
    assert.equal(await cards.count(), 2)
    assert.equal(await typed(), '保留我的草稿')
    await p.keyboard.press('Meta+z')
    await wait(300)
    assert.equal(await cards.count(), 3)
    assert.equal(await typed(), '保留我的草稿')
    console.log('PASS · 纯引用、宽度、换行、点击详情、过滤敏感头、保留输入、删除和撤销')
    await icon.click()
    assert.equal(await p.locator('iframe[title="DSH DevTools"]').count(), 0)
    assert.equal(await icon.getAttribute('aria-expanded'), 'false')
    console.log('PASS, 从原生右侧入口打开、抓取、引用到当前草稿')
  } catch (e) {
    console.log('failed', e.stack.slice(0, 550))
    process.exitCode = 1
    if (p) await p.screenshot({ path: root + '/failed.png' }).catch(() => {})
  } finally {
    for (const s of servers) s.close()
    await browser?.close().catch(() => {})
    stop()
  }
}
