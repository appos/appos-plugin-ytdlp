/**
 * Shared path helpers for the yt-dlp plugin.
 *
 * Centralises home-directory expansion, output-directory validation,
 * and directory creation so every shell-using task resolves paths
 * through a single code path.
 *
 * `initPaths(ctx)` must be called by main.ts during activation (fn-2.16).
 *
 * @module paths
 */

import type { PluginContext } from '@appos.space/plugin-types';
import { pathToUrl } from '@appos.space/plugin-utils';

// ── Module state ───────────────────────────────────────────────────

/** Whether `initPaths` has been called. */
let initialised = false;

/**
 * Resolved home directory, or `null` when the SDK provides no API.
 * Currently always `null` (no home-directory API in the SDK).
 */
let homeDir: string | null = null;

// ── Public API ─────────────────────────────────────────────────────

/**
 * One-time initialiser. Must be called during plugin activation.
 *
 * Probes the plugin context for a home-directory API. The SDK
 * (`@appos.space/plugin-types` namespaces.d.ts) does NOT expose any
 * home-directory resolution method on PluginContext — confirmed by
 * fn-2.1 investigation and verified against the type definitions.
 * `process.env.HOME` is also unavailable in the plugin sandbox.
 *
 * Therefore `homeDir` is always `null`, and `expandPath` throws a
 * clear error for `~`-prefixed paths, forcing the user to provide
 * an absolute `outputDir` in settings.
 *
 * If a future SDK version adds a home-directory API, this function
 * is the single place to wire it in.
 *
 * @param _ctx - Plugin context (probed for home-dir API; currently unused).
 */
export async function initPaths(_ctx: PluginContext): Promise<void> {
    // Probe: the SDK exposes no home-directory API on PluginContext.
    // Neither fileOps, storage, nor any other namespace provides one.
    // process.env.HOME is sandboxed away. Fall back to null.
    homeDir = null;
    initialised = true;
    console.warn(
        '[yt-dlp] No home-directory API in SDK — ' +
        '~ expansion unavailable. Users must provide absolute outputDir.',
    );
}

/**
 * Expand a path, replacing a leading `~` with the home directory.
 *
 * Synchronous and pure once `initPaths` has run. Throws if:
 * - `initPaths` has not been called.
 * - The input starts with `~` and `homeDir` is `null`.
 *
 * @param pathOrUrl - A filesystem path (not a `file://` URL).
 * @returns Absolute POSIX path.
 */
export function expandPath(pathOrUrl: string): string {
    if (!initialised) {
        throw new Error(
            '[yt-dlp] expandPath called before initPaths — call initPaths(ctx) during activation',
        );
    }

    if (pathOrUrl.startsWith('~')) {
        if (homeDir === null) {
            throw new Error(
                'home directory not available \u2014 please provide an absolute path in settings',
            );
        }
        return pathOrUrl.replace(/^~/, homeDir);
    }

    return pathOrUrl;
}

/**
 * Validate that `dir` resolves to a non-empty absolute POSIX path.
 *
 * Does NOT create the directory (that is `ensureOutputDir`'s job).
 *
 * @param dir - Raw setting value for `outputDir`.
 * @returns Typed success with `resolved` path, or typed error with `reason`.
 */
export function validateOutputDir(
    dir: string,
): { ok: true; resolved: string } | { ok: false; reason: string } {
    if (!dir || dir.trim() === '') {
        return { ok: false, reason: 'outputDir is not set — please configure it in plugin settings' };
    }

    let resolved: string;
    try {
        resolved = expandPath(dir);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, reason: message };
    }

    if (!resolved.startsWith('/')) {
        return { ok: false, reason: `outputDir must be an absolute path (got "${resolved}")` };
    }

    return { ok: true, resolved };
}

/**
 * Ensure the output directory exists, creating it if necessary.
 *
 * Expands `~`, converts to a `file://` URL, and calls
 * `ctx.fileOps.createDirectory(parentUrl, name)` idempotently.
 *
 * @param ctx  - Plugin context for `fileOps.createDirectory`.
 * @param dir  - Raw or absolute path string.
 * @returns The absolute POSIX path (for use in shell commands).
 */
export async function ensureOutputDir(
    ctx: PluginContext,
    dir: string,
): Promise<string> {
    const resolved = expandPath(dir);

    // Split into parent and leaf for the createDirectory(parentUrl, name) API
    const lastSlash = resolved.lastIndexOf('/');
    const parentPath = lastSlash > 0 ? resolved.slice(0, lastSlash) : '/';
    const name = resolved.slice(lastSlash + 1);

    const parentUrl = pathToUrl(parentPath);
    await ctx.fileOps.createDirectory(parentUrl, name);

    return resolved;
}

/**
 * Path to the yt-dlp download archive file within the output directory.
 * Used by the downloader's `--download-archive` flag.
 *
 * @param outputDir - Resolved absolute output directory.
 */
export function archivePathFor(outputDir: string): string {
    return `${outputDir}/.ytdlp-archive`;
}

/**
 * Path to the temporary directory within the output directory.
 * Used by yt-dlp's `-P temp:` option.
 *
 * @param outputDir - Resolved absolute output directory.
 */
export function tempDirFor(outputDir: string): string {
    return `${outputDir}/.ytdlp-temp`;
}
