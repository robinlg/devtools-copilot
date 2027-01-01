const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { requestContext, addContext } = require('./chat-context.cjs')
const { watchBrowser, prepareBrowserLayout } = require('./browser-events.cjs')
const viewId = 'devtoolsCopilot.nativeNetwork'
const panelTitle = 'DevTools Copilot'

const rightId = 'devtoolsCopilot.rightNetwork'
const layouts = {
  bottom: ['下方', 'M3 14h12M15 3v18'],
  right: ['右侧上下', 'M13 3v18M13 12h8'],
  columns: ['三列并排', 'M9 3v18M16 3v18'],
}

function layoutButtons(active) {
  return Object.entries(layouts).map(([id, [label, path]]) =>
    `<button data-action="${id}" title="${label}" aria-label="${label}" aria-pressed="${id === active}">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2"/><path d="${path}"/>
      </svg></button>`).join('')
}

function html(url, status, token, layout) {
  const origin = url && new URL(url).origin
  const nonce = randomUUID()
  return `<!doctype html><html lang="zh-CN"><head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin || "'none'"}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
  <style nonce="${nonce}">
    body {display:flex;flex-direction:column;height:100vh;margin:0;padding:0}
    header {display:flex;align-items:center;gap:2px;padding:2px 6px;border-bottom:1px solid var(--vscode-panel-border)}
    strong {font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}
    button {font:inherit;color:var(--vscode-foreground);background:transparent;
      border:0;border-radius:4px;padding:4px 7px;cursor:pointer;white-space:nowrap}
    button:hover {background:var(--vscode-toolbar-hoverBackground)}
    header button {display:flex;padding:4px}
    button[aria-pressed=true] {color:var(--vscode-textLink-foreground);background:var(--vscode-toolbar-activeBackground)}
    button:focus-visible {outline:1px solid var(--vscode-focusBorder)}
    iframe {border:0;width:100%;min-height:0;flex:1}
    main {margin:auto;text-align:center;padding:12px;color:var(--vscode-descriptionForeground);line-height:1.7}
    main button {margin:10px 0;background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
    main button:hover {background:var(--vscode-button-hoverBackground)}
  </style></head><body>
  <header><strong id="site"></strong>${url ? layoutButtons(layout) : ''}</header>
  ${url ? '<iframe title="DevTools Copilot Network" src="' + url + '"></iframe>'
    : '<main>' + status + '</main>'}
  <script nonce="${nonce}">
    const api = acquireVsCodeApi()
    const send = message => api.postMessage({...message, token:${JSON.stringify(token)}})
    document.getElementById('site').textContent = ${JSON.stringify(url ? status : panelTitle)}
    for (const button of document.querySelectorAll('button'))
      button.onclick = () => send({ type: button.dataset.action })
    window.addEventListener('message',e=>{
      if(e.origin!==${JSON.stringify(origin)} || e.source!==document.querySelector('iframe')?.contentWindow) return
      if(['web-devtool:quote','web-devtool:error','web-devtool:close'].includes(e.data?.type))
        send(e.data)
    })
  </script></body></html>`
}

function address(value) {
  const raw = value.trim()
  if (!raw || (/^[a-z][\w+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw))) return
  const local = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(raw)
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : (local ? 'http://' : 'https://') + raw)
    if (!url.username && !url.password) return url.href
  } catch {}
}

