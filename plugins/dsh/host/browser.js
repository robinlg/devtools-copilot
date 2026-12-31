import { attachBridge, attachLocal, validateOrigin } from '../../../packages/devtools/connection.js'
import { customizeDock } from '../../../packages/dock/menu.js'

const options = { title: '添加到 DSH 当前会话', customizeDock }

export async function attach(site, time, expired, provider, token) {
  if (token) {
    if (provider?.version !== 1) throw Error('工作浏览器调试接口不可用，请检查插件版本')
    return attachBridge(site, expired, close => provider.connect({ token, site }, close), options)
  }
  const profile = process.env.DSH_WEB_DEVTOOL_PROFILE
  if (!profile) {
    validateOrigin(site)
    throw Error('原生浏览器未提供调试通道。可从左侧工作台打开网站，或使用原生调试启动入口。')
  }
  return attachLocal(site, time, expired, profile, options)
}
