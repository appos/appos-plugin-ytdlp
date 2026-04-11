/**
 * Shared type definitions for the yt-dlp plugin.
 * 
 * All interfaces used across modules are defined here to maintain
 * a single source of truth and enable the CLIWrapperKit extraction later.
 */

/** Download status lifecycle */
export type DownloadStatus = 
    | 'pending'      // In queue, not yet started
    | 'probing'      // Running --dump-json to get metadata
    | 'downloading'  // Active download with streaming progress
    | 'processing'   // Post-download (ffmpeg muxing/conversion)
    | 'completed'    // Successfully finished
    | 'failed'       // Error occurred
    | 'cancelled';   // User cancelled

/** Format info returned by yt-dlp --dump-json */
export interface FormatInfo {
    formatId: string;
    ext: string;
    resolution: string | null;
    fps: number | null;
    vcodec: string | null;
    acodec: string | null;
    filesize: number | null;
    filesizeApprox: number | null;
    tbr: number | null;       // Total bitrate
    abr: number | null;       // Audio bitrate
    label: string;            // Human-readable label e.g. "1080p mp4"
}

/** Metadata extracted from yt-dlp --dump-json */
export interface MediaMetadata {
    id: string;
    title: string;
    url: string;
    thumbnail: string | null;
    duration: number | null;       // seconds
    channel: string | null;
    channelUrl: string | null;
    uploadDate: string | null;     // YYYYMMDD
    description: string | null;
    chapters: ChapterInfo[] | null;
    subtitles: Record<string, SubtitleInfo[]> | null;
    viewCount: number | null;
    likeCount: number | null;
    formats: FormatInfo[];
    playlistIndex: number | null;
    playlistTitle: string | null;
}

export interface ChapterInfo {
    title: string;
    startTime: number;
    endTime: number;
}

export interface SubtitleInfo {
    ext: string;
    url: string;
    name: string;
}

/** A single item in the download queue */
export interface QueueEntry {
    id: string;                    // Unique ID (generated)
    url: string;                   // Source URL
    metadata: MediaMetadata | null;
    status: DownloadStatus;
    selectedFormat: string;        // yt-dlp format selector string
    outputPath: string | null;     // Final file path after download
    progress: DownloadProgress;
    groupTag: string | null;       // Playlist/batch group identifier
    error: string | null;          // Human-readable error if failed
    createdAt: string;             // ISO timestamp
    completedAt: string | null;
    retryCount: number;
}

/** Real-time download progress from yt-dlp stderr parsing */
export interface DownloadProgress {
    percent: number;               // 0-100
    speed: string | null;          // e.g. "2.5MiB/s"
    eta: string | null;            // e.g. "00:30"
    downloaded: string | null;     // e.g. "50.2MiB"
    total: string | null;          // e.g. "100.4MiB"
    fragment: number | null;       // Current fragment index
    fragmentTotal: number | null;  // Total fragments
}

/** Library entry — a completed download with file reference */
export interface LibraryEntry {
    id: string;                    // Same as QueueEntry.id
    title: string;
    filePath: string;              // Absolute path to downloaded file
    fileSize: number;              // Bytes
    fileExt: string;               // e.g. "mp4", "mp3"
    thumbnail: string | null;
    duration: number | null;
    channel: string | null;
    uploadDate: string | null;
    downloadedAt: string;          // ISO timestamp
    sourceUrl: string;
    metadata: MediaMetadata;
    favorite: boolean;
    lastPlayedAt: string | null;
}

/** Playlist probe result (lightweight, from --flat-playlist) */
export interface PlaylistProbe {
    id: string;
    title: string;
    url: string;
    entries: PlaylistEntry[];
    entryCount: number;
}

export interface PlaylistEntry {
    id: string;
    title: string;
    url: string;
    duration: number | null;
    selected: boolean;             // User toggle in playlist manager
}

/** Human-readable error with context */
export interface ParsedError {
    code: string;                  // Machine-readable e.g. "DRM_PROTECTED"
    message: string;               // User-facing message
    detail: string | null;         // Technical detail (collapsible)
    recoverable: boolean;          // Can the user retry?
    suggestion: string | null;     // Suggested action
}

/** Plugin state persisted via Cache API */
export interface PluginState {
    queue: QueueEntry[];
    library: LibraryEntry[];
    activeDownloadId: string | null;
}

/** Messages sent between webview panels and core plugin */
export type WebPanelMessage =
    | { type: 'submit-url'; url: string; format: string; options: Record<string, unknown> }
    | { type: 'cancel-download'; id: string }
    | { type: 'retry-download'; id: string }
    | { type: 'remove-from-queue'; id: string }
    | { type: 'toggle-favorite'; id: string }
    | { type: 'play-file'; id: string }
    | { type: 'reveal-in-browser'; id: string }
    | { type: 'probe-url'; url: string }
    | { type: 'playlist-select'; playlistId: string; selectedIds: string[] }
    | { type: 'open-settings' }
    | { type: 'state-update'; state: Partial<PluginState> }
    | { type: 'progress-update'; id: string; progress: DownloadProgress }
    | { type: 'download-complete'; id: string; entry: LibraryEntry }
    | { type: 'error'; id: string; error: ParsedError };
