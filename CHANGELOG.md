# Changelog

All notable changes to the yt-dlp Media Downloader plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-04-11

### Changed
- Rewrote the entire plugin against `@appos.space/plugin-types`, `@appos.space/view-builders`, and `@appos.space/plugin-utils` SDK packages
- Migrated to fn-50 host Dependency Management via `ctx.lifecycle.getDependencyStatus()`, `recheckDependencies()`, and `onDependencyStatusChanged()` -- the host now probes for yt-dlp/ffmpeg and renders a native Dependency Issues panel in the sidebar
- Unified the queue dashboard into the download panel (2-panel limit compliance: download + library only)
- Canonical settings keys: `outputDir`, `proxyUrl`, `filenameTemplate`, `defaultFormat`, `defaultQuality`, `metadataDepth`
- Settings persistence uses `{ persist: true }` with generation-guarded debounced writers
- State manager uses sharded Cache API keys (`ytdlp:queue`, `ytdlp:library`, `ytdlp:history`) with per-shard debounced writers

### Added
- Resume-loop pattern (`shell-with-retry`) to survive the 120-second host shell timeout via `--continue` + `--download-archive` with progress-aware retry (up to 20 attempts, 3 stall max)
- Security module with URL validator (scheme, length, control characters), yt-dlp argument deny-list (blocks `--exec`, `--batch-file`, `--postprocessor-args`, etc.), and filename template sanitizer
- `extracting` queue entry state for post-download ffmpeg merge/transcode/embed phases
- Path helpers module (`core/paths.ts`) with home-directory probing (duck-typed SDK probe + `process.env.HOME` fallback), conditional `~` expansion (only when home dir is resolvable -- typically unavailable in the plugin sandbox, so users must provide absolute paths), output directory validation, and `ensureOutputDir`
- Playlist service with `--flat-playlist` probing, URL normalization (handles bare extractor IDs), `PlaylistSelection` API, and canonical `groupTag`/`groupLabel` generation
- Degraded-state banner in both WebView panels (accessible: `role="status"`, `aria-live="polite"`) that auto-hides when all required dependencies are satisfied
- CLI preview in the download form showing the exact yt-dlp command before enqueue
- Paste-and-download command that reads clipboard, validates URL, and enqueues with defaults (keyboard shortcut deferred to v1.1)
- `pipeShellToWebPanel` integration for direct CLI-to-WebView streaming with plugin-side `onData` progress parsing
- Throttled queue-update broadcasts at 10 Hz and lightweight progress-only state mutations to avoid O(state size) panel traffic on high-frequency ticks
- Keyed list rendering with DOM diffing (`webview/shared/ui-helpers.js`) for smooth queue and library updates
- Library grid/list view toggle with search (debounced 250ms), sort, favorites-only filter, and scroll-driven virtualization for list mode (>200 items)
- Workspace template with outputDir-anchored file browser tab, re-registered on settings change
- First-run workspace auto-apply via `ytdlp:initialized` cache flag
- Smoke test script (`scripts/smoke.mjs`) that loads `dist/main.js` in a VM, calls `activate(mockCtx)`, and exercises error-parser and security module fixtures
- Unit tests for error parser, security module, state manager, paths, shell-with-retry, metadata service, and playlist service
- Versioned message protocol (`v: 1`) with discriminated union types as the single source of truth for all WebView messages

### Removed
- Manual `dependency-checker.ts` and setup wizard (replaced by host fn-50 sidebar)
- Local copy of `plugin-api.d.ts` (replaced by `@appos.space/plugin-types`)
- `"which"` from `shellCommands` in plugin manifest (host probes dependencies directly)
- Separate queue dashboard panel (merged into download panel's queue view tab)

### Fixed
- State persistence: added missing `{ persist: true }` to all cache writes; fixed double JSON parse bug in state hydration
- ffmpeg-aware format fallback: auto-downgrades to pre-muxed format when ffmpeg is unavailable instead of failing silently
- Cancel race condition: abort flag is re-checked after executor resolves so user intent wins over late success
- State hydration validates persisted QueueRequestSnapshot fields (format, quality, outputDir, filenameTemplate, archivePath, tempDir) and drops entries with invalid/missing data rather than crashing at runtime
- Path fields validated as absolute POSIX paths during hydration -- tilde or relative paths from old schema cannot reach shell execution
- Debounced writers use generation tokens so stale callbacks from previous init cycles no-op instead of writing to the wrong context
- Listener dispatch snapshots the subscriber array before iteration so self-unsubscribing callbacks cannot skip other listeners
- Smart folder mutable state scoped per-registration to prevent cross-contamination on reactivation
- Recent filter uses stored timestamps compared at `Date.now()` evaluation time rather than precomputed boolean sets that go stale
