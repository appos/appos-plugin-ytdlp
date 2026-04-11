# Claude Code Prompt: yt-dlp Plugin Rewrite

> Run in: `~/Documents/GitHub/AppOS/appos-plugin-ytdlp`

---

## Mission

Rewrite the yt-dlp plugin to be the **flagship showcase** of the AppOS plugin platform. The SDK packages (`@appos.space/plugin-types`, `@appos.space/view-builders`, `@appos.space/plugin-utils`) are built and ready at `../plugin-sdk/`. The fn-50 Dependency Management system is **fully implemented** in Bifocal — the host resolves system dependencies, manages degraded state, and exposes `lifecycle.getDependencyStatus()` / `recheckDependencies()` / `onDependencyStatusChanged()` to plugins. Complete all 18 flow-next tasks to ship a production-quality v1.0.

## Context You Need

### Three repos in play

1. **This repo** (`appos-plugin-ytdlp`) — the plugin being rewritten
2. **Plugin SDK** (`../plugin-sdk/`) — `@appos.space/plugin-types` (types only), `@appos.space/view-builders` (JS+types), `@appos.space/plugin-utils` (JS+types). All built in `dist/`. Linked via `file:` in package.json.
3. **Bifocal host** (`~/Documents/GitHub/_90-percent-done/2Panes/Bifocal/`) — the macOS app that runs plugins. fn-50 Dependency Management is **shipped**. Key host files for reference:
   - `Sources/TwoPanez/Services/Plugins/DependencyStatus.swift` — DependencyType, InstallationState, DependencyStatus models + JS bridge serialization
   - `Sources/TwoPanez/Services/Plugins/SystemDependencyChecker.swift` — actor that probes system binaries via ProcessRunner with caching and TTL
   - `Sources/TwoPanez/Services/Plugins/PluginLifecycleManager.swift` — dependency resolution, degraded state, activation gating, cascade deactivation, eager recompute
   - `Sources/TwoPanez/Services/Plugins/PluginManifest.swift` — SystemDependency, PluginDependency structs
   - `Sources/TwoPanez/Services/Plugins/PluginManifestParser.swift` — parses `dependencies.system[]` and `dependencies.plugins[]`
   - `Sources/TwoPanez/Services/Plugins/PluginContextBridge.swift` — exposes 3 JS API methods to plugins
   - `Sources/TwoPanez/Features/Sidebar/PluginDependencyPanel.swift` — sidebar UI for degraded plugins
   - `Sources/TwoPanez/Services/Plugins/plugin-api.d.ts` — **canonical type-level contract**
   - `docs/PLUGIN-DEV-GUIDE.md` — **canonical public developer documentation**

### fn-50 Dependency Management — How It Works

This is a **first-class host feature**, not something the plugin has to DIY. Here's the contract:

#### 1. Declare dependencies in plugin.json

```json
{
  "dependencies": {
    "system": [
      {
        "name": "yt-dlp",
        "required": true,
        "check": {
          "command": "yt-dlp",
          "args": ["--version"]
        },
        "installHint": "brew install yt-dlp",
        "installUrl": "https://github.com/yt-dlp/yt-dlp#installation",
        "description": "Media downloader engine"
      },
      {
        "name": "ffmpeg",
        "required": false,
        "check": {
          "command": "ffmpeg",
          "args": ["-version"],
          "versionPattern": "ffmpeg version (\\S+)"
        },
        "minVersion": "6.0",
        "installHint": "brew install ffmpeg",
        "installUrl": "https://ffmpeg.org/download.html",
        "description": "Video/audio transcoding (enables format conversion and merging)"
      }
    ]
  }
}
```

**Security constraint**: every `check.command` MUST also appear in the `shellCommands` allowlist. The host validates this at parse time.

#### 2. What the host does automatically

- At activation: runs `check.command` + `check.args` for each system dep, extracts version via `versionPattern`, compares against `minVersion`
- If a **required** system dep is missing → plugin enters **degraded state** (JS still activates, but `shell.execute` is gated for declared commands with `DEPENDENCY_MISSING` error)
- If a required plugin dep is missing → plugin won't activate until that dep is available
- Sidebar shows a **"Dependency Issues"** panel (`PluginDependencyPanel.swift`) with install hints and clickable URLs
- When a dependency becomes available, the host **eagerly recomputes** and transitions `degraded → active` (no re-activation needed)

#### 3. Use the lifecycle API at runtime

```javascript
// Query current dependency status
const statuses = await ctx.lifecycle.getDependencyStatus();
for (const dep of statuses) {
  if (!dep.satisfied) {
    console.log(`${dep.name}: ${dep.unsatisfiedReason}`);
    if (dep.installHint) console.log(`  Fix: ${dep.installHint}`);
  }
}

// React to dependency changes (e.g., user installs yt-dlp mid-session)
ctx.lifecycle.onDependencyStatusChanged((updatedStatuses) => {
  const allGood = updatedStatuses.every(s => s.satisfied || !s.required);
  if (allGood) {
    // Transition from degraded mode to full functionality
    enableFullFeatures();
  }
});

// Manually trigger a re-check (e.g., after user follows install hint)
ctx.commands.register("recheck-deps", {
  title: "Re-check Dependencies",
  handler: async () => await ctx.lifecycle.recheckDependencies()
});
```

