// Bind one toggle to each native browser toolbar, including an empty tab.
function apply(ctx) {
  const cards = installRequestCards()
  const side = ctx.sidebarRight
  const sessions = new Map()
  // A workspace pick moves the draft while its original page stays live.
  function draft(session) {
    const panel = window[Symbol.for('dsh.workspace-panel.v1')]
    return sessions.get(panel ? panel.chat(session) : session)?.current
  }
  const bindings = new Map()
  const dock = 'conversation.input.dock'
  ctx.slots.inject(dock, () =>
    ctx.slots.register(
      { name: dock, id: 'devtools-copilot/actions' },
      function Dock({ sessionId, inputActions }) {
        const ref = useRef(inputActions)
        ref.current = inputActions
        useEffect(() => {
          sessions.set(sessionId, ref)
          return () => {
            if (sessions.get(sessionId) === ref) sessions.delete(sessionId)
          }
        }, [sessionId])
        return null
      },
    ),
  )
  let task
  function sync() {
    task = 0
    cards.sync()
    const found = new Set()
    for (const pane of document.querySelectorAll(
      '[data-plugin="@deepseek-ai/dsh-client-ui-sidebar-browser"]',
    )) {
      const bar = pane.querySelector('form')
      const session = bar?.closest('[data-sidebar-right-session]')?.dataset.sidebarRightSession
      if (!session || found.has(bar)) continue
      found.add(bar)
      const view = pane.querySelector('webview[data-sidebar-browser-frame="webview"]')
      const prev = bindings.get(bar)
      if (
        prev &&
        prev.view === view &&
        prev.session === session &&
        bar.querySelector('[data-web-devtool-toggle]')
      )
        continue
      prev?.dispose()
      const active = () => side.mounted.getSnapshot() === session
      const actions = {
        get current() {
          return draft(session)
        },
      }
      const reveal = () => {
        if (side.isFullscreen()) side.exitFullscreen()
        document.dispatchEvent(
          new CustomEvent('dsh:request-quoted', { detail: { sessionId: session } }),
        )
      }
      bindings.set(bar, {
        view,
        session,
        dispose: bind(nativeDevToolAdapter(view), bar, active, actions, reveal),
      })
    }
    for (const bar of document.querySelectorAll('form[data-work-bridge="1"]')) {
      const bridge = readBrowserBridge(bar)
      if (!bridge || bridge.version !== 1 || bridge.provider !== 'chromium') continue
      found.add(bar)
      const previous = bindings.get(bar)
      if (previous?.bridge === bridge && bar.querySelector('[data-web-devtool-toggle]')) continue
      previous?.dispose()
      const session = bridge.sessionId
      const active = () => side.mounted.getSnapshot() === session && bridge.active()
      const actions = {
        get current() {
          return active() ? draft(session) : null
        },
      }
      const reveal = () => {
        if (active())
          document.dispatchEvent(
            new CustomEvent('dsh:request-quoted', { detail: { sessionId: session } }),
          )
      }
      bindings.set(bar, {
        bridge,
        dispose: bind(workDevToolAdapter(bridge), bar, active, actions, reveal),
      })
    }
    for (const [bar, entry] of bindings) {
      if (!found.has(bar)) {
        entry.dispose()
        bindings.delete(bar)
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (!task) task = requestAnimationFrame(sync)
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-work-bridge'],
  })
  sync()
  ctx.effect(
    () => () => {
      observer.disconnect()
      cards.dispose()
      cancelAnimationFrame(task)
      for (const entry of bindings.values()) entry.dispose()
      bindings.clear()
      sessions.clear()
    },
    'Native DevTools cleanup',
  )
}
