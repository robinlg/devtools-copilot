// Keep the DSH host, private profiles and development dependencies out of VSIX.
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, posix, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'plugins/workbuddy/package.json')))
const out = resolve(process.argv[2] || join(root, 'release'))
const stage = mkdtempSync(join(tmpdir(), 'devtools-copilot-vsix-'))
try {
  mkdirSync(out, { recursive: true })
  mkdirSync(join(stage, 'packages/core'), { recursive: true })
  mkdirSync(join(stage, 'plugins/workbuddy'), { recursive: true })
  cpSync(join(root, 'vendor/ws'), join(stage, 'vendor/ws'), { recursive: true })
  cpSync(join(root, 'packages/devtools'), join(stage, 'packages/devtools'), { recursive: true })
  writeFileSync(join(stage, 'packages/devtools/package.json'), '{"type":"module"}')
  pkg.files = ['plugins/workbuddy', 'packages/core', 'packages/devtools', 'vendor/ws', 'LICENSE', 'README.md']
  const entry = posix.join('plugins/workbuddy', pkg.main)
  pkg.main = './' + entry
  writeFileSync(join(stage, 'package.json'), JSON.stringify(pkg, null, 2))
  for (const file of [entry, 'plugins/workbuddy/attachment.cjs',
    'plugins/workbuddy/chat-context.cjs', 'plugins/workbuddy/network.svg',
    'plugins/workbuddy/network.mjs', 'packages/core/quote.mjs',
    'plugins/workbuddy/panel.cjs', 'plugins/workbuddy/bridge.mjs', 'plugins/workbuddy/browser-events.cjs',
    'plugins/workbuddy/resources.mjs', 'plugins/workbuddy/resources.json']) {
    copyFileSync(join(root, file), join(stage, file))
  }
  for (const file of ['LICENSE', 'README.md']) copyFileSync(join(root, 'plugins/workbuddy', file), join(stage, file))
  execFileSync('vsce', ['package', '--no-dependencies',
    '--out', join(out, pkg.name + '-' + pkg.version + '.vsix')],
    { cwd: stage, stdio: 'inherit' })
} finally {
  rmSync(stage, { recursive: true, force: true })
}
