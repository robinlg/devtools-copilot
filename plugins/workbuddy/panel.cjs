const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')

function html(url, status = '') {
  const origin = url && new URL(url).origin
  const nonce = randomUUID()
  return `<!doctype html><html lang="zh-CN"><head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin || "'none'"}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
  <style nonce="${nonce}">
    body {display:flex;flex-direction:column;height:100vh;margin:0;padding:0}
    header {display:flex;align-items:center;gap:10px;padding:7px 10px;border-bottom:1px solid var(--vscode-panel-border)}
    strong {font-size:12px} span {color:var(--vscode-descriptionForeground);flex:1}
    button {font:inherit;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground);
      border:0;border-radius:4px;padding:4px 9px;cursor:pointer;white-space:nowrap}
    button:hover {background:var(--vscode-button-secondaryHoverBackground)}
    iframe {border:0;width:100%;min-height:0;flex:1}p {margin:24px;line-height:1.6}
  </style></head><body>
  <header><strong>Network</strong><span>悬停请求行，点击行末图标引用到对话</span>
    <button id="refresh">重新连接</button><button id="list">请求列表</button></header>
  <script nonce="${nonce}">
    const api = acquireVsCodeApi()
    for (const type of ['refresh','list']) document.getElementById(type).onclick = () => api.postMessage({type})
    window.addEventListener('message',e=>{
      if(e.origin!==${JSON.stringify(origin)} || e.source!==document.querySelector('iframe')?.contentWindow) return
      if(['web-devtool:quote','web-devtool:error','web-devtool:close'].includes(e.data?.type))
        api.postMessage(e.data)
    })
  </script>
  ${url ? '<iframe title="DevTools Copilot Network" src="' + url + '"></iframe>' : '<p>' + status + '</p>'}
  </body></html>`
}

exports.createNetworkPanel = function (vscode, attach) {
  const { window, commands, workspace } = vscode
  const run = (id, args) => commands.executeCommand('codebuddy.browser.' + id, args)
  const enabled = () => workspace.getConfiguration('codingcopilot').get('browserAutomation', true)
  let current, opening = false
  const retry = '页面已切换或连接已断开，请重新连接。'
  const unavailable = '无法加载当前版本的内置 DevTools。可使用上方的请求列表。'

  async function open() {
    if (opening) return
    opening = true
    try {
      if (!enabled()) return void window.showWarningMessage('请先在 WorkBuddy Code 中启用浏览器自动化。')
      const result = await run('listTabs')
      const tabs = result?.tabs?.filter(t => t.viewId && /^https?:\/\//i.test(t.url)) || []
      if (!tabs.length) return void window.showInformationMessage('请先在编辑器内置浏览器中打开 HTTP 或 HTTPS 网页。')
      const tab = tabs.length === 1 ? tabs[0] : (await window.showQuickPick(
        tabs.map((t, i) => ({ label: t.title || new URL(t.url).host, description: new URL(t.url).origin,
          detail: '标签页 ' + (i + 1), tab: t })), { title: 'DevTools Copilot · 选择浏览器标签页' }))?.tab
      if (!tab) return
      const site = new URL(tab.url).origin
      if (!current) {
        const panel = window.createWebviewPanel('devtoolsCopilot.network', 'DevTools Copilot · Network',
          vscode.ViewColumn.Beside, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true })
        current = { panel }
        panel.onDidDispose(() => {
          const previous = current
          if (previous?.panel !== panel) return
          current = undefined
          previous.connection?.close()
        })
        panel.webview.onDidReceiveMessage(async message => {
          if (current?.panel !== panel) return
          if (message.type === 'refresh') return open()
          if (message.type === 'list') return commands.executeCommand('devtoolsCopilot.pick')
          if (message.type === 'web-devtool:close') return panel.dispose()
          if (message.type === 'web-devtool:error') {
            return void window.showWarningMessage('请求无法引用，请检查请求类型或脱敏限制。')
          }
          if (message.type !== 'web-devtool:quote' || !current.connection || !enabled()) return
          const d = message.detail
          if (!d || d.pageOrigin !== current.site || typeof d.path !== 'string' || !/^[A-Z-]+$/.test(d.method)) return
          try {
            const { formatQuote } = await import('./network.mjs')
            await attach({ name: d.method + '-' + (d.path.split('/').filter(Boolean).at(-1) || 'root'),
              text: formatQuote(d) })
          } catch { window.showWarningMessage('请求引用失败，请重新连接。') }
        })
      } else current.panel.reveal(current.panel.viewColumn)
      const previous = current
      const panel = previous.panel
      const session = current = { panel, site }
      previous.connection?.close()
      panel.title = 'Network · ' + new URL(site).host
      panel.webview.html = html(null, '正在连接内置浏览器…')
      function expired() {
        if (current !== session) return
        session.connection = undefined
        panel.webview.html = html(null, retry)
      }
      let asset
      try {
        const { openAssets } = await import('./resources.mjs')
        asset = await openAssets(vscode.env.appRoot)
      } catch {
        if (current === session) panel.webview.html = html(null, unavailable)
        return
      }
      // Splitting an editor group can briefly detach the browser guest.
      const { attachBridge } = await import('../../packages/devtools/connection.js')
      const { connectNetwork } = await import('./bridge.mjs')
      for (let i = 0; i < 6; i++) {
        await delay(250)
        if (current !== session) return
        try {
          const connection = await attachBridge(site, expired, end =>
            connectNetwork({ run, viewId: tab.viewId, site, asset, enabled }, end),
            { title: '引用到 WorkBuddy Code 当前对话' })
          if (current !== session) return connection.close()
          session.connection = connection
          panel.webview.html = html(connection.url)
          return
        } catch { /* Wait for the same tab. Never select a replacement by URL. */ }
      }
      expired()
    } catch {
      window.showWarningMessage('无法连接内置浏览器，请检查 WorkBuddy Code 版本和浏览器自动化设置。')
    } finally { opening = false }
  }
  return { open, dispose: () => current?.panel.dispose() }
}
