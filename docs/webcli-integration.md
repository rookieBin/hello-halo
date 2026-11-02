> Current synchronized source status and clone instructions: [Continuation guide](halo-host-continuation.md). Earlier packaging records below describe the old experimental tarball, not the current source package.

# WebCLI integration experiment

The opt-in `webcli_call` MCP tool starts the real WebCLI as a child process and binds
it to the current Halo AI Browser context. Main chat, app chat and automation use
the existing shared MCP constructor. No Agent engine or renderer changes are needed.

## Run locally

Use the companion WeWorker fork based on `dev-1.1.0`, prepare its public profile,
then set `HALO_WEBCLI_PATH` to the absolute path of its `webcli/index.js` when starting
Halo. This is trusted executable code, selected by the developer, never a model argument.
The default public npm package does not represent this unreleased implementation.

```sh
# From this Halo checkout, with the companion fork checked out next to it:
export HALO_WEBCLI_PATH="$(cd ../weworker/webcli && pwd)/index.js"
npm run dev
```

Enable AI Browser in the conversation as usual. With the host configured, its only
execution tool is `webcli_call`; native browser tools are not registered. The prompt
discovers matching Adapters before using WebCLI page commands. A preference prompt
with both toolsets exposed proved insufficient in a real model conversation.
No Chrome extension or external Chrome is launched. The developer must
still provide a working model configuration for a real natural-language conversation.

Tool examples:

```json
{"command":"browser.help","args":{}}
{"command":"browser.open","args":{"session":"work","url":"https://example.com"}}
{"command":"browser.state","args":{"session":"work"}}
{"command":"host.catalog","args":{"query":"wikipedia.org"}}
```

Without `HALO_WEBCLI_PATH`, Halo retains its native tools and instructions. An invalid
configured path or failed channel returns an error; it never restores native tools
or connects to WeWorker's Bridge. Restart Halo after changing this startup setting;
existing engine sessions retain their creation-time tool inventory.

## Current scope

- Named browser sessions, page creation/reuse, binding, snapshots, ref-based input,
  JavaScript expressions, text extraction, waits and screenshots. Screenshot results
  are exposed as MCP images. `browser.help` defines the exact subset and arguments.
- Installed v2 background API Adapters run in the CLI child. Restricted `backend_fetch`
  uses Halo's `persist:browser` cookies without opening business pages or exporting
  cookies. Halo Adapter state is stored below its own data directory's `webcli/`.
- Installed v2 page Adapters use the existing verified bundle/bootstrap in a CDP
  isolated world. The host creates and reuses `adapter:<name>` sessions in Halo;
  standard page DOM/fetch and bounded navigation continuations are supported.
  Writes never resume after navigation. Cancellation/timeout destroys only the
  Adapter-owned page if a script or navigation remains pending.
- Each invocation owns a random authenticated loopback port and one child; cancellation,
  timeout, failure and app quit clean them up. Browser pages follow existing context
  lifecycle. Unbinding and closing user-bound sessions do not close the user's tab.

Toolkit/HTTP runtimes, exploration, privileged page helpers, page-query workflows
and CDP continuation markers are unsupported. Background helpers are limited to
`backend_fetch`; its non-GET/HEAD requests require a confirmed write command.
Page fetch keeps normal browser origin policy and its own page's storage/session. Scope and redirect restrictions remain enforced.
`hostSupported` in discovery means runtime eligibility, not per-site certification.

## Reproducible verification

This clone used `npm ci --ignore-scripts --legacy-peer-deps --no-audit --no-fund`
because of an upstream zod peer conflict. No dependencies or lockfiles were changed.
Prepare the skipped Electron runtime and patches, and provide a local product config:

```sh
node node_modules/electron/install.js
npx patch-package
# For a fresh checkout only, if product.json does not already exist:
cp product.example.json product.json
npx electron-vite build
npm run test:unit -- unit/services/webcli-host.test.ts unit/services/ai-browser/webcli-routing.test.ts unit/services/ai-browser/tab-ownership.test.ts unit/services/ai-browser/context-cancellation.test.ts unit/services/ai-browser/conversation-live-view.test.ts
npm run typecheck:changed
npx playwright test --config tests/playwright.webcli.config.ts
```

The E2E command requires `HALO_WEBCLI_PATH`. It boots production browser modules in
an isolated Electron profile and calls the production MCP tool directly. It does
not need model credentials, access real accounts, or touch existing user tabs.

