# CLAUDE.md -- appos-plugin-ytdlp

## Project Overview

Flagship yt-dlp GUI plugin for AppOS. First title in the AppOS Plugin Store.
Turns the yt-dlp CLI into a polished, non-programmer-friendly media downloader.

## Key References

- **Spec**: See `yt-dlp-plugin-spec.md` in the AppOS repo (../AppOS-Desktop)
- **Plugin API types**: `@appos.space/plugin-types` (SDK package)
- **Plugin utilities**: `@appos.space/plugin-utils` (formatSize, debounce, generateId, etc.)
- **View builders**: `@appos.space/view-builders` (vstack, section, button, etc.)
- **DX Report**: ../community-plugins/PLUGIN-DX-REPORT.md
- **Community plugins** (patterns): ../community-plugins/plugins/
- **AppOS extension API docs**: ../community-plugins/EXTENSION-API.md

## Architecture

Core + extension plugin model. Single plugin with modular internals:

    src/
    +-- main.ts                  # Entry point -- activation order, lifecycle, disposables
    +-- constants.ts             # Panel IDs, timing, error patterns, format presets
    +-- types/
    |   +-- index.ts             # Barrel re-export
    |   +-- plugin-state.ts      # Queue/library/settings shapes, error categories
    |   +-- webview-messages.ts  # Versioned message contract (single source of truth)
    |   +-- yt-dlp.ts            # Raw JSON types, metadata, playlist, progress
    +-- core/
    |   +-- error-parser.ts      # stderr -> ParsedError (pure, unit-testable)
    |   +-- security.ts          # URL validator, arg deny-list, template sanitizer
    |   +-- state.ts             # Cache API persistence, pub/sub, panel broadcast
    |   +-- paths.ts             # Home-dir expansion, outputDir validation
    +-- services/
    |   +-- shell-with-retry.ts  # 120s timeout mitigation, resume args builder
    |   +-- downloader.ts        # Queue processor, pipeShellToWebPanel, cancel/retry
    |   +-- metadata-service.ts  # URL probing via --dump-json, playlist detection
    |   +-- playlist-service.ts  # --flat-playlist probe, URL normalization, selection
    +-- panels/
    |   +-- download-panel.ts    # Download panel registration and message routing
    |   +-- library-panel.ts     # Library panel registration and message routing
    +-- workspace/
    |   +-- template.ts          # Dual-pane workspace, first-run auto-apply
    +-- menubar/
    |   +-- menubar.ts           # NSStatusItem, reactive badge, click-to-open
    +-- smart-folders/
        +-- filters.ts           # Videos/Audio/Favorites/Recent filter types

    webview/
    +-- shared/                  # Bridge, messages, degraded banner, UI helpers, base CSS
    +-- download/                # Download panel: form, queue, tab switch, styles
    +-- library/                 # Library panel: grid/list, search, sort, virtualization

Note: Dependency detection is handled by the host's fn-50 system (not plugin code).
The plugin queries status via `ctx.lifecycle.getDependencyStatus()`.

### Runtime Constraints

- **Shell timeout**: 120s hard cap (host-enforced, not configurable). Mitigated by `shell-with-retry` resume loop.
- **WebView panels**: 2 per plugin (download + library), 6 global
- **Storage**: 1MB default / 10MB max; cache 50MB / 200MB
- **Shell concurrency**: 5 concurrent processes, 10MB output cap
- **No home-directory API**: `~` cannot be resolved via SDK; `outputDir` default is empty string (user must configure an absolute path)
- **2-panel limit**: Queue dashboard is merged into the download panel as a tabbed view (form/queue), not a separate panel

### Canonical Settings Keys

- `outputDir` (string) -- download directory (user must provide absolute path)
- `proxyUrl` (string) -- proxy URL (optional)
- `filenameTemplate` (string) -- yt-dlp output template
- `defaultFormat` (enum) -- best, mp4, webm, mp3, m4a, bestaudio
- `defaultQuality` (enum) -- best, 2160p, 1440p, 1080p, 720p, 480p, 360p
- `metadataDepth` (enum) -- basic, full

