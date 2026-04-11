// STUB — activate/deactivate wiring restored; module bodies replaced by fn-2.3+
/**
 * yt-dlp Media Downloader — AppOS Plugin Entry Point
 *
 * Flagship "CLI-to-GUI" showcase plugin that turns yt-dlp into a polished,
 * non-programmer-friendly media downloader. First title in the AppOS Plugin Store.
 *
 * Architecture: Core + extension model with modular internals.
 * - core/     → State management, error parsing
 * - panels/   → WebView panel registration (download + library)
 * - services/ → Shell execution, metadata probing, playlist handling
 * - workspace/→ Workspace template (full window layout)
 * - menubar/  → MenuBar integration (badge count, background downloads)
 * - smart-folders/ → Smart folder filter registration
 *
 * @see plugin.json for permissions and settings
 */

import type { PluginContext } from '@appos.space/plugin-types';

import {
    initState,
    setDependencyStatuses,
    isYtDlpAvailable,
    flushPersistedState,
} from './core/state';
import { initPaths, validateOutputDir } from './core/paths';
import {
    initDownloader,
    setDownloadPanelOpen,
    resumeInterruptedQueue,
} from './services/downloader';
import { registerWorkspace, applyIfFirstRun } from './workspace/template';
import { registerMenubar } from './menubar/menubar';
import { registerSmartFolders } from './smart-folders/filters';
import { registerDownloadPanel } from './panels/download-panel';
import { registerLibraryPanel } from './panels/library-panel';

// ── Module-level cleanup handles ─────────────────────────────────────

/** Disposer for the dependency status subscription. */
let unsubDependencyStatus: (() => void) | null = null;

/** Panel disposers aggregated during activation, drained on deactivate. */
const disposables: Array<() => void> = [];

/**
 * Plugin activation — called by AppOS when the plugin loads.
 *
 * Initializes all modules in dependency order:
 * 1. State (restore persisted data from cache)
 * 2. Panels (register webview panels) — added by fn-2.10/fn-2.12
 * 3. Workspace template (register full layout)
 * 4. MenuBar (register status item)
 * 5. Smart folders (register filter types)
 */
(globalThis as any).activate = async function (ctx: PluginContext): Promise<void> {
    // 1. Initialize state from cache
    await initState(ctx);

    // 2. Initialize path helpers (must precede any validateOutputDir / ensureOutputDir)
    await initPaths(ctx);

    // 3. Initialize downloader service
    initDownloader(ctx);

    // 4. Check output directory configuration
    let outputDir = (ctx.settings.get('outputDir') as string | null)?.trim() || '';

    // Migrate from legacy key if current is empty
    if (!outputDir) {
        const legacyDir = (ctx.settings.get('outputDirectory') as string | null)?.trim() || '';
        if (legacyDir) {
            outputDir = legacyDir;
        }
    }

    // Validate using the shared path validation — supports ~/... and absolute paths
    const dirResult = validateOutputDir(outputDir);
    if (dirResult.ok) {
        // Persist the resolved absolute path so downstream code never sees raw ~
        ctx.settings.set('outputDir', dirResult.resolved);
    } else if (outputDir) {
        // Had a value but it was invalid — clear and prompt
        ctx.settings.set('outputDir', '');
        await ctx.feedback.toast(
            'Download directory is invalid \u2014 please set an absolute path in plugin settings.',
            { kind: 'warning' },
        );
        ctx.settings.openUI();
    } else {
        // No value at all — prompt
        await ctx.feedback.toast(
            'Please set your download directory in plugin settings before downloading.',
            { kind: 'warning' },
        );
        ctx.settings.openUI();
    }

    // 5. Initialize dependency state BEFORE panels so the first state-update
    // includes populated dependencyStatuses (spec: degraded banner on init).
    try {
        const statuses = await ctx.lifecycle.getDependencyStatus();
        setDependencyStatuses(statuses);
    } catch {
        console.warn('[yt-dlp] getDependencyStatus() failed — dependency state unknown');
    }

    // 6. Register panels and collect disposers
    disposables.push(await registerDownloadPanel(ctx));
    disposables.push(await registerLibraryPanel(ctx));

    // 7. Mark download panel as open (v1 has no panel-close signal)
    setDownloadPanelOpen(true);

    // 8. Register workspace template and auto-apply on first run
    disposables.push(await registerWorkspace(ctx));
    await applyIfFirstRun(ctx);

    // 9. Register menubar item
    disposables.push(await registerMenubar(ctx));

    // 10. Register smart folder filters
    await registerSmartFolders(ctx);

    // 11. Subscribe to dependency changes for live updates.
    // Clean up any stale subscription from a prior activation cycle.
    if (unsubDependencyStatus) {
        try { unsubDependencyStatus(); } catch { /* best effort */ }
        unsubDependencyStatus = null;
    }
    try {
        const disposer = ctx.lifecycle.onDependencyStatusChanged((statuses) => {
            setDependencyStatuses(statuses);
            // If yt-dlp just became available and there are paused/queued entries, resume
            if (isYtDlpAvailable()) {
                void resumeInterruptedQueue();
            }
        });
        // The API may return a disposer string token or function — handle both.
        if (typeof disposer === 'function') {
            unsubDependencyStatus = disposer;
        } else if (typeof disposer === 'string') {
            // Token-based unsubscription — wrap for uniform cleanup
            unsubDependencyStatus = () => {
                try { (ctx.lifecycle as any).offDependencyStatusChanged?.(disposer); } catch { /* best effort */ }
            };
        }
    } catch {
        console.warn('[yt-dlp] onDependencyStatusChanged() not available');
    }

    // 12. Resume interrupted downloads only when yt-dlp is available
    if (isYtDlpAvailable()) {
        await resumeInterruptedQueue();
    }

    // TODO: Register keyboard shortcuts (fn-2.16)
    // TODO: Register context menu items (fn-2.16)
};

/**
 * Plugin deactivation — called by AppOS when the plugin unloads.
 *
 * Flushes debounced state writes to ensure no queue/library/history
 * changes are lost on shutdown.
 */
(globalThis as any).deactivate = async function (): Promise<void> {
    // Drain panel disposers (onWebPanelMessage, state.subscribe, etc.)
    for (const dispose of disposables) {
        try { dispose(); } catch { /* best effort */ }
    }
    disposables.length = 0;

    // Unsubscribe from dependency status changes to prevent stale callbacks
    if (unsubDependencyStatus) {
        try { unsubDependencyStatus(); } catch { /* best effort */ }
        unsubDependencyStatus = null;
    }

    // Flush all pending debounced cache writes (queue, library, history)
    await flushPersistedState();

    // TODO: Cancel active downloads gracefully (fn-2.16)
};
