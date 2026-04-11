/**
 * Metadata extraction service.
 * 
 * Runs yt-dlp --dump-json to probe URLs and extract format/metadata
 * information before downloading. Handles both single URLs and playlists.
 */

import { MediaMetadata, FormatInfo } from '../types';

/**
 * Probe a single URL for metadata and available formats.
 * Uses yt-dlp --dump-json (no download, metadata only).
 * 
 * @param ctx - Plugin context
 * @param url - URL to probe
 * @returns Parsed metadata with available formats
 */
export async function probeUrl(ctx: any, url: string): Promise<MediaMetadata> {
    const result = await ctx.shell.execute('yt-dlp', [
        '--dump-json',
        '--no-playlist',
        '--no-warnings',
        url,
    ]);

    if (result.exitCode !== 0) {
        throw new Error(result.stderr || 'Failed to probe URL');
    }

    return parseMetadataJson(result.stdout);
}

/**
 * Parse yt-dlp JSON output into our MediaMetadata type.
 * Maps yt-dlp's snake_case fields to our camelCase interfaces.
 */
function parseMetadataJson(jsonStr: string): MediaMetadata {
    const raw = JSON.parse(jsonStr);
    return {
        id: raw.id,
        title: raw.title || 'Untitled',
        url: raw.webpage_url || raw.url,
        thumbnail: raw.thumbnail || null,
        duration: raw.duration || null,
        channel: raw.channel || raw.uploader || null,
        channelUrl: raw.channel_url || raw.uploader_url || null,
        uploadDate: raw.upload_date || null,
        description: raw.description || null,
        chapters: raw.chapters?.map((ch: any) => ({
            title: ch.title,
            startTime: ch.start_time,
            endTime: ch.end_time,
        })) || null,
        subtitles: raw.subtitles || null,
        viewCount: raw.view_count || null,
        likeCount: raw.like_count || null,
        formats: (raw.formats || []).map(parseFormat),
        playlistIndex: raw.playlist_index || null,
        playlistTitle: raw.playlist_title || null,
    };
}

/** Parse a single format entry from yt-dlp output */
function parseFormat(raw: any): FormatInfo {
    const resolution = raw.height ? `${raw.height}p` : (raw.resolution || null);
    const ext = raw.ext || '?';
    const hasVideo = raw.vcodec && raw.vcodec !== 'none';
    const hasAudio = raw.acodec && raw.acodec !== 'none';
    
    let label = resolution || 'unknown';
    if (hasVideo && hasAudio) label += ` ${ext}`;
    else if (hasAudio && !hasVideo) label = `audio ${ext}`;
    else if (hasVideo && !hasAudio) label += ` ${ext} (video only)`;

    return {
        formatId: raw.format_id,
        ext,
        resolution,
        fps: raw.fps || null,
        vcodec: raw.vcodec !== 'none' ? raw.vcodec : null,
        acodec: raw.acodec !== 'none' ? raw.acodec : null,
        filesize: raw.filesize || null,
        filesizeApprox: raw.filesize_approx || null,
        tbr: raw.tbr || null,
        abr: raw.abr || null,
        label,
    };
}