exports.createNetworkPanel = function (vscode, extensionId, state) {
  const { window, commands, workspace } = vscode
  const run = (id, args) => commands.executeCommand('codebuddy.browser.' + id, args)
  const enabled = () => workspace.getConfiguration('codingcopilot').get('browserAutomation', true)
  const warn = text => void window.showWarningMessage(text)
  const start = '输入网址打开原生浏览器和 Network。<br><button data-action="native">输入网址</button>'
  const retry = '连接已断开，请检查网页后重新连接。<br><button data-action="refresh">重新连接</button>'
  const hosts = new Map()
  let active, opening = false, adding = false, disposed = false
  let dismissedId
  const stacked = value => commands.executeCommand('setContext', 'devtoolsCopilot.stacked', value)

  async function quote(host, session, detail) {
    if (!session.connection || !enabled() || !detail || detail.pageOrigin !== session.site ||
        typeof detail.path !== 'string' || !/^[A-Z][A-Z0-9-]{0,30}$/.test(detail.method)) return
    if (adding) return warn('正在添加上一条请求，请稍后再试。')
    adding = true
    try {
      const { formatQuote } = await import('./network.mjs')
      const { item, truncated } = requestContext(detail, formatQuote)
      await vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')?.activate()
      if (host.session !== session || !session.connection || !enabled()) return warn('页面已切换，请重新选择请求。')
      await addContext(commands, extensionId, item)
      const note = detail.summaryOnly ? '（敏感接口仅添加摘要）' : truncated ? '（内容已截断）' : ''
      window.setStatusBarMessage('$(comment) 已添加 ' + item.label + note + ' 到对话草稿', 4500)
    } catch (err) {
      if (err.message === 'unsupported') warn('当前版本不支持原生会话引用，请使用「请求列表」。')
      else if (err.message === 'chat_unavailable') warn('请先打开 WorkBuddy Code 对话。')
      else if (err.message === 'rate_limited') warn('引用过于频繁，请稍后再试。')
      else warn('未能确认引用结果，请检查对话草稿。')
    } finally { adding = false }
  }

  // Give each document a separate token. A queued event from an old iframe
  // must not be attributed to a new tab, even if the two URLs are identical.
  function reset(host, status) {
    const previous = host.session
    const session = host.session = { token: randomUUID() }
    previous?.connection?.close()
    if (status) host.view.webview.html = html(null, status, session.token)
    return session
  }
  function createHost(view, layout) {
    const host = { view, layout }
    hosts.set(layout, host)
    view.webview.options = { enableScripts: true, localResourceRoots: [] }
    view.onDidDispose(() => {
      if (hosts.get(layout) === host) hosts.delete(layout)
      if (active === host) active = undefined
      reset(host)
    })
    view.webview.onDidReceiveMessage(message => {
      const session = host.session
      if (disposed || !session || message?.token !== session.token || typeof message.type !== 'string') return
      if (Object.hasOwn(layouts, message.type)) {
        if (active === host && session.tab && message.type !== layout)
          return open({ layout: message.type, selected: session.tab })
        return
      }
      switch (message.type) {
        case 'native': return open({ layout, newTab: true })
        case 'refresh': return open({ layout })
        case 'web-devtool:close':
          if (active === host) {
            dismissedId = session.tab?.viewId
            void dismiss(host)
          }
          break
        case 'web-devtool:error': return warn('请求无法引用，请检查请求类型或脱敏限制。')
        case 'web-devtool:quote': return quote(host, session, message.detail)
      }
    })
    reset(host, start)
    return host
  }

  const providers = [[viewId, 'bottom'], [rightId, 'right']].map(([id, layout]) =>
    window.registerWebviewViewProvider(id, {
      resolveWebviewView(view) {
        const host = createHost(view, layout)
        view.onDidChangeVisibility(() => {
          if (!view.visible && hosts.get(layout) === host) {
            if (active === host) dismissedId = host.session.tab?.viewId
            reset(host, start)
          }
        })
      },
    }))

  async function dismiss(host) {
    if (active === host) active = undefined
    reset(host, start)
    if (host.layout === 'columns') {
      hosts.delete('columns')
      host.view.dispose()
    } else if (host.layout === 'right') {
      await stacked(false)
    } else if (host.view.visible) {
      await commands.executeCommand('workbench.action.closePanel')
    }
  }

  async function show(layout, preserveFocus) {
    if (layout === 'columns') {
      const current = hosts.get(layout)
      if (current) {
        current.view.reveal(current.view.viewColumn, true)
        return current
      }
      return createHost(window.createWebviewPanel('devtoolsCopilot.network',
        panelTitle, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { retainContextWhenHidden: true }), layout)
    }
    if (layout === 'right') await stacked(true)
    const id = layout === 'right' ? rightId : viewId
    await commands.executeCommand(id + '.focus', { preserveFocus })
    for (let i = 0; !hosts.has(layout) && i < 40; i++) await delay(50)
    const host = hosts.get(layout)
    if (!host) throw Error('panel')
    return host
  }

  async function choose(newTab) {
    if (!newTab) {
      const result = await run('listTabs')
      if (!result?.ok) throw Error('tabs')
      const tabs = result.tabs.filter(t => t.viewId && /^https?:\/\//i.test(t.url))
      if (tabs.length === 1) return tabs[0]
      if (tabs.length) return (await window.showQuickPick(
        tabs.map((t, i) => ({ label: t.title || new URL(t.url).host, description: new URL(t.url).origin,
          detail: '标签页 ' + (i + 1) + ' · ' + new URL(t.url).pathname, tab: t })), { title: 'DevTools Copilot · 选择原生浏览器标签页' }))?.tab
    }
    const input = await window.showInputBox({
      title: '打开原生浏览器和 Network', placeHolder: 'https://example.com 或 http://localhost:3000',
      validateInput: value => address(value) ? undefined : '请输入不含账号密码的 HTTP 或 HTTPS 网址',
    })
    if (!input) return
    await prepareBrowserLayout(vscode, () => !disposed && enabled())
    const tab = await run('newTab', { url: address(input), position: 'active' })
    if (!tab?.ok || !tab.viewId) throw Error('open')
    return tab
  }

  async function open({ layout = state.get('networkLayout', 'bottom'), newTab = false, selected, current } = {}) {
    if (disposed || opening || adding) return
    if (!Object.hasOwn(layouts, layout)) layout = 'bottom'
    opening = true
    try {
      if (!enabled()) return warn('请先在 WorkBuddy Code 中启用浏览器自动化。')
      const tab = selected || await choose(newTab)
      if (!tab || disposed) return
      dismissedId = undefined
      const site = new URL(tab.url).origin
      if (active && active.layout !== layout) await dismiss(active)
      if (newTab || layout === 'right' || (current && !active)) {
        try { await commands.executeCommand('coding-copilot.webviews.chat.focus', { preserveFocus: !!current }) }
        catch { /* Network remains usable when chat is unavailable. */ }
      }
      if (current && !current()) return
      const host = await show(layout, !!current)
      if (disposed) return
      active = host
      const session = reset(host, '正在连接原生浏览器…')
      session.site = site
      session.tab = tab
      const label = new URL(site).host
      function expired() {
        if (host.session === session) reset(host, retry)
      }
      let asset
      try {
        const { openAssets } = await import('./resources.mjs')
        asset = await openAssets(vscode.env.appRoot)
      } catch {
        if (host.session === session) reset(host, '当前版本的 DevTools 资源不可用，请使用上方的请求列表。')
        return
      }
      const { attachBridge } = await import('../../packages/devtools/connection.js')
      const { connectNetwork } = await import('./bridge.mjs')
      for (let i = 0; i < 6; i++) {
        if (i || layout === 'columns') await delay(250)
        if (host.session !== session) return
        try {
          const connection = await attachBridge(site, expired, end =>
            connectNetwork({ run, viewId: tab.viewId, site, asset, enabled,
              onNavigation: () => { if (host.session === session) watcher.schedule() } }, end),
            { title: '引用到 WorkBuddy Code 当前对话', allowSummary: true })
          if (host.session !== session) return connection.close()
          session.connection = connection
          host.view.webview.html = html(connection.url, label, session.token, layout)
          void state.update('networkLayout', layout).then(undefined, () => warn('未能保存 Network 布局。'))
          return
        } catch { /* A new guest may still be loading. Only retry the selected tab. */ }
      }
      expired()
    } catch {
      if (layout === 'right' && !active) await stacked(false)
      warn('无法连接原生浏览器，请检查网址、WorkBuddy Code 版本和浏览器自动化设置。')
    } finally { opening = false }
  }
  const watcher = watchBrowser(vscode, {
    connect(tab, current) {
      if (opening || adding) return false
      const session = active?.session
      if (dismissedId === tab.viewId) return
      if (session?.connection && session.tab.viewId === tab.viewId && session.tab.url === tab.url) return
      return open({ selected: tab, current })
    },
    ambiguous() {
      if (opening || adding) return
      const message = '有多个同名网页，请点击编辑器的脉冲图标选择要连接的标签页。'
      if (active?.view.visible) reset(active, message)
      else window.setStatusBarMessage('$(info) ' + message, 5000)
    },
    closed(tabs) {
      const id = active?.session.tab?.viewId
      if (!opening && id && !tabs.some(t => t.viewId === id)) void dismiss(active)
    },
  })
  return { open, dispose() {
    disposed = true
    watcher.dispose()
    for (const host of hosts.values()) reset(host)
    hosts.get('columns')?.view.dispose()
    for (const provider of providers) provider.dispose()
    void stacked(false)
  } }
}
