import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Select a developer override or a shipped runtime; never resolve a global npm install. */
export function resolveWebCliPath(): string | undefined {
  if (process.env.HALO_WEBCLI_PATH) return process.env.HALO_WEBCLI_PATH
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  const root = join(resources, 'webcli-runtime')
  return existsSync(root) ? join(root, 'node_modules', 'weworker-webcli', 'index.js') : undefined
}
