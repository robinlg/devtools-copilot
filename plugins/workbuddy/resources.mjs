import { readFile } from 'node:fs/promises'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

// The IDE ships Chromium's DevTools in a v5 DataPack. Only serve resources
// identified during the local compatibility test, never a webview-provided path.
export function unpack(data) {
  if (data.readUInt32LE(0) !== 5) throw Error('Unsupported resource pack')
  const entries = new Map()
  for (let offset = 12; offset < 12 + data.readUInt16LE(8) * 6; offset += 6) {
    const chunk = data.subarray(data.readUInt32LE(offset + 2), data.readUInt32LE(offset + 8))
    entries.set(data.readUInt16LE(offset), chunk)
  }
  return entries
}

export function decode(chunk) {
  if (chunk.length < 8) return chunk
  switch (chunk.readUInt16LE(0)) {
    case 0x9b1e: return brotliDecompressSync(chunk.subarray(8))
    case 0x8b1f: return gunzipSync(chunk)
    default: return chunk
  }
}

export const fingerprint = data => createHash('sha256').update(data).digest('hex')

export async function openAssets(appRoot) {
  const file = process.platform === 'darwin'
    ? resolve(appRoot, '../../Frameworks/Electron Framework.framework/Resources/resources.pak')
    : resolve(appRoot, '../../resources.pak')
  const index = JSON.parse(await readFile(new URL('./resources.json', import.meta.url), 'utf8'))
  const pack = await readFile(file)
  if (fingerprint(pack) !== index.sha256) throw Error('当前 IDE 的 DevTools 资源版本尚未适配')
  const entries = unpack(pack)
  return async file => {
    if (!Object.hasOwn(index.files, file)) return
    const [id, type] = index.files[file]
    let data = decode(entries.get(id))
    // Leave room for request rows at the IDE's default bottom-panel height.
    // Only change defaults in the served copy. The overview remains toggleable.
    if (file === 'devtools/panels/network/network.js')
      data = Buffer.from(data.toString().replace('"network-log-show-overview",!0', '"network-log-show-overview",!1'))
    if (file === 'devtools/ui/legacy/legacy.js')
      data = Buffer.from(data.toString().replace('"disable-locale-info-bar",!1', '"disable-locale-info-bar",!0'))
    return { type, data: data.toString('base64') }
  }
}
