# yt-dlp Media Downloader

> A polished GUI for yt-dlp -- paste a URL, pick a format, download. First title in the AppOS Plugin Store.

![Download panel with a queued video](assets/screenshot-download.png)

## What it does

- **Paste and Download** -- paste any supported URL, auto-probe for formats, pick quality, download with one click
- **Streaming Progress** -- real-time progress bars via `pipeShellToWebPanel` with speed, ETA, and per-entry status
- **Playlist Support** -- lightweight flat-playlist probing (capped at 500 entries), per-video selection, batch queueing with group tags
- **Library Browser** -- grid/list view of completed downloads with thumbnails, search, sort, and favorites
- **Media Playback** -- click any library entry to play in the native file viewer pane
- **Smart Folders** -- Videos, Audio, Favorites, Recent (7 days) via the Smart Folders API
- **MenuBar Integration** -- background downloads with badge count; click the icon to open the workspace
- **Workspace Template** -- dual-pane layout with downloads on the left, library + file browser + web browser on the right
- **Resume Loop** -- survives the 120-second host shell timeout via `--continue` + `--download-archive` with progress-aware retries
- **Human-Readable Errors** -- yt-dlp stderr parsed into clear, actionable messages for non-technical users
- **Security** -- URL validation, yt-dlp argument deny-list (blocks `--exec`, `--batch-file`, etc.), filename template sanitization

## Requirements