#### 4. What this means for the yt-dlp plugin

- **Remove** the manual `which`-based dependency checking in `dependency-checker.ts` — the host handles all of this now
- **Remove** `"which"` from `shellCommands` — no longer needed
- **Remove** the `buildSetupView` setup wizard panel — the host's `PluginDependencyPanel` provides install guidance
- **Add** `dependencies.system` block to `plugin.json` for yt-dlp (required) and ffmpeg (optional)
- **Use** `ctx.lifecycle.getDependencyStatus()` at startup to determine feature availability (e.g., disable format conversion UI if ffmpeg is missing)
- **Use** `ctx.lifecycle.onDependencyStatusChanged()` to reactively enable/disable features when deps are installed/removed
- **Graceful degradation**: if yt-dlp is missing (required, degraded state), show a clear message in the download form webview explaining the situation. The host sidebar already shows install hints, but the plugin's own UI should also reflect the state.

### Current implementation state

**Complete and solid — keep these, refine don't rewrite:**
- `src/core/state.ts` — pub/sub state with Cache API persistence, all CRUD ops
- `src/core/error-parser.ts` — 8 error pattern matchers (DRM, geo, auth, rate-limit, disk, network)
- `src/services/metadata-service.ts` — full `--dump-json` parse to MediaMetadata
- `src/workspace/template.ts` — dual-pane workspace layout
- `src/menubar/menubar.ts` — menu bar item with badge from state subscription
- `webview/shared/bridge.js` — window.twopanez message bridge
- `webview/download-form/index.html` — URL input, debounced metadata probe, format/quality pickers

**Functional but need upgrades:**
- `src/services/downloader.ts` — uses `shell.execute` + `onData` callback. **Upgrade to `pipeShellToWebPanel`** for the queue dashboard. Fix output path/extension extraction (currently hardcoded).
- `src/services/playlist-service.ts` — playlist title always "Playlist". Parse it from yt-dlp output.
- `src/smart-folders/filters.ts` — Videos/Audio/Recent work. Favorites always returns `false`. Wire to library state.
- `src/core/dependency-checker.ts` — **DELETE this file.** The host's fn-50 system replaces it entirely. Use `ctx.lifecycle.getDependencyStatus()` instead.

**Skeleton only — need full implementation:**
- `src/panels/download-form.ts` — action router wired but all handlers are empty async stubs
- `src/panels/queue-dashboard.ts` — panel registered, handler body is a comment block
- `src/panels/library-browser.ts` — panel registered, handler body is a comment block
- `webview/queue-dashboard/index.html` — shell HTML, JS has `/* TODO */` bodies
- `webview/library-browser/index.html` — shell HTML, JS has `/* TODO */` bodies

**main.ts gaps:** keyboard shortcuts, context menus, event subscriptions (URL drops, file drops), resume-on-launch for interrupted downloads, deactivate cleanup, dependency status subscription.

### SDK packages to use everywhere

**`@appos.space/plugin-types`** — import types only (no JS). Key types:
- `PluginContext` — the `ctx` object with all 22 namespace properties
- `PluginManifest` — manifest shape including dependencies
- `ViewDescriptor` — discriminated union of 17 widget types
- `PermissionScope`, `PluginColor`, `PluginFont`, `SFSymbolName`
- All namespace interfaces: `ShellAPI`, `UIAPI`, `CacheAPI`, `ShellDataChunk`, `ShellExecuteOptions`, `WebPanelOptions`, `WebPanelMessage`, etc.
- `LifecycleAPI` — includes `getDependencyStatus()`, `recheckDependencies()`, `onDependencyStatusChanged()`

**`@appos.space/view-builders`** — typed builder functions for ViewDescriptors:
- Containers: `vstack()`, `hstack()`, `scroll()`, `list()`, `grid()`, `section()`
- Content: `text()`, `label()`, `image()`, `badge()`, `button()`, `listItem()`
- Primitives: `divider()`, `spacer()`, `textField()`, `progress()`, `remoteImage()`
- Menus: `menuAction()`, `menuDivider()`, `encodeMenuActions()`

**`@appos.space/plugin-utils`** — shared utilities:
- `createActionRouter()` — first-separator-only splitting, fallback handler. Already wired in panels.
- `generateId()` — crypto.getRandomValues with fallback
- `simpleHash()` — DJB2 hash
- `formatSize()`, `formatDate()` — human-readable formatting
- `urlToPath()`, `pathToUrl()`, `fileExtension()`, `isTextFile()`
- `debounce()`, `throttle()`

### Plugin runtime model (critical constraints)

