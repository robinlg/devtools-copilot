const dockKey = 'devtools-copilot.dock.v1'
function dockPreferences() {
  try {
    return readDockState(JSON.parse(localStorage.getItem(dockKey)
      ?? localStorage.getItem('devtool-bridge.dock.v1')
      ?? localStorage.getItem('dsh-web-devtool.dock.v1')))
  } catch { return readDockState() }
}

function mountDock(root, view, frame, url, close) {
  return mountDevToolsDock(root, view, frame, url, close, {
    state: dockPreferences(),
    save(state) {
      try { localStorage.setItem(dockKey, JSON.stringify(state)) } catch { /* Session only. */ }
    },
    signalDrag: active => view.dispatchEvent(new CustomEvent('dsh:devtools-drag', { detail: active })),
  })
}
