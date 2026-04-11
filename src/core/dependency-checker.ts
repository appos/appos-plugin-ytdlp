/**
 * Dependency checker for yt-dlp and ffmpeg.
 *
 * On activation, verifies that required CLI tools are installed and
 * reports their versions. If missing, triggers the setup wizard UI.
 *
 * v1 fallback: Uses `which` + version flags directly.
 * Future: Will use context.system.checkDependency() platform API.
 */

import type { ViewDescriptor } from '@appos.space/plugin-types';
import { vstack, section, text, listItem, button } from '@appos.space/view-builders';

export interface DependencyStatus {
    ytdlp: { installed: boolean; version: string | null; path: string | null };
    ffmpeg: { installed: boolean; version: string | null; path: string | null };
    brew: { installed: boolean };
    allReady: boolean;
}

/**
 * Check all required dependencies.
 * @param ctx - Plugin context with shell.execute access
 * @returns Status of each dependency
 */
export async function checkDependencies(ctx: any): Promise<DependencyStatus> {
    const [ytdlp, ffmpeg, brew] = await Promise.all([
        checkTool(ctx, 'yt-dlp', '--version'),
        checkTool(ctx, 'ffmpeg', '-version'),
        checkToolExists(ctx, 'brew'),
    ]);

    return {
        ytdlp,
        ffmpeg,
        brew: { installed: brew },
        allReady: ytdlp.installed && ffmpeg.installed,
    };
}

async function checkTool(
    ctx: any,
    command: string,
    versionFlag: string
): Promise<{ installed: boolean; version: string | null; path: string | null }> {
    try {
        const whichResult = await ctx.shell.execute('which', [command]);
        if (whichResult.exitCode !== 0) {
            return { installed: false, version: null, path: null };
        }
        const path = whichResult.stdout.trim();

        const versionResult = await ctx.shell.execute(command, [versionFlag]);
        const version = versionResult.stdout.trim().split('\n')[0] || null;

        return { installed: true, version, path };
    } catch {
        return { installed: false, version: null, path: null };
    }
}

async function checkToolExists(ctx: any, command: string): Promise<boolean> {
    try {
        const result = await ctx.shell.execute('which', [command]);
        return result.exitCode === 0;
    } catch {
        return false;
    }
}

/**
 * Build a setup wizard ViewDescriptor using SDK view builders.
 * Shows which dependencies are missing and how to install them.
 */
export function buildSetupView(status: DependencyStatus): ViewDescriptor {
    const items: ViewDescriptor[] = [];

    items.push(
        listItem('yt-dlp', {
            subtitle: status.ytdlp.installed
                ? `v${status.ytdlp.version} — ${status.ytdlp.path}`
                : 'Not installed',
            icon: status.ytdlp.installed ? 'checkmark.circle.fill' : 'xmark.circle',
            iconColor: status.ytdlp.installed ? 'green' : 'red',
        }),
        listItem('ffmpeg', {
            subtitle: status.ffmpeg.installed
                ? `${status.ffmpeg.version} — ${status.ffmpeg.path}`
                : 'Not installed',
            icon: status.ffmpeg.installed ? 'checkmark.circle.fill' : 'xmark.circle',
            iconColor: status.ffmpeg.installed ? 'green' : 'red',
        }),
    );

    const children: ViewDescriptor[] = [
        section('Dependencies', { icon: 'wrench.and.screwdriver' }, items),
    ];

    if (!status.allReady) {
        children.push(
            text(status.brew.installed
                ? 'Run: brew install yt-dlp ffmpeg'
                : 'Install Homebrew first, then: brew install yt-dlp ffmpeg',
                { font: 'caption' }
            ),
            button('Check Again', { action: 'check-dependencies' }),
        );
    }

    return vstack(children, { spacing: 8 });
}