- **JavaScriptCore** — no DOM, no Node.js, no browser APIs in main.js. Only `webview/*.html` files have a DOM.
- **Per-plugin serial queue** — your JS runs on one thread per plugin. No Web Workers.
- **`window.twopanez`** bridge — webview panels communicate with plugin JS via `postMessage`/`onMessage` through the host bridge. See `webview/shared/bridge.js`.
- **Limits** (from `constraints.json`): storage 1MB default/10MB max, cache 50MB/200MB, shell 5 concurrent/120s timeout/10MB output, network 10 concurrent, webPanels 2 per plugin/6 global, batch 1000, watch 100-5000ms debounce.
- **IIFE bundle** — esbuild builds to a single IIFE (`dist/main.js`). Webview HTML files are separate (not bundled).

### Permissions already declared (17)

`ui.sidebar`, `ui.contextMenu`, `ui.notifications`, `ui.shortcuts`, `ui.statusBar`, `shell.execute`, `filesystem.read`, `filesystem.write`, `clipboard.read`, `clipboard.write`, `cache`, `feedback`, `feedback.confirm`, `workspaces`, `menubar`, `smartFolders`, `network`, `webview`

### Flow-Next task tracking

Use `.flow/bin/flowctl` for ALL task tracking. The epic is `fn-1-yt-dlp-gui-plugin-v1` with 18 tasks, all currently `todo`.

**Critical path**: fn-1.18 (manifest/types) → fn-1.1 (state) → fn-1.4 (downloader) → fn-1.6 (queue dashboard panel) → fn-1.7 (queue dashboard webview) → fn-1.16 (integration) → fn-1.17 (polish)

**Unblocked right now**: fn-1.18, fn-1.9

Before each task:
1. `.flow/bin/flowctl show fn-1.N` — read the task spec
2. `.flow/bin/flowctl start fn-1.N` — claim it
3. Read the SPEC.md and the task's listed source files
4. Implement, test with `npm run build && npm run typecheck`
5. `.flow/bin/flowctl done fn-1.N --summary-file summary.md --evidence-json evidence.json`

## Key architectural decisions

1. **Download queue** — State machine: `queued → downloading → extracting → complete | failed | cancelled`. Queue dashboard shows real-time progress via `pipeShellToWebPanel`. Support pause/resume via yt-dlp's `--download-archive`.

2. **Library browser** — Reads completed downloads from state. Shows metadata (thumbnail via `remoteImage`, title, duration, format). Context menu: re-download, copy URL, reveal in Finder, delete from library.

3. **Dependency management** — The host owns this now. The plugin's job is:
   - Declare deps in `plugin.json` (yt-dlp required, ffmpeg optional)
   - Query status at startup via `ctx.lifecycle.getDependencyStatus()` to adapt UI
   - Subscribe to changes via `ctx.lifecycle.onDependencyStatusChanged()` to reactively enable/disable features
   - Register a "Re-check Dependencies" command via `ctx.lifecycle.recheckDependencies()`
   - Show degraded-mode messaging in the download form webview when yt-dlp is missing
   - Disable format conversion options when ffmpeg is missing (but don't block downloads)

4. **Webview ↔ plugin communication** — All three panels follow the same pattern:
   - Plugin registers panel with `ctx.ui.registerWebPanel()`
   - Plugin sends state updates via `ctx.ui.postToWebPanel(panelId, {type, payload})`
   - Webview sends actions via `window.twopanez.postMessage({type, payload})`
   - Plugin receives via `ctx.ui.onWebPanelMessage(panelId, handler)`
   - For downloads: use `ctx.shell.pipeShellToWebPanel(panelId, command, args)` to stream yt-dlp output directly to the queue dashboard

5. **Error recovery** — Every shell.execute call wraps in try/catch. Parse stderr with error-parser.ts. Surface user-friendly messages via `ctx.feedback.toast()`. Offer retry for transient errors (network, rate-limit). Handle the `DEPENDENCY_MISSING` error from degraded state — don't treat it as a crash, surface install guidance.

## What success looks like

- `npm run build` produces a clean `dist/main.js`
- `npm run typecheck` passes with zero errors
- All 18 flow-next tasks marked done
- Every TypeScript file imports types from `@appos.space/plugin-types`
- Every UI builder uses `@appos.space/view-builders` (no raw object literals for ViewDescriptors)
- Every utility uses `@appos.space/plugin-utils` (no re-invented wheels)
- All three webview panels are fully functional with bidirectional messaging
- `dependency-checker.ts` is deleted — replaced by `ctx.lifecycle.getDependencyStatus()`
- `"which"` removed from `shellCommands`
- No setup wizard panel — host sidebar handles install guidance
- `plugin.json` includes `dependencies.system` block with yt-dlp (required) + ffmpeg (optional)
- Plugin gracefully degrades: download form shows "yt-dlp not installed" when in degraded state, format conversion UI hidden when ffmpeg missing
- `onDependencyStatusChanged` reactively enables features when deps are installed
- Menu bar badge shows active download count
- Smart folders filter correctly including Favorites (wired to library state)
- Keyboard shortcuts and context menus registered
- Downloads resume on relaunch from persisted state
- deactivate() cleans up all subscriptions and timers
