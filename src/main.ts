/**
 * yt-dlp Media Downloader -- AppOS Plugin Entry Point
 *
 * Flagship "CLI-to-GUI" showcase plugin that turns yt-dlp into a polished,
 * non-programmer-friendly media downloader. First title in the AppOS Plugin Store.
 *
 * ## Activation order
 *
 * The sequence is carefully ordered to avoid startup races:
 *
 * 1. `state.initState` -- restore persisted queue/library/history from cache
 * 2. `initPaths` -- resolve home dir before anything resolves paths
 * 3. `initDownloader` + `setDownloadPanelOpen(true)` -- wire the download
 *    engine BEFORE panels register, so message handlers can safely call
 *    downloader APIs the moment the first webview message arrives
 * 4. `registerDownloadPanel` + `registerLibraryPanel` -- register both
 *    webview panels and their message handlers
 * 5. `registerWorkspace` -- register the dual-pane workspace template
 * 6. `registerMenubar` -- register the menu bar icon + badge
 * 7. `registerSmartFolders` -- register Videos/Audio/Favorites/Recent filters
 * 8. Register commands (recheck-dependencies, open-download-panel, etc.)
 * 9. Wire `onDependencyStatusChanged` BEFORE initial `getDependencyStatus`
 *    query so we never miss an in-flight update
 * 10. Initial dependency snapshot, broadcast to panels
 * 11. Await the six required public action registrations
 * 12. Apply the workspace and wire quit/settings subscriptions
 * 13. Mark activation successful; resume only once state, paths and yt-dlp
 *     are ready
 *
 * ## Disposable pattern
 *
 * Every subscription/registration that returns a cleanup handle is
 * normalized into `() => void | Promise<void>` and pushed onto a single
 * `disposables[]` array. On `deactivate`, the array is drained in reverse
 * order with per-item try/catch so one bad dispose never blocks the rest.
 *
 * @module main
 */

import type { PluginContext, DependencyStatus, CommandOptions } from '@appos.space/plugin-types';

import * as state from './core/state';
import { initPaths, validateOutputDir } from './core/paths';
import {
    initDownloader,
    setDownloadPanelOpen,
    stopDownloader,
    resumeInterruptedQueue,
    enqueueAndProcess,
    cancelDownload,
    retryDownload,
} from './services/downloader';
import { registerDownloadPanel } from './panels/download-panel';
import { registerLibraryPanel } from './panels/library-panel';
import { registerWorkspace, applyIfFirstRun, WORKSPACE_ID } from './workspace/template';
import { registerMenubar } from './menubar/menubar';
import { registerSmartFolders } from './smart-folders/filters';
import { isValidMediaUrl, sanitizeFilenameTemplate } from './core/security';
import { probeUrl } from './services/metadata-service';
import { probePlaylist } from './services/playlist-service';
import { PANELS } from './constants';
import { parseInbound } from './types/webview-messages';

// ── Module-level disposable array ───────────────────────────────────

// The installed SDK export predates these APIs; use the documented host contract.
type ActionRisk = 'read' | 'write' | 'external';
interface ActionDefinition {
    id: string;
    displayName: string;
    risk: ActionRisk;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    visibility: Array<'palette' | 'api' | 'agent' | 'automation'>;
}
interface Actions {
    register(definition: ActionDefinition, handler: (exec: { input: unknown }) => Promise<{ enqueuedIds: string[] }>): Promise<string>;
    registerFromCommand(id: string, metadata: Partial<ActionDefinition> & { risk: ActionRisk }): Promise<string>;
    unregister(token: string): Promise<void>;
}
interface Activation {
    live: boolean;
    successful: boolean;
    stateReady: boolean;
    pathsReady: boolean;
    disposables: Array<() => void | Promise<void>>;
}
let currentActivation: Activation | null = null;
let stateOwner: Activation | null = null;
let activationTail: Promise<void> = Promise.resolve();

