import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { tool } from '../../agent/resolved-sdk'
import type { BrowserContext } from '../context'
import { runWebCli, resolveWebCliPath } from '../../webcli-host'
import { textResult } from './helpers'

export function buildWebCliTools(ctx: BrowserContext) {
  const cliPath = resolveWebCliPath()
  if (!cliPath) return []
  return [tool('webcli_call', `Use WebCLI to operate Halo's built-in browser and run installed background API Adapters.
This is the only browser execution tool in WebCLI mode. For a website task, first call host.catalog
with {query: "site domain or name"} to discover Adapter commands and schemas. Prefer a matching
hostSupported Adapter command before page interaction; background APIs do not need a business page.
If no suitable supported Adapter exists, use browser.help for supported page commands. Pass a
command name and JSON arguments; do not run WebCLI through Bash or launch external Chrome.
Use browser.open with {session: "work", url: "https://example.com"}, then browser.state with the same
session. The snapshot contains refs for browser.click/fill/hover. Read a new state after an action.
Login happens in Halo's browser and is reused for later calls. If AUTH_REQUIRED occurs, open the site's
login URL and ask the user to sign in; retry reads only. Never invent credentials or replay a write.
Unsupported runtimes/helpers are reported explicitly; do not bypass them with native tools or an
external browser. Screenshots are saved as local files and return text metadata only. Give the user
a Markdown link to the returned path. Do not read the image back into the model or claim to have
visually inspected it; use browser.state/extract for page content. Only set __confirmed after explicit user authorization of the particular write.`, {
    command: z.string().min(1).max(256), args: z.record(z.unknown()).default({}),
  }, async (args, extra) => {
    try {
      const result = await runWebCli({ cliPath, context: ctx, command: args.command, args: args.args,
        signal: (extra as { signal?: AbortSignal } | undefined)?.signal })
      if (args.command === 'browser.screenshot' && result.ok) {
        const screenshot = result.result as { data?: unknown; mimeType?: unknown } | undefined
        const data = screenshot?.data
        const mimeType = screenshot?.mimeType
        const invalid = () => Object.assign(new Error('Screenshot payload is invalid or exceeds the supported size.'), { code: 'INVALID_SCREENSHOT' })
        if (typeof data !== 'string' || !data.length || data.length > 8 * 1024 * 1024 ||
            (mimeType !== 'image/png' && mimeType !== 'image/jpeg') ||
            data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid()
        const bytes = Buffer.from(data, 'base64')
        const signatureValid = mimeType === 'image/png'
          ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        if (!signatureValid || bytes.toString('base64') !== data) throw invalid()
        let filePath: string
        try {
          filePath = join(ctx.getDownloadDir(), `screenshot-${randomUUID()}.${mimeType === 'image/png' ? 'png' : 'jpg'}`)
          await writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 })
        } catch {
          throw Object.assign(new Error('Could not save screenshot. Check that the workspace download directory is writable.'), { code: 'SCREENSHOT_SAVE_FAILED' })
        }
        return textResult(JSON.stringify({ ...result, result: {
          mimeType, filePath, bytes: bytes.length,
          note: 'Screenshot saved for the user. Return a Markdown link to filePath; image content was not sent to the model.',
        } }))
      }
      return textResult(JSON.stringify(result), result.ok !== true)
    } catch (error) {
      const code = (error as { code?: string }).code || 'HOST_INVOCATION_FAILED'
      console.warn('[WebCLI Host] Invocation failed', { code })
      return textResult(JSON.stringify({ schemaVersion: 1, ok: false, error: { code, message: (error as Error).message } }), true)
    }
  })]
}
