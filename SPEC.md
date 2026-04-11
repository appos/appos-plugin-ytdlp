# yt-dlp GUI Plugin for AppOS (2Panez)

> Flagship "CLI-to-GUI" showcase plugin that turns yt-dlp into a polished, non-programmer-friendly media downloader — and the first title in the AppOS Plugin Store.

## Problem

Power users love yt-dlp but it's CLI-only. Non-technical users can't access it at all. Existing GUI wrappers are standalone Electron apps that don't integrate with anything. AppOS has a rich plugin API with 22 namespaces, webview panels, shell streaming, workspace templates, and smart folders — but no flagship plugin that demonstrates the full breadth of what's possible. This plugin solves both: a best-in-class download experience AND the definitive developer reference for the plugin ecosystem.

## Key Decisions

### Architecture
- **Core + extension plugin model** with internally modular code organization. Single core plugin with clear module boundaries, designed so extension plugins (e.g., advanced auth, channel manager) can be added via `interPluginEvents`. Serves as a teaching example for developers.
- **Hybrid webview + native pane composition:**
  - Download Form + Queue Dashboard → `pluginWebView` (custom React panel, demonstrates `registerWebPanel()`, `postToWebPanel()`, `onWebPanelMessage()`, `pipeShellToWebPanel()`)
  - Library Browser → Second `pluginWebView` (demonstrates inter-panel communication via message bridge)
  - Web Browser → Native `.webBrowser` pane (shows "use native panes where they exist")
  - Media Player → Native `.fileViewer` pane (built-in video/audio playback)
  - Terminal Output → Native `.terminal` pane (power user escape hatch)
- Workspace template JSON becomes a **teaching artifact** showing how to mix custom webviews with native panes.
- State coordination between webview panels goes through core plugin's JS module via shared state manager.

### Data Persistence
- **Cache API** (hybrid memory + SQLite LRU, 50MB per plugin) for all state: download queue, library metadata, settings, history.
- Data survives app restart and computer restart.
- Data does NOT need to survive plugin uninstall/reinstall (cache-tier persistence is acceptable for v1).

### Download Lifecycle
- **Format detection:** Hybrid auto-probe — auto-probe on URL paste (with debounce) for single URLs; explicit "Analyze" button for playlists/channels (which can be huge).
- **Playlist handling:** Playlist preview panel using lightweight `--flat-playlist --dump-json` probe → user selects/deselects videos, applies bulk settings → each selected item becomes an independent queue entry with a **playlist group tag** for collapse/expand in the queue UI. Playlist manager is the selection surface; queue is the execution surface. Grouping abstraction generalizes to batch imports and channel downloads.
- **Metadata:** Toggle between basic view (title/thumbnail/duration/URL) and full-graph view (channel, upload date, description, chapters, subtitles, duration, etc.). Full metadata always captured and persisted; UI controls display depth.
- **Concurrent downloads:** Sequential (one at a time, others queued) for v1. Simplest, no bandwidth contention.

### yt-dlp Dependency & Shell Integration
- **macOS-only** — AppOS is a Swift application dependent on macOS APIs.
- **Detection:** Plugin checks for yt-dlp and ffmpeg on activation. If present, proceed. If missing, show setup wizard with "Install via Homebrew" button. If brew unavailable, show manual installation instructions.
- **Shell allowlist:** `yt-dlp`, `ffmpeg`, `which` (environment detection). Utility commands that help plugins understand the environment are permitted.

### Platform Feature Requests Surfaced

#### 1. Dependency Management API (NEW — platform-level)
Instead of plugins putting `brew` on their shell allowlist (security escalation), AppOS should expose a gated dependency API:
```javascript
// Manifest declares dependencies
"dependencies": {
  "cli": [
    { "command": "yt-dlp", "installHint": "brew:yt-dlp", "required": true },
    { "command": "ffmpeg", "installHint": "brew:ffmpeg", "required": true }
  ]
}
// Runtime API
context.system.checkDependency("yt-dlp")
  // → { installed: true, version: "2024.12.06", path: "/opt/homebrew/bin/yt-dlp" }
context.system.requestInstall("yt-dlp")
  // → AppOS shows system-level consent dialog: "Allow/Deny"
```
Key properties: manifest declares needs (auditable), runtime checks availability (no shell `which` needed), installation is a platform action with explicit user consent. Enables a single "Manage Dependencies" view in AppOS settings.

#### 2. CLI Tool Update Management (NEW — platform-level)
AppOS should maintain a dependency registry — knows which CLI tools are installed, which plugins depend on them, periodically checks for updates. Plugin only declares minimum compatible version in manifest. AppOS handles update notifications and execution system-wide.