function isCurrent(owner: Activation): boolean {
    return owner.live && currentActivation === owner;
}
function assertCurrent(owner: Activation): void {
    if (!isCurrent(owner)) throw new Error('yt-dlp activation is no longer active.');
}
function isQueueStateReady(owner: Activation): boolean {
    return isCurrent(owner) && owner.successful && owner.stateReady;
}
function isDownloadReady(owner: Activation): boolean {
    return isQueueStateReady(owner) && owner.pathsReady && state.isYtDlpAvailable();
}
function clearCompletedDownloads(owner: Activation): void {
    if (!isQueueStateReady(owner)) throw new Error('Download state is not ready.');
    const ids = state.getQueue()
        .filter((entry) => entry.status === 'complete' || entry.status === 'failed' || entry.status === 'cancelled')
        .map((entry) => entry.id);
    for (const id of ids) state.removeQueueEntry(id);
}
async function disposeActivation(owner: Activation): Promise<void> {
    while (owner.disposables.length) {
        try { await owner.disposables.pop()?.(); }
        catch { console.warn('[yt-dlp] Resource cleanup failed.'); }
    }
}
async function trackRegistration(owner: Activation, pending: Promise<() => void | Promise<void>>): Promise<void> {
    const dispose = await pending;
    if (!isCurrent(owner)) {
        await dispose();
        assertCurrent(owner);
    }
    owner.disposables.push(dispose);
}
async function trackAction(owner: Activation, actions: Actions, pending: Promise<string>): Promise<void> {
    const token = await pending;
    if (typeof token !== 'string' || !token) throw new Error('Invalid action registration handle.');
    const dispose = () => actions.unregister(token);
    if (!isCurrent(owner)) {
        await dispose();
        assertCurrent(owner);
    }
    owner.disposables.push(dispose);
}

/**
 * Track whether yt-dlp was available at last check, so we can detect
 * the "just became available" transition in handleDependencyStatus.
 */
let wasYtDlpAvailable = false;

// ── Helpers ─────────────────────────────────────────────────────────

/**
 * Check whether yt-dlp is satisfied in a dependency status array.
 *
 * @param statuses - Dependency status snapshot from the host.
 * @returns `true` if the yt-dlp entry exists and is satisfied.
 */
function isYtDlpSatisfied(statuses: DependencyStatus[]): boolean {
    return statuses.some((s) => s.name === 'yt-dlp' && s.satisfied === true);
}

/**
 * Handle a dependency status update: store in state, broadcast to
 * panels, and kick resume if yt-dlp just became available.
 *
 * @param ctx - Plugin context for broadcasting.
 * @param statuses - The latest dependency status array.
 */
function handleDependencyStatus(
    ctx: PluginContext,
    statuses: DependencyStatus[],
    owner: Activation,
): void {
    // Store the snapshot so downloader/panels can read it via state API
    state.setDependencyStatuses(statuses);

    // Broadcast to both panels (setDependencyStatuses already emits
    // a state-update via emitStateUpdate; also send explicit messages
    // for the degraded-state banner and fine-grained status)
    state.broadcastToWebPanels({
        v: 1,
        type: 'dependency-banner',
        statuses: [...statuses],
    });
    state.broadcastToWebPanels({
        v: 1,
        type: 'dependency-status',
        statuses: [...statuses],
    });

    // If yt-dlp just became available (was previously unavailable),
    // kick the resume queue so paused entries can start downloading.
    const nowAvailable = isYtDlpSatisfied(statuses);
    if (isDownloadReady(owner) && nowAvailable && !wasYtDlpAvailable) {
        void resumeInterruptedQueue().catch((err) => {
            console.warn('[yt-dlp] Queue restore failed.');
        });
    }
    wasYtDlpAvailable = nowAvailable;
}

/**
 * Normalize any subscription/registration return value into a disposer
 * and push onto the disposables array. Handles:
 * - `void` / `undefined` / `null` → no-op (host auto-cleans)
 * - Function → push directly
 * - String token → wrap with a provided cleanup callback
 *
 * @param result - Return value from a register/subscribe call.
 * @param tokenCleanup - Optional callback to invoke with a string token on dispose.
 */
