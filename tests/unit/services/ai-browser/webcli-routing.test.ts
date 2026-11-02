import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserContext } from '../../../../src/main/services/ai-browser'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), installDownloads: vi.fn() }))
vi.mock('electron', () => ({ nativeImage: {} }))
vi.mock('../../../../src/main/services/agent/resolved-sdk', async () =>
  await import('../../../../src/main/services/agent/mcp/sdk-server'))
vi.mock('../../../../src/main/services/ai-browser/context', () => ({
  browserContext: {}, createScopedBrowserContext: vi.fn(),
  getInteractiveBrowserContext: vi.fn(), releaseInteractiveBrowserContext: vi.fn(),
  listLivePages: vi.fn(), stopLivePage: vi.fn(),
}))
vi.mock('../../../../src/main/services/ai-browser/download-handler', () => ({
  installDownloadHandler: mocks.installDownloads,
}))
vi.mock('../../../../src/main/services/browser-view.service', () => ({ browserViewManager: {} }))
vi.mock('../../../../src/main/services/browser-policy.service', () => ({ isUrlAllowedByPolicy: vi.fn() }))
vi.mock('../../../../src/main/services/webcli-host', () => ({ runWebCli: mocks.invoke, resolveWebCliPath: () => process.env.HALO_WEBCLI_PATH || undefined }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('AI Browser execution routing', () => {
  it('exposes only WebCLI with Adapter-first instructions when a host is configured', async () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '/tmp/example-webcli/index.js')
    const { createAIBrowserMcpServer, AI_BROWSER_SYSTEM_PROMPT } = await import('../../../../src/main/services/ai-browser')
    const server = createAIBrowserMcpServer()
    expect(server.instance.listTools().map((entry: { name: string }) => entry.name)).toEqual(['webcli_call'])
    expect(AI_BROWSER_SYSTEM_PROMPT).toContain('host.catalog')
    expect(AI_BROWSER_SYSTEM_PROMPT.indexOf('host.catalog')).toBeLessThan(AI_BROWSER_SYSTEM_PROMPT.indexOf('browser.open'))
    expect(AI_BROWSER_SYSTEM_PROMPT).not.toContain('browser_navigate')
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.installDownloads).toHaveBeenCalledOnce()
  })

  it.each([undefined, ''])('retains native tools and instructions when host path is %s', async path => {
    vi.stubEnv('HALO_WEBCLI_PATH', path ?? '')
    if (path === undefined) delete process.env.HALO_WEBCLI_PATH
    const { createAIBrowserMcpServer, AI_BROWSER_SYSTEM_PROMPT } = await import('../../../../src/main/services/ai-browser')
    const names = createAIBrowserMcpServer().instance.listTools().map((entry: { name: string }) => entry.name)
    expect(names).toHaveLength(14)
    expect(names).toContain('browser_navigate')
    expect(names).toContain('browser_fill')
    expect(names).not.toContain('webcli_call')
    expect(AI_BROWSER_SYSTEM_PROMPT).toContain('browser_navigate')
    expect(AI_BROWSER_SYSTEM_PROMPT).not.toContain('webcli_call')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('routes calls to the configured CLI and caller context without changing arguments', async () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '/tmp/example-webcli/index.js')
    const { createAIBrowserMcpServer } = await import('../../../../src/main/services/ai-browser')
    const context = {} as BrowserContext
    const server = createAIBrowserMcpServer(context, '/tmp/example-workspace')
    const args = { limit: 2, enabled: false }
    mocks.invoke.mockResolvedValueOnce({ ok: true, result: { source: 'fixture' } })
    const result = await server.instance.callTool('webcli_call', { command: 'example.com.read', args })
    expect(mocks.invoke).toHaveBeenCalledWith({ cliPath: '/tmp/example-webcli/index.js', context,
      command: 'example.com.read', args, signal: undefined })
    expect(context.workDir).toBe('/tmp/example-workspace')
    expect(JSON.parse(result.content[0].text)).toMatchObject({ ok: true, result: { source: 'fixture' } })
  })

  it('keeps host failures explicit and never restores a native fallback', async () => {
    vi.stubEnv('HALO_WEBCLI_PATH', '/tmp/missing-example-webcli/index.js')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { createAIBrowserMcpServer } = await import('../../../../src/main/services/ai-browser')
      const server = createAIBrowserMcpServer()
      mocks.invoke.mockRejectedValueOnce(Object.assign(new Error('Fixture CLI unavailable'), { code: 'HOST_INVOCATION_FAILED' }))
      const result = await server.instance.callTool('webcli_call', { command: 'browser.doctor' })
      expect(result.isError).toBe(true)
      expect(JSON.parse(result.content[0].text)).toMatchObject({ ok: false, error: { code: 'HOST_INVOCATION_FAILED' } })
      expect(server.instance.listTools().map((entry: { name: string }) => entry.name)).toEqual(['webcli_call'])
      expect(await server.instance.callTool('browser_navigate', { url: 'https://example.com' })).toBeUndefined()
      expect(mocks.invoke).toHaveBeenCalledOnce()
      expect(warning).toHaveBeenCalledWith('[WebCLI Host] Invocation failed', { code: 'HOST_INVOCATION_FAILED' })
    } finally { warning.mockRestore() }
  })
})