On 2026-10-21: 66 unit tests passed, changed-file type checks and the build passed.
E2E passed for source and extracted npm CLI entries, including interactive login,
page reuse, native input, screenshot, background API after page closure, automation
page separation and authenticated no-page calls after a real Electron restart.
The npm check shares the locally installed node_modules; a fresh-machine install
remains a separate gate. Whole-repository tsc still reports upstream errors.
After the routing fix, the real MCP tool inventory contains only `webcli_call` for
main chat, digital-human chat and automation. The Electron integration passed again.
A full-client GLM-5.3 conversation also passed: an ordinary request to read the title
and purpose of example.com invoked `host.catalog`, then `browser.open`, `browser.state`
and `browser.eval`, all via `webcli_call`, and returned the observed page content.
This verifies one public-page model routing case, not all models or site Adapters.

Page-runtime acceptance also passed with the real CLI and Electron: isolated globals,
initial site-script redirects, read navigation, terminal login, same-page reuse,
confirmation, no write replay, host scope, navigation limit, unsupported helpers,
context-preserving cancellation and timeout without delayed script execution.
Both source and locally extracted npm entries passed; the packaged desktop CLI's
serialized runtime/bootstrap passed a separate smoke test.

Read-only external acceptance (`HALO_WEBCLI_EXTERNAL_12306=1`) passed for
`12306.cn.stations` (three results, no page) and `12306.cn.trains` (three results,
Shanghai Hongqiao to Beijing South on 2026-10-22), with a repeat query on the same
page. No forms were filled, no account was used and no ticket was ordered.
The station fix normalizes Electron's empty Response.url under manual redirects;
it preserves redirect refusal. Existing 12306 Adapter sources were unchanged.
These observations certify those two commands for this experiment, not every
command in the 12306 Adapter or every website.

## Continue development

1. Extend page helpers/continuations only when a concrete Adapter requires them,
   with the same confirmation, navigation, ownership and digest constraints.
2. Add missing background helpers one by one with capability discovery and tests;
   do not convert background APIs into page automation.
3. Bundle a pinned CLI runtime inside Halo with cross-platform resource resolution,
   replacing the development path configuration. Verify clean installs and upgrades.
4. Broaden real model coverage to site Adapters, authenticated workflows and packaged Halo.

Design contract: `src/main/services/webcli-host/DESIGN.md`. The parent workspace's
`FOLLOWUP.md` records both fork locations, baselines, exact checks and pending work.
No commits, pushes, application release or npm publication were performed.


## Full-client page Adapter acceptance — 2026-10-22

The rebuilt experimental Halo client was restarted with its existing isolated data
and browser profile. A fresh GLM-5.3 conversation received an ordinary read-only
request for the earliest three high-speed trains from Shanghai Hongqiao to Beijing
South on 2026-10-23, without naming WebCLI or an Adapter. It selected `host.catalog`
and then `12306.cn.trains`, both through `webcli_call`. The Adapter returned live
records, and the final UI displayed G532, G548 and G2 with schedule and second-class
availability. Logs show two WebCLI calls and zero native browser tool calls; no form
filling, account login, booking or payment was used. The client remains running for
manual trial. This validates this model/command flow, not every Adapter or a packaged
Halo distribution. No execution-code changes were needed for this acceptance run.


## Local tarball distribution experiment — 2026-10-29

The experimental fork package is installed as a locked dependency in
`runtimes/webcli`, independently of Halo's root dependency graph. It still reports
1.0.4, but is **not** the public npm 1.0.4 package and must not be replaced by it.
The experimental tarball integrity is
`sha512-gGb3Gn6IjMP4cwKMf2IfEpt9ujkGUu4xU7FwzU9YDwwVUIVyD7RbgV06XsrktfL+dRMdLJ0VWCw2OYQeTvLWjw==`.
The vendor tarball and staged resources are ignored build artifacts.

From the companion fork workspace, reproduce the initial installation:

```sh
mkdir -p halo/runtimes/webcli/vendor
(cd weworker/webcli && npm pack --pack-destination ../../halo/runtimes/webcli/vendor)
cd halo
npm run runtime:webcli
npx electron-vite build
```

The committed lockfile pins the tarball integrity and production dependencies.
If newly packed bytes differ, review the source changes and regenerate the isolated
lockfile before installing. For a repeated build, move the previous generated
`resources/webcli-runtime` to a backup location first; the script deliberately
refuses to overwrite it. No system/global WebCLI installation is used.

