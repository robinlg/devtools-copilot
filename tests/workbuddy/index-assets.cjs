// node tests/workbuddy/cdp.cjs --index on macOS with an installed WorkBuddy Code.
// Generate a path-to-ID index. Neither guest content nor Chromium code is bundled.
const { readFileSync, writeFileSync, readdirSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { fingerprint, unpack, decode } = require('../../plugins/workbuddy/resources.mjs')

module.exports = (folder, executable) => {
  const pack = readFileSync(resolve(executable, '../../Frameworks/Electron Framework.framework/Resources/resources.pak'))
  const ids = new Map()
  for (const [id, chunk] of unpack(pack)) {
    if (chunk.length > 8) ids.set(fingerprint(decode(chunk)), id)
  }
  const files = {}
  for (const name of readdirSync(folder, {recursive:true}).sort()) {
    if (!name.endsWith('.json')) continue
    const {data,type} = JSON.parse(readFileSync(join(folder, name)))
    const id = ids.get(fingerprint(Buffer.from(data, 'base64')))
    if (!id && name.endsWith('.svg.json')) continue
    if (!id) throw Error('Resource mismatch: ' + name)
    files[name.slice(0,-5)] = [id, type]
  }
  if (!files['devtools/panels/network/network.js']) throw Error('Missing Network module')
  console.log('Indexed',Object.keys(files).length,'DevTools resources')
  writeFileSync(join(__dirname,'../../plugins/workbuddy/resources.json'),
    JSON.stringify({sha256:fingerprint(pack),files},null,2)+'\n')
}