describe('WebCLI text-only screenshot results', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7xkAAAAASUVORK5CYII='
  async function setup(context: unknown, result: unknown) {
    vi.stubEnv('HALO_WEBCLI_PATH', '/tmp/example-webcli/index.js')
    const { createAIBrowserMcpServer } = await import('../../../../src/main/services/ai-browser')
    mocks.invoke.mockResolvedValue(result)
    return createAIBrowserMcpServer(context as BrowserContext).instance
  }
  it('saves private unique artifacts and never returns image blocks or base64', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'halo-screenshot-test-'))
    const server = await setup({ getDownloadDir: () => dir }, { ok: true, result: { data: png, mimeType: 'image/png' } })
    const paths: string[] = []
    for (let i = 0; i < 2; i++) {
      const result = await server.callTool('webcli_call', { command: 'browser.screenshot' })
      expect(result.content.map((item: { type: string }) => item.type)).toEqual(['text'])
      expect(JSON.stringify(result)).not.toContain(png)
      const payload = JSON.parse(result.content[0].text).result
      expect(readFileSync(payload.filePath)).toEqual(Buffer.from(png, 'base64'))
      expect(statSync(payload.filePath).mode & 0o777).toBe(0o600)
      paths.push(payload.filePath)
    }
    expect(paths[0]).not.toBe(paths[1])
    mocks.invoke.mockResolvedValue({ ok: true, result: { title: 'Example' } })
    expect((await server.callTool('webcli_call', { command: 'browser.state' })).content[0].type).toBe('text')
  })
  it.each([
    {}, { data: png, mimeType: 'text/html' }, { data: 'invalid!', mimeType: 'image/png' },
    { data: 'dGV4dA==', mimeType: 'image/png' }, { data: 'a'.repeat(8 * 1024 * 1024 + 4), mimeType: 'image/png' },
  ])('rejects invalid screenshots without persisting data', async payload => {
    const directory = vi.fn()
    const server = await setup({ getDownloadDir: directory }, { ok: true, result: payload })
    const result = await server.callTool('webcli_call', { command: 'browser.screenshot' })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text).error.code).toBe('INVALID_SCREENSHOT')
    expect(directory).not.toHaveBeenCalled()
  })
  it('reports storage failure without leaking its underlying error or claiming success', async () => {
    const server = await setup({ getDownloadDir: () => { throw new Error('private fixture path') } }, { ok: true, result: { data: png, mimeType: 'image/png' } })
    const result = await server.callTool('webcli_call', { command: 'browser.screenshot' })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text).error.code).toBe('SCREENSHOT_SAVE_FAILED')
    expect(JSON.stringify(result)).not.toContain('private fixture path')
  })
})
