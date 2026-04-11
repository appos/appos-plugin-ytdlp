/**
 * Download execution service.
 * 
 * Wraps yt-dlp shell execution with streaming progress via onData callbacks.
 * Manages the sequential download queue (one at a time for v1).
 * Parses real-time progress from yt-dlp stderr and broadcasts to panels.
 * 
 * This module is the core of what becomes CLIWrapperKit's execution layer.
 */

import type { ShellDataChunk } from '@appos.space/plugin-types';
import { QueueEntry, DownloadProgress } from '../types';
import { PROGRESS_REGEX, FRAGMENT_REGEX, QUALITY_PRESETS } from '../constants';
import { parseError } from '../core/error-parser';
import { updateQueueEntry, addToLibrary, getState, updateState } from '../core/state';
import { PANELS } from '../constants';

/**
 * Start processing the download queue.
 * Picks the next pending item and downloads it. Sequential for v1.
 * 
 * @param ctx - Plugin context
 */
export async function processQueue(ctx: any): Promise<void> {
    const state = getState();
    if (state.activeDownloadId) return; // Already downloading

    const next = state.queue.find(e => e.status === 'pending');
    if (!next) return; // Queue empty

    await updateState({ activeDownloadId: next.id });
    await executeDownload(ctx, next);
    await updateState({ activeDownloadId: null });

    // Process next in queue (recursive, sequential)
    await processQueue(ctx);
}

/**
 * Execute a single download with streaming progress.
 * Uses pipeShellToWebPanel for real-time output to the queue dashboard.
 */
async function executeDownload(ctx: any, entry: QueueEntry): Promise<void> {
    await updateQueueEntry(entry.id, { status: 'downloading' });

    const outputDir = ctx.settings.get('outputDirectory') || '~/Downloads/yt-dlp/';
    const filenameTemplate = ctx.settings.get('filenameTemplate') || '%(title)s.%(ext)s';
    const outputTemplate = `${outputDir}/${filenameTemplate}`;

    const args = buildYtdlpArgs(entry, outputTemplate);
    const progress: DownloadProgress = {
        percent: 0, speed: null, eta: null,
        downloaded: null, total: null,
        fragment: null, fragmentTotal: null,
    };

    try {
        // TODO: Use pipeShellToWebPanel() for direct streaming to queue dashboard
        // For now, use shell.execute with onData callback
        const result = await ctx.shell.execute('yt-dlp', args, {
            onData: (chunk: ShellDataChunk) => {
                if (chunk.stream === 'stderr' || chunk.stream === 'stdout') {
                    const updated = parseProgress(chunk.data, progress);
                    if (updated) {
                        // Broadcast progress to queue dashboard panel
                        ctx.ui.postToWebPanel(PANELS.QUEUE_DASHBOARD, {
                            type: 'progress-update',
                            id: entry.id,
                            progress: { ...progress },
                        });
                    }
                }
            },
        });

        if (result.exitCode === 0) {
            await updateQueueEntry(entry.id, {
                status: 'completed',
                completedAt: new Date().toISOString(),
                progress: { ...progress, percent: 100 },
            });

            // TODO: Determine actual output file path from yt-dlp stdout
            // yt-dlp prints "[download] Destination: /path/to/file.mp4"
            // For now, construct from template
            const outputPath = outputTemplate
                .replace('%(title)s', entry.metadata?.title || 'unknown')
                .replace('%(ext)s', 'mp4'); // TODO: Determine actual ext

            if (entry.metadata) {
                await addToLibrary({
                    id: entry.id,
                    title: entry.metadata.title,
                    filePath: outputPath,
                    fileSize: 0, // TODO: Get actual file size
                    fileExt: 'mp4', // TODO: Determine from output
                    thumbnail: entry.metadata.thumbnail,
                    duration: entry.metadata.duration,
                    channel: entry.metadata.channel,
                    uploadDate: entry.metadata.uploadDate,
                    downloadedAt: new Date().toISOString(),
                    sourceUrl: entry.url,
                    metadata: entry.metadata,
                    favorite: false,
                    lastPlayedAt: null,
                });
            }
        } else {
            const error = parseError(result.stderr);
            await updateQueueEntry(entry.id, {
                status: 'failed',
                error: error.message,
            });
        }
    } catch (err: any) {
        await updateQueueEntry(entry.id, {
            status: 'failed',
            error: err.message || 'Unexpected error during download',
        });
    }
}

/** Build yt-dlp command arguments from queue entry and settings */
function buildYtdlpArgs(entry: QueueEntry, outputTemplate: string): string[] {
    const args: string[] = [
        '-o', outputTemplate,
        '--no-playlist',
        '--newline',          // Force progress on new lines (easier to parse)
        '--continue',         // Resume partial downloads
    ];

    // Format selection
    const format = entry.selectedFormat || 'best';
    if (format in QUALITY_PRESETS) {
        args.push('-f', QUALITY_PRESETS[format as keyof typeof QUALITY_PRESETS]);
    } else {
        args.push('-f', format);
    }

    args.push(entry.url);
    return args;
}

/**
 * Parse a line of yt-dlp output for progress information.
 * Mutates the progress object in place and returns true if updated.
 */
function parseProgress(line: string, progress: DownloadProgress): boolean {
    const progressMatch = line.match(PROGRESS_REGEX);
    if (progressMatch) {
        progress.percent = parseFloat(progressMatch[1]);
        progress.total = progressMatch[2];
        progress.speed = progressMatch[3];
        progress.eta = progressMatch[4];
        return true;
    }

    const fragmentMatch = line.match(FRAGMENT_REGEX);
    if (fragmentMatch) {
        progress.fragment = parseInt(fragmentMatch[1]);
        progress.fragmentTotal = parseInt(fragmentMatch[2]);
        progress.percent = (progress.fragment / progress.fragmentTotal) * 100;
        return true;
    }

    return false;
}
