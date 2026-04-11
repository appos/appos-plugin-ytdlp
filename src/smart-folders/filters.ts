/**
 * Smart folder filter registration for the yt-dlp plugin.
 *
 * Registers four filter types with the host's SmartFoldersAPI:
 *
 * - **Videos** — matches files with video extensions (mp4, webm, mkv, etc.)
 * - **Audio** — matches files with audio extensions (mp3, m4a, ogg, etc.)
 * - **Favorites** — matches files the user has favorited in the library
 * - **Recent** — matches files downloaded within the last 7 days
 *
 * Videos and Audio use the file URL extension for classification. Extension
 * sets cover formats that yt-dlp commonly outputs — exotic or container-only
 * formats are intentionally excluded because they would never appear in the
 * library.
 *
 * Favorites and Recent use **Branch A (closures)**: `evaluate` closures
 * capture module-level `Map`/`Set` lookups that are rebuilt on every state
 * change via `subscribe()`. This works because the host invokes `evaluate`
 * in the plugin's own JS context (same JSC isolate). No file annotation
 * API is needed.
 *
 * The host automatically prefixes filter IDs with `{pluginId}.filter.` —
 * the `id` field here is the short suffix only.
 *
 * Cleanup: the host does not expose an `unregisterFilterType` API. Filters
 * are auto-cleaned when the plugin unloads. The returned disposer tears
 * down the state subscription so stale rebuilds stop, and sets a disposed
 * flag so any in-flight `evaluate` calls that arrive after teardown return
 * `false` safely.
 *
 * @module smart-folders/filters
 */

import type { PluginContext } from '@appos.space/plugin-types';
import { fileExtension } from '@appos.space/plugin-utils';
import { getLibrary, subscribe } from '../core/state';

// ── Extension sets ────────────────────────────────────────────────────
// Covers formats yt-dlp commonly outputs. Kept minimal — exotic
// container-only formats (ts, m2ts, 3gp) are excluded because yt-dlp
// post-processes them into the formats below by default.

/** Video file extensions produced by yt-dlp. */
const VIDEO_EXTS = new Set([
    'mp4', 'webm', 'mkv', 'mov', 'avi', 'flv', 'm4v', 'ogv',
]);

/** Audio file extensions produced by yt-dlp. */
const AUDIO_EXTS = new Set([
    'mp3', 'm4a', 'ogg', 'opus', 'flac', 'wav', 'aac', 'wma',
]);

// ── Recent window ─────────────────────────────────────────────────────

/** Duration in milliseconds defining "recent" downloads (7 days). */
const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// ── Closure-based lookup tables ───────────────────────────────────────
// Rebuilt on every state mutation via `subscribe()`. Using Map/Set gives
// O(1) per-file evaluation — critical because the host may invoke
// `evaluate` on hundreds of files in a single scan.

let favoritesByUrl = new Map<string, boolean>();
let recentUrls = new Set<string>();
let disposed = false;

/**
 * Rebuild the favorites and recent lookup tables from current library state.
 */
function rebuildLookups(): void {
    if (disposed) return;

    const lib = getLibrary();
    const cutoff = Date.now() - RECENT_WINDOW_MS;

    const nextFavorites = new Map<string, boolean>();
    const nextRecent = new Set<string>();

    for (const entry of lib) {
        nextFavorites.set(entry.fileUrl, entry.favorite);
        if (new Date(entry.downloadedAt).getTime() > cutoff) {
            nextRecent.add(entry.fileUrl);
        }
    }

    favoritesByUrl = nextFavorites;
    recentUrls = nextRecent;
}

// ── Public API ────────────────────────────────────────────────────────

/**
 * Register all smart folder filter types with the host.
 *
 * @param ctx - The plugin context provided by the host.
 * @returns A disposer function that tears down the state subscription.
 */
export async function registerSmartFolders(ctx: PluginContext): Promise<() => void> {
    disposed = false;

    // Build initial lookup tables before registration so the first
    // evaluate calls have data.
    rebuildLookups();

    // Subscribe to state changes so lookup tables stay current.
    const unsubState = subscribe(rebuildLookups);

    // Register all four filter types in parallel.
    await Promise.all([
        ctx.smartFolders.registerFilterType({
            id: 'videos',
            displayName: 'yt-dlp Videos',
            evaluate: ({ url }) => {
                if (disposed) return false;
                const ext = fileExtension(url);
                return ext !== null && VIDEO_EXTS.has(ext);
            },
        }),
        ctx.smartFolders.registerFilterType({
            id: 'audio',
            displayName: 'yt-dlp Audio',
            evaluate: ({ url }) => {
                if (disposed) return false;
                const ext = fileExtension(url);
                return ext !== null && AUDIO_EXTS.has(ext);
            },
        }),
        ctx.smartFolders.registerFilterType({
            id: 'favorites',
            displayName: 'yt-dlp Favorites',
            evaluate: ({ url }) => {
                if (disposed) return false;
                return favoritesByUrl.get(url) === true;
            },
        }),
        ctx.smartFolders.registerFilterType({
            id: 'recent',
            displayName: 'yt-dlp Recent (7 days)',
            evaluate: ({ url }) => {
                if (disposed) return false;
                return recentUrls.has(url);
            },
        }),
    ]);

    return () => {
        disposed = true;
        unsubState();
        // Clear lookup tables to release references.
        favoritesByUrl = new Map();
        recentUrls = new Set();
    };
}