## Conventions

- Use `ctx` (not `pluginContext`) for the plugin context variable
- `globalThis.activate` / `globalThis.deactivate` entry pattern
- Plugin ID: `space.appos.ytdlp`
- Every module has a JSDoc header block (2-5 lines) explaining its purpose
- Every exported function has `@param`, `@returns`, and a one-line WHY comment
- Every non-obvious yt-dlp CLI flag has an inline comment explaining its purpose
- No `any` casts without an adjacent rationale comment
- No function longer than 40 lines without an explanatory comment
- Small functions, no magic, explicit comments on non-obvious choices
- TODO comments mark spec decisions needing implementation detail
- In WebView code under strict CSP: never use `element.style.*`; always define CSS classes
- Dynamic sizing uses CSS custom properties (`style.setProperty('--var', val)`) referenced by external stylesheet rules, not inline `style=` attributes or runtime `<style>` elements
- Boolean properties derivable from another field are computed at runtime from a single source of truth
- File URLs use per-segment `encodeURIComponent`, not `encodeURI`

## Build

    npm install
    npm run build          # esbuild -> dist/main.js (IIFE, ES2020)
    npm run watch          # Watch mode
    npm run typecheck      # tsc --noEmit
    npm run test:units     # Unit tests (error parser, security, state, paths, services)
    npm run test:smoke     # Smoke test (loads bundle, calls activate, exercises fixtures)

## Key APIs Used

- `registerWebPanel()` / `postToWebPanel()` / `onWebPanelMessage()` -- fn-48
- `pipeShellToWebPanel()` -- fn-48 (direct CLI-to-WebView streaming)
- `shell.execute()` with `onData` -- fn-47 (streaming shell output)
- `workspaces.register()` / `workspaces.apply()` -- fn-40 (workspace templates)
- `menubar.register()` / `menubar.setBadge()` / `menubar.remove()` -- fn-41 (menubar)
- `smartFolders.registerFilterType()` -- fn-13 (smart folders)
- `cache.get()` / `cache.set()` -- fn-41 (hybrid memory+SQLite, with `{ persist: true }`)
- `feedback.toast()` / `feedback.alert()` -- fn-41 (user notifications, confirmation dialogs)
- `clipboard.read()` / `clipboard.write()` -- clipboard access
- `fileOps.createDirectory()` / `fileOps.delete()` -- filesystem operations
- `commands.register()` -- plugin commands with keyboard shortcuts
- `events.subscribe()` / `events.unsubscribe()` -- host events (`app.willQuit`, `menubar.clicked`)
- `ctx.lifecycle.getDependencyStatus()` / `recheckDependencies()` / `onDependencyStatusChanged()` -- fn-50 dependency management
- `settings.get()` / `settings.set()` / `settings.onChange()` / `settings.onKeyChange()` -- settings API
- `ui.showPaneTab()` / `ui.openInPane()` -- pane navigation

## Flow-Next

This project uses Flow-Next for task tracking. Active epic: fn-2.

    .flow/bin/flowctl list
    .flow/bin/flowctl epics
    .flow/bin/flowctl tasks --epic fn-2-yt-dlp-flagship-plugin-rewrite-sdk-fn-50
    .flow/bin/flowctl ready --epic fn-2-yt-dlp-flagship-plugin-rewrite-sdk-fn-50

<!-- BEGIN APPOS AGENT COORDINATION -->
For AppOS Agent Mail, read `AGENT_COORDINATION.md` in the canonical plugin
checkout (`/Users/d/Documents/GitHub/AppOS/appos-plugin-ytdlp`). Follow its startup check and the shared policy.
<!-- END APPOS AGENT COORDINATION -->
