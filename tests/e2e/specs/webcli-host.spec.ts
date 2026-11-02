import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { test, expect, callBrowserTool, toolText, type ContextKind } from '../fixtures/browser-runtime'

async function call(window: Page, command: string, args: Record<string, unknown> = {}, kind: ContextKind = 'main') {
  const outcome = await callBrowserTool(window, kind, 'webcli_call', { command, args })
  const envelope = JSON.parse(toolText(outcome))
  expect(envelope.ok).toBe(true)
  return { ...outcome, data: envelope.result }
}

test('real WebCLI uses Halo webviews and reuses login for background requests after closing its page', async ({ electronApp, window }) => {
  test.skip(!process.env.HALO_WEBCLI_PATH, 'Set HALO_WEBCLI_PATH to the fork WebCLI entry point.')
  for (const kind of ['main', 'human', 'automation'] as const) {
    const names = await window.evaluate(async kind => (window as any).browserTest.tools(kind), kind)
    expect(names).toEqual(['webcli_call'])
  }
  if (process.env.HALO_WEBCLI_BUNDLED_TEST === '1') expect(await electronApp.evaluate(() => process.env.HALO_WEBCLI_PATH)).toBeUndefined()
  const doctor = await call(window, 'browser.doctor')
  expect(doctor.data).toMatchObject({ host: 'halo', browser: 'embedded', extensionRequired: false })
  const requests: { path: string; authenticated: boolean }[] = []
  const server = createServer((req, res) => {
    const authenticated = (req.headers.cookie || '').includes('fixture-session=placeholder')
    requests.push({ path: req.url!, authenticated })
    if (req.url === '/api') {
      res.writeHead(authenticated ? 200 : 401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ authenticated, source: 'fixture' }))
      return
    }
    if (req.url === '/signed-in') res.setHeader('set-cookie', 'fixture-session=placeholder; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><title>Host fixture</title></head><body><h1>${req.url === '/signed-in' ? 'Signed in' : 'Sign in'}</h1><label>Draft <input aria-label="Draft"></label><button onclick="location.href='/signed-in'">Sign in with fixture</button></body></html>`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const dataRoot = await electronApp.evaluate(() => process.env.HALO_DATA_DIR!)
    const installModule = pathToFileURL(join(dirname(process.env.HALO_WEBCLI_PATH!), 'adapter-install-store.js')).href
    const manifest = { schema_version: 2, name: 'fixture.example.com', version: '1.0.0', description: 'Local browser host fixture', match: ['127.0.0.1'], commands: [
      { id: 'read', description: 'Read fixture API', runtime: 'extension', module: 'extension/commands/read.js', execution: { type: 'api', runtime: 'background' }, safety: 'read', schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'], additionalProperties: false } },
    ] }
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import { installAdapter } from ${JSON.stringify(installModule)};
      installAdapter({files:new Map([['manifest.json',${JSON.stringify(JSON.stringify(manifest))}],['extension/commands/read.js',"__webcliRegisterCommand('read', args => window.__webmcpWecliRuntime.fetchJson(args.url));"]]),origin:{kind:'local'}});`], {
      env: { ...process.env, WEWORKER_USER_ADAPTERS_DIR: join(dataRoot, 'webcli/adapters'), WEBCLI_ADAPTERS_DIR: join(dataRoot, 'webcli/adapters'), WEWORKER_ADAPTER_DATA_DIR: join(dataRoot, 'webcli/data') },
    })
    const catalog = await call(window, 'host.catalog', { query: 'fixture.example.com' })
    expect(catalog.data.adapters).toHaveLength(1)
    expect(catalog.data.adapters[0].commands[0].hostSupported).toBe(true)
    const beforeLogin = await window.evaluate(async url => (window as any).browserTest.tool('main', 'webcli_call', { command: 'fixture.example.com.read', args: { url } }), `${origin}/api`)
    expect(beforeLogin.result.isError).toBe(true)
    expect(JSON.parse(beforeLogin.result.content[0].text)).toMatchObject({ error: { code: 'AUTH_REQUIRED' } })
    expect((await call(window, 'browser.tabs')).data).toHaveLength(0)

    const opened = await call(window, 'browser.open', { session: 'work', url: origin })
    const originalId = opened.data.tabId
    expect(await electronApp.evaluate(({ webContents }, origin) => webContents.getAllWebContents().filter(wc => wc.getType() === 'webview' && wc.getURL().startsWith(origin)).length, origin)).toBe(1)
    const state = await call(window, 'browser.state', { session: 'work' })
    const draftRef = state.data.snapshot.split('\n').find((line: string) => line.includes('textbox "Draft"'))?.match(/uid=(\S+)/)?.[1]
    expect(draftRef).toBeTruthy()
    await call(window, 'browser.fill', { session: 'work', ref: draftRef, value: 'Fixture draft' })
    expect((await call(window, 'browser.eval', { session: 'work', expression: 'document.querySelector("input").value' })).data).toBe('Fixture draft')
    const refreshed = await call(window, 'browser.state', { session: 'work' })
    const loginRef = refreshed.data.snapshot.split('\n').find((line: string) => line.includes('button "Sign in with fixture"'))?.match(/uid=(\S+)/)?.[1]
    expect(loginRef).toBeTruthy()
    await call(window, 'browser.click', { session: 'work', ref: loginRef })
    await call(window, 'browser.wait', { session: 'work', kind: 'text', value: 'Signed in' })
    const reopened = await call(window, 'browser.open', { session: 'work', url: `${origin}/reuse` })
    expect(reopened.data.tabId).toBe(originalId)
    const screenshot = await call(window, 'browser.screenshot', { session: 'work' })
    expect(screenshot.data.mimeType).toMatch(/^image\/(png|jpeg)$/)
    expect(screenshot.result.content.every(item => item.type === 'text')).toBe(true)
    expect(screenshot.data.filePath).toMatch(/screenshot-.*\.(png|jpg)$/)
    expect(screenshot.data.bytes).toBeGreaterThan(0)
    expect(screenshot.data.data).toBeUndefined()
    await call(window, 'browser.close', { session: 'work' })
    expect((await call(window, 'browser.tabs')).data).toHaveLength(0)
    expect((await call(window, 'fixture.example.com.read', { url: `${origin}/api` })).data).toEqual({ authenticated: true, source: 'fixture' })
    expect((await call(window, 'browser.tabs')).data).toHaveLength(0)

    const mainPage = await call(window, 'browser.open', { session: 'main', url: origin })
    const automation = await call(window, 'browser.open', { session: 'run', url: `${origin}/automation` }, 'automation')
    expect(automation.data.tabId).not.toBe(mainPage.data.tabId)
    expect((await call(window, 'browser.tabs', {}, 'automation')).data).toHaveLength(1)
    expect((await call(window, 'browser.tabs')).data.map((page: any) => page.tabId)).not.toContain(automation.data.tabId)
    await window.evaluate(() => (window as any).browserTest.release('automation'))
    expect(await electronApp.evaluate(({ webContents }, origin) => webContents.getAllWebContents().filter(wc => wc.getType() === 'webview' && wc.getURL().startsWith(origin)).length, origin)).toBe(1)
    await call(window, 'browser.close', { session: 'main' })
    expect(requests.filter(request => request.path === '/api').map(request => request.authenticated)).toEqual([false, true])

    const runtime = await electronApp.evaluate(async ({ session }) => {
      await session.fromPartition('persist:browser').cookies.flushStore()
      return { data: process.env.HALO_DATA_DIR!, preload: process.env.HALO_BROWSER_TEST_PRELOAD!, html: process.env.HALO_BROWSER_TEST_HTML! }
    })
    const bootstrap = electronApp.process().spawnargs.find(arg => arg.endsWith('.bootstrap.cjs'))!
    expect(bootstrap).toBeTruthy()
    await electronApp.close()
    const { ELECTRON_RUN_AS_NODE: _unused, ...cleanEnvironment } = process.env
    if (process.env.HALO_WEBCLI_BUNDLED_TEST === '1') delete cleanEnvironment.HALO_WEBCLI_PATH
    const restarted = await electron.launch({ args: [bootstrap], env: { ...cleanEnvironment,
      HALO_DATA_DIR: runtime.data, HALO_BROWSER_TEST_PRELOAD: runtime.preload, HALO_BROWSER_TEST_HTML: runtime.html, HALO_E2E_TEST: '1' } })
    try {
      const restartedWindow = await restarted.firstWindow()
      await restartedWindow.waitForLoadState('domcontentloaded')
      expect((await call(restartedWindow, 'fixture.example.com.read', { url: `${origin}/api` })).data.authenticated).toBe(true)
      expect((await call(restartedWindow, 'browser.tabs')).data).toHaveLength(0)
      expect(requests.filter(request => request.path === '/api').map(request => request.authenticated)).toEqual([false, true, true])
    } finally { await restarted.close() }
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('page Adapters run isolated scripts, reuse their own page and stop on unsafe continuations or cancellation', async ({ electronApp, window }) => {
  test.skip(!process.env.HALO_WEBCLI_PATH, 'Set HALO_WEBCLI_PATH to the fork WebCLI entry point.')
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(req.url!)
    if (req.url === '/api') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ authenticated: (req.headers.cookie || '').includes('page-fixture=placeholder') }))
      return
    }
    if (req.url === '/login') res.setHeader('set-cookie', 'page-fixture=placeholder; Path=/; HttpOnly; SameSite=Lax')
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Page Adapter fixture</title><script>window.fixtureMainWorld="page-owned";${req.url === '/' ? "setTimeout(()=>location.href='/landing',20)" : ''}</script><h1>Fixture</h1>`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const raw = async (id: string, args = {}) => {
    const outcome = await window.evaluate(async ({ id, args }) => (window as any).browserTest.tool('main', 'webcli_call', { command: `page.example.com.${id}`, args }), { id, args })
    return JSON.parse(outcome.result.content[0].text)
  }
  try {
    const dataRoot = await electronApp.evaluate(() => process.env.HALO_DATA_DIR!)
    const installModule = pathToFileURL(join(dirname(process.env.HALO_WEBCLI_PATH!), 'adapter-install-store.js')).href
    const definitions = [
      { id: 'read', source: `async () => {
        if (location.pathname !== '/work') return {__webcli_navigation:{version:1,url:location.origin+'/work',resume:true}};
        return {isolated:typeof window.fixtureMainWorld === 'undefined',url:location.href,...await (await fetch('/api')).json()};
      }` },
      { id: 'write', safety: 'write', source: `async () => {await fetch('/write',{method:'POST'});return {__webcli_navigation:{version:1,url:location.origin+'/next',resume:true}};}` },
      { id: 'helper', source: `() => window.__webmcpWecliRuntime.requestPrivileged('cookies',{})` },
      { id: 'outside', source: `() => ({__webcli_navigation:{version:1,url:'https://example.org/',resume:true}})` },
      { id: 'loop', source: `() => ({__webcli_navigation:{version:1,url:location.origin+'/loop',resume:true}})` },
      { id: 'terminal', source: `() => ({__webcli_navigation:{version:1,url:location.origin+'/login',resume:false,result:{status:'login_required'}}})` },
      { id: 'pending', source: `() => new Promise(resolve => setTimeout(async()=>{await fetch('/late');resolve('late')},2500))` },
      { id: 'document', source: `() => {location.href=location.origin+'/changed';return new Promise(()=>{})}` },
      { id: 'unknown', source: `() => ({__webcli_page_query:{}})` },
    ]
    const manifest = { schema_version: 2, name: 'page.example.com', version: '1.0.0', description: 'Page execution fixture', match: ['127.0.0.1'], homepage_url: origin,
      commands: definitions.map(command => ({ id: command.id, description: command.id, runtime: 'extension', module: `extension/commands/${command.id}.js`, safety: command.safety || 'read', schema: { type: 'object', properties: {}, additionalProperties: false } })) }
    const files = [['manifest.json', JSON.stringify(manifest)], ...definitions.map(command => [`extension/commands/${command.id}.js`, `__webcliRegisterCommand(${JSON.stringify(command.id)},${command.source});`])]
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import { installAdapter } from ${JSON.stringify(installModule)};installAdapter({files:new Map(${JSON.stringify(files)}),origin:{kind:'local'}});`], {
      env: { ...process.env, WEWORKER_USER_ADAPTERS_DIR: join(dataRoot, 'webcli/adapters'), WEBCLI_ADAPTERS_DIR: join(dataRoot, 'webcli/adapters'), WEWORKER_ADAPTER_DATA_DIR: join(dataRoot, 'webcli/data') },
    })
    const userPage = await call(window, 'browser.open', { session: 'user', url: `${origin}/user` })
    expect((await call(window, 'host.catalog', { query: 'page.example.com' })).data.adapters[0].commands.every((c: any) => c.hostSupported)).toBe(true)
    expect(await raw('read')).toMatchObject({ ok: true, result: { isolated: true, url: `${origin}/work`, authenticated: false } })
    expect(hits).toContain('/landing')
    const adapterPage = (await call(window, 'browser.sessions')).data.find((s: any) => s.session === 'adapter:page.example.com')
    expect(adapterPage.tabId).not.toBe(userPage.data.tabId)
    expect((await call(window, 'browser.eval', { session: 'adapter:page.example.com', expression: 'typeof window.__webcliRegisterCommand' })).data).toBe('undefined')
    expect(await raw('terminal')).toMatchObject({ ok: true, result: { status: 'login_required' } })
    expect(await raw('read')).toMatchObject({ ok: true, result: { isolated: true, authenticated: true } })
    expect((await call(window, 'browser.sessions')).data.find((s: any) => s.session === 'adapter:page.example.com').tabId).toBe(adapterPage.tabId)
    expect(await raw('write')).toMatchObject({ ok: false, error: { code: 'CONFIRMATION_REQUIRED' } })
    expect(hits.filter(url => url === '/write')).toHaveLength(0)
    expect(await raw('write', { __confirmed: true })).toMatchObject({ ok: false, error: { code: 'HOST_WRITE_REPLAY_DENIED' } })
    expect(hits.filter(url => url === '/write')).toHaveLength(1)
    for (const [id, code] of [['helper', 'HOST_UNSUPPORTED_HELPER'], ['outside', 'HOST_SCOPE_DENIED'], ['unknown', 'HOST_UNSUPPORTED_CONTINUATION'], ['loop', 'HOST_NAVIGATION_LIMIT']]) {
      expect(await raw(id)).toMatchObject({ ok: false, error: { code } })
    }
    expect(hits.filter(url => url === '/loop')).toHaveLength(4)
    expect(await raw('document')).toMatchObject({ ok: false })
    for (const options of [{ cancelAfterMs: 700 }, { timeoutMs: 700 }]) {
      await call(window, 'page.example.com.read')
      const result = await window.evaluate(async input => (window as any).browserTest.lifecycle(input), { command: 'page.example.com.pending', args: {}, ...options })
      expect(result.ok).toBe(false)
      expect(result.error.message).toMatch(/cancelled|timed out/)
      expect((await call(window, 'browser.tabs')).data).toEqual([expect.objectContaining({ tabId: userPage.data.tabId, url: `${origin}/user` })])
    }
    await new Promise(resolve => setTimeout(resolve, 2600))
    expect(hits).not.toContain('/late')
    expect((await call(window, 'page.example.com.read')).data.authenticated).toBe(true)
    await call(window, 'browser.close', { session: 'adapter:page.example.com' })
    expect((await call(window, 'browser.tabs')).data).toHaveLength(1)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('public 12306 station and train commands use their declared runtimes', async ({ window }) => {
  test.skip(process.env.HALO_WEBCLI_EXTERNAL_12306 !== '1', 'Opt in to read-only external 12306 verification.')
  const stations = await call(window, '12306.cn.stations', { keyword: '上海', limit: 3 })
  expect(stations.data).toHaveLength(3)
  expect((await call(window, 'browser.tabs')).data).toHaveLength(0)
  const departure = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
  const outcome = await window.evaluate(async date => (window as any).browserTest.tool('main', 'webcli_call', { command: '12306.cn.trains', args: { from: '上海虹桥', to: '北京南', date, limit: 3 } }), departure)
  const envelope = JSON.parse(outcome.result.content[0].text)
  console.log('12306 public verification', JSON.stringify({ stationCount: stations.data.length, date: departure, ok: envelope.ok, trainCount: envelope.result?.length, error: envelope.error }))
  expect(envelope.ok).toBe(true)
  expect(envelope.result.length).toBeGreaterThan(0)
  const firstPages = (await call(window, 'browser.tabs')).data
  expect(firstPages).toHaveLength(1)
  expect(firstPages[0].url).toContain('kyfw.12306.cn/otn/')
  const repeated = await call(window, '12306.cn.trains', { from: '上海虹桥', to: '北京南', date: departure, limit: 1 })
  expect(repeated.data).toHaveLength(1)
  expect((await call(window, 'browser.tabs')).data[0].tabId).toBe(firstPages[0].tabId)
})
