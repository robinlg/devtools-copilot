// Reuse Chromium's localized main-menu row, icons and keyboard navigation.
// Enabling can_dock globally would make DevTools lay out another inspected
// page inside the iframe. DSH owns that layout, so only redirect this menu.
export function customizeDock(source) {
  const start = /if\((\w+)\.canDock\(\)\)\{[^{}]*?"location-menu"/.exec(source)
  if (!start) return source
  const tail = source.slice(start.index)
  const handler = /\w+\.once\("AfterDockSideChanged"\)\.then\(\(\)=>(\w+)\.focus\(\)\),\w+\.setDockSide\((\w+)\),(\w+)\.discard\(\)/.exec(tail)
  if (!handler || handler.index > 10000) return source
  const original = tail.slice(0, handler.index + handler[0].length)
  if (!['undock', 'left', 'bottom', 'right'].every(key => original.includes('current-dock-state-' + key)))
    return source
  const [, focus, side, menu] = handler
  const row = original
    .replace('if(' + start[1] + '.canDock())', '')
    .replace(/title=\$\{[^>]+placementOfDevtoolsRelativeToThe[^>]+/, '')
    .replace(/\w+\(\w+\.undockIntoSeparateWindow\)/g,
      'document.documentElement.lang.startsWith("zh") ? "在 DSH 内浮动" : "Float in DSH"')
    .replaceAll(start[1] + '.dockSide()', 'dshDockSide')
    .replace(handler[0], () => `
      ${menu}.discard()
      ${focus}.focus()
      if (['undocked', 'left', 'bottom', 'right'].includes(${side})) {
        dshDockSide = ${side}
        parent.postMessage({type:'web-devtool:dock',side:dshDockSide}, '*')
      }
    `)
  const init = `let dshDockSide = new URLSearchParams(location.search).get('dshDock')
    if (!['undocked', 'left', 'right'].includes(dshDockSide)) dshDockSide = 'bottom'
  `
  return init + source.replace(original, () => row)
}
