// BrowserBridge v1 is negotiated on the toolbar that owns the tab. Never search by URL.
function readBrowserBridge(bar) {
  let value
  bar.dispatchEvent(
    new CustomEvent('dsh:browser-bridge:v1', {
      detail: {
        accept: (b) => {
          value = b
        },
      },
    }),
  )
  return value
}
function workDevToolAdapter(bridge) {
  return {
    view: bridge.view,
    retainHidden: true,
    available: () => bridge.available(),
    prepare: () => bridge.authorize(),
  }
}
// The native provider can later implement prepare() using an official per-tab
// CDP transport. An open-only API would not supply request data for quotes.
function nativeDevToolAdapter(view) {
  if (!view) return null
  return {
    view,
    available: () => true,
    async prepare() {
      return { time: await view.executeJavaScript('performance.timeOrigin') }
    },
  }
}