The optional local packaging configuration is `electron-builder.webcli.cjs`.
Use it with `--publish never`; it retains the base packaging checks. Example for
this macOS arm64 development environment with Electron already installed:

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false HALO_MAC_SIGN_MODE=adhoc npx electron-builder --mac zip --arm64 --config electron-builder.webcli.cjs -c.electronDist=node_modules/electron/dist -c.mac.identity=null -c.mac.notarize=false --publish never -c.directories.output=dist/webcli-local
```

Resources ship outside ASAR at `Contents/Resources/webcli-runtime` on macOS.
In packaged mode the resolver uses `process.resourcesPath`; in development it uses
`app.getAppPath()/resources`. `HALO_WEBCLI_PATH` remains an explicit override.
The CLI child runs using Electron's executable with `ELECTRON_RUN_AS_NODE=1`;
users need neither npm installation nor a browser extension for the Halo host path.

Verified locally:
- Clean isolated `npm ci` installed 19 packages and staged approximately 39 MB,
  with no dependency symlinks or native addons.
- 19 focused unit tests, changed-file type checks (17 files), and Vite build passed.
- Real Electron E2E: 2 passed using installed resources; 2 passed with the Electron
  environment override removed, proving automatic development resource discovery.
- electron-builder copied the runtime and dependencies into the generated `.app`.
  Another 2 Electron E2E tests passed using that actual copied CLI entry, including
  login persistence, background requests, page execution, cancellation and isolation.
- The generated `.app` executable ran its shipped CLI `--help` in Node mode.

Limits: the existing full-app afterPack check failed because cloudflared was absent;
preparing the existing Office runtime also failed on font download timeout. The
`.app` under `dist/webcli-local` is an incomplete packaging artifact, not a release
or a full-client acceptance result. Packaged automatic discovery has unit coverage,
but launching the complete packaged Halo and running a real model conversation
remain unverified. This round skipped external 12306 tests. Windows/Linux,
clean-machine installation, signing, upgrades and publication remain unverified.
After E2E, rebuild before any new packaging attempt because the fixture adjusts
`out/main/product.json`. No npm package was published and no Git commit was made.


### Packaging blocker resolved — 2026-10-29

The previous download blocker was caused by command-line downloads not inheriting
the machine's existing system proxy. Official cloudflared and Noto font/license
assets were retrieved through that proxy and matched all pinned SHA-256 values.
Office runtime installation and smoke checks then passed. No release configuration
or resource validation was disabled.

Use the ZIP target, not `--dir`, for this repository: electron-builder emits
`app-update.yml` on macOS only for ZIP/DMG targets, and Halo correctly requires it
when an update provider is configured. Keep `--publish never`.

`dist/webcli-installable/Halo-3.0.4-arm64-mac.zip` was built successfully (about
369 MiB). Original afterPack validation, native deployment-target checks and
local ad-hoc signature checks passed. The complete application launched with an
isolated profile, `app.isPackaged === true`, and no `HALO_WEBCLI_PATH`, displaying
the first-run setup screen. The ZIP was then extracted into a new temporary
location: deep/strict codesign verification, shipped CLI execution using the
shipped Electron executable, and complete application startup all passed again.

This supersedes the earlier full-build blocker. It is a locally signed macOS
arm64 test distribution, not Developer ID-signed/notarized public distribution.
A real model conversation in the complete packaged application, other operating
systems, clean-machine Gatekeeper behavior and upgrades remain separate gates.
The existing user's instance/configuration were not changed. No publication or
commit occurred. Logs: `/tmp/halo-package-zip.log`,
`/tmp/halo-packaged-launch.log`, `/tmp/halo-archive-acceptance.log`.


## Text-only model compatibility — 2026-11-02

WebCLI screenshots now return a text envelope with `filePath`, `mimeType`, and
`bytes`, rather than an MCP image block. The image is saved in the context's
existing download directory with a random name, exclusive creation and private
file permissions. Tool instructions ask the model to link the image to the user,
not read it back or claim visual inspection. PNG/JPEG signature, base64 validity
and an 8 MiB encoded-size limit are checked. Invalid data and storage failures
produce explicit errors without image payloads or underlying private error paths.
Other WebCLI results already use JSON text; native tools outside WebCLI mode
are unchanged. This deliberately supports text-only interfaces without guessing
vision support from model names; visual reasoning is not provided by this path.

Validation: 26 focused tests and 17-file type checks passed; real Electron E2E
passed both local-site tests, including text-only screenshot metadata followed by
continued page operations, login reuse and page Adapter isolation. External 12306
was skipped. Existing conversations containing image blocks are not rewritten:
start a fresh conversation after upgrading. End-to-end GLM provider acceptance
remains a manual gate; these tests do not assert that provider-side request passed.

The updated ZIP is `dist/webcli-text-screenshots/Halo-3.0.4-arm64-mac.zip`.
Vite build, full packaging and local signature gates passed. The packaged app
started to the first-run UI with an isolated profile and no CLI path override.
Real GLM screenshot/follow-up conversation acceptance remains pending.
