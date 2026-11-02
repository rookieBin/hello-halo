import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { resolveWebCliPath } from '../../../src/main/services/webcli-host/runtime'

const state = vi.hoisted(() => ({ isPackaged: false, root: '' }))
vi.mock('electron', () => ({ app: { get isPackaged() { return state.isPackaged }, getAppPath: () => state.root } }))
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); state.isPackaged = false })

describe('bundled WebCLI entry selection', () => {
  it('prefers an explicit developer override even when unavailable', () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '/tmp/explicit-placeholder/index.js')
    expect(resolveWebCliPath()).toBe('/tmp/explicit-placeholder/index.js')
  })
  it('leaves native tools available when no runtime is shipped', () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '')
    state.root = join(globalThis.__HALO_TEST_DIR__, 'no-runtime')
    expect(resolveWebCliPath()).toBeUndefined()
  })
  it('selects staged resources and does not hide a damaged runtime with native fallback', () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '')
    state.root = join(globalThis.__HALO_TEST_DIR__, 'staged')
    mkdirSync(join(state.root, 'resources/webcli-runtime'), { recursive: true })
    expect(resolveWebCliPath()).toBe(join(state.root, 'resources/webcli-runtime/node_modules/weworker-webcli/index.js'))
  })
  it('uses packaged resources outside app.asar', () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '')
    const resources = join(globalThis.__HALO_TEST_DIR__, 'bundle-resources')
    mkdirSync(join(resources, 'webcli-runtime'), { recursive: true })
    vi.stubGlobal('process', { ...process, resourcesPath: resources })
    state.isPackaged = true
    expect(resolveWebCliPath()).toBe(join(resources, 'webcli-runtime/node_modules/weworker-webcli/index.js'))
  })
})
