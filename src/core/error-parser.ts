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
                category: pattern.category,
                message: pattern.message,
                raw: stderr,
                recoverable: pattern.recoverable,
            };
        }
    }

    // Fallback: generic error with the raw stderr
    return {
        category: 'unknown',
        message: 'Download failed. Check the terminal output for details.',
        raw: stderr,
        recoverable: true,
    };
}