function trackDisposable(
    owner: Activation,
    result: unknown,
    tokenCleanup?: (token: string) => void,
): void {
    if (typeof result === 'function') {
        owner.disposables.push(result as () => void);
    } else if (typeof result === 'string' && tokenCleanup) {
        owner.disposables.push(() => { tokenCleanup(result); });
    }
    // void/undefined/null → host auto-cleans, nothing to track
}

// ── Activation ──────────────────────────────────────────────────────

async function activateOwned(ctx: PluginContext, owner: Activation): Promise<void> {
    // Reset transition tracker for fresh activation
    wasYtDlpAvailable = false;

    // ── Step 0: Diagnostic — proves activate() is running ────────────
    // Runs before anything that could throw. If the user sees no toast
    // on 2Panez launch, activate() never ran at all — investigate
    // plugin registration, not plugin code.
    try {
        void ctx.feedback.toast('yt-dlp plugin activated', { kind: 'info' }).catch(() => {});
    } catch { /* best effort */ }

    // Restore state and paths before exposing download admission.
    initDownloader(ctx, () => isDownloadReady(owner), () => isQueueStateReady(owner));
    setDownloadPanelOpen(true);

    // A held cache read must leave recovery UI/actions reachable. Reject stale reads
    // before initState's Promise.all can mutate a newer activation's shared state.
    const cache = Object.create(ctx.cache) as PluginContext['cache'];
    Object.defineProperty(cache, 'get', { value: async (key: string) => {
        let value: unknown = null;
        try { value = await ctx.cache.get(key); }
        catch {
            assertCurrent(owner);
            console.warn('[yt-dlp] Cache read failed; using empty state.');
        }
        assertCurrent(owner);
        return value;
    } });
    Object.defineProperty(cache, 'set', { value: (key: string, value: unknown, options?: Parameters<PluginContext['cache']['set']>[2]) => stateOwner === owner
        ? ctx.cache.set(key, value, options) : Promise.resolve(true) });
    const stateCtx = Object.create(ctx) as PluginContext;
    Object.defineProperty(stateCtx, 'cache', { value: cache });
    stateOwner = owner;
    void state.initState(stateCtx).then(() => {
        if (!isCurrent(owner)) return;
        owner.stateReady = true;
        state.emitStateUpdate();
        if (isDownloadReady(owner)) {
            void resumeInterruptedQueue().catch(() => { console.warn('[yt-dlp] Queue restore failed.'); });
        }
    }).catch(() => {
        if (isCurrent(owner)) console.warn('[yt-dlp] State initialization failed.');
    });
    const validateConfiguredOutput = (): void => {
        try {
            let outputDir = (ctx.settings.get('outputDir') as string | null)?.trim() || '';

            // Migrate from legacy key if current is empty
            if (!outputDir) {
                const legacyDir = (ctx.settings.get('outputDirectory') as string | null)?.trim() || '';
                if (legacyDir) {
                    outputDir = legacyDir;
                }
            }

            const dirResult = validateOutputDir(outputDir);
            if (dirResult.ok) {
                ctx.settings.set('outputDir', dirResult.resolved);
            } else if (outputDir) {
                ctx.settings.set('outputDir', '');
                // void — never await toast during activation (host may never resolve)
                void ctx.feedback.toast(
                    'Download directory is invalid \u2014 please set an absolute path in plugin settings.',
                    { kind: 'warning' },
                ).catch(() => {});
                ctx.settings.openUI();
            } else {
                // void — never await toast during activation (host may never resolve)
                void ctx.feedback.toast(
                    'Please set your download directory in plugin settings before downloading.',
                    { kind: 'warning' },
                ).catch(() => {});
                ctx.settings.openUI();
            }
        } catch (err) {
            console.warn('[yt-dlp] Output directory validation failed:');
            // Non-fatal -- user can configure later
        }
    };
    // The host has no home API today; fence any future asynchronous home probe too.
    const pathsCtx = Object.create(ctx) as PluginContext;
    const fileOps = Object.create(ctx.fileOps) as PluginContext['fileOps'] & { home?: () => Promise<string> };
    const home = (ctx.fileOps as unknown as { home?: () => Promise<string> }).home;
    if (typeof home === 'function') {
        Object.defineProperty(fileOps, 'home', { value: async () => {
            const result = await home.call(ctx.fileOps);
            assertCurrent(owner);
            return result;
        } });
    }
    Object.defineProperty(pathsCtx, 'fileOps', { value: fileOps });
    void initPaths(pathsCtx).then(() => {
        if (!isCurrent(owner)) return;
        owner.pathsReady = true;
        validateConfiguredOutput();
        if (isDownloadReady(owner)) {
            void resumeInterruptedQueue().catch(() => { console.warn('[yt-dlp] Queue restore failed.'); });
        }
    }).catch(() => {
        if (isCurrent(owner)) console.warn('[yt-dlp] Path initialization failed.');
    });
    const panelCtx = Object.create(ctx) as PluginContext;
    const panelUI = Object.create(ctx.ui) as PluginContext['ui'];
    const refuseQueueControl = (): void => {
        console.warn('[yt-dlp] Queue control refused: state is not ready.');
        void Promise.resolve().then(() => {
            if (isCurrent(owner)) return ctx.feedback.toast('Download state is not ready.', { kind: 'warning' });
        }).catch(() => { console.warn('[yt-dlp] Queue control feedback failed.'); });
    };
    Object.defineProperty(panelUI, 'onWebPanelMessage', { value: (
        panelId: string,
        handler: Parameters<PluginContext['ui']['onWebPanelMessage']>[1],
    ) => ctx.ui.onWebPanelMessage(panelId, (message) => {
        if (!isCurrent(owner)) return;
        const data = message.data;
        const type = data && typeof data === 'object' ? (data as { type?: unknown }).type : undefined;
        if (type !== 'cancel-download' && type !== 'retry-download' && type !== 'clear-completed') {
            handler(message);
            return;
        }
        const parsed = parseInbound(data);
        if (!parsed) return;
        if (!isQueueStateReady(owner)) {
            refuseQueueControl();
            return;
        }
        try {
            if (parsed.type === 'clear-completed') clearCompletedDownloads(owner);
            else if (parsed.type === 'cancel-download' || parsed.type === 'retry-download') {
                if (typeof parsed.id !== 'string' || !parsed.id) return;
                if (parsed.type === 'cancel-download') void cancelDownload(parsed.id).catch(refuseQueueControl);
                else retryDownload(parsed.id);
            }
        } catch {
            refuseQueueControl();
        }
    }) });
    Object.defineProperty(panelCtx, 'ui', { value: panelUI });

    // ── Step 4: Register webview panels ─────────────────────────────
    // Each returns a disposer. Downloader is already ready.
    try {
        await trackRegistration(owner, registerDownloadPanel(panelCtx));
    } catch (err) {
        console.error('[yt-dlp] registerDownloadPanel failed:');
        // Continue -- library panel and other modules can still function
    }
    assertCurrent(owner);

    try {
        await trackRegistration(owner, registerLibraryPanel(ctx));
    } catch (err) {
        console.error('[yt-dlp] registerLibraryPanel failed:');
    }

    assertCurrent(owner);

    // ── Step 5: Register workspace template ─────────────────────────
    try {
        await trackRegistration(owner, registerWorkspace(ctx));
    } catch (err) {
        console.error('[yt-dlp] registerWorkspace failed:');
    }

    assertCurrent(owner);

    // ── Step 6: Register menubar ────────────────────────────────────
    try {
        await trackRegistration(owner, registerMenubar(ctx));
    } catch (err) {
        console.error('[yt-dlp] registerMenubar failed:');
    }

    assertCurrent(owner);

    // ── Step 7: Register smart folders ──────────────────────────────
    try {
        await trackRegistration(owner, registerSmartFolders(ctx));
    } catch (err) {
        console.error('[yt-dlp] registerSmartFolders failed:');
    }

    assertCurrent(owner);

    // ── Step 8: Register commands ───────────────────────────────────
    const registerCommand = (id: string, definition: CommandOptions) => ctx.commands.register(id, {
        ...definition,
        handler: async () => {
            assertCurrent(owner);
            await definition.handler();
            assertCurrent(owner);
        },
    });
    // commands.register() returns void per the SDK type contract
    // (CommandsAPI.register → void). The host auto-cleans plugin commands
    // on unload. We still normalize any unexpected return value into
    // disposables[] defensively, in case a future SDK version returns
    // an unregister handle.

    try {
        const r1 = registerCommand('recheck-dependencies', {
            title: 'Re-check Dependencies',
            icon: 'arrow.triangle.2.circlepath',
            handler: async () => {
                await ctx.lifecycle.recheckDependencies();
            },
        });
        trackDisposable(owner, r1);
    } catch (err) {
        throw new Error('yt-dlp command registration failed.');
    }

    try {
        const r2 = registerCommand('open-download-panel', {
            title: 'Open yt-dlp Downloader',
            icon: 'arrow.down.circle',
            handler: async () => {
                // Apply the yt-dlp workspace first so the pluginPanel tab
                // exists in the current layout. Without this, showPaneTab
                // targets a tab that doesn't exist and silently no-ops
                // when the user has a different workspace selected.
                try {
                    await ctx.workspaces.apply(WORKSPACE_ID);
                    assertCurrent(owner);
                } catch (err) {
                    console.warn('[yt-dlp] workspaces.apply failed in open-download-panel:');
                }
                try {
                    assertCurrent(owner);
                    ctx.ui.showPaneTab(PANELS.DOWNLOAD, { title: 'Downloads', pane: 'left' });
                } catch {
                    // Best effort — workspace apply already surfaced the panel
                }
            },
        });
        trackDisposable(owner, r2);
    } catch (err) {
        throw new Error('yt-dlp command registration failed.');
    }

    try {
        const r3 = registerCommand('open-library-panel', {
            title: 'Open yt-dlp Library',
            icon: 'books.vertical',
            handler: async () => {
                // Apply the yt-dlp workspace first so the pluginPanel tab
                // exists in the current layout (same reasoning as the
                // download-panel command above).
                try {
                    await ctx.workspaces.apply(WORKSPACE_ID);
                    assertCurrent(owner);
                } catch (err) {
                    console.warn('[yt-dlp] workspaces.apply failed in open-library-panel:');
                }
                try {
                    assertCurrent(owner);
                    ctx.ui.showPaneTab(PANELS.LIBRARY, { title: 'Library', pane: 'right' });
                } catch {
                    // Best effort — workspace apply already surfaced the panel
                }
            },
        });
        trackDisposable(owner, r3);
    } catch (err) {
        throw new Error('yt-dlp command registration failed.');
    }

    try {
        const r4 = registerCommand('clear-completed', {
            title: 'Clear Completed Downloads',
            icon: 'xmark.circle',
            handler: () => clearCompletedDownloads(owner),
        });
        trackDisposable(owner, r4);
    } catch (err) {
        throw new Error('yt-dlp command registration failed.');
    }

    try {
        const r5 = registerCommand('paste-and-download', {
            title: 'Paste & Download',
            icon: 'doc.on.clipboard',
            // shortcut deferred to v1.1 (epic scope: no keyboard shortcuts in v1)
            handler: async () => {
                try {
                    const clipText = await ctx.clipboard.read();
                    assertCurrent(owner);
                    if (!clipText) {
                        await ctx.feedback.toast('Clipboard is empty.', { kind: 'warning' });
                        return;
                    }
                    const urlResult = isValidMediaUrl(clipText.trim());
                    if (!urlResult.ok) {
                        await ctx.feedback.toast(
                            `Clipboard does not contain a valid media URL: ${urlResult.reason}`,
                            { kind: 'warning' },
                        );
                        return;
                    }
                    // Enqueue directly with default settings (power-user shortcut)
                    const settings = state.getSettingsSnapshot();
                    const ids = await enqueueAndProcess(clipText.trim(), {
                        format: settings.defaultFormat,
                        quality: settings.defaultQuality,
                        outputDir: settings.outputDir,
                        filenameTemplate: settings.filenameTemplate || '%(title)s.%(ext)s',
                    }, () => isCurrent(owner));
                    assertCurrent(owner);
                    if (ids.length > 0) {
                        await ctx.feedback.toast('Download started from clipboard.', { kind: 'info' });
                    }
                } catch (err) {
                    assertCurrent(owner);
                    console.warn('[yt-dlp] paste-and-download failed.');
                    await ctx.feedback.toast('Failed to read clipboard.', { kind: 'warning' });
                }
            },
        });
        trackDisposable(owner, r5);
    } catch (err) {
        throw new Error('yt-dlp command registration failed.');
    }

    // ── Step 9: Wire dependency status subscription ─────────────────
    // Subscribe BEFORE querying so we catch any in-flight updates.
    try {
        const depDispose = ctx.lifecycle.onDependencyStatusChanged((statuses) => {
            if (isCurrent(owner)) handleDependencyStatus(ctx, statuses, owner);
        });
        // The API may return a disposer function or a string token
        if (typeof depDispose === 'function') {
            owner.disposables.push(depDispose);
        } else if (typeof depDispose === 'string') {
            // Token-based unsubscription -- wrap for uniform cleanup
            owner.disposables.push(() => {
                try {
                    (ctx.lifecycle as any).offDependencyStatusChanged?.(depDispose);
                } catch { /* best effort */ }
            });
        }
    } catch (err) {
        console.warn('[yt-dlp] onDependencyStatusChanged not available:');
    }

    // ── Step 10: Initial dependency snapshot ─────────────────────────
    // Query initial deps and broadcast to panels, but DO NOT resume
    // the queue yet -- first-run workspace apply must complete first
    // (step 11) so the UI is visible before downloads start.
    try {
        const initialDeps = await ctx.lifecycle.getDependencyStatus();
        assertCurrent(owner);
        // Store + broadcast; queue resume is gated on successful activation.
        state.setDependencyStatuses(initialDeps);
        state.broadcastToWebPanels({
            v: 1,
            type: 'dependency-banner',
            statuses: [...initialDeps],
        });
        state.broadcastToWebPanels({
            v: 1,
            type: 'dependency-status',
            statuses: [...initialDeps],
        });
        wasYtDlpAvailable = isYtDlpSatisfied(initialDeps);
    } catch (err) {
        console.warn('[yt-dlp] getDependencyStatus() failed -- dependency state unknown:');
    }

    assertCurrent(owner);

    const actions = (ctx as unknown as { actions: Actions }).actions;
    const notifications = (ctx as unknown as { notifications?: { emit?: unknown } }).notifications;
    if (!notifications || typeof notifications.emit !== 'function') {
        throw new Error('yt-dlp notifications API is unavailable.');
    }
    if (!actions || typeof actions.register !== 'function' || typeof actions.registerFromCommand !== 'function' || typeof actions.unregister !== 'function') {
        throw new Error('yt-dlp actions API is unavailable.');
    }
    const commandActions: Array<[string, string, ActionRisk]> = [
        ['recheck-dependencies', 'Re-check Dependencies', 'read'],
        ['open-download-panel', 'Open yt-dlp Downloader', 'read'],
        ['open-library-panel', 'Open yt-dlp Library', 'read'],
        ['clear-completed', 'Clear Completed Downloads', 'write'],
        ['paste-and-download', 'Paste & Download', 'external'],
    ];
    for (const [id, displayName, risk] of commandActions) {
        assertCurrent(owner);
        await trackAction(owner, actions, actions.registerFromCommand(id, {
            id, displayName, risk, visibility: ['palette', 'api'],
        }));
    }
    const formats = ['best', 'mp4', 'webm', 'mp3', 'm4a', 'bestaudio'];
    const qualities = ['best', '2160p', '1440p', '1080p', '720p', '480p', '360p'];
    await trackAction(owner, actions, actions.register({
        id: 'downloadUrl',
        displayName: 'Download URL',
        risk: 'external',
        visibility: ['palette', 'api', 'agent', 'automation'],
        inputSchema: {
            type: 'object', additionalProperties: false, required: ['url'],
            properties: {
                url: { type: 'string', minLength: 1 },
                format: { type: 'string', enum: formats },
                quality: { type: 'string', enum: qualities },
            },
        },
        outputSchema: {
            type: 'object', additionalProperties: false, required: ['enqueuedIds'],
            properties: { enqueuedIds: { type: 'array', minItems: 1, items: { type: 'string' } } },
        },
    }, async (exec) => {
        assertCurrent(owner);
        const input = exec.input;
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid download input.');
        const value = input as Record<string, unknown>;
        if (Object.keys(value).some((key) => !['url', 'format', 'quality'].includes(key)) ||
            typeof value.url !== 'string' || !isValidMediaUrl(value.url).ok ||
            ('format' in value && (typeof value.format !== 'string' || !formats.includes(value.format))) ||
            ('quality' in value && (typeof value.quality !== 'string' || !qualities.includes(value.quality)))) {
            throw new Error('Invalid download input.');
        }
        try {
            const settings = state.getSettingsSnapshot();
            const format = value.format as string | undefined ?? settings.defaultFormat;
            const quality = value.quality as string | undefined ?? settings.defaultQuality;
            const template = settings.filenameTemplate || '%(title)s.%(ext)s';
            if (!isDownloadReady(owner) || !validateOutputDir(settings.outputDir).ok ||
                !sanitizeFilenameTemplate(template).ok || !formats.includes(format) || !qualities.includes(quality)) {
                throw new Error('Download request could not be accepted.');
            }
            const options = { format, quality, outputDir: settings.outputDir, filenameTemplate: template, proxyUrl: settings.proxyUrl };
            const probe = await probeUrl(ctx, value.url);
            if (!isDownloadReady(owner)) throw new Error('Download request could not be accepted.');
            if (probe.kind === 'error') throw new Error('Download request could not be accepted.');
            let urls: string | string[] = value.url;
            if (probe.kind === 'playlist') {
                if (probe.estimatedCount > 500) throw new Error('Download request could not be accepted.');
                const playlist = await probePlaylist(ctx, probe.playlistUrl, { maxEntries: 500 });
                if (!isDownloadReady(owner)) throw new Error('Download request could not be accepted.');
                if (playlist.kind !== 'ok' || playlist.result.totalCount > 500 || playlist.result.entries.length > 500 || !playlist.result.entries.length) {
                    throw new Error('Download request could not be accepted.');
                }
                urls = playlist.result.entries.map((entry) => entry.url);
            }
            const enqueuedIds = await enqueueAndProcess(urls, options, () => isDownloadReady(owner));
            assertCurrent(owner);
            if (!enqueuedIds.length) throw new Error('Download request could not be accepted.');
            return { enqueuedIds };
        } catch {
            throw new Error('Download request could not be accepted.');
        }
    }));
    assertCurrent(owner);

    // ── Step 11: Apply workspace on activation ──────────────────────
    // Always apply the yt-dlp workspace on activation so the user sees
    // the download/library UI immediately. activate() runs once per
    // 2Panez launch, so this is effectively once-per-launch. Users who
    // prefer a different workspace can switch after activation and the
    // plugin will not override them again until next launch.
    //
    // The previous first-run-only logic (applyIfFirstRun) left users
    // stranded with no visible UI on every subsequent launch: no panels,
    // no obvious entry point. The menubar icon, command palette, and
    // workspace dropdown are all indirect ways to find the plugin, but
    // auto-applying the workspace on every launch is the least surprising
    // behavior for a flagship downloader plugin.
    try {
        void ctx.feedback.toast('yt-dlp reached Step 11 (applying workspace)', { kind: 'info' }).catch(() => {});
    } catch { /* best effort */ }
    try {
        await ctx.workspaces.apply(WORKSPACE_ID);
        assertCurrent(owner);
        try {
            void ctx.feedback.toast('yt-dlp workspace applied', { kind: 'success' }).catch(() => {});
        } catch { /* best effort */ }
    } catch (err) {
        console.warn('[yt-dlp] workspaces.apply on activation failed:');
        try {
            void ctx.feedback.toast(
                `yt-dlp workspace apply FAILED: ${err instanceof Error ? err.message : String(err)}`,
                { kind: 'error' },
            ).catch(() => {});
        } catch { /* best effort */ }
        // Fall back to the legacy first-run gate — if workspace is not yet
        // registered, applyIfFirstRun is a no-op anyway.
        try {
            await applyIfFirstRun(ctx);
        } catch { /* best effort */ }
    }

    assertCurrent(owner);

    // ── Step 13: Flush state on app quit ─────────────────────────────
    // events.subscribe returns a string token (confirmed in fn-2.14).
    try {
        const quitToken = ctx.events.subscribe('app.willQuit', async () => {
            if (isCurrent(owner)) await state.flushPersistedState();
        });
        if (typeof quitToken === 'string') {
            owner.disposables.push(() => { ctx.events.unsubscribe(quitToken); });
        } else if (typeof quitToken === 'function') {
            owner.disposables.push(quitToken as () => void);
        }
    } catch (err) {
        console.warn('[yt-dlp] Failed to subscribe to app.willQuit:');
    }

    // ── Step 14: Settings change listener ───────────────────────────
    // Broadcasts settings-update to all panels when any setting changes.
    try {
        const settingsResult = ctx.settings.onChange((_key, _newValue, _oldValue) => {
            if (isCurrent(owner)) state.emitSettingsUpdate();
        });
        // Normalize: SDK declares string token return, but handle function
        // defensively (same pattern as lifecycle/events subscriptions).
        if (typeof settingsResult === 'function') {
            owner.disposables.push(settingsResult as () => void);
        } else if (typeof settingsResult === 'string') {
            owner.disposables.push(() => { ctx.settings.offChange(settingsResult); });
        }
    } catch (err) {
        // SDK may not support onChange at runtime -- log once and continue.
        // Panels will still receive settings via the initial state-update;
        // subsequent changes require re-opening the plugin (acceptable for v1).
        console.info('[yt-dlp] settings.onChange not available -- panels will use initial settings only');
    }
}

