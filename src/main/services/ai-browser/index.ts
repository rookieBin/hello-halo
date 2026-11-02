/**
 * AI Browser Module - Public API
 *
 * This module provides AI-controlled browser capabilities for Halo.
 * It enables the AI to navigate web pages, interact with elements,
 * and extract information - all without requiring external tools.
 *
 * Entry Points (see DESIGN.md for full architecture):
 *   createAIBrowserMcpServer()   — Creates the MCP tool server (primary entry)
 *   createScopedBrowserContext()  — Creates an isolated context (automation, digital-human chat)
 *   getInteractiveBrowserContext() — Per-conversation view of the USER's browser
 *   releaseInteractiveBrowserContext() — Drop one when its session ends
 *   cleanupAIBrowser()           — Destroys the global singleton on shutdown
 *   AI_BROWSER_SYSTEM_PROMPT     — System prompt fragment for AI instructions
 */

import { browserContext, createScopedBrowserContext } from './context'
import { createAIBrowserMcpServer } from './sdk-mcp-server'
import { resolveWebCliPath } from '../webcli-host'

// Re-export public API
export { createAIBrowserMcpServer }
export { createScopedBrowserContext }
export { getInteractiveBrowserContext, releaseInteractiveBrowserContext } from './context'
// Every page a conversation holds, for a client that missed the live events.
export { listLivePages } from './context'
// A tray stop, refused unless the page is the named conversation's alone.
export { stopLivePage } from './context'
export type { BrowserContext } from './context'

// View-lifecycle event bus (consumed by ipc/ai-browser.ts transport layer)
export {
  onBrowserActiveView,
  onBrowserViewGone,
  onBrowserConversationReleased,
  type BrowserActiveViewEvent,
  type BrowserViewGoneEvent,
  type BrowserConversationReleasedEvent,
} from './events'

// ============================================
// System Prompt
// ============================================

/**
 * AI Browser system prompt addition
 * Append this to the system prompt when AI Browser is enabled
 *
 * Note: Tools are exposed via MCP server with prefix "mcp__ai-browser__"
 * e.g., mcp__ai-browser__browser_navigate
 */
export const AI_BROWSER_SYSTEM_PROMPT = resolveWebCliPath() ? `
## AI Browser through WebCLI

Use \`mcp__ai-browser__webcli_call\` for all website and browser operations. It runs
WebCLI against Halo's embedded browser and shared login session. Native browser
tools are not registered in this mode. Do not launch Chrome, a WebCLI daemon, or
browser automation through Bash to bypass this route.

### Core Workflow
1. For a website task, first call \`webcli_call\` with
   \`{command: "host.catalog", args: {query: "site domain or name"}}\`.
   If no match is returned, retry discovery with the domain or an empty query.
2. Prefer a matching Adapter command with \`hostSupported: true\`; call its exact
   returned name with arguments matching its schema. Runtime eligibility does
   not guarantee every helper or website is supported. A background API command
   should run directly, without first opening or filling a business page.
3. If no suitable supported Adapter exists, call \`{command: "browser.help", args: {}}\`.
   Use only its supported browser commands through \`webcli_call\`. For page work:
   \`browser.open\` with \`{session: "work", url: "https://example.com"}\`, then
   \`browser.state\` with \`{session: "work"}\`; use the latest snapshot's UID as
   \`ref\` for \`browser.click\`, \`browser.fill\` or \`browser.hover\`.
4. After a page-changing action, call \`browser.state\` again before interacting.
   Keep the same named session to reuse the page. \`browser.eval\` takes JavaScript
   expression text, and \`browser.wait\` waits for text or a selector.

### Login and capability limits
- On AUTH_REQUIRED, open the site's login URL through WebCLI in Halo's browser
  and let the user sign in. Reuse that login for later calls; retry reads only.
- Never invent credentials or automatically replay a write. Set \`__confirmed\`
  only after explicit user authorization of the particular write.
- Unsupported runtimes, helpers and browser commands are explicit limitations.
  Explain the limitation; never silently switch to native tools or external browsers.
  Page interaction through WebCLI does not mean a site's Adapter is supported.
` : `
## AI Browser

You can control Halo's embedded real browser. All browser tools are prefixed with mcp__ai-browser__.

### Core Workflow
1. \`browser_navigate\` — open a URL with \`{ url: "https://..." }\`; the first page is created automatically
2. \`browser_snapshot\` — see what's on the page (returns element UIDs)
3. Use UIDs to interact: \`browser_click\`, \`browser_fill\`, \`browser_hover\`, \`browser_press_key\`
4. \`browser_snapshot\` again — verify the result, get fresh UIDs
5. Repeat 3-4 until the task is complete

### Key Rules
- Always use the LATEST snapshot's UIDs. After any action that changes the page, re-snapshot before the next interaction.
- \`browser_navigate\` only opens URLs. Do not pass history actions like back/forward/reload.
- \`browser_tab\` only manages tabs (list, new, switch, close). Use it only for explicit multi-tab work.
- If a page is still loading, use Bash \`sleep 1-2\` then snapshot again. Or use \`browser_wait_for\` to wait for specific text.
- \`browser_fill\` supports both single fields (uid + value) and batch mode (elements array) for efficient form filling.
- \`browser_click\` supports drag-and-drop via the dragTo parameter.
- \`browser_inspect\` reveals network requests and console messages — powerful for finding API endpoints or diagnosing errors.
- \`browser_evaluate\` is the escape hatch — use it for anything other tools can't handle (scrolling, viewport resize, history actions, direct API calls, DOM manipulation).
- For pre-built automation scripts, use \`browser_run\`.
`

// ============================================
// Lifecycle
// ============================================

/**
 * Clean up AI Browser resources (global singleton only).
 *
 * Called by bootstrap/extended.ts during app shutdown.
 * Scoped contexts are cleaned up by their owners (app-chat / execute).
 */
export function cleanupAIBrowser(): void {
  browserContext.destroy()
  console.log('[AI Browser] Global context cleaned up')
}
