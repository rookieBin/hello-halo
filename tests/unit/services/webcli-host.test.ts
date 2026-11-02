import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHostChannel } from '../../../src/main/services/webcli-host/channel'
import { runBrowserCommand } from '../../../src/main/services/webcli-host/browser'
import { fetchForAdapter } from '../../../src/main/services/webcli-host/fetch'
import { runWebCli } from '../../../src/main/services/webcli-host'
import { pageContinuation, scopedPageUrl } from '../../../src/main/services/webcli-host/page'

const mocks = vi.hoisted(() => ({ states: new Map<string, any>(), fetch: vi.fn(), navigate: vi.fn(async () => true), destroy: vi.fn() }))
vi.mock('electron', async () => ({ app: new (await import('node:events')).EventEmitter(), session: { fromPartition: (name: string) => {
  expect(name).toBe('persist:browser'); return { fetch: mocks.fetch }
} } }))
vi.mock('../../../src/main/foundation/config.service', () => ({ getHaloDir: () => globalThis.__HALO_TEST_DIR__ }))
vi.mock('../../../src/main/services/browser-view.service', () => ({ browserViewManager: {
  getState: (id: string) => mocks.states.get(id), navigate: mocks.navigate, destroy: mocks.destroy,
} }))

function context() {
  let active: string | null = null
  const owned = new Set<string>()
  return {
    getActiveViewId: () => active, setActiveViewId: (id: string) => { active = id },
    canReachView: (id: string) => owned.has(id), visibleViewStates: () => [...owned].map(id => mocks.states.get(id)),
    openPage: vi.fn(async () => { active = `page-${mocks.states.size}`; owned.add(active); mocks.states.set(active, { id: active, url: 'https://example.com' }); return { viewId: active, fellBack: false } }),
    waitForNavigation: vi.fn(async () => {}), getPageInfo: vi.fn(async () => ({ url: 'https://example.com' })),
    evaluateScript: vi.fn(async () => 'fixture'),
    addVisiblePage: (id: string) => { owned.add(id); mocks.states.set(id, { id, url: 'https://example.com' }) },
  } as any
}
const signal = () => new AbortController().signal
beforeEach(() => { vi.clearAllMocks(); mocks.states.clear() })

