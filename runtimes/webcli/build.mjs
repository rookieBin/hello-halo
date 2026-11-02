import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const directory = dirname(fileURLToPath(import.meta.url))
const root = resolve(directory, '../..')
const output = join(root, 'resources/webcli-runtime')
if (existsSync(output)) throw new Error('WebCLI output already exists; use a fresh checkout or move the previous generated runtime before rebuilding.')
execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: directory, stdio: 'inherit' })
const modules = join(directory, 'node_modules')
const cli = join(modules, 'weworker-webcli')
for (const file of ['index.js', 'host-client.js', 'host-call.js', 'host-page.js', 'host-runtime.js', 'adapters']) {
  if (!existsSync(join(cli, file))) throw new Error(`WebCLI package lacks required host resource: ${file}`)
}
function checkTree(path) {
  for (const entry of readdirSync(path)) {
    if (entry === '.bin') continue
    const child = join(path, entry)
    const stat = lstatSync(child)
    if (stat.isSymbolicLink()) throw new Error('WebCLI runtime must not depend on linked source directories.')
    if (entry.endsWith('.node')) throw new Error('Native WebCLI dependencies require a target-platform build.')
    if (stat.isDirectory()) checkTree(child)
  }
}
checkTree(modules)
mkdirSync(output, { recursive: true })
cpSync(modules, join(output, 'node_modules'), { recursive: true, filter: path => !path.split(/[\\/]/).includes('.bin') })
const lockBytes = readFileSync(join(directory, 'package-lock.json'))
const lock = JSON.parse(lockBytes)
const dependency = lock.packages['node_modules/weworker-webcli']
writeFileSync(join(output, 'runtime.json'), JSON.stringify({ package: 'weworker-webcli', version: dependency.version,
  integrity: dependency.integrity, lockSha256: createHash('sha256').update(lockBytes).digest('hex'), hostProtocol: 1 }, null, 2) + '\n')
console.log('WebCLI runtime staged with locked production dependencies; no source symlinks.')
