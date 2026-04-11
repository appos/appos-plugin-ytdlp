/**
 * Constants and configuration for the yt-dlp plugin.
 * Error patterns, default values, supported formats.
 */

export const PLUGIN_ID = 'space.appos.ytdlp';
export const PLUGIN_NAME = 'yt-dlp Media Downloader';
export const DEFAULT_OUTPUT_DIR = '~/Downloads/yt-dlp/';
export const CACHE_NAMESPACE = 'ytdlp';
export const MAX_CACHE_SIZE_MB = 50;

/** Panel IDs for webview registration */
export const PANELS = {
    DOWNLOAD_FORM: 'ytdlp-download-form',
    QUEUE_DASHBOARD: 'ytdlp-queue-dashboard',
    LIBRARY_BROWSER: 'ytdlp-library-browser',
} as const;

/** Workspace template ID */
export const WORKSPACE_TEMPLATE_ID = 'ytdlp-workspace';

/** MenuBar item ID */
export const MENUBAR_ITEM_ID = 'ytdlp-menubar';

/**
 * yt-dlp stderr patterns mapped to human-readable errors.
 * Each pattern is tested against stderr output; first match wins.
 */
export const ERROR_PATTERNS: Array<{
    pattern: RegExp;
    code: string;
    message: string;
    recoverable: boolean;
    suggestion: string | null;
}> = [
    {
        pattern: /ERROR:.*DRM/i,
        code: 'DRM_PROTECTED',
        message: 'This content uses DRM protection and cannot be downloaded.',
        recoverable: false,
        suggestion: 'This is a limitation of the source, not a bug.',
    },
    {
        pattern: /ERROR:.*(?:geo[- ]?restrict|not available in your country)/i,
        code: 'GEO_RESTRICTED',
        message: 'This content is not available in your region.',
        recoverable: true,
        suggestion: 'Try enabling geo-bypass in Advanced settings, or configure a proxy.',
    },
    {
        pattern: /ERROR:.*(?:Sign in|login|authenticate)/i,
        code: 'AUTH_REQUIRED',
        message: 'This content requires authentication.',
        recoverable: false,
        suggestion: 'Authentication support coming in a future update.',
    },
    {
        pattern: /ERROR:.*(?:Unsupported URL|not a valid URL)/i,
        code: 'UNSUPPORTED_URL',
        message: 'This URL is not supported by yt-dlp.',
        recoverable: false,
        suggestion: 'Check the supported sites list at https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md',
    },
    {
        pattern: /ERROR:.*(?:HTTP Error 429|Too Many Requests|rate limit)/i,
        code: 'RATE_LIMITED',
        message: 'The source site is rate-limiting requests.',
        recoverable: true,
        suggestion: 'Wait a few minutes and try again. The download will auto-retry.',
    },
    {
        pattern: /ERROR:.*(?:No space left|disk full|ENOSPC)/i,
        code: 'DISK_FULL',
        message: 'Not enough disk space to complete the download.',
        recoverable: true,
        suggestion: 'Free up disk space and retry.',
    },
    {
        pattern: /ERROR:.*(?:network|connection|timed? ?out|ENETUNREACH|ECONNREFUSED)/i,
        code: 'NETWORK_ERROR',
        message: 'Network error — check your internet connection.',
        recoverable: true,
        suggestion: 'Check your connection and retry.',
    },
    {
        pattern: /ERROR:.*(?:Private video|Video unavailable)/i,
        code: 'UNAVAILABLE',
        message: 'This video is private or has been removed.',
        recoverable: false,
        suggestion: null,
    },
];

/** yt-dlp progress line regex — matches lines like: [download]  42.3% of 100.2MiB at 2.5MiB/s ETA 00:30 */
export const PROGRESS_REGEX = /\[download\]\s+([\d.]+)%\s+of\s+~?([\d.]+\w+)\s+at\s+([\d.]+\w+\/s)\s+ETA\s+(\S+)/;

/** Fragment progress regex — matches: [download] Downloading fragment 5 of 20 */
export const FRAGMENT_REGEX = /\[download\]\s+Downloading\s+fragment\s+(\d+)\s+of\s+(\d+)/;

/** Supported quality presets */
export const QUALITY_PRESETS = {
    'best': 'bestvideo+bestaudio/best',
    '2160p': 'bestvideo[height<=2160]+bestaudio/best[height<=2160]',
    '1440p': 'bestvideo[height<=1440]+bestaudio/best[height<=1440]',
    '1080p': 'bestvideo[height<=1080]+bestaudio/best[height<=1080]',
    '720p': 'bestvideo[height<=720]+bestaudio/best[height<=720]',
    '480p': 'bestvideo[height<=480]+bestaudio/best[height<=480]',
    '360p': 'bestvideo[height<=360]+bestaudio/best[height<=360]',
    'audio-only': 'bestaudio',
} as const;

/** Smart folder filter IDs */
export const SMART_FOLDER_FILTERS = {
    VIDEOS: 'ytdlp-videos',
    AUDIO: 'ytdlp-audio',
    FAVORITES: 'ytdlp-favorites',
    RECENT: 'ytdlp-recent',
} as const;
