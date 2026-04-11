/**
 * yt-dlp Media Downloader — AppOS Plugin Entry Point
 * 
 * Flagship "CLI-to-GUI" showcase plugin that turns yt-dlp into a polished,
 * non-programmer-friendly media downloader. First title in the AppOS Plugin Store.
 * 
 * Architecture: Core + extension model with modular internals.
 * - core/     → State management, dependency checking, error parsing
 * - panels/   → WebView panel registration (download form, queue, library)
 * - services/ → Shell execution, metadata probing, playlist handling
 * - workspace/→ Workspace template (full window layout)
 * - menubar/  → MenuBar integration (badge count, background downloads)
 * - smart-folders/ → Smart folder filter registration
 * 
 * @see plugin.json for permissions and settings
 * @see types.ts for all shared interfaces
 */

import type { PluginContext } from '@appos.space/plugin-types';

import { initState } from './core/state';
import { checkDependencies, buildSetupView } from './core/dependency-checker';
import { registerDownloadForm } from './panels/download-form';
import { registerQueueDashboard } from './panels/queue-dashboard';
import { registerLibraryBrowser } from './panels/library-browser';
import { registerWorkspaceTemplate } from './workspace/template';
import { registerMenuBar } from './menubar/menubar';
import { registerSmartFolders } from './smart-folders/filters';

/**
 * Plugin activation — called by AppOS when the plugin loads.
 *
 * Initializes all modules in dependency order:
 * 1. State (restore persisted data from cache)
 * 2. Dependency check (yt-dlp, ffmpeg availability)
 * 3. Panels (register webview panels)
 * 4. Workspace template (register full layout)
 * 5. MenuBar (register status item)
 * 6. Smart folders (register filter types)
 */
(globalThis as any).activate = async function(ctx: PluginContext): Promise<void> {
    // 1. Initialize state from cache
    await initState(ctx);

    // 2. Check dependencies
    const deps = await checkDependencies(ctx);
    if (!deps.allReady) {
        // Build a setup wizard view using SDK view builders
        const setupView = buildSetupView(deps);
        // Register a native panel showing dependency status
        ctx.ui.registerPanel('ytdlp-setup', {
            title: 'Setup Required',
            icon: 'wrench.and.screwdriver',
            view: setupView,
        });
        ctx.feedback.toast({
            message: 'yt-dlp setup required — open the Setup tab for instructions.',
            style: 'warning',
        });
    }

    // 3. Register webview panels
    registerDownloadForm(ctx);
    registerQueueDashboard(ctx);
    registerLibraryBrowser(ctx);

    // 4. Register workspace template
    registerWorkspaceTemplate(ctx);

    // 5. Register menubar item
    registerMenuBar(ctx);

    // 6. Register smart folder filters
    registerSmartFolders(ctx);

    // TODO: Register keyboard shortcuts
    // TODO: Register context menu items for cross-pane interactions
    // TODO: Subscribe to events (URL drops, clipboard changes, etc.)
    // TODO: Resume any interrupted downloads from the persisted queue
};

/**
 * Plugin deactivation — called by AppOS when the plugin unloads.
 * Clean up subscriptions, timers, and any running processes.
 */
(globalThis as any).deactivate = function(): void {
    // TODO: Cancel any active downloads gracefully
    // TODO: Unsubscribe from all event listeners
    // TODO: Remove menubar item
};
