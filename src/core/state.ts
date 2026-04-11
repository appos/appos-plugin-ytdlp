// STUB — replaced by fn-2.4
/**
 * Central state management for the yt-dlp plugin.
 * Uses Cache API for persistence with pub/sub for reactive updates.
 */

import type { PluginContext } from '@appos.space/plugin-types';

/** Initialize state from cache. */
export async function initState(_ctx: PluginContext): Promise<void> {
    // stub
}

/** Get the current download queue. */
export function getQueue(): unknown[] {
    return [];
}

/** Get the library entries. */
export function getLibrary(): unknown[] {
    return [];
}

/** Get a snapshot of user settings. */
export function getSettingsSnapshot(): Record<string, unknown> {
    return {};
}
