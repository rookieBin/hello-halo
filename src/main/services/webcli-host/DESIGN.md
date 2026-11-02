# WebCLI host integration

This opt-in service runs a trusted, locally installed WebCLI entry point against
the caller's existing AI Browser context. `HALO_WEBCLI_PATH` is an absolute path
to `webcli/index.js`; absence leaves Halo's native browser tools unchanged.

## Contract and ownership

- Public entry: `runWebCli`, accepting a BrowserContext, command, JSON arguments,
  and an optional cancellation signal. AI Browser registers `webcli_call` in its
  shared SDK MCP constructor, replacing the native browser tool inventory while
  enabled. The system prompt follows the same startup configuration: discover
  Adapters first, then use supported WebCLI browser commands if needed. There is
  no native-tool fallback. The agent engine and renderer are unchanged.
- Each invocation owns one loopback listener on an ephemeral port, a random bearer
  credential, and one child process. Credentials travel only in the child environment.
  No shell, daemon, extension, or external Chrome is launched.
- Only the `call` CLI entry is permitted in host mode. Invalid host configuration
  and connection failure must fail closed without contacting WeWorker's Bridge.
- Browser commands use the public AI Browser context and browser-view service.
  Named sessions are local to a context; pages created by WebCLI can be reused.
  Explicit bindings can be read and operated but are not navigated or closed.
- Concurrent WebCLI invocations on one context fail busy instead of racing its
  active page. Independent contexts have independent endpoints and sessions.
- The listener, child, pending network requests and app-exit listener are cleaned
  up on success, failure, timeout, cancellation and application quit. Browser pages
  remain under AI Browser's existing ownership and release lifecycle.

## Initial capability boundary

Browser commands cover help, doctor, tabs, sessions, bind/unbind, open/close,
state, click/fill/hover/keys, eval, extract, wait and screenshot. Snapshot refs are
Halo UIDs; callers must use the latest snapshot. Unsupported commands fail explicitly.

Installed v2 background API Adapters execute in the WebCLI child, using the existing
manifest bootstrap and source ordering. Only the restricted backend-fetch helper is
provided; it uses Halo's `persist:browser` session and manifest host grants. It never
opens a business page, exports cookies, or replays an authenticated write. Node's VM
is used for browser globals, not claimed as a security boundary: installed Adapter
code and the configured CLI are trusted executable code. Page Adapters use `adapter.page`: the CLI verifies the installed bundle digest,
validates arguments without coercion and assembles the existing manifest bootstrap
and source order. Halo receives this trusted script only after the command grant;
it runs in a CDP isolated world on a context-owned page, never in Electron main.
The page is named `adapter:<name>` and reused within that context; login cookies
remain in `persist:browser`. Page execution uses standard DOM/fetch with browser
origin policy. Privileged page helpers fail explicitly for now.

Navigation continuations are limited to four hops. Resuming requires a read command
and a page-scope destination; terminal login navigation may use helper scope. Final
landed URLs are revalidated. Before invocation, wait for a bounded stable document
window so initial site-script redirects finish without replaying a handler. Writes are never replayed. Unexpected document changes,
unsupported continuation types and execution errors are returned, not retried.
Cancellation/timeout destroys only the operation-owned page to terminate outstanding
scripts and requests; no user-bound page can become an Adapter page. Frame leases,
listeners and debugger results are bounded and released. Toolkit, HTTP runtimes and
exploration remain unsupported. Capability discovery describes runtime support, not
blanket site certification.

## Cost and validation

No work or process at startup when disabled. Enabled tool registration is constant
cost. Each call has bounded request/output sizes and a deadline. Integration tests
must use a local site, isolated Halo data, the real CLI child and real Electron
browser. Packaging, real model routing and external-site compatibility are separate
acceptance gates and must not be implied by unit tests.

## Bundled CLI distribution

The public `resolveWebCliPath` contract selects an explicit development override,
then the bundled runtime under resources/webcli-runtime. An absent runtime leaves
native tools enabled. A present but broken runtime fails at invocation, without
fallback. Both prompt and tool registration use the same resolver.

Build inputs live in runtimes/webcli with a locked local tarball dependency for
this experiment. The build script installs production dependencies using npm ci
and stages a self-contained node_modules tree outside ASAR. The optional
electron-builder.webcli.cjs config includes it as extraResources and validates
its presence before packing. No runtime npm download is performed.


## Model-facing screenshot contract

The WebCLI MCP wrapper returns text content only, including screenshot commands.
It validates bounded PNG/JPEG payloads and exclusively creates private, uniquely
named files in the caller context's download directory. The result contains a
file path, MIME type and byte count; base64 and image blocks never enter model
history. This is model-independent because the browser context has no negotiated
vision capability. Agents link the artifact to the user and use state/extract for
text observations. Invalid payloads and write failures are explicit tool errors.
Existing histories with image blocks require a new conversation; no history is
rewritten. Native browser tools outside WebCLI mode remain unchanged.
