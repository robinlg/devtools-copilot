const dockKey = 'devtools-copilot.dock.v1'
const defaults = { bottom: 57, right: 44, left: 44 }
const clampRatio = value => Math.max(22, Math.min(78, value))
const validSide = side => side === 'undocked' || Object.hasOwn(defaults, side)
function dockPreferences() {
  const state = { side: 'bottom', ...defaults }
  try {
    const stored = JSON.parse(localStorage.getItem(dockKey)
      ?? localStorage.getItem('devtool-bridge.dock.v1')
      ?? localStorage.getItem('dsh-web-devtool.dock.v1'))
    if (validSide(stored?.side)) state.side = stored.side
    if (['x', 'y', 'width', 'height'].every(k => Number.isFinite(stored?.box?.[k])))
      state.box = stored.box
    for (const key of Object.keys(defaults)) {
      if (Number.isFinite(stored?.[key])) state[key] = clampRatio(stored[key])
    }
  } catch { /* Storage may be unavailable. */ }
  return state
}

// The iframe never changes parents. Only its container moves, so Chromium
// keeps the same debugger, console, Network rows and request references.
function floatingPanel(root, content, frame, state, save, close) {
  const panel = el('div', '')
  panel.dataset.webDevtoolPanel = ''
  const title = el('div', '', { textContent: 'DevTools', tabIndex: 0, title: '拖动移动，双击恢复默认位置和大小' })
  title.dataset.webDevtoolMove = ''
  const dismiss = el('button', '', { type: 'button', textContent: '×', title: '关闭 DevTools' })
  dismiss.setAttribute('aria-label', dismiss.title)
  dismiss.onclick = close
  const corner = el('div', '', { tabIndex: 0, title: '调整浮窗大小' })
  corner.dataset.webDevtoolResize = ''
  panel.append(title, dismiss, frame, corner)

  let rect, drag
  function place(box) {
    if (state.side !== 'undocked' || !content.clientWidth || !content.clientHeight) return
    const w = content.clientWidth, h = content.clientHeight
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
    const width = clamp(box?.width ?? Math.round(w * 0.72), 320, w)
    const height = clamp(box?.height ?? Math.round(h * 0.6), 180, h)
    const x = clamp(box?.x ?? w - width - 16, 0, w - width)
    const y = clamp(box?.y ?? h - height - 16, 0, h - height)
    rect = { x, y, width, height }
    Object.assign(panel.style, {
      left: content.offsetLeft + x + 'px', top: content.offsetTop + y + 'px',
      width: width + 'px', height: height + 'px',
    })
  }
  function layout() {
    const floating = state.side === 'undocked'
    title.hidden = dismiss.hidden = corner.hidden = !floating
    if (floating) place(state.box)
    else panel.removeAttribute('style')
  }
  const observer = new ResizeObserver(() => {
    if (!drag) place(state.box)
  })
  observer.observe(content)
  function adjust(box, move, dx, dy) {
    if (move) place({ ...box, x: box.x + dx, y: box.y + dy })
    else place({
      ...box,
      width: Math.min(content.clientWidth - box.x, box.width + dx),
      height: Math.min(content.clientHeight - box.y, box.height + dy),
    })
  }
  function commit() {
    state.box = rect
    save()
  }
  for (const handle of [title, corner]) {
    handle.onpointerdown = e => {
      if (drag || !rect || e.button !== 0) return
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      frame.style.pointerEvents = 'none'
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, box: rect }
    }
    handle.onpointermove = e => {
      if (drag?.id === e.pointerId)
        adjust(drag.box, handle === title, e.clientX - drag.x, e.clientY - drag.y)
    }
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = e => {
      if (drag?.id !== e.pointerId) return
      frame.style.pointerEvents = ''
      if (e.type === 'pointercancel') place(drag.box)
      else commit()
      drag = null
    }
    handle.onkeydown = e => {
      const delta = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key]
      if (!delta || !rect) return
      e.preventDefault()
      e.stopPropagation()
      adjust(rect, handle === title, ...delta)
      commit()
    }
  }
  title.ondblclick = () => {
    delete state.box
    place()
    save()
  }
  root.append(panel)
  return { layout, dispose() { observer.disconnect(); panel.remove() } }
}

