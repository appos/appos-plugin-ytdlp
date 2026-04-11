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
    for (const pattern of ERROR_PATTERNS) {
        if (pattern.pattern.test(stderr)) {
            return {
                code: pattern.code,
                message: pattern.message,
                detail: extractErrorLine(stderr),
                recoverable: pattern.recoverable,
                suggestion: pattern.suggestion,
            };
        }
    }

    // Fallback: generic error with the raw stderr as detail
    return {
        code: 'UNKNOWN_ERROR',
        message: 'Download failed. Check the terminal output for details.',
        detail: extractErrorLine(stderr),
        recoverable: true,
        suggestion: 'Try again, or check if the URL is valid.',
    };
}

/**
 * Extract the most relevant ERROR: line from yt-dlp output.
 */
function extractErrorLine(stderr: string): string | null {
    const lines = stderr.split('\n');
    const errorLine = lines.find(l => l.includes('ERROR:'));
    return errorLine?.trim() || (stderr.length > 200 ? stderr.slice(0, 200) + '...' : stderr) || null;
}
