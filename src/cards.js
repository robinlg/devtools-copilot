// Only the summary controls presentation. The actual DSH quote is the filtered request JSON.
function insertRequest(actions, r, ref) {
  const content = {
    Request: {
      pageOrigin: r.pageOrigin,
      method: r.method,
      url: r.site + r.path,
      requestId: r.requestId,
      headers: r.requestHeaders,
      query: r.query,
      payload: r.payload,
      payloadNote: r.payloadNote,
    },
    Response: {
      httpStatus: r.httpStatus,
      headers: r.responseHeaders,
      businessCode: r.businessCode,
      body: r.responseBody,
      bodyNote: r.responseNote,
    },
    Timing: { startedAt: r.startedAt, elapsedMs: r.elapsedMs, ...r.timing },
    'Request initiator chain': r.chain,
  }
  // Use the same snapshot for the model and the persisted draft hover. After
  // sending, DSH drops summary and renders the original quote text instead.
  const text = JSON.stringify(content, null, 2)
  return actions?.insertQuote(text, requestSummary(r, ref, text))
}

function requestSummary(r, ref, text) {
  const ms = r.elapsedMs
  const duration = ms == null ? '—' : ms < 1000 ? ms + ' ms' : +(ms / 1000).toFixed(2) + ' s'
  const lines = ['HTTP ' + (r.httpStatus || '—') + ' · ' + duration]
  if (r.startedAt)
    lines.push(
      '发起时间  ' +
        new Date(r.startedAt).toLocaleString('zh-CN', {
          hour12: false,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          fractionalSecondDigits: 3,
          timeZoneName: 'shortOffset',
        }),
    )
  if (r.requestId) lines.push('请求 ID  ' + r.requestId)
  if (r.businessCode != null) lines.push('业务码  ' + r.businessCode)
  if (r.site !== r.pageOrigin) lines.push('页面来源  ' + r.pageOrigin)
  if (ref) lines.push('引用编号  ' + ref)
  return {
    label: r.path.split('/').filter(Boolean).at(-1) || '/',
    title: 'Network · ' + r.method,
    detail: r.site + r.path,
    body: lines.join('\n') + '\n\n' + text,
  }
}

function installRequestCards() {
  const style = el('style', '', { textContent: cardStyles })
  document.head.append(style)
  const selector = '[data-quote-preview-text]'
  const marked = new Map()
  const previews = quotePreviews()
  let anchor, popup
  function close() {
    popup?.remove()
    popup = anchor = null
  }
  // DSH owns the editor tree and the remove button. Only decorate recognized
  // native summaries, including those restored when a session remounts.
  function decorate(source) {
    const preview = source.closest('[data-quote-preview]')
    const [name, description, body] = source.children
    if (!preview || !body || name.getAttribute('aria-hidden') !== 'true') return
    const title = description.textContent.match(
      /^Network · ([A-Z][A-Z0-9-]{0,30}) (https?:\/\/.+)$/,
    )
    const meta = body.textContent.match(/^HTTP (\d{3}|—) · (\d+(?:\.\d+)? (?:ms|s)|—)(?:\n|$)/)
    if (!title || !meta) return
    const [, method, url] = title
    const [, status] = meta
    const host = preview.closest('[data-composer-quote]')
    if (host) host.dataset.dshRequestHost = ''
    preview.dataset.dshRequestCard = ''
    source.dataset.requestMethod = method
    body.dataset.requestStatus = status
    source.setAttribute('role', 'button')
    source.tabIndex = 0
    source.setAttribute('aria-label', method + ' ' + url + ' · ' + meta[0].trim())
    marked.set(source, { host, preview, body, method, url })
  }
  function clear(source, data) {
    if (source === anchor) close()
    if (data.host) delete data.host.dataset.dshRequestHost
    delete data.preview.dataset.dshRequestCard
    delete data.body.dataset.requestStatus
    delete source.dataset.requestMethod
    for (const key of ['role', 'tabindex', 'aria-label']) source.removeAttribute(key)
    marked.delete(source)
  }
  function sync() {
    previews.sync()
    for (const [source, data] of marked) {
      if (!source.isConnected || source.lastElementChild !== data.body) clear(source, data)
    }
    if (anchor && !anchor.checkVisibility()) close()
    for (const source of document.querySelectorAll(selector)) {
      if (!marked.has(source)) decorate(source)
    }
  }
  function toggle(source) {
    const data = marked.get(source)
    if (!data) return
    if (anchor === source && popup?.matches(':popover-open')) return close()
    close()
    anchor = source
    popup = el('div', '', { popover: 'auto' })
    popup.dataset.dshRequestDetails = ''
    popup.setAttribute('role', 'group')
    popup.setAttribute('aria-label', '请求详情')
    popup.append(
      el('strong', '', { textContent: data.method + ' ' + data.url }),
      el('div', '', { textContent: data.body.textContent.split('\n\n', 1)[0] }),
    )
    document.body.append(popup)
    const current = popup
    current.ontoggle = () => {
      if (current === popup && !current.matches(':popover-open')) close()
    }
    popup.showPopover({ source })
    const box = source.getBoundingClientRect()
    popup.style.left = Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 8)) + 'px'
    const above = box.top - popup.offsetHeight - 8
    popup.style.top =
      Math.max(
        8,
        above >= 8 ? above : Math.min(box.bottom + 8, innerHeight - popup.offsetHeight - 8),
      ) + 'px'
  }
  function activate(event) {
    const source = event.target.closest?.(selector)
    if (!marked.has(source)) return
    if (event.type === 'keydown') {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
    }
    const ref = marked.get(source).body.textContent.match(/^引用编号  ([0-9a-f]{16})$/m)?.[1]
    if (ref) {
      const locate = new CustomEvent('dsh:network-locate', {
        cancelable: true,
        detail: {
          ref,
          fallback: () => {
            if (source.isConnected) toggle(source)
          },
        },
      })
      if (!document.dispatchEvent(locate)) {
        close()
        return
      }
    }
    toggle(source)
  }
  document.addEventListener('click', activate, true)
  document.addEventListener('keydown', activate, true)
  return {
    sync,
    dispose() {
      previews.dispose()
      document.removeEventListener('click', activate, true)
      document.removeEventListener('keydown', activate, true)
      close()
      for (const [source, data] of marked) clear(source, data)
      style.remove()
    },
  }
}
