/**
 * Error parser for yt-dlp stderr output.
 *
 * Maps raw yt-dlp error strings to human-readable messages suitable
 * for non-technical users. This is a key piece of the CLIWrapperKit —
 * the pattern matching engine that transforms CLI output into UI feedback.
 */

import type { ParsedError } from '../types';
import { ERROR_PATTERNS } from '../constants';

/**
 * Parse yt-dlp stderr output into a structured, user-friendly error.
 * First matching pattern wins. Falls back to generic error if no match.
 *
 * @param stderr - Raw stderr output from yt-dlp process
 * @returns Structured error with human-readable message and recovery hints
 */
export function parseError(stderr: string): ParsedError {
    const safeRaw = extractErrorLine(stderr);

    for (const pattern of ERROR_PATTERNS) {
        if (pattern.pattern.test(stderr)) {
            return {
                category: pattern.category,
                message: pattern.message,
                raw: safeRaw,
                recoverable: pattern.recoverable,
            };
        }
    }

    // Fallback: generic error with the extracted error line
    return {
        category: 'unknown',
        message: 'Download failed. Check the terminal output for details.',
        raw: safeRaw,
        recoverable: true,
    };
}

/**
 * Extract the most relevant ERROR: line from yt-dlp output.
 *
 * Only returns the matched error line (not the full stderr buffer) to avoid
 * leaking local paths, proxy URLs, or other sensitive CLI context across
 * the plugin → webview boundary.
 */
function extractErrorLine(stderr: string): string {
    const lines = stderr.split('\n');
    const errorLine = lines.find(l => l.includes('ERROR:'));
    if (errorLine) {
        return errorLine.trim();
    }
    // Truncate if no ERROR: line found — cap at 200 chars for safety
    return stderr.length > 200 ? stderr.slice(0, 200) + '...' : stderr;
}
