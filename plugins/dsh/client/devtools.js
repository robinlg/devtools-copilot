async function rpc(op, args = {}) {
  const res = await fetch('api/devtools-copilot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, ...args }),
  })
  if (!res.ok) throw Error('DSH 插件连接失败')
  const data = await res.json()
  if (data.error) throw Error(data.error)
  return data
}
function el(tag, css, props = {}) {
  const item = Object.assign(document.createElement(tag), props)
  item.style.cssText = css
  return item
}
function bind(adapter, bar, active, actions, reveal) {
  const view = adapter?.view
  const root = bar.parentElement
  const button = el(
    'button',
    'display:inline-flex;flex:0 0 26px;order:50;height:26px;align-items:center;justify-content:center;padding:0;border:0;border-radius:6px;cursor:pointer;-webkit-app-region:no-drag',
    { type: 'button', disabled: !view, title: 'DevTools (F12)' },
  )
  button.dataset.webDevtoolToggle = ''
  button.setAttribute('aria-label', 'DevTools')
  button.setAttribute('aria-keyshortcuts', 'F12')
  button.setAttribute('aria-expanded', 'false')
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="19" height="17" rx="3"/><path d="m9.5 9-3 3 3 3m5-6 3 3-3 3"/></svg>'
  bar.append(button)
  if (!view) {
    button.style.cssText += ';opacity:0.4;cursor:default;background:transparent;color:inherit'
    return () => button.remove()
  }
  button.onmouseenter = button.onmouseleave = () => paint()
  const notice = el(
    'div',
    'flex:none;font:12px/20px system-ui;padding:4px 12px;color:#235086;background:#ebf3ff;overflow-wrap:anywhere',
  )
  notice.setAttribute('role', 'status')
  const references = new Set()
  let locating
  function cancelLocate() {
    clearTimeout(locating?.timer)
    locating = null
  }
  function locate(event) {
    const { ref, fallback } = event.detail
    if (!references.has(ref) || !current() || !frame || new URL(view.getURL()).origin !== site)
      return
    event.preventDefault()
    cancelLocate()
    locating = {
      ref,
      fallback,
      timer: setTimeout(() => {
        cancelLocate()
        fallback()
      }, 1800),
    }
    frame.contentWindow.postMessage({ type: 'web-devtool:locate', ref }, new URL(frame.src).origin)
  }
  let key,
    site,
    frame,
    disposeTimeout,
    dock
  function log(message) {
    clearTimeout(disposeTimeout)
    notice.textContent = message
    if (!notice.isConnected) bar.after(notice)
    disposeTimeout = setTimeout(() => notice.remove(), 4200)
  }
  function paint() {
    button.setAttribute('aria-expanded', String(!!key))
    button.style.background = key
      ? '#4285ff20'
      : button.matches(':hover')
        ? '#8494a424'
        : 'transparent'
    button.style.color = key ? '#387aef' : 'inherit'
  }
  function stop() {
    cancelLocate()
    references.clear()
    const old = key
    key = null
    frame?.remove()
    frame = null
    dock?.dispose()
    dock = undefined
    notice.remove()
    if (old) rpc('stop', { key: old }).catch(() => {})
    paint()
  }
  const current = () =>
    active() && view.isConnected && view.getBoundingClientRect().width > 0 && view.checkVisibility()
  // Visibility controls interaction. Only the same live document may retain
  // an existing work-browser attachment while another session has focus.
  function attached() {
    if (!view.isConnected || !adapter.available() || (!adapter.retainHidden && !current())) return false
    try { return new URL(view.getURL()).origin === site } catch { return false }
  }
  function shortcut(event) {
    if (event.key !== 'F12' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.isComposing || button.disabled || document.querySelector('dialog[open]') || !current()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) button.click()
  }
  button.onclick = async () => {
    if (key) return stop()
    if (!current()) return log('请回到当前会话的浏览器')
    const ticket = (key = crypto.randomUUID())
    paint()
    try {
      const page = new URL(view.getURL())
      if (!['http:', 'https:'].includes(page.protocol))
        throw Error('请先在地址栏打开 HTTP 或 HTTPS 网页')
      site = page.origin
      const args = await adapter.prepare()
      if (ticket !== key) return
      const data = await rpc('attach', { key, site, ...args })
      if (ticket !== key) {
        rpc('stop', { key: ticket }).catch(() => {})
        return
      }
      if (!attached()) return stop()
      if (!data.url) throw Error('调试通道未就绪')
      frame = el(
        'iframe',
        'display:block;min-width:0;min-height:0;border:none;background:white',
        { title: 'DSH DevTools' },
      )
      dock = mountDock(root, view, frame, data.url, stop)
    } catch (err) {
      if (ticket === key) {
        stop()
        log(err.message)
      }
    }
  }
  function receive(e) {
    if (!frame || e.source !== frame.contentWindow || e.origin !== new URL(frame.src).origin) return
    if (!attached()) return stop()
    if (!current()) return
    if (e.data?.type === 'web-devtool:dock') return dock?.setSide(e.data.side)
    if (e.data?.type === 'web-devtool:close') {
      stop()
      button.focus({ preventScroll: true })
      return
    }
    if (e.data?.type === 'web-devtool:located' && locating && locating.ref === e.data.ref) {
      const { fallback } = locating
      cancelLocate()
      if (!e.data.found) fallback()
      return
    }
    if (e.data?.type === 'web-devtool:error') return log(e.data.message)
    if (e.data?.type !== 'web-devtool:quote') return
    const r = e.data.detail
    if (!r || r.pageOrigin !== site || typeof r.path !== 'string' || !r.path.startsWith('/')) return
    let target
    try {
      target = new URL(r.site)
    } catch {
      return
    }
    if (!['http:', 'https:'].includes(target.protocol) || target.origin !== r.site) return
    const ref = e.data.ref
    if (!/^[a-f0-9]{16}$/.test(ref)) return
    const ok = insertRequest(actions.current, r, ref)
    if (ok) {
      if (references.size >= 256) references.delete(references.values().next().value)
      references.add(ref)
      reveal()
    }
    log(
      ok
        ? '已加入草稿 · ' + r.method + ' · HTTP ' + r.httpStatus + ' · 已过滤常见凭据，发送前请检查原文'
        : '草稿不可编辑，请稍后重试',
    )
  }
  function nav(e) {
    if (!key || e.isMainFrame === false) return
    try {
      if (new URL(e.url).origin === site) return
    } catch {}
    stop()
  }
  const events = ['did-start-navigation', 'did-navigate', 'did-redirect-navigation']
  for (const event of events) view.addEventListener(event, nav)
  window.addEventListener('message', receive)
  window.addEventListener('keydown', shortcut, true)
  document.addEventListener('dsh:network-locate', locate)
  function refresh() {
    button.disabled = !adapter.available()
    if (key && !attached()) stop()
    paint()
  }
  view.addEventListener('bridge-update', refresh)
  view.addEventListener('bridge-detach', stop)
  refresh()
  return () => {
    view.removeEventListener('bridge-update', refresh)
    view.removeEventListener('bridge-detach', stop)
    stop()
    clearTimeout(disposeTimeout)
    button.remove()
    window.removeEventListener('message', receive)
    window.removeEventListener('keydown', shortcut, true)
    document.removeEventListener('dsh:network-locate', locate)
    for (const event of events) view.removeEventListener(event, nav)
  }
}