**v1 Fallback:** Until these platform APIs exist, plugin does manual `which` + version check on activation and shows human-readable guidance for installation. Plugin does NOT manage updates itself.

### Error Handling
- Parse yt-dlp stderr for known error patterns and show **human-readable messages** for non-technical users.
- **DRM content:** Detect and explain clearly — "This content uses DRM protection and cannot be downloaded. This is a limitation of the source, not a bug."
- **Geo-restrictions:** Collapsed "Advanced" section in download form with proxy settings and geo-bypass toggle (yt-dlp `--geo-bypass`, `--proxy` flags).
- Retry/backoff: Follow yt-dlp's own CLI behavior for retries (default 10 retries for fragments, configurable).

### Cookie/Auth Handling
- **Deferred for v1.** When auth is required, show clear error: "This content requires authentication. Authentication support coming in a future update."
- Open-source contributors may implement this independently since the architecture supports it.

### Output Directory
- **Fixed default:** `~/Downloads/yt-dlp/`, configurable in plugin settings.
- File browser pane auto-roots to the output directory.
- v2: Graduate to smart organization with channel/date/type hierarchy based on real usage data. Full metadata in library DB means files can be retroactively reorganized.

### First-Run Experience
- Plugin opens its workspace template automatically — full layout (download form + queue + library) ready to go. No onboarding ceremony.
- Help content available in settings sheet/modal or dedicated help pane.

### Smart Folders
- Plugin registers custom filter types via `context.smartFolders.registerFilterType()` (fn-13 Smart Folders API).
- v1 filter types: **Videos** (by file extension .mp4/.mkv/.webm), **Audio** (.mp3/.m4a/.opus), **Favorites** (user-starred), **Recent** (last 7 days).
- Serves as developer showcase for the Smart Folders API.

### Cross-Pane Integration (all v1 must-haves)
1. Drag file from Library → file browser pane (move/copy)
2. Click file in Library → opens in `.fileViewer` pane (plays video/audio)
3. Right-click file in Library → "Reveal in File Browser" / "Open in Finder"
4. Drag URL from `.webBrowser` pane → Download Form (auto-populates URL)
- Nice-to-have (v2): Clipboard detection — detect copied URL, offer to download.
- Plugin API confirms drag-and-drop of files, directories, and tabs between panes is supported.

### MenuBar Integration
- Background downloads continue when main 2Panez window is closed/minimized.
- MenuBar item: icon + badge count (number of active downloads) for v1.
- Click menubar item → opens 2Panez to the yt-dlp workspace.
- v2: Mini progress dropdown view.

## CLIWrapperKit SDK

A reusable SDK layer extracted from this plugin, published as an AppOS SDK extension for other CLI wrapper plugins (ffmpeg, imagemagick, pandoc, etc.).

### Scope
- Shell execution with streaming output (`context.shell.execute()` + `onData` abstraction)
- Progress parsing framework (regex-based, yt-dlp ships a reference parser)
- Queue management (sequential execution, grouping, pause/resume/retry)
- Error pattern matching engine (map stderr patterns → human-readable messages)
- Configurable output directory with file browser auto-rooting
- Workspace template scaffolding helpers

### Design Principles
- **Stateful with opt-out:** Built-in queue + history (batteries-included for simple plugins), but each subsystem can be used independently for advanced cases.
- **AI-first documentation:** Since most plugins will be AI-authored via the Plugin Builder (fn-39), the SDK must have:
  - Well-typed TypeScript interfaces
  - JSDoc on every public method
  - Example plugins demonstrating each pattern
  - Machine-readable specifications written for LLM consumption, not just human consumption
  - Complete inline documentation that enables AI agents to use the SDK without external docs
- Aligns with DX renovations documented in the AppOS DX report.

## Plugin Store Readiness

This is the **first plugin in the Plugin Store** (fn-41). The Plugin Store follows the **distributed marketplace model** inspired by Claude Code marketplace repositories — the official AppOS Plugin Store doubles as a reference implementation for developers who want to run their own plugin stores. This plugin must therefore be exemplary not just as a product, but as a store listing that third-party developers can study.

Spec includes:

- Polished README with feature overview, screenshots, installation instructions
- Plugin icon (media download themed)
- Screenshot gallery (download form, active queue, library browser, playlist manager)
- Semantic versioning (start at 1.0.0)
- Changelog maintained from first release
- Demo video showing end-to-end workflow (paste URL → download → play in library)
- Manifest metadata: description, author, categories, keywords, minimum AppOS version
- Store listing structured as a developer reference: manifest fields, asset conventions, and metadata best practices should be clearly documented so other developers can replicate the pattern for their own plugins and stores

## v1 vs v2 Boundary

