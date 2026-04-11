# yt-dlp Media Downloader

> The flagship AppOS plugin — a polished GUI for yt-dlp that turns command-line media downloading into a visual, accessible experience.

**First title in the AppOS Plugin Store.** This plugin demonstrates the full breadth of the AppOS plugin API: webview panels, streaming shell output, workspace templates, menubar integration, smart folders, and cross-pane interactions. It also serves as the reference implementation for the distributed Plugin Store model.

## Features

- **Paste & Download** — Paste any supported URL, auto-probe for formats, pick quality, download with one click
- **Streaming Progress** — Real-time download progress via `pipeShellToWebPanel()` with speed, ETA, and visual progress bars
- **Playlist Support** — Lightweight playlist probing, select/deselect individual videos, batch queue with group tags
- **Library Browser** — Grid view of downloaded media with thumbnails, metadata, favorites, and smart folder filtering
- **Media Playback** — Click any library entry to play in the native `.fileViewer` pane
- **Web Browser** — Built-in browser tab for finding media to download
- **MenuBar** — Background downloads continue when the window is closed; icon + badge count in the menu bar
- **Smart Folders** — Videos, Audio, Favorites, Recent — registered via the Smart Folders API
- **Human-Readable Errors** — yt-dlp stderr parsed into clear, actionable messages for non-technical users
- **Cross-Pane Integration** — Drag files, click to play, right-click to reveal, drag URLs from browser

## Screenshots

<!-- TODO: Add screenshots after initial UI implementation -->

## Requirements

- **AppOS (2Panez)** v1.5.0 or later
- **yt-dlp** — Install via Homebrew: `brew install yt-dlp`
- **ffmpeg** — Install via Homebrew: `brew install ffmpeg`

The plugin checks for these on startup and shows a setup wizard if they're missing.

## Installation

### From the Plugin Store (recommended)
Search for "yt-dlp" in the AppOS Plugin Store and click Install.

### Manual
```bash
git clone https://github.com/acebytes/appos-plugin-ytdlp.git
cd appos-plugin-ytdlp
npm install && npm run build
cp -r . ~/Library/Application\ Support/com.twopanez/plugins/space.appos.ytdlp/
```

Restart AppOS to load the plugin.

## Architecture

This plugin uses a **modular core + extension** architecture:

```
src/
├── main.ts              # Entry point — wires up all modules
├── types.ts             # Shared TypeScript interfaces
├── constants.ts         # Error patterns, config, panel IDs
├── core/
│   ├── state.ts         # Central state (Cache API backed)
│   ├── dependency-checker.ts  # yt-dlp/ffmpeg detection
│   └── error-parser.ts  # stderr → human-readable messages
├── panels/
│   ├── download-form.ts # WebView: URL input + format selection
│   ├── queue-dashboard.ts # WebView: download progress
│   └── library-browser.ts  # WebView: media library
├── services/
│   ├── downloader.ts    # Shell execution + progress parsing
│   ├── metadata-service.ts  # yt-dlp --dump-json probing
│   └── playlist-service.ts  # Flat playlist enumeration
├── workspace/
│   └── template.ts      # Full window layout template
├── menubar/
│   └── menubar.ts       # MenuBar icon + badge
└── smart-folders/
    └── filters.ts       # Smart folder filter types
```

## For Plugin Developers

This plugin is designed as a **reference implementation** for the AppOS Plugin Store. It demonstrates:

| API | How it's used |
|-----|--------------|
| `registerWebPanel()` | Three custom React panels with bidirectional messaging |
| `pipeShellToWebPanel()` | Direct CLI output streaming to the queue dashboard |
| `shell.execute()` with `onData` | Real-time progress parsing from yt-dlp |
| `workspaces.register()` | Full window layout mixing webviews + native panes |
| `menubar.register()` | Background download status with badge count |
| `smartFolders.registerFilterType()` | Custom library filters |
| `cache.get/set` | Persistent state (queue, library, settings) |
| `feedback.toast()` | User notifications for errors and completions |

The Plugin Store follows the **distributed marketplace model** (inspired by Claude Code marketplace repositories). This repo's structure — manifest, assets, README, metadata conventions — serves as the canonical template for developers publishing to their own stores.

## Development

```bash
npm install
npm run build          # One-shot build
npm run watch          # Watch mode (rebuild on save)
npm run typecheck      # TypeScript type checking
```

Deploy to AppOS for testing:
```bash
rsync -av --exclude node_modules --exclude .git . \
  ~/Library/Application\ Support/com.twopanez/plugins/space.appos.ytdlp/
```

## License

MIT — see [LICENSE](LICENSE)
