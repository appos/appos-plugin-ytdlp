/**
 * Smart folder filter registration.
 * 
 * Registers custom filter types via context.smartFolders.registerFilterType()
 * for the yt-dlp library. Demonstrates the Smart Folders API (fn-13).
 * 
 * v1 filters: Videos, Audio, Favorites, Recent (last 7 days)
 */

import { fileExtension } from '@appos.space/plugin-utils';
import { SMART_FOLDER_FILTERS } from '../constants';

const VIDEO_EXTENSIONS = ['mp4', 'mkv', 'webm', 'avi', 'mov', 'flv'];
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'opus', 'ogg', 'wav', 'flac', 'aac'];
const RECENT_DAYS = 7;

/**
 * Register all smart folder filter types.
 * @param ctx - Plugin context
 */
export function registerSmartFolders(ctx: any): void {
    ctx.smartFolders.registerFilterType({
        id: SMART_FOLDER_FILTERS.VIDEOS,
        name: 'Videos',
        icon: 'film',
        description: 'Downloaded video files',
        filter: (file: any) => {
            const ext = fileExtension(file.name || '');
            return ext !== null && VIDEO_EXTENSIONS.includes(ext);
        },
    });

    ctx.smartFolders.registerFilterType({
        id: SMART_FOLDER_FILTERS.AUDIO,
        name: 'Audio',
        icon: 'music.note',
        description: 'Downloaded audio files',
        filter: (file: any) => {
            const ext = fileExtension(file.name || '');
            return ext !== null && AUDIO_EXTENSIONS.includes(ext);
        },
    });

    // TODO: Favorites and Recent filters need access to the library state
    // to check favorite status and download dates. These may need to be
    // implemented differently — possibly as library-level filters rather
    // than file-system smart folders, depending on the Smart Folders API
    // capabilities for custom data sources.
    
    ctx.smartFolders.registerFilterType({
        id: SMART_FOLDER_FILTERS.FAVORITES,
        name: 'Favorites',
        icon: 'star.fill',
        description: 'Favorited downloads',
        filter: (_file: any) => {
            // TODO: Cross-reference with library state
            return false;
        },
    });

    ctx.smartFolders.registerFilterType({
        id: SMART_FOLDER_FILTERS.RECENT,
        name: 'Recent',
        icon: 'clock',
        description: `Downloaded in the last ${RECENT_DAYS} days`,
        filter: (file: any) => {
            if (!file.modificationDate) return false;
            const cutoff = Date.now() - (RECENT_DAYS * 24 * 60 * 60 * 1000);
            return new Date(file.modificationDate).getTime() > cutoff;
        },
    });
}
