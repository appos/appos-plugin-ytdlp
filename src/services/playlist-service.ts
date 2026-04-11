// STUB — replaced by fn-2.9
/**
 * Playlist probe and selection service.
 *
 * Uses yt-dlp --flat-playlist --dump-json for lightweight playlist
 * enumeration without downloading full metadata for each entry.
 */

import type { PluginContext } from '@appos.space/plugin-types';

/** Probe a URL for playlist entries. */
export async function probePlaylist(_ctx: PluginContext, _url: string): Promise<unknown[]> {
    // stub
    return [];
}
