// A sent message retains the quote text but loses the native draft summary.
// Only upgrade complete Network snapshots. Other quotes keep DSH's text view.
function readNetworkQuote(text) {
  if (!/^\s*\{\s*"Request"\s*:/.test(text)) return
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return
  }
  const { Request: req, Response: res, Timing: time, 'Request initiator chain': chain } = data
  const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
  const headers = (value) =>
    record(value) && Object.values(value).every((v) => typeof v === 'string')
  const url = (value) => typeof value === 'string' && /^https?:\/\//.test(value)
  if (
    Object.keys(data).length === 4 &&
    url(req?.url) &&
    url(req.pageOrigin) &&
    typeof req.method === 'string' &&
    /^[A-Z][A-Z0-9-]{0,30}$/.test(req.method) &&
    (req.requestId == null || typeof req.requestId === 'string') &&
    headers(req.headers) &&
    (req.payloadNote === undefined || typeof req.payloadNote === 'string') &&
    (res?.bodyNote === undefined || typeof res.bodyNote === 'string') &&
    headers(res?.headers) &&
    Number.isInteger(res.httpStatus) &&
    (res.businessCode == null || Number.isInteger(res.businessCode)) &&
    record(time) &&
    Object.entries(time).every(([key, value]) =>
      key === 'startedAt' ? typeof value === 'string' : key.endsWith('Ms') && Number.isFinite(value),
    ) &&
    Array.isArray(chain) &&
    chain.every(url)
  ) return data
}

function networkPreview(data, text) {
  const { Request: req, Response: res, Timing: time, 'Request initiator chain': chain } = data
  const node = (tag, textContent = '') => el(tag, '', { textContent })
  const card = node('div')
  card.dataset.dshNetworkPreview = ''
  const head = node('div')
  const path = req.url.slice(req.url.indexOf('//') + 2).split('/').slice(1)
  const name = node('strong', path.filter(Boolean).at(-1) || '/')
  name.title = req.url
  const code = res.httpStatus
  const status = node('span', code || '未响应')
  status.dataset.status = !code || code >= 400 ? 'error' : code >= 300 ? 'redirect' : 'ok'
  head.append(node('b', req.method), name, status)
  if (time.elapsedMs != null) head.append(node('span', time.elapsedMs + ' ms'))
  const raw = node('button', '原文')
  raw.type = 'button'
  raw.title = '查看引用原文'
  raw.setAttribute('aria-label', '引用原文')
  raw.setAttribute('aria-pressed', 'false')
  raw.onmousedown = (event) => event.preventDefault()
  head.append(raw)

  const tabs = node('div')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', '网络请求详情')
  const original = node('pre')
  original.hidden = true
  original.dataset.networkOriginal = ''
  raw.onclick = () => {
    original.hidden = !original.hidden
    if (!original.hidden && !original.firstChild) original.textContent = text
    raw.setAttribute('aria-pressed', String(!original.hidden))
    raw.textContent = original.hidden ? '原文' : '返回'
    raw.title = original.hidden ? '查看引用原文' : '返回分组视图'
  }
  card.append(head, original, tabs)
  const panels = []
  function select(index) {
    panels.forEach((panel, i) => {
      tabs.children[i].setAttribute('aria-selected', i === index)
      tabs.children[i].tabIndex = i === index ? 0 : -1
      panel.hidden = i !== index
    })
  }
  function tab(label) {
    const index = panels.length
    const button = node('button', label)
    button.type = 'button'
    button.setAttribute('role', 'tab')
    button.onmousedown = (event) => event.preventDefault()
    button.onclick = () => select(index)
    button.onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + panels.length) % panels.length
      select(next)
      tabs.children[next].focus()
    }
    tabs.append(button)
    const panel = node('div')
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-label', label)
    panels.push(panel)
    card.append(panel)
    return panel
  }
  function row(panel, key, value) {
    if (value == null) return
    const line = node('div')
    line.append(node('span', key), node('code', value))
    panel.append(line)
  }
  function headers(panel, label, values) {
    const entries = Object.entries(values)
    if (!entries.length) return
    panel.append(node('strong', label))
    for (const [key, value] of entries) row(panel, key, value)
  }
  function body(panel, label, value, note) {
    panel.append(node('strong', label))
    if (value === undefined) {
      panel.append(node('span', note || '此引用未保存正文'))
      return
    }
    if (note) panel.append(node('span', note))
    const formatted = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    panel.append(node('pre', formatted || '""'))
  }
  const request = tab('Request')
  row(request, 'URL', req.url)
  row(request, '页面来源', req.pageOrigin)
  row(request, '请求 ID', req.requestId)
  headers(request, 'Request Headers', req.headers)
  const payload = tab('Payload')
  if (req.query !== undefined) body(payload, '查询参数', req.query)
  body(payload, '请求体', req.payload, req.payloadNote)
  const response = tab('Response')
  row(response, 'HTTP 状态码', code || '未收到响应')
  row(response, '业务码', res.businessCode)
  body(response, '响应正文', res.body, res.bodyNote)
  headers(response, 'Response Headers', res.headers)
  const timing = tab('Timing')
  row(timing, '发起时间', time.startedAt)
  const labels = { elapsedMs: '总耗时', queuedAtMs: '排队时刻', startedAtMs: '开始时刻' }
  for (const [key, value] of Object.entries(time)) {
    if (key !== 'startedAt') row(timing, labels[key] ?? key.slice(0, -2), value + ' ms')
  }
  if (!timing.childElementCount) timing.append(node('span', '暂无时间信息'))
  const initiator = tab('Initiator')
  chain.forEach((url, i) => row(initiator, i + 1, url))
  if (!chain.length) initiator.append(node('span', '暂无发起链'))
  select(0)
  return card
}

// Keep the host's hover bridge, placement, scrolling bounds and Escape handling.
// A sibling leaves React's original text node intact, including on plugin unload.
function quotePreviews() {
  const active = new Map()
  function remove(source, entry) {
    entry.card?.remove()
    active.delete(source)
  }
  return {
    sync() {
      for (const [source, entry] of active) {
        if (!source.isConnected || source.textContent !== entry.text) remove(source, entry)
      }
      for (const source of document.querySelectorAll('[data-quote-popover]')) {
        if (active.has(source)) continue
        const text = source.textContent
        let quote = text
        if (source.childElementCount) {
          if (!source.firstElementChild.textContent.startsWith('Network · ')) continue
          const summary = source.lastElementChild.textContent
          const split = summary.indexOf('\n\n')
          if (split < 0) continue
          quote = summary.slice(split + 2)
        }
        const data = readNetworkQuote(quote)
        const card = data && networkPreview(data, quote)
        if (card) source.after(card)
        active.set(source, { text, card })
      }
    },
    dispose() {
      active.forEach((entry, source) => remove(source, entry))
    },
  }
}