describe('WebCLI host boundaries', () => {
  it('authenticates requests, rejects browser origins and closes its owned port', async () => {
    const handler = vi.fn(async () => ({ host: 'fixture' }))
    const channel = await createHostChannel(handler, signal())
    const headers = { authorization: `Bearer ${channel.token}`, 'content-type': 'application/json' }
    try {
      for (const invalid of [{ ...headers, authorization: 'Bearer invalid-placeholder' }, { ...headers, origin: 'https://example.com' }]) {
        expect((await fetch(channel.endpoint, { method: 'POST', headers: invalid, body: '{}' })).status).toBe(403)
      }
      expect(handler).not.toHaveBeenCalled()
      const response = await fetch(channel.endpoint, { method: 'POST', headers, body: JSON.stringify({ schemaVersion: 1, operation: 'browser' }) })
      expect(await response.json()).toMatchObject({ ok: true, result: { host: 'fixture' } })
    } finally { await channel.close() }
    await expect(fetch(channel.endpoint)).rejects.toThrow()
  })
  it('allocates independent ports and rejects credentials from another invocation', async () => {
    const first = await createHostChannel(async () => 'first', signal())
    const second = await createHostChannel(async () => 'second', signal())
    try {
      expect(first.endpoint).not.toBe(second.endpoint)
      expect(first.token).not.toBe(second.token)
      const response = await fetch(second.endpoint, { method: 'POST', headers: { authorization: `Bearer ${first.token}`, 'content-type': 'application/json' }, body: '{}' })
      expect(response.status).toBe(403)
    } finally { await first.close(); await second.close() }
  })
  it('reuses owned sessions and refuses cross-context and user-bound navigation', async () => {
    const first = context(), second = context()
    await runBrowserCommand(first, 'open', { session: 'work', url: 'https://example.com' }, signal())
    await runBrowserCommand(first, 'open', { session: 'work', url: 'https://example.com/next' }, signal())
    expect(first.openPage).toHaveBeenCalledTimes(1)
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    await expect(runBrowserCommand(second, 'bind', { tabId: first.getActiveViewId() }, signal())).rejects.toMatchObject({ code: 'HOST_PAGE_UNAVAILABLE' })
    first.addVisiblePage('user-page')
    await runBrowserCommand(first, 'bind', { session: 'user', tabId: 'user-page' }, signal())
    await expect(runBrowserCommand(first, 'open', { session: 'user', url: 'https://example.com' }, signal())).rejects.toMatchObject({ code: 'HOST_PAGE_NOT_OWNED' })
    await runBrowserCommand(first, 'close', { session: 'user' }, signal())
    expect(mocks.destroy).not.toHaveBeenCalled()
    await runBrowserCommand(first, 'close', { session: 'work' }, signal())
    expect(mocks.destroy).toHaveBeenCalledWith('page-0')
  })
  it('rejects unsupported targeting and dangerous navigation schemes', async () => {
    await expect(runBrowserCommand(context(), 'click', { selector: '#button' }, signal())).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(runBrowserCommand(context(), 'open', { url: 'file:///tmp/example' }, signal())).rejects.toMatchObject({ code: 'INVALID_URL' })
    await expect(runBrowserCommand(context(), 'upload', {}, signal())).rejects.toMatchObject({ code: 'HOST_UNSUPPORTED_COMMAND' })
  })
  it('uses the shared login partition with bounded host grants and manual redirects', async () => {
    const grant = { name: 'example.com', commandId: 'read', hosts: ['*.example.com'], write: false, confirmed: false }
    mocks.fetch.mockResolvedValue(new Response('{"fixture":true}', { headers: { 'set-cookie': 'fixture-placeholder=1' } }))
    const result: any = await fetchForAdapter(grant, { url: 'https://api.example.com/api' }, signal())
    expect(result).toMatchObject({ ok: true, url: 'https://api.example.com/api', redirected: false, body: '{"fixture":true}' })
    expect(result.headers).not.toHaveProperty('set-cookie')
    expect(mocks.fetch.mock.calls[0][1]).toMatchObject({ credentials: 'include', redirect: 'manual' })
    for (const request of [
      { url: 'https://example.com.evil.example.org' },
      { url: 'https://example.com', options: { headers: { Cookie: 'fixture-placeholder=1' } } },
      { url: 'https://example.com', options: { method: 'POST' } },
    ]) await expect(fetchForAdapter(grant, request, signal())).rejects.toThrow()
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it('retains actual response URLs and never turns a redirect into success', async () => {
    const grant = { name: 'example.com', commandId: 'read', hosts: ['example.com'], write: false, confirmed: false }
    const response = new Response('', { status: 302, headers: { location: 'https://example.org/' } })
    Object.defineProperty(response, 'url', { value: 'https://example.com/redirect' })
    mocks.fetch.mockResolvedValue(response)
    expect(await fetchForAdapter(grant, { url: 'https://example.com/' }, signal())).toMatchObject({ ok: false, status: 302, url: 'https://example.com/redirect' })
  })
  it('scopes page navigation separately from helper hosts and never resumes writes', () => {
    const grant = { name: 'example.com', commandId: 'read', hosts: ['example.com', 'login.example.org'], pageHosts: ['example.com'], write: false, confirmed: true }
    const navigation = (url: string, resume: boolean) => ({ __webcli_navigation: { version: 1, url, resume } })
    expect(pageContinuation(navigation('https://example.com/path', true), grant)?.resume).toBe(true)
    expect(pageContinuation(navigation('https://login.example.org', false), grant)?.resume).toBe(false)
    expect(() => pageContinuation(navigation('https://login.example.org', true), grant)).toThrow(/scope/)
    expect(() => pageContinuation(navigation('https://example.com', true), { ...grant, write: true })).toThrow(/replayed/)
    for (const url of ['https://example.com.evil.example.org', 'file:///tmp/fixture', 'https://user:placeholder@example.com']) {
      expect(() => scopedPageUrl(url, ['*.example.com'])).toThrow()
    }
    for (const key of ['__webcli_page_query', '__cdp_action', '__after']) expect(() => pageContinuation({ [key]: {} }, grant)).toThrow(/not supported/)
    expect(() => pageContinuation({ __webcli_navigation: { url: 'https://example.com' } }, grant)).toThrow(/Invalid/)
  })
  it('runs a real child, gives it an isolated channel, and releases lifecycle listeners', async () => {
    const cliPath = join(globalThis.__HALO_TEST_DIR__, 'fixture.cjs')
    writeFileSync(cliPath, `fetch(process.env.WEBCLI_HOST_ENDPOINT,{method:'POST',headers:{authorization:'Bearer '+process.env.WEBCLI_HOST_TOKEN,'content-type':'application/json'},body:JSON.stringify({schemaVersion:1,operation:'browser',command:'doctor',args:{}})}).then(r=>r.text()).then(console.log);`)
    const app = (await import('electron')).app as unknown as EventEmitter
    const before = app.listenerCount('before-quit')
    expect(await runWebCli({ cliPath, context: context(), command: 'browser.doctor', args: {} })).toMatchObject({ ok: true, result: { host: 'halo' } })
    expect(app.listenerCount('before-quit')).toBe(before)
  })
  it('cleans up a hung child on timeout, cancellation and app quit, allowing a later call', async () => {
    const cliPath = join(globalThis.__HALO_TEST_DIR__, 'hung.cjs')
    writeFileSync(cliPath, 'setInterval(() => {}, 1000)')
    const ctx = context()
    await expect(runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {}, timeoutMs: 50 })).rejects.toThrow(/timed out/)
    const controller = new AbortController()
    const pending = runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {}, signal: controller.signal })
    await new Promise(resolve => setTimeout(resolve, 50))
    await expect(runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {} })).rejects.toMatchObject({ code: 'HOST_BUSY' })
    controller.abort()
    await expect(pending).rejects.toThrow(/cancelled/)
    const again = runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {} })
    await new Promise(resolve => setTimeout(resolve, 50))
    const app = (await import('electron')).app as unknown as EventEmitter
    app.emit('before-quit')
    await expect(again).rejects.toThrow(/cancelled/)
    expect(app.listenerCount('before-quit')).toBe(0)
  })
  it('recovers from an unexpectedly exited child without retaining the context lock', async () => {
    const cliPath = join(globalThis.__HALO_TEST_DIR__, 'crashed.cjs')
    writeFileSync(cliPath, 'process.exit(7)')
    const ctx = context()
    await expect(runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {} })).rejects.toThrow(/unexpectedly/)
    writeFileSync(cliPath, 'console.log(JSON.stringify({schemaVersion:1,ok:true,result:"recovered"}))')
    expect(await runWebCli({ cliPath, context: ctx, command: 'browser.doctor', args: {} })).toMatchObject({ result: 'recovered' })
  })
})
