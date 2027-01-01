const assert = require('node:assert/strict')
const test = require('node:test')
const { setTimeout: wait } = require('node:timers/promises')
const { watchBrowser, prepareBrowserLayout } = require('../../plugins/workbuddy/browser-events.cjs')

function setup(t, getTabs, enabled = true) {
  const seen = []
  const editor = { label: 'Browser', isActive: true }
  let onChange
  const listen = () => ({ dispose() {} })
  const watcher = watchBrowser({
    window: { tabGroups: {
      activeTabGroup: { activeTab: editor }, all: [],
      onDidChangeTabs(callback) { onChange = callback; return listen() },
      onDidChangeTabGroups: listen,
    } },
    commands: { async executeCommand(command) {
      assert.equal(command, 'codebuddy.browser.listTabs')
      return { ok: true, tabs: await getTabs() }
    } },
    workspace: {
      getConfiguration: () => ({ get: () => enabled }),
      onDidChangeConfiguration: listen,
    },
  }, {
    connect(tab) { seen.push(tab.viewId) },
    ambiguous() { seen.push('ambiguous') },
    closed() { seen.push('closed') },
  })
  t.after(() => watcher.dispose())
  return { editor, seen, change: () => onChange({ opened: [], closed: [], changed: [editor] }) }
}

const first = { title: 'Reports', viewId: 'one', url: 'https://example.org/a', isReady: true }
const second = { ...first, viewId: 'two', url: 'https://example.org/b' }

test('native editor waits for readiness and refuses duplicate titles', async t => {
  let tabs = [{ ...first, isReady: false }]
  const { editor, seen, change } = setup(t, () => tabs)
  editor.label = first.title
  await wait(260)
  assert.deepEqual(seen, [])
  tabs = [first]
  await wait(260)
  assert.deepEqual(seen, ['one'])
  tabs = [second, first]
  change()
  await wait(250)
  assert.deepEqual(seen, ['one', 'ambiguous'])
})

test('ignore a stale lookup when WorkBuddy reuses the active tab object', async t => {
  let finish
  const stale = new Promise(resolve => { finish = resolve })
  const { editor, seen, change } = setup(t, () => stale)
  editor.label = first.title
  await wait(260)
  editor.input = { uri: 'file:///demo.ts' }
  change()
  finish([first])
  await wait(220)
  assert.deepEqual(seen, [])
})

test('disabled automatic opening leaves the browser alone', async t => {
  let calls = 0
  const { change } = setup(t, () => { calls++; return [first] }, false)
  change()
  await wait(240)
  assert.equal(calls, 0)
})

function layoutFixture({ orientation = 1, groups = [{}], browsers = [] } = {}) {
  const writes = []
  const all = [{ tabs: [] }]
  const vscode = {
    TabInputWebview: class {},
    TabInputCustom: class {},
    window: { tabGroups: { all } },
    commands: { async executeCommand(command, value) {
      if (command === 'vscode.getEditorLayout') return { orientation, groups }
      if (command === 'codebuddy.browser.listTabs') return { ok: true, tabs: browsers }
      writes.push([command, value])
    } },
  }
  return { vscode, all, writes }
}

test('prepare horizontal orientation ahead of the native globe without adding a group', async () => {
  const { vscode, all, writes } = layoutFixture()
  all[0].tabs.push({ input: { uri: 'file:///demo.ts' } })
  await prepareBrowserLayout(vscode)
  assert.deepEqual(writes, [['vscode.setEditorLayout', { orientation: 0, groups: [{}] }]])
})

test('do not remount existing pages or change splits and webviews', async () => {
  for (const initial of [{ browsers: [first] }, { orientation: 0 },
    { groups: [{}, {}] }, { groups: [{ groups: [{}, {}] }] }]) {
    const { vscode, writes } = layoutFixture(initial)
    await prepareBrowserLayout(vscode)
    assert.deepEqual(writes, [])
  }
  const { vscode, all, writes } = layoutFixture()
  all[0].tabs.push({ input: new vscode.TabInputWebview() })
  await prepareBrowserLayout(vscode)
  assert.deepEqual(writes, [])
})

test('abandon a stale startup check if the editor layout changes during lookup', async () => {
  const { vscode, all, writes } = layoutFixture()
  const pending = prepareBrowserLayout(vscode)
  all.push({ tabs: [] })
  await pending
  assert.deepEqual(writes, [])
})
