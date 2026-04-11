// STUB — replaced by fn-2.3 (activate/deactivate wiring)
/**
 * yt-dlp Media Downloader — AppOS Plugin Entry Point
 *
 * Flagship "CLI-to-GUI" showcase plugin that turns yt-dlp into a polished,
 * non-programmer-friendly media downloader. First title in the AppOS Plugin Store.
 *
 * @see plugin.json for permissions and settings
 */

import type { PluginContext } from '@appos.space/plugin-types';

/**
 * Plugin activation — called by AppOS when the plugin loads.
 */
(globalThis as any).activate = async function (ctx: PluginContext): Promise<void> {
    console.log('bootstrapping');
};

/**
 * Plugin deactivation — called by AppOS when the plugin unloads.
 */
(globalThis as any).deactivate = async function (): Promise<void> {
    // cleanup
};
