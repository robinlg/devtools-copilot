// WorkBuddy reports its browser editor as a Tab with no input. In 5.1.1
// several browser tabs may even share the same Tab object. Only listTabs
// supplies real viewIds. Never use the most recently interacted guest.
function matches(editor, tabs) {
  if (!editor || editor.input != null || !editor.label) return []
  return tabs.filter(tab => tab.viewId && tab.title === editor.label)
}

// Reorienting WorkBuddy's editor grid can remount an Electron guest. The
// native globe creates the guest *before* onDidChangeTabs, so prepare an
// unsplit window while it still contains no browser, never on first dock.
async function prepareBrowserLayout(vscode, current = () => true) {
  const { commands, window: { tabGroups } } = vscode
  const group = tabGroups.all[0]
  const safe = () => current() && group && tabGroups.all.length === 1 &&
    tabGroups.all[0] === group && !group.tabs.some(tab =>
      tab.input instanceof vscode.TabInputWebview || tab.input instanceof vscode.TabInputCustom)
  try {
    if (!safe()) return
    const layout = await commands.executeCommand('vscode.getEditorLayout')
    if (!safe() || layout?.orientation !== 1 || layout.groups?.length !== 1 || layout.groups[0].groups) return
    const result = await commands.executeCommand('codebuddy.browser.listTabs')
    if (!safe() || !result?.ok || result.tabs?.length !== 0) return
    await commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{}] })
  } catch { /* Optional optimization: never block opening a tab on older IDEs. */ }
}

function watchBrowser(vscode, { connect, ambiguous, closed }) {
  const { commands, window: { tabGroups }, workspace } = vscode
  let timer, generation = 0, disposed = false
  const enabled = () => workspace.getConfiguration('devtoolsCopilot').get('autoOpenNetwork', true)
    && workspace.getConfiguration('codingcopilot').get('browserAutomation', true)

  function schedule(checkClosed = false) {
    clearTimeout(timer)
    const ticket = ++generation
    const editor = tabGroups.activeTabGroup.activeTab
    if (disposed || !enabled() || (!checkClosed && (!editor || editor.input != null))) return
    const current = () => !disposed && ticket === generation && enabled() &&
      tabGroups.activeTabGroup.activeTab === editor

    async function check(attempt) {
      if (!current()) return
      const result = await commands.executeCommand('codebuddy.browser.listTabs')
      if (!current() || !result?.ok || !Array.isArray(result.tabs)) return
      if (checkClosed) {
        closed(result.tabs)
        // Activation can happen after the IDE restores an existing browser.
        // Only prepare the next launch once the last guest has gone away.
        if (!result.tabs.length) return prepareBrowserLayout(vscode, current)
      }
      if (!editor || editor.input != null) return
      const candidates = matches(editor, result.tabs)
      if (candidates.length > 1) return ambiguous()
      const tab = candidates[0]
      if (tab && tab.isReady !== false && /^https?:\/\//i.test(tab.url)) {
        if (await connect(tab, current) !== false) return
      }
      // A new tab can have neither a title nor a URL until the first redirect.
      // Stop retrying on any newer event, or after a bounded startup window.
      if (current() && attempt < 15 && result.tabs.length)
        queue(attempt + 1, Math.min(1000, 180 * (attempt + 1)))
    }
    function queue(attempt, ms) {
      timer = setTimeout(() => {
        // The CodeBuddy browser command isn't available in plain VS Code.
        check(attempt).catch(() => {})
      }, ms)
    }
    queue(0, 180)
  }

  const listeners = [
    tabGroups.onDidChangeTabs(event => {
      const browserClosed = event.closed.some(tab => tab.input == null)
      if (browserClosed || [...event.opened, ...event.changed].some(t => t.isActive))
        schedule(browserClosed)
    }),
    tabGroups.onDidChangeTabGroups(() => schedule()),
    workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('devtoolsCopilot.autoOpenNetwork') ||
          e.affectsConfiguration('codingcopilot.browserAutomation')) schedule()
    }),
  ]
  schedule()
  const startup = generation
  void prepareBrowserLayout(vscode, () => !disposed && startup === generation && enabled())
  return {
    schedule,
    dispose() {
      disposed = true
      clearTimeout(timer)
      for (const listener of listeners) listener.dispose()
    },
  }
}

module.exports = { watchBrowser, prepareBrowserLayout }