function mountDock(root, view, frame, url, close) {
  const state = dockPreferences()
  let content = view
  while (content.parentElement && content.parentElement !== root) content = content.parentElement
  if (content.parentElement !== root) throw Error('无法定位当前网页')
  const src = new URL(url)
  src.searchParams.set('dshDock', state.side)
  frame.src = src.href
  const split = el('div', '', { tabIndex: 0 })
  split.dataset.webDevtoolSplit = ''
  split.setAttribute('role', 'separator')
  split.setAttribute('aria-valuemin', '22')
  split.setAttribute('aria-valuemax', '78')
  split.setAttribute('aria-label', '调整 DevTools 大小')
  split.title = '拖动调整大小，双击恢复默认比例'
  content.dataset.webDevtoolContent = ''
  frame.dataset.webDevtoolFrame = ''
  let drag
  const signalDrag = active => view.dispatchEvent(new CustomEvent('dsh:devtools-drag', { detail: active }))
  function save() {
    try { localStorage.setItem(dockKey, JSON.stringify(state)) } catch { /* Session only. */ }
  }
  function size(ratio) {
    state[state.side] = clampRatio(ratio)
    root.style.setProperty('--dwd-size', state[state.side] + '%')
    split.setAttribute('aria-valuenow', String(Math.round(state[state.side])))
  }
  function layout() {
    const vertical = state.side !== 'bottom'
    root.dataset.webDevtoolDock = state.side
    split.hidden = state.side === 'undocked'
    panel.layout()
    if (split.hidden) return
    split.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal')
    size(state[state.side])
  }
  function setSide(side) {
    if (drag || !validSide(side) || side === state.side) return
    state.side = side
    layout()
    save()
  }
  split.onpointerdown = e => {
    if (e.button !== 0 || drag) return
    e.preventDefault()
    const vertical = state.side !== 'bottom'
    const extent = vertical ? root.clientWidth : root.clientHeight
    if (!extent) return
    split.setPointerCapture(e.pointerId)
    frame.style.pointerEvents = 'none'
    signalDrag(true)
    drag = { id: e.pointerId, vertical, extent, start: vertical ? e.clientX : e.clientY, ratio: state[state.side] }
  }
  split.onpointermove = e => {
    if (drag?.id !== e.pointerId) return
    const delta = (drag.vertical ? e.clientX : e.clientY) - drag.start
    size(drag.ratio + delta * (state.side === 'left' ? 100 : -100) / drag.extent)
  }
  // If the window loses pointer capture mid-drag, keep the last visible
  // position. Only an explicit pointer cancellation rolls it back.
  split.onpointerup = split.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return
    frame.style.pointerEvents = ''
    drag = null
    signalDrag(false)
    save()
  }
  split.onpointercancel = e => {
    if (drag?.id !== e.pointerId) return
    size(drag.ratio)
    signalDrag(false)
    frame.style.pointerEvents = ''
    drag = null
  }
  split.ondblclick = () => { size(defaults[state.side]); save() }
  split.onkeydown = e => {
    const keys = state.side !== 'bottom' ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown']
    if (!keys.includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const delta = e.key === keys[0] ? -2 : 2
    size(state[state.side] + (state.side === 'left' ? delta : -delta))
    save()
  }
  root.append(split)
  const panel = floatingPanel(root, content, frame, state, save, close)
  layout()
  function dispose() {
    delete root.dataset.webDevtoolDock
    root.style.removeProperty('--dwd-size')
    delete content.dataset.webDevtoolContent
    panel.dispose()
    split.remove()
    if (drag) signalDrag(false)
  }
  return { setSide, dispose }
}
