# Browser-host integration: continuation guide

Updated: 2026-11-02. This describes the experimental fork, not a production release.

## Retrieve both repositories

```sh
git clone --branch codex/webcli-halo-host https://github.com/rookieBin/WeWorker.git weworker
git clone --branch codex-halo-webcli-integration https://github.com/rookieBin/hello-halo.git halo
```

The CLI branch incorporates public dev-1.0.2 at 22214354; the desktop branch
incorporates upstream main at 476291ca. Preserve these feature branches when
continuing. A synchronized feature branch has additional integration commits;
it is not supposed to be byte-identical to the unmodified upstream branch.

## Goal and current implementation

Install a pinned CLI package at build time, ship it with the desktop application,
and let the application launch it against its embedded browser. Users should not
need a global CLI, Node installation or browser extension. Unconfigured standalone
CLI use retains the existing browser path. Host failures do not silently fall back.

The CLI has an explicit authenticated loopback host channel, background fetch and
isolated page execution. The desktop owns tabs, browser storage and cancellation.
Screenshots become local files with text metadata, not image blocks in model
history. Existing conversations containing images require a fresh conversation.

Useful source locations:
- CLI: webcli/host-{client,call,page,runtime}.js and webcli/index.js.
- Desktop: src/main/services/webcli-host and ai-browser/tools/webcli.ts.
- Distribution experiment: runtimes/webcli and electron-builder.webcli.cjs.
- Detailed contracts: docs/halo_host_integration.md in the CLI repository;
  docs/webcli-integration.md and the host service DESIGN.md in the desktop repository.

## Verification after upstream synchronization

The CLI host tests exercise both index.js and the npm-entry.js executable. Related
catalog, runtime, output and provider-bridge regressions total 64 passing tests.
The desktop precommit gate passed. Real Electron tests with the synchronized CLI
source passed both local-site cases (external-site case skipped), covering page
operations, text-only screenshots, login reuse, background requests and isolation.
These checks are not acceptance of a private package or every site Adapter.

## Continue package work in the target environment

Private deployments assemble the public runtime with their existing private
Adapter/provider overlay. Those existing deployments can already work independently;
the remaining task is compatibility of the combined desktop-host execution path.
Do not copy private configuration, package identity, business content or credentials
into these public forks. Consult the private repository's existing packaging tools.

Before publishing a new version:
1. Select the target OS/architecture and initial Adapter commands.
2. Assemble from the public commit containing the host changes. Verify the overlay
   preserves them. Check the real package name, executable and initialization.
3. Inventory required helper operations. Current host support is partial; catalog
   hostSupported is a runtime indication, not site certification. Preserve existing
   background APIs and reviewed provider execution rather than replacing them with
   form automation.
4. Check native dependencies and extra provider resources under the packaged
   Electron executable. Validate resource paths, ABI/architecture and signing.
5. Produce a candidate tarball without publishing. Install that exact artifact,
   run real target-environment tests, then publish the accepted bytes.
6. Pin the published version/integrity in the desktop isolated runtime lockfile,
   build the complete application, then test on a machine without source/global CLI.

### Current distribution limitations (do not skip)

The desktop runtime manifest/lockfile still records the earlier experimental local
1.0.4 tarball. That ignored binary is NOT in Git, is NOT public npm 1.0.4, and is
NOT the synchronized 1.1.7 source. The current source must be packed again and the
runtime dependency and lockfile deliberately updated before use. Do not expect
npm ci in runtimes/webcli to succeed immediately after cloning.

The experimental staging script rejects native .node modules, while the latest CLI
has introduced a native credential dependency. Target-platform staging support,
private package identity/entrypoint selection and additional host helpers remain
work to do before a new distribution. Do not simply disable resource validation.
The latest source's npm pack may prepare generated resources; those are not source
files to commit. Use the appropriate deployment profile, not an old public tarball,
for private Adapter distribution.

No private package is published by this branch. No registry credentials, user
profiles, private full handoff document or generated application binaries are
included. Earlier complete application checks were macOS arm64 only; Windows,
upgrades and private business workflows require target-environment verification.

## Acceptance record

Record public/runtime commit, private overlay commit, desktop commit, package
version/integrity, target platform, command-level results and application checksum.
Cover login persistence after restart, screenshot followed by another model turn,
normal standalone CLI coexistence, failed requests, cancellation and authorized
writes without retries. A successful catalog listing alone is not sufficient.
