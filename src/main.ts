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

    // 2. Check output directory configuration
    let outputDir = (ctx.settings.get('outputDir') as string | null)?.trim() || '';

    // Migrate from legacy key if current is empty
    if (!outputDir) {
        const legacyDir = (ctx.settings.get('outputDirectory') as string | null)?.trim() || '';
        if (legacyDir) {
            outputDir = legacyDir;
        }
    }

    // Validate: must be an absolute path (no ~ prefix, no relative paths)
    const isValidAbsolutePath = outputDir.startsWith('/');
    if (isValidAbsolutePath) {
        ctx.settings.set('outputDir', outputDir);
    } else {
        // Clear any invalid value so the user is prompted
        if (outputDir) {
            ctx.settings.set('outputDir', '');
        }
        await ctx.feedback.toast(
            'Please set your download directory (absolute path) in plugin settings before downloading.',
            { kind: 'warning' },
        );
        ctx.settings.openUI();
    }

    // 3. Register workspace template
    await registerWorkspaceTemplate(ctx);

    // 4. Register menubar item
    await registerMenuBar(ctx);

    // 5. Register smart folder filters
    await registerSmartFolders(ctx);

    // TODO: Register keyboard shortcuts (fn-2.16)
    // TODO: Register context menu items (fn-2.16)
    // TODO: Subscribe to dependency status changes (fn-2.3)
    // TODO: Resume interrupted downloads from persisted queue (fn-2.8)
};

/**
 * Plugin deactivation — called by AppOS when the plugin unloads.
 * Clean up subscriptions, timers, and any running processes.
 */
(globalThis as any).deactivate = async function (): Promise<void> {
    // TODO: Cancel active downloads gracefully (fn-2.8)
    // TODO: Unsubscribe from all event listeners (fn-2.3)
};
