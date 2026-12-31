const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')

// Only invoke the IDE's native "add code selection" action. A prompt command can
// start an agent even when passed autoSend:false. Never fall back to that path.
exports.createAttachments = function (vscode) {
  let directory
  return {
    async add(name, text) {
      const command = 'tencentcloud.codingcopilot.addToChat'
      if (!(await vscode.commands.getCommands(true)).includes(command)) throw Error('unsupported')
      directory ??= fs.mkdtemp(path.join(os.tmpdir(), 'devtools-copilot-'))
      const file = path.join(await directory, name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)
        + '-' + randomUUID().slice(0, 8) + '.json')
      await fs.writeFile(file, text, { flag: 'wx', mode: 0o600 })
      const lines = text.split('\n')
      const selection = { start: { line: 1, character: 0 },
        end: { line: lines.length, character: lines.at(-1).length } }
      await vscode.commands.executeCommand(command, vscode.Uri.file(file), undefined, { selection, code: text })
    },
    async close() {
      if (directory) await fs.rm(await directory, { recursive: true, force: true })
    },
  }
}
