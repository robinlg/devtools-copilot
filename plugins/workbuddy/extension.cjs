const vscode = require('vscode')
const { randomUUID } = require('node:crypto')
const { createAttachments } = require('./attachment.cjs')
const { window, workspace, commands, ThemeIcon, Uri } = vscode
const run = (id, ...args) => commands.executeCommand(id, ...args)
const scheme = 'devtools-copilot'
const expired = '请求已失效或详情不可用，请刷新后重新选择。'
const empty = '请在编辑器内置浏览器打开网页并产生请求。工作台窗口的页面不可见。'
const unsupported = '无法读取网络请求，请检查 WorkBuddy Code IDE 版本及浏览器自动化设置。'

function describe(row) {
  const time = new Date(row.time).toLocaleTimeString('zh-CN', { hour12: false })
  const ms = Number.isFinite(row.duration) ? ' · ' + Math.round(row.duration) + ' ms' : ''
  return {
    label: row.method + '  ' + row.path,
    description: [row.failed ? '失败' : row.status || '…', time + ms].join(' · '),
    detail: row.target + '  ·  ' + (row.type || 'HTTP') + '  ·  页面 ' + row.origin,
  }
}

let attachments
exports.deactivate = () => attachments?.close()
exports.activate = async function (context) {
  const { listRequests, readQuote } = await import('./network.mjs')
  attachments = createAttachments(vscode)
  const changed = new vscode.EventEmitter()
  const previews = new Map()
  let rows = [], interval, pending, adding = false
  const sub = (...items) => context.subscriptions.push(...items)
  const command = (name, callback) => sub(commands.registerCommand('devtoolsCopilot.' + name, callback))

  async function load(row) {
    if (!workspace.getConfiguration('codingcopilot').get('browserAutomation', true)) throw Error('disabled')
    return { name: row.method + '-' + (row.path.split('/').filter(Boolean).at(-1) || 'root'),
      text: await readQuote(run, row) }
  }
  async function attach(quote) {
    if (!quote || adding) return
    adding = true
    try {
      await attachments.add(quote.name, quote.text)
      window.setStatusBarMessage('$(comment) 已调用添加引用，请在对话框核对后手动发送', 4500)
    } catch {
      window.showWarningMessage('无法调用编辑器的代码引用功能。请打开快照，核对后手动复制。')
    } finally { adding = false }
  }
  async function add(row) {
    try { await attach(await load(row)) }
    catch { window.showWarningMessage(expired) }
  }
  async function preview(row) {
    let quote
    try { quote = await load(row) }
    catch { return window.showWarningMessage(expired) }
    const uri = Uri.from({ scheme, path: '/' + quote.name + '-' + randomUUID().slice(0, 8) + '.json' })
    previews.set(uri.toString(), quote)
    try {
      const doc = await workspace.openTextDocument(uri)
      await window.showTextDocument(doc, { preview: true })
    } catch {
      previews.delete(uri.toString())
      window.showWarningMessage('无法打开请求快照。')
    }
  }
  sub(workspace.registerTextDocumentContentProvider(scheme, {
    provideTextDocumentContent: uri => previews.get(uri.toString())?.text,
  }), workspace.onDidCloseTextDocument(doc => previews.delete(doc.uri.toString())))

  const view = window.createTreeView('devtoolsCopilot.requests', {
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      getChildren: parent => parent ? [] : rows,
      getTreeItem(row) {
        const { label, description } = describe(row)
        const item = new vscode.TreeItem(label)
        item.contextValue = 'networkRequest'
        item.description = description + ' · ' + row.host
        item.iconPath = new ThemeIcon(row.failed || row.status >= 400 ? 'error' : 'globe',
          new vscode.ThemeColor(row.failed || row.status >= 400 ? 'errorForeground' : 'textLink.foreground'))
        item.command = { title: '查看快照', command: 'devtoolsCopilot.preview', arguments: [row] }
        return item
      },
      async resolveTreeItem(item, row, token) {
        if (token.isCancellationRequested) return
        try {
          const { text } = await load(row)
          if (token.isCancellationRequested) return
          const tip = new vscode.MarkdownString()
          tip.appendText(describe(row).detail + '\n点击请求预览完整快照，点击行末的对话图标引用。')
          // Keep untrusted content inside the code fence even on older VS Code builds.
          tip.appendMarkdown('\n\n')
          tip.appendCodeblock(text.slice(0, 2800).replaceAll('`', '\\u0060') +
            (text.length > 2800 ? '\n…' : ''), 'json')
          item.tooltip = tip
        } catch { item.tooltip = expired }
        return item
      },
    },
  })
  async function refresh() {
    if (pending) return pending
    pending = (async () => {
      let result
      try {
        if (!workspace.getConfiguration('codingcopilot').get('browserAutomation', true)) throw Error()
        result = await listRequests(run)
      } catch {
        result = { rows: [], error: unsupported }
      }
      // Preserve an open hover when the visible records have not changed.
      const update = JSON.stringify(rows) !== JSON.stringify(result.rows)
      if (update) rows = result.rows
      view.description = rows.length ? String(rows.length) : ''
      view.message = result.error || (result.unavailable ? '部分页面不可用，请在网页加载后刷新。'
        : !rows.length ? result.pages ? '没有可引用的请求。请刷新网页，登录等敏感路径已排除。' : empty : undefined)
      if (update) changed.fire()
      return rows
    })()
    try { return await pending }
    finally { pending = undefined }
  }

  // A floating, searchable list is available even if the Explorer is hidden.
  async function pick() {
    const list = await refresh()
    if (!list.length) return window.showInformationMessage(view.message)
    const picker = window.createQuickPick()
    const button = { iconPath: new ThemeIcon('comment-add'), tooltip: '添加到编辑器对话' }
    picker.title = '请求引用'
    picker.placeholder = '搜索路径、域名或状态码 · 回车预览 · 行末图标引用'
    picker.matchOnDescription = picker.matchOnDetail = true
    picker.items = list.map(row => ({ ...describe(row), row, buttons: [button] }))
    picker.onDidTriggerItemButton(({ item }) => { picker.hide(); void add(item.row) })
    picker.onDidAccept(() => {
      const item = picker.selectedItems[0]
      if (item) { picker.hide(); void preview(item.row) }
    })
    picker.onDidHide(() => picker.dispose())
    picker.show()
  }
  const networkPanel = require('./panel.cjs').createNetworkPanel(vscode, context.extension.id, context.workspaceState)
  sub(networkPanel)
  command('openNetwork', () => networkPanel.open())
  command('openNative', () => networkPanel.open({ newTab: true }))
  command('openBeside', () => networkPanel.open({ layout: 'columns' }))
  command('pick', pick)
  command('add', add)
  command('preview', preview)
  command('attachPreview', uri => attach(previews.get((uri || window.activeTextEditor?.document.uri)?.toString())))
  command('refresh', async () => { await refresh() })
  function visibility() {
    clearInterval(interval)
    if (view.visible) {
      void refresh()
      interval = setInterval(() => void refresh(), 4000)
    }
  }
  sub(changed, view, view.onDidChangeVisibility(visibility), { dispose: () => clearInterval(interval) })
  visibility()
}
