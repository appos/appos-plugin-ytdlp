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

import { initState } from './core/state';
import { initPaths, validateOutputDir } from './core/paths';
import {
    initDownloader,
    setDownloadPanelOpen,
    resumeInterruptedQueue,
} from './services/downloader';
import { registerWorkspaceTemplate } from './workspace/template';
import { registerMenuBar } from './menubar/menubar';
import { registerSmartFolders } from './smart-folders/filters';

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

    // 5. Mark download panel as open (v1 has no panel-close signal)
    setDownloadPanelOpen(true);

    // 6. Register workspace template
    await registerWorkspaceTemplate(ctx);

    // 7. Register menubar item
    await registerMenuBar(ctx);

    // 8. Register smart folder filters
    await registerSmartFolders(ctx);

    // 9. Resume any downloads interrupted by a previous session
    await resumeInterruptedQueue();

    // TODO: Register keyboard shortcuts (fn-2.16)
    // TODO: Register context menu items (fn-2.16)
    // TODO: Subscribe to dependency status changes (fn-2.16)
};

/**
 * Plugin deactivation — called by AppOS when the plugin unloads.
 * Clean up subscriptions, timers, and any running processes.
 */
(globalThis as any).deactivate = async function (): Promise<void> {
    // TODO: Cancel active downloads gracefully (fn-2.8)
    // TODO: Unsubscribe from all event listeners (fn-2.3)
};