### v1 (This Epic)
- Full download form with URL input, format/quality selection, output config, advanced options (proxy, geo-bypass), filename template, CLI command preview
- Hybrid auto-probe (auto for single URLs, explicit for playlists)
- Playlist preview + selection → independent queue entries with group tags
- Sequential download queue with streaming progress via `pipeShellToWebPanel()`
- Library browser with basic + full metadata toggle
- Smart folders: Videos, Audio, Favorites, Recent
- Native media playback via `.fileViewer`
- Embedded web browser via `.webBrowser`
- Terminal output via `.terminal`
- All 4 cross-pane drag-and-drop interactions
- MenuBar: icon + badge count, click opens workspace
- Background downloads when window closed
- Human-readable error messages (parsed from yt-dlp stderr)
- DRM detection with clear explanation
- Fixed output directory (configurable in settings)
- No onboarding — workspace opens ready to go
- Plugin Store ready: README, icon, screenshots, versioning, demo video
- CLIWrapperKit extracted as reusable SDK extension

### v2 (Future)
- Cookie/auth handling (browser cookie import, manual cookie file, or in-app OAuth)
- Concurrent downloads (configurable limit, bandwidth management)
- Smart output organization (channel/date/type hierarchy)
- User-creatable smart folders with custom filter rules
- Clipboard URL detection
- MenuBar mini progress dropdown
- yt-dlp update management (deferred to platform dependency API)
- Channel subscription / monitoring for new uploads
- Download scheduling (time-based)
- Format presets (save preferred quality/format combos)

## Edge Cases
- yt-dlp not installed and brew not available → graceful degradation with manual install instructions
- Playlist with 500+ items → lightweight `--flat-playlist` probe first, paginate UI, don't hold all metadata in memory
- Download interrupted by sleep/shutdown → queue persists in cache, resume on next launch (yt-dlp supports `--continue`)
- yt-dlp version too old for a site → version check on activation, human-readable "update needed" message (manual until platform API exists)
- Multiple URLs pasted simultaneously (batch) → treat as batch import, same grouping abstraction as playlists
- Disk full during download → catch error, surface clearly, pause queue
- yt-dlp process hangs → timeout detection, offer to kill and retry
- Invalid/unsupported URL → validate before probe, show supported sites reference
- Rate limiting by source site → parse yt-dlp's rate limit errors, show backoff message
- Large video files (>10GB) → show estimated size before download, warn on low disk space

## Open Questions
- Exact manifest schema for the proposed `context.system.checkDependency()` / `context.system.requestInstall()` platform API — needs design spec as a separate epic
- How does the CLIWrapperKit interact with fn-39 Plugin Builder's code generation? Does the Plugin Builder have templates for CLI wrapper plugins?
- Should the DX report at ~/Documents/GitHub/AppOS/ be reviewed and cross-referenced before finalizing the CLIWrapperKit API surface?
- Batch import UI: text file with URLs, or paste multiple URLs into a text area, or both?
- Filename template syntax: expose yt-dlp's native template language or create a simplified version for non-technical users?

## Acceptance Criteria
- [ ] Plugin installs cleanly and opens workspace template with all pane types rendered correctly
- [ ] Pasting a single YouTube URL auto-probes and displays format options within 5 seconds
- [ ] Pasting a playlist URL shows playlist preview with select/deselect, queues individual items with group tag
- [ ] Download streams real-time progress to the queue dashboard via `pipeShellToWebPanel()`
- [ ] Completed downloads appear in Library with metadata and are playable via `.fileViewer`
- [ ] Smart folders filter library correctly (Videos, Audio, Favorites, Recent)
- [ ] All 4 cross-pane interactions work: Library→FileBrowser drag, Library click→FileViewer, Library right-click→Reveal, WebBrowser→DownloadForm URL drag
- [ ] MenuBar shows icon + badge during active downloads; clicking opens yt-dlp workspace
- [ ] Downloads continue in background when main window is closed
- [ ] Human-readable error messages for: DRM content, geo-restricted content, invalid URL, network failure, yt-dlp not installed
- [ ] Advanced section (collapsed) contains proxy settings and geo-bypass toggle
- [ ] Plugin detects yt-dlp/ffmpeg on activation and shows setup wizard if missing
- [ ] Output directory defaults to ~/Downloads/yt-dlp/ and is configurable in settings
- [ ] File browser pane auto-roots to output directory
- [ ] CLIWrapperKit is extracted as a separate, importable module with TypeScript types, JSDoc, and example usage
- [ ] Plugin Store assets complete: README, icon, screenshots, semantic version, changelog
- [ ] All code organized as independent modules suitable for core + extension plugin pattern
