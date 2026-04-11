# Changelog

All notable changes to the yt-dlp Media Downloader plugin will be documented in this file.

This project follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - TBD

### Changed
- Migrated to `@appos.space/plugin-types`, `@appos.space/view-builders`, `@appos.space/plugin-utils` SDK packages
- Adopted fn-50 host dependency management (removed manual dependency checker)
- Consolidated to 2 WebView panels (download + library)
- Canonical settings keys: outputDir, proxyUrl, filenameTemplate, defaultFormat, defaultQuality, metadataDepth

## [Unreleased]

### Added
- Initial plugin scaffold with modular architecture
- Plugin manifest with all required permissions
- WebView panel stubs: Download Form, Queue Dashboard, Library Browser
- Core modules: state manager, dependency checker, error parser
- Services: downloader, metadata service, playlist service
- Workspace template with full dual-pane layout
- MenuBar integration with badge count
- Smart folder filters: Videos, Audio, Favorites, Recent
- Shared webview styles and message bridge
- TypeScript types for all data models
- Build configuration (esbuild, TypeScript)