// ── Deactivation ────────────────────────────────────────────────────

async function activate(ctx: PluginContext): Promise<void> {
    const previous = currentActivation;
    if (previous) previous.live = false;
    stopDownloader();
    const owner: Activation = { live: true, successful: false, stateReady: false, pathsReady: false, disposables: [] };
    currentActivation = owner;
    const preceding = activationTail;
    const pending = (async () => {
        await preceding;
        if (previous) {
            await disposeActivation(previous);
            if (stateOwner === previous) {
                try { await state.flushPersistedState(); }
                catch { console.warn('[yt-dlp] Previous activation state flush failed.'); }
            }
        }
        assertCurrent(owner);
        try {
            await activateOwned(ctx, owner);
            assertCurrent(owner);
            owner.successful = true;
            if (isDownloadReady(owner)) {
                void resumeInterruptedQueue().catch(() => { console.warn('[yt-dlp] Queue restore failed.'); });
            }
        } catch {
            owner.live = false;
            if (currentActivation === owner) {
                currentActivation = null;
                stopDownloader();
            }
            await disposeActivation(owner);
            throw new Error('yt-dlp activation failed.');
        }
    })();
    activationTail = pending.catch(() => {});
    return pending;
}

async function deactivate(): Promise<void> {
    const owner = currentActivation;
    currentActivation = null;
    if (!owner) return;
    owner.live = false;
    stopDownloader();
    const cleanup = (async () => {
        await disposeActivation(owner);
        try { await state.flushPersistedState(); }
        catch { console.warn('[yt-dlp] Final state flush failed.'); }
    })();
    activationTail = Promise.all([activationTail, cleanup]).then(() => {}, () => {});
    await cleanup;
}

// ── globalThis assignment ───────────────────────────────────────────
// The plugin runtime expects activate/deactivate on globalThis, NOT as
// named exports. The leading semicolons prevent ASI hazards when the
// preceding statement lacks a semicolon.

;(globalThis as any).activate = activate;
;(globalThis as any).deactivate = deactivate;
