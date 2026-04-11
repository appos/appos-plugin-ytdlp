// STUB — replaced by fn-2.8
/**
 * Download execution service.
 *
 * Wraps yt-dlp shell execution with streaming progress via pipeShellToWebPanel.
 * Manages the sequential download queue (one at a time for v1).
 */

import type { PluginContext } from '@appos.space/plugin-types';

/** Start processing the download queue. */
export async function startQueue(_ctx: PluginContext): Promise<void> {
    // stub
}

/** Cancel a download by ID. */
export async function cancelDownload(_ctx: PluginContext, _id: string): Promise<void> {
    // stub
}
