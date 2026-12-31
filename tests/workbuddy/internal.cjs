// Network-only experiment for the local fixture in cdp.cjs.
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const log = (...args) => console.log('WB-TEST', ...args)

exports.draft = async (vscode, detail) => {
  await vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')?.activate()
  const { createAttachments } = require('../../plugins/workbuddy/attachment.cjs')
  const { quoteText } = await import('../../packages/core/quote.mjs')
  const attachments = createAttachments(vscode)
  assert.match(detail.site, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(detail.path, '/fixture/orders')
  const text = quoteText(detail, `curl --globoff -X ${detail.method} '${detail.site}${detail.path}'`)
  assert.doesNotMatch(text, /TEST_QUERY|TEST_PASSWORD|TEST_RESPONSE/)
  try {
    await delay(1500)
    await attachments.add('POST-orders', text)
    log('native add code selection command returned')
    await delay(15000)
  } finally { await attachments.close() }
}