- **AppOS** with the required plugin APIs on the `1.0.0` launch baseline declared in [the runtime manifest](plugin.json). Alpha compatibility still requires qualification of the exact host build and plugin artifact under Desktop fn-256.4/.7. The current AppOS direct-distribution preparation targets Apple Silicon and macOS 14 or later; see the [AppOS User Guide](https://github.com/acebytes/AppOS-Desktop/blob/main/Sources/TwoPanez/Resources/UserGuide.md) for host requirements and release status.
- **yt-dlp** (required), version `2024.08.06` or later -- Homebrew installation hint: `brew install yt-dlp`
- **ffmpeg** (optional), version `6.0` or later -- Homebrew installation hint: `brew install ffmpeg`

The current `space.appos.ytdlp` 1.2.0 plugin uses separately installed tools through `shell.execute`. It bundles neither yt-dlp nor ffmpeg. You own installation and updates: run the Homebrew hints separately in Terminal, or follow the [yt-dlp installation guide](https://github.com/yt-dlp/yt-dlp#installation) and [ffmpeg download guide](https://ffmpeg.org/download.html). AppOS does not install Homebrew, execute these hints, or upgrade its packages. Updating the plugin does not update either external tool.

The host checks `yt-dlp --version` and `ffmpeg -version` on activation. **Dependency Issues** displays unsatisfied status and installation guidance. After installing or updating a tool, use its **Re-check** button or the plugin's **Re-check Dependencies** command. AppOS checks standard tool locations, including `/opt/homebrew/bin` and `/usr/local/bin`; a tool found only through your custom Terminal PATH may not be found by AppOS. A permission-denied status needs permission diagnosis rather than another installation.

Unsatisfied required yt-dlp keeps the Downloads and Library UI visible in the host's degraded state, while yt-dlp execution and downloads are blocked until a successful re-check. Missing optional ffmpeg alone does not cause that required-dependency state, although its unsatisfied status can still appear in a banner. Conversion/merge-dependent form choices are disabled. Supported downloader requests can fall back to native audio or a single pre-muxed video stream; the source must offer a compatible stream, so the requested container or quality is not guaranteed.

Local dependency checks do not need a network connection. Catalog access, tool installation downloads, metadata/playlist probes, and remote media downloads do. Restore connectivity and retry a failed online operation; re-check dependencies if local tools also changed. An offline source failure does not prove that a local binary is missing.

Current consent covers plugin permissions and the `yt-dlp`/`ffmpeg` command allowlist; neither `brew` nor `which` is allowed. New permissions or allowlisted commands on a plugin update can require approval again. External tool bytes come from your separate installation, outside the signed plugin ZIP, and are not pinned by plugin-bundle verification. Homebrew updates do not use the sidecar executable-hash consent flow described below.

## Installation

### From the Plugin Store (recommended)

Search for "yt-dlp" in the AppOS Plugin Store and click Install. Grant the requested permissions when prompted. The plugin's menubar icon appears immediately.

### Manual

    git clone https://github.com/acebytes/appos-plugin-ytdlp.git
    cd appos-plugin-ytdlp
    npm install && npm run build
    cp -r . ~/Library/Application\ Support/com.twopanez/plugins/space.appos.ytdlp/

Restart AppOS to load the plugin.

## How it works (for plugin developers)

This plugin provides source examples of the AppOS Plugin API patterns below. The pending exact-artifact release checks are described in [release-staging](https://github.com/appos/appos-plugin-ytdlp/blob/main/release-staging/README.md#executable-policy-and-pending-launch-proof); source examples do not establish current native or production acceptance.

| Pattern | Files |
|---------|-------|
| WebView panels (register, message handler, bidirectional messaging) | `src/panels/download-panel.ts`, `src/panels/library-panel.ts` |
| `pipeShellToWebPanel` (direct CLI-to-WebView streaming) | `src/services/downloader.ts` |
| `shell.execute` with `onData` (streaming shell output) | `src/services/downloader.ts`, `src/services/metadata-service.ts` |
| Shell-with-retry (120s timeout mitigation via resume loop) | `src/services/shell-with-retry.ts` |
| Workspace templates (dual-pane layout) | `src/workspace/template.ts` |
| MenuBar integration (icon, reactive badge, click-to-open) | `src/menubar/menubar.ts` |
| Smart folder filter types (closure-based evaluate) | `src/smart-folders/filters.ts` |
| Cache API persistence (sharded, debounced, generation-guarded) | `src/core/state.ts` |
| fn-50 dependency management (`ctx.lifecycle.*`) | `src/main.ts` |
| Security module (URL validation, arg deny-list, template sanitization) | `src/core/security.ts` |
| Error parsing (stderr to human-readable messages) | `src/core/error-parser.ts` |
| WebView bridge (host-injected `window.twopanez` wrapper) | `webview/shared/bridge.js` |
| Versioned message protocol (v:1 discriminated unions) | `src/types/webview-messages.ts`, `webview/shared/messages.js` |
| Degraded-state banner (accessible, auto-hides on satisfied) | `webview/shared/degraded-banner.js` |
| Keyed list rendering with DOM diffing | `webview/shared/ui-helpers.js` |

### Current launch contract and future bundled direction

The historical 1.2.0 baseline at `ba0bf623805104f21ee3c6d4e052a05756b74e46`, inspected on 2026-10-08, had five legacy commands, no public actions, and no runtime completion/failure notifications. [Fn-201's accepted source repair](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/specs/fn-201-repair-yt-dlp-launch-action-and.md) at `2b63b2f1f6ebbed13e5fedd0ccb9d06dec1a126f` retains those commands, registers all six required public actions (including `downloadUrl`), and implements sanitized, single terminal completion/failure notifications; cancellation emits none. Its five credential-free local gates and read-only Codex source review passed. These source/fixture checks do not establish native delivery or exact-artifact acceptance. [Fn-165.9](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/tasks/fn-165-ship-the-9-wave-plugin-ecosystem-sdk.9.md) still owns reviewed exact-artifact, native and final release evidence.

[fn-202](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/specs/fn-202-future-bundled-yt-dlp-sidecar-migration.md) captures a **deferred, non-launch** migration to a pinned yt-dlp executable inside the signed plugin artifact. It requires separate owner decisions and a new implementation plan for the invocation adapter, provenance/checksums, SBOM, licenses/NOTICE, architectures, executable modes, size, Developer ID signing/notarization, security updates, state compatibility, parity, fallback and rollback. No bundled tool or sidecar migration has shipped from this documentation work; ffmpeg remains external and optional pending its own distribution decision.

The future direction uses the host's existing plugin-bundle executable containment and identity verification. First-spawn and changed-executable-hash consent apply to that future sidecar, not today's Homebrew shell path. Bundling yt-dlp would remove its local installation prerequisite, but would not make catalog or remote media retrieval work offline. Fn-202's plan review does not authorize implementation, publication or release sign-off.

## Architecture

    src/
    +-- main.ts                  # Entry point -- activation order, lifecycle, disposables
    +-- constants.ts             # Panel IDs, timing, error patterns, format presets
    +-- types/
    |   +-- index.ts             # Barrel re-export
    |   +-- plugin-state.ts      # Queue/library/settings shapes, error categories
    |   +-- webview-messages.ts  # Versioned message contract (single source of truth)
    |   +-- yt-dlp.ts            # Raw JSON types, metadata, playlist, progress
    +-- core/
    |   +-- error-parser.ts      # stderr -> ParsedError (pure, no host deps)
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
    +-- shared/
    |   +-- bridge.js            # Host bridge wrapper (twopanez -> stable API)
    |   +-- messages.js          # Message builder and inbound validator
    |   +-- degraded-banner.js   # Dependency-missing banner (accessible)
    |   +-- ui-helpers.js        # Debounce, throttle, keyed renderList, escapeHtml
    |   +-- styles.css           # Shared base styles
    +-- download/
    |   +-- index.html           # Download panel markup
    |   +-- form.js              # URL input, probe, playlist, advanced options
    |   +-- queue.js             # Queue view with progress, cancel, retry
    |   +-- switch.js            # Form/queue tab switching with auto-switch
    |   +-- styles.css           # Download panel styles
    +-- library/
        +-- index.html           # Library panel markup
        +-- app.js               # Grid/list, search, sort, favorites, virtualization
        +-- styles.css           # Library panel styles

## Development

    npm install
    npm run build          # One-shot build (esbuild -> dist/main.js)
    npm run watch          # Watch mode (rebuild on save)
    npm run typecheck      # TypeScript type checking (tsc --noEmit)
    npm run test:units     # Unit tests (error parser, security, state, paths, services)
    npm run test:smoke     # Smoke test (loads bundle, calls activate, exercises fixtures)

Deploy to AppOS for testing:

    rsync -av --exclude node_modules --exclude .git . \
      ~/Library/Application\ Support/com.twopanez/plugins/space.appos.ytdlp/

## Known limitations

- **Cancellation is best-effort.** Shell processes cannot be killed mid-flight from the plugin layer; cancel takes effect at the next retry-loop attempt boundary.
- **ffmpeg subprocess orphans on cancel during merge.** yt-dlp spawns ffmpeg as a child process; the host's `Process.terminate()` only signals the direct child. Orphaned ffmpeg processes clean up on their own but may briefly consume resources.
- **Playlist cap of 500 entries per probe.** Flat-playlist enumeration must complete within the 120s shell timeout. Larger playlists require pagination (planned for v1.1).
- **No cookies-from-browser in v1.** The `--cookies-from-browser` flag is on the deny-list. Browser cookie support with explicit UX is planned for v1.1.
- **No home-directory API in practice.** The plugin includes `~` expansion code (probes a future SDK API and `process.env.HOME`), but both are typically unavailable in the plugin sandbox. Users must provide an absolute path for `outputDir` in plugin settings.

## License

MIT -- see [LICENSE](LICENSE)
