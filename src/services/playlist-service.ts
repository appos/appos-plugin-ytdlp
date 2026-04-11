/**
 * Playlist probe and selection service.
 * 
 * Uses yt-dlp --flat-playlist --dump-json for lightweight playlist
 * enumeration without downloading full metadata for each entry.
 * Users select/deselect entries in the UI, then each selected item
 * becomes an independent queue entry with a playlist group tag.
 */

import { PlaylistProbe, PlaylistEntry } from '../types';

/**
 * Probe a playlist URL for its entries (lightweight, no full metadata).
 * 
 * @param ctx - Plugin context
 * @param url - Playlist URL
 * @returns Playlist info with selectable entries
 */
export async function probePlaylist(ctx: any, url: string): Promise<PlaylistProbe> {
    const result = await ctx.shell.execute('yt-dlp', [
        '--flat-playlist',
        '--dump-json',
        '--no-warnings',
        url,
    ]);

    if (result.exitCode !== 0) {
        throw new Error(result.stderr || 'Failed to probe playlist');
    }

    // yt-dlp outputs one JSON object per line for playlists
    const lines = result.stdout.trim().split('\n').filter(Boolean);
    const entries: PlaylistEntry[] = lines.map((line, idx) => {
        try {
            const raw = JSON.parse(line);
            return {
                id: raw.id || `entry-${idx}`,
                title: raw.title || `Video ${idx + 1}`,
                url: raw.url || raw.webpage_url || '',
                duration: raw.duration || null,
                selected: true, // All selected by default
            };
        } catch {
            return {
                id: `entry-${idx}`,
                title: `Video ${idx + 1}`,
                url: '',
                duration: null,
                selected: false,
            };
        }
    }).filter(e => e.url);

    // TODO: Extract playlist title from first entry's playlist_title field
    // or from a separate --playlist-items 0 probe
    return {
        id: `playlist-${Date.now()}`,
        title: 'Playlist', // TODO: Extract from yt-dlp output
        url,
        entries,
        entryCount: entries.length,
    };
}
