/**
 * Smoke test script for the yt-dlp plugin.
 *
 * Two-layer validation:
 *
 * Layer 1 (bundle-level): Loads dist/main.js into a VM context, verifies
 * that activate() / deactivate() run against a mock ctx, and exercises
 * observable behavior THROUGH the bundled code (e.g., feeding error
 * stderr through mock shell execution and checking that toast messages
 * reflect correct error parsing). This catches esbuild/transpilation/
 * tree-shaking regressions in the shipped artifact.
 *
 * Layer 2 (source-level): Imports error-parser and security modules
 * directly from TypeScript source via tsx. This validates that the
 * source fixtures produce expected outputs. Unit tests (npm run
 * test:units) also cover these modules, but the smoke test provides a
 * quick sanity check in a single script.
 *
 * Run via: tsx scripts/smoke.mjs
 *
 * @module scripts/smoke
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.resolve(__dirname, '..', 'dist', 'main.js');

// ── Step 1: Verify bundle exists ────────────────────────────────────

let bundle;
try {
    bundle = await fs.readFile(bundlePath, 'utf8');
} catch {
    console.error(`FAIL: dist/main.js not found at ${bundlePath} -- run \`npm run build\` first`);
    process.exit(1);
}

console.log(`OK: dist/main.js loaded (${(bundle.length / 1024).toFixed(1)} KB)`);

// ── Step 2: Verify bundle contains critical patterns ────────────────
// These checks ensure tree-shaking did not eliminate key modules from
// the shipped artifact. If any pattern is absent, the bundle is broken.

const BUNDLE_PATTERNS = [
    // error-parser patterns must survive bundling
    ['DRM', /DRM\s*protect/],
    ['geo-restrict', /geo.*restrict|not available in your country/i],
    ['rate_limit', /429|rate.*limit/i],
    // security deny-list must survive bundling
    ['--exec deny', /--exec/],
    ['--batch-file deny', /--batch-file/],
    // entry points must survive bundling
    ['globalThis.activate', /globalThis.*activate/],
    ['globalThis.deactivate', /globalThis.*deactivate/],
];

console.log('\n--- Bundle integrity checks ---');
for (const [label, pattern] of BUNDLE_PATTERNS) {
    assert.ok(pattern.test(bundle), `Bundle must contain pattern for: ${label}`);
    console.log(`OK: bundle contains ${label}`);
}

// ── Step 3: Build mock ctx with observable side effects ──────────────

/** Collects toast messages for assertion. */
const toastLog = [];

/** Collects postToWebPanel messages for assertion. */
const panelMessages = [];

/**
 * Captured onWebPanelMessage handlers, keyed by panelId.
 * Allows the smoke test to feed messages through the bundled code
 * and verify that the shipped artifact's security/error logic works.
 */
const messageHandlers = {};
const actionRegistrations = [];

function buildMockCtx() {
    const noop = () => {};
    const asyncNoop = async () => {};
    const asyncTrue = async () => true;

    const settings = new Map([
        ['outputDir', '/tmp/yt-dlp-smoke-test'],
        ['proxyUrl', ''],
        ['filenameTemplate', '%(title)s.%(ext)s'],
        ['defaultFormat', 'best'],
        ['defaultQuality', 'best'],
        ['metadataDepth', 'basic'],
    ]);

    return {
        pluginId: 'space.appos.ytdlp',
        cache: {
            get: async () => null,
            set: async () => true,
        },
        settings: {
            get: (key) => settings.get(key) ?? null,
            set: (key, val) => { settings.set(key, val); },
            onChange: () => 'mock-token',
            onKeyChange: () => 'mock-token',
            offChange: noop,
            openUI: noop,
        },
        shell: {
            execute: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
        },
        ui: {
            registerWebPanel: noop,
            postToWebPanel: (panelId, msg) => {
                panelMessages.push({ panelId, msg });
            },
            onWebPanelMessage: (panelId, handler) => {
                // Capture the handler so we can feed messages through
                // the bundled code for end-to-end assertions
                messageHandlers[panelId] = handler;
            },
            pipeShellToWebPanel: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
            openInPane: noop,
            showPaneTab: noop,
        },
        feedback: {
            toast: async (message, opts) => {
                toastLog.push({ message, kind: opts?.kind });
            },
            alert: async () => 0,
        },
        clipboard: {
            read: async () => '',
            write: noop,
        },
        fileOps: {
            createDirectory: asyncNoop,
            delete: asyncNoop,
        },
        commands: {
            register: noop,
        },
        actions: {
            register: async (definition, handler) => {
                const token = `action-${actionRegistrations.length}`;
                actionRegistrations.push({ definition: { ...definition, id: hostActionId(definition.id) }, handler, token });
                return token;
            },
            registerFromCommand: async (commandId, metadata) => {
                const token = `action-${actionRegistrations.length}`;
                actionRegistrations.push({ definition: { ...metadata, id: hostActionId(metadata.id ?? commandId) }, token });
                return token;
            },
            unregister: asyncNoop,
        },
        notifications: {
            emit: async () => ({ id: 'mock-notification' }),
        },
        events: {
            subscribe: () => 'mock-event-token',
            unsubscribe: noop,
        },
        lifecycle: {
            getDependencyStatus: async () => [
                { id: 'yt-dlp', name: 'yt-dlp', satisfied: true },
                { id: 'ffmpeg', name: 'ffmpeg', satisfied: false },
            ],
            recheckDependencies: asyncNoop,
            onDependencyStatusChanged: () => noop,
        },
        workspaces: {
            register: asyncTrue,
            apply: asyncTrue,
        },
        menubar: {
            register: asyncTrue,
            setBadge: asyncTrue,
            remove: asyncTrue,
        },
        smartFolders: {
            registerFilterType: asyncTrue,
        },
    };
}

// ── Step 4: Load bundle in VM and call activate ─────────────────────

console.log('\n--- Bundle activation ---');

const sandbox = { globalThis: {}, console, setTimeout, clearTimeout, URL };
vm.createContext(sandbox);

try {
    vm.runInContext(bundle, sandbox);
} catch (err) {
    console.error('FAIL: VM execution of dist/main.js threw:', err.message);
    process.exit(1);
}

assert.equal(typeof sandbox.globalThis.activate, 'function', 'activate must be a function on globalThis');
assert.equal(typeof sandbox.globalThis.deactivate, 'function', 'deactivate must be a function on globalThis');
console.log('OK: activate and deactivate are functions on globalThis');

const mockCtx = buildMockCtx();
try {
    await sandbox.globalThis.activate(mockCtx);
} catch (err) {
    console.error('FAIL: activate(mockCtx) threw:', err.message);
    process.exit(1);
}
console.log('OK: activate(mockCtx) returned without throwing');

// ── Step 5: Verify bundle-level observable behavior ─────────────────
// After activation, check that the bundled code produced expected side
// effects through the mock ctx.

console.log('\n--- Bundle observable behavior ---');

// activation should have broadcast dependency statuses to panels
const depMsgs = panelMessages.filter((m) => m.msg.type === 'dependency-banner' || m.msg.type === 'dependency-status');
assert.ok(depMsgs.length > 0, 'activation must broadcast dependency status to panels');
console.log(`OK: ${depMsgs.length} dependency messages broadcast to panels`);

// activation should have broadcast a state-update
const stateMsgs = panelMessages.filter((m) => m.msg.type === 'state-update');
assert.ok(stateMsgs.length > 0, 'activation must broadcast state-update to panels');
console.log(`OK: ${stateMsgs.length} state-update messages broadcast`);

assert.deepEqual(actionRegistrations.map(({ definition }) => definition.id).sort(), [
    'space.appos.ytdlp:clear-completed',
    'space.appos.ytdlp:downloadUrl',
    'space.appos.ytdlp:open-download-panel',
    'space.appos.ytdlp:open-library-panel',
    'space.appos.ytdlp:paste-and-download',
    'space.appos.ytdlp:recheck-dependencies',
], 'successful real-bundle activation must register exactly the six qualified public actions');

// ── Step 6: Exercise bundled security module via message handlers ────
// Feed messages through the captured onWebPanelMessage handler to
// verify the bundled security/error logic works end-to-end.

console.log('\n--- Bundled security module (end-to-end) ---');

const downloadHandler = messageHandlers['download'];
assert.ok(downloadHandler, 'download panel message handler must be captured');
console.log('OK: download panel message handler captured');

// Test 1: Send a queue-download with blocked --exec flag through the
// bundled code. The bundled security module should reject it and
// produce an error toast.
const toastCountBefore = toastLog.length;
const panelCountBefore = panelMessages.length;

downloadHandler({
    data: {
        v: 1,
        type: 'queue-download',
        requestId: 'smoke-test-blocked-args',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        format: 'best',
        quality: 'best',
        advancedArgs: ['--exec', 'rm -rf /'],
    },
});

// The handler is async (runs via Promise.resolve().then(...)), so we
// need to yield to the microtask queue for it to complete.
await new Promise((r) => setTimeout(r, 50));

// The bundled preValidateEnqueueArgs should have caught --exec and
// produced both a toast error and an enqueue-ack with ok:false.
const blockedToasts = toastLog.slice(toastCountBefore);
const blockedAcks = panelMessages.slice(panelCountBefore).filter(
    (m) => m.msg.type === 'enqueue-ack' && m.msg.requestId === 'smoke-test-blocked-args',
);

assert.ok(
    blockedToasts.some((t) => t.kind === 'error'),
    'Bundled security module must reject --exec via toast error',
);
console.log('OK: bundled security module rejected --exec (toast error)');

assert.ok(
    blockedAcks.length > 0 && blockedAcks[0].msg.ok === false,
    'Bundled security module must return enqueue-ack ok:false for blocked args',
);
console.log('OK: bundled security module returned enqueue-ack ok:false');

// Test 2: Send a queue-download with an invalid URL (leading dash).
// The bundled URL validator should reject it.
const toastCountBefore2 = toastLog.length;
const panelCountBefore2 = panelMessages.length;

downloadHandler({
    data: {
        v: 1,
        type: 'queue-download',
        requestId: 'smoke-test-bad-url',
        url: '-malicious-flag',
        format: 'best',
        quality: 'best',
    },
});

await new Promise((r) => setTimeout(r, 50));

const badUrlToasts = toastLog.slice(toastCountBefore2);
const badUrlAcks = panelMessages.slice(panelCountBefore2).filter(
    (m) => m.msg.type === 'enqueue-ack' && m.msg.requestId === 'smoke-test-bad-url',
);

assert.ok(
    badUrlToasts.some((t) => t.kind === 'error'),
    'Bundled URL validator must reject dash-prefixed URL via toast error',
);
console.log('OK: bundled URL validator rejected dash-prefixed URL');

assert.ok(
    badUrlAcks.length > 0 && badUrlAcks[0].msg.ok === false,
    'Bundled URL validator must return enqueue-ack ok:false for bad URL',
);
console.log('OK: bundled URL validator returned enqueue-ack ok:false');

// Call deactivate
try {
    await sandbox.globalThis.deactivate();
} catch (err) {
    console.error('FAIL: deactivate() threw:', err.message);
    process.exit(1);
}
console.log('OK: deactivate() returned without throwing');

// ── Isolated real-bundle action / terminal-outcome fixtures ─────────
// Each fixture gets a fresh IIFE module graph. These adapters model only
// the host contract; no native shell, network, or notification is invoked.

function qualifyActionId(id) {
    return id.includes(':') ? id : `space.appos.ytdlp:${id}`;
}

function hostActionId(id) {
    assert.ok(typeof id === 'string' && !id.includes(':'), 'host ActionDefinition requires a local id before applying the plugin namespace');
    return `space.appos.ytdlp:${id}`;
}

const ACTION_IDS = [
    'recheck-dependencies', 'open-download-panel', 'open-library-panel',
    'clear-completed', 'paste-and-download', 'downloadUrl',
].map(qualifyActionId).sort();
const MEDIA_URL = 'https://www.youtube.com/watch?v=fixture-secret';
const OUTPUT_PATH = '/tmp/yt-dlp-smoke-test/private-media.mp4';
const REQUEST_MARKERS = ['fixture-secret', 'private-media', '/tmp/yt-dlp', 'proxy-secret', 'raw-secret'];
const clone = (value) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

async function until(predicate, label) {
    for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await tick();
    }
    assert.fail(`Fixture did not reach ${label}`);
}

function requestSnapshot(overrides = {}) {
    return {
        format: 'best', quality: 'best', outputDir: '/tmp/yt-dlp-smoke-test',
        filenameTemplate: '%(title)s.%(ext)s', archivePath: '/tmp/yt-dlp-smoke-test/.ytdlp-archive',
        tempDir: '/tmp/yt-dlp-smoke-test/.ytdlp-temp', ...overrides,
    };
}

function queueEntry(status, overrides = {}) {
    return {
        id: 'restored-entry', url: MEDIA_URL, title: 'private-media', status,
        progress: 0, speed: null, eta: null, errorCode: null, errorMessage: null,
        groupTag: null, groupLabel: null, attempt: 0, lastKnownPercent: null,
        createdAt: '2026-10-08T00:00:00.000Z', finalFilePath: null,
        finalFileUrl: null, libraryId: null, request: requestSnapshot(), ...overrides,
    };
}

function libraryEntry() {
    return {
        id: 'existing-library', sourceUrl: MEDIA_URL, fileUrl: `file://${OUTPUT_PATH}`,
        filePath: OUTPUT_PATH, title: 'private-media', fileExt: 'mp4', fileSize: 123,
        downloadedAt: '2026-10-08T00:00:00.000Z', favorite: false, request: requestSnapshot(),
    };
}

function fileInfo(url = `file://${OUTPUT_PATH}`) {
    return {
        url, name: 'private-media.mp4', size: 123, isDirectory: false,
        modificationDate: null, isHidden: false, fileExtension: 'mp4',
    };
}

function createFixture(options = {}) {
    const ctx = buildMockCtx();
    const handlers = new Map();
    const commands = new Map();
    const actions = new Map();
    const tokens = new Map();
    const registrations = [];
    const actionReceipts = [];
    const unregistered = [];
    const messages = [];
    const notifications = [];
    const notificationStates = [];
    const shellCalls = [];
    const downloadCalls = [];
    const metadataCalls = [];
    const logs = [];
    const effects = [];
    const cacheWrites = [];
    const savedCache = options.statefulCache ? new Map() : null;
    const dependencyCallbacks = new Set();
    let dependencyStatuses = [
        { id: 'yt-dlp', name: 'yt-dlp', satisfied: options.toolAvailable !== false },
        { id: 'ffmpeg', name: 'ffmpeg', satisfied: true },
    ];
    let rawState = { queue: [], library: [] };
    let registrationCount = 0;
    let terminalCancelSent = false;
    const localConsole = Object.fromEntries(['log', 'info', 'warn', 'error'].map((level) => [
        level, (...values) => logs.push({ level, text: values.map(String).join(' ') }),
    ]));
    const sandbox = { globalThis: {}, console: localConsole, URL };
    vm.createContext(sandbox);
    vm.runInContext(bundle, sandbox);

    for (const [key, value] of Object.entries(options.settings ?? {})) ctx.settings.set(key, value);
    ctx.cache.get = async (key) => {
        if (savedCache?.has(key)) return clone(savedCache.get(key));
        if (options.cacheGet) return options.cacheGet(key);
        if (key === 'ytdlp:queue') return options.queue ?? [];
        if (key === 'ytdlp:library') return options.library ?? [];
        if (key === 'ytdlp:initialized') return true;
        return null;
    };
    ctx.cache.set = async (key, value, writeOptions) => {
        cacheWrites.push({ key, value: clone(value), options: writeOptions });
        savedCache?.set(key, clone(value));
        return true;
    };
    ctx.feedback.toast = async (message, toastOptions) => effects.push({ type: 'toast', message, ...toastOptions });
    ctx.ui.postToWebPanel = (panelId, msg) => {
        if (msg.type === 'state-update') rawState = msg;
        messages.push({ panelId, msg: clone(msg) });
        const terminal = msg.type === 'state-update' && msg.queue.find(({ status }) => status === 'complete' || status === 'failed');
        if (options.cancelOnTerminal && terminal && !terminalCancelSent) {
            terminalCancelSent = true;
            handlers.get('download')?.({ data: { v: 1, type: 'cancel-download', id: terminal.id } });
        }
    };
    ctx.ui.onWebPanelMessage = (panelId, handler) => {
        handlers.set(panelId, handler);
    };
    ctx.ui.showPaneTab = (panelId, tabOptions) => effects.push({ type: 'pane', panelId, ...tabOptions });
    ctx.commands.register = (id, definition) => {
        commands.set(id, definition.handler);
    };
    ctx.lifecycle.getDependencyStatus = async () => dependencyStatuses;
    ctx.lifecycle.onDependencyStatusChanged = (handler) => {
        dependencyCallbacks.add(handler);
        return () => dependencyCallbacks.delete(handler);
    };
    ctx.lifecycle.recheckDependencies = async () => effects.push({ type: 'recheck' });
    ctx.workspaces.apply = async () => { effects.push({ type: 'workspace' }); return true; };
    ctx.clipboard.read = async () => options.clipboard ?? MEDIA_URL;
    ctx.fileOps.createDirectory = async (...args) => options.createDirectory?.(...args);
    ctx.fileOps.getFileInfo = async (url) => {
        metadataCalls.push(url);
        return options.getFileInfo ? options.getFileInfo(url) : fileInfo(url);
    };
    ctx.shell.execute = async (opts) => {
        shellCalls.push(opts);
        if (options.shell) return options.shell(opts);
        if (opts.args.includes('--dump-single-json')) {
            return { exitCode: 0, stdout: JSON.stringify(options.playlist ?? {
                id: 'fixture-playlist', title: 'private-media playlist', playlist_count: 2,
                entries: [{ id: 'first', ie_key: 'Youtube' }, { id: 'second', ie_key: 'Youtube' }],
            }), stderr: '' };
        }
        if (opts.args.includes('--dump-json')) {
            return { exitCode: 0, stdout: JSON.stringify({ id: 'fixture', title: 'private-media', webpage_url: MEDIA_URL }), stderr: '' };
        }
        return executeDownload(opts);
    };
    async function executeDownload(opts) {
        downloadCalls.push(opts);
        if (options.download) return options.download(opts, downloadCalls.length);
        return { exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' };
    }
    ctx.ui.pipeShellToWebPanel = async (_panelId, opts) => executeDownload(opts);

    async function register(definition, handler, kind) {
        registrationCount++;
        if (options.registrationGate && registrationCount === options.registrationGate.at) {
            await options.registrationGate.pending.promise;
        }
        if (registrationCount === options.rejectRegistrationAt) throw new Error('raw-secret registration rejected');
        const id = hostActionId(definition.id);
        assert.ok(!actions.has(id), `host rejects duplicate action registration: ${id}`);
        assert.ok(['read', 'write', 'external', 'destructive'].includes(definition.risk), 'actions require explicit host risk');
        assert.ok(typeof (definition.displayName ?? definition.title) === 'string', 'actions require a display name');
        if (kind === 'direct') {
            assert.equal(definition.inputSchema?.type, 'object', 'direct action has an object schema');
            assert.equal(definition.inputSchema?.additionalProperties, false, 'direct schema forbids extra fields');
            assert.deepEqual(Array.from(definition.inputSchema.required ?? []), ['url'], 'direct schema requires url');
            assert.equal(definition.inputSchema.properties?.url?.type, 'string');
            assert.equal(definition.inputSchema.properties?.format?.type, 'string');
            assert.equal(definition.inputSchema.properties?.quality?.type, 'string');
            assert.equal(definition.outputSchema?.type, 'object');
            assert.equal(definition.outputSchema?.additionalProperties, false);
            assert.deepEqual(Array.from(definition.outputSchema?.required ?? []), ['enqueuedIds']);
            assert.equal(definition.outputSchema.properties?.enqueuedIds?.type, 'array');
            assert.equal(definition.outputSchema.properties?.enqueuedIds?.items?.type, 'string');
            assert.ok(definition.visibility?.length > 0, 'direct action has explicit visibility');
            assert.ok(definition.visibility.every((value) => ['palette', 'api', 'agent', 'automation'].includes(value)), 'visibility uses host vocabulary');
        }
        const token = `fixture-action-${registrationCount}`;
        actions.set(id, { definition, handler });
        tokens.set(token, id);
        registrations.push({ id, token, kind, definition });
        return token;
    }
    ctx.actions = options.missingActions ? undefined : {
        register: (definition, handler) => register(definition, handler, 'direct'),
        registerFromCommand: (commandId, metadata) => register({
            inputSchema: {}, visibility: ['palette'], approval: 'auto',
            ...metadata, id: metadata.id ?? commandId,
        }, async () => {
            const localId = commandId.split(':').at(-1);
            const handler = commands.get(localId);
            assert.ok(handler, `command adapter must resolve ${localId}`);
            await handler();
            return null;
        }, 'command'),
        unregister: async (token) => {
            unregistered.push(token);
            const id = tokens.get(token);
            if (id) actions.delete(id);
            tokens.delete(token);
        },
    };
    ctx.notifications = options.missingNotifications ? undefined : {
        emit: async (params) => {
            const allowed = new Set(['level', 'title', 'body', 'category', 'threadIdentifier']);
            assert.ok(Object.keys(params).every((key) => allowed.has(key)), 'notification uses supported host keys');
            assert.ok(['debug', 'info', 'warning', 'critical'].includes(params.level), 'notification uses a host level');
            assert.equal(typeof params.title, 'string');
            assert.equal(typeof params.body, 'string');
            notifications.push(clone(params));
            notificationStates.push(clone(rawState));
            if (options.rejectNotification) throw new Error('raw-secret notification delivery rejected');
            return { id: `fixture-notification-${notifications.length}` };
        },
    };
    if (options.missingActionMethod && ctx.actions) delete ctx.actions[options.missingActionMethod];
    if (options.missingEmit && ctx.notifications) delete ctx.notifications.emit;

    function validateHostSchema(action, input) {
        const definition = action.definition.inputSchema;
        if (definition?.type !== 'object') return;
        assert.ok(input && typeof input === 'object' && !Array.isArray(input), 'host schema rejects non-object input');
        for (const required of definition.required ?? []) assert.ok(Object.hasOwn(input, required), 'host schema rejects missing required input');
        for (const [key, value] of Object.entries(input)) {
            const property = definition.properties?.[key];
            assert.ok(property, 'host schema rejects extra input');
            assert.equal(typeof value, property.type, 'host schema rejects coercible input');
            if (property.enum) assert.ok(property.enum.includes(value), 'host schema rejects unsupported enum input');
        }
    }
    async function invokeViaHost(id, input = {}, source = 'plugin') {
        const actionId = qualifyActionId(id);
        const action = actions.get(actionId);
        assert.ok(action, 'host pipeline rejects an unknown action');
        assert.equal(source, 'plugin', 'this invoker fixture models the default plugin source');
        assert.ok(action.definition.visibility.includes('api'), 'host visibility rejects plugin invocation without api');
        validateHostSchema(action, input);
        const receipt = {
            receiptId: `fixture-receipt-${actionReceipts.length + 1}`, actionId, source,
            startedAt: new Date().toISOString(), completedAt: '', result: { kind: 'succeeded' },
        };
        try {
            effects.push({ type: 'action-handler', id });
            await action.handler({ invocationId: receipt.receiptId, source, input });
        } catch (error) {
            receipt.result = { kind: 'failed', error: String(error) };
        }
        receipt.completedAt = new Date().toISOString();
        actionReceipts.push(receipt);
        return receipt;
    }
    if (ctx.actions) ctx.actions.invoke = invokeViaHost;

    return {
        ctx, sandbox, handlers, actions, registrations, actionReceipts, unregistered, messages, notifications,
        notificationStates, shellCalls, downloadCalls, metadataCalls, effects, logs, cacheWrites,
        state: () => rawState,
        setToolAvailable: (available) => {
            dependencyStatuses = dependencyStatuses.map((status) => status.name === 'yt-dlp'
                ? { ...status, satisfied: available } : status);
            for (const callback of dependencyCallbacks) callback(dependencyStatuses);
        },
        activate: async () => { await sandbox.globalThis.activate(ctx); await tick(); },
        deactivate: () => sandbox.globalThis.deactivate(),
        invokeHandler: async (id, input, schema = false) => {
            const action = actions.get(qualifyActionId(id));
            assert.ok(action, `registered action ${id} must remain callable`);
            if (schema) validateHostSchema(action, input);
            effects.push({ type: 'action-handler', id });
            return action.handler({ invocationId: 'fixture-invocation', source: 'plugin', input });
        },
        send: async (type, fields = {}) => {
            const handler = handlers.get('download');
            assert.ok(handler, 'download handler must exist');
            handler({ data: { v: 1, type, ...fields } });
            await tick();
        },
    };
}

function assertTerminalNotification(fixture, status, count = 1) {
    assert.equal(fixture.notifications.length, count, 'one delivery per committed terminal transition');
    const notification = fixture.notifications.at(-1);
    assert.equal(notification.category, status === 'complete' ? 'download.complete' : 'download.failed');
    assert.equal(notification.title, status === 'complete' ? 'Download complete' : 'Download failed');
    assert.equal(notification.level, status === 'complete' ? 'info' : 'warning');
    assert.equal(notification.threadIdentifier, 'space.appos.ytdlp.downloads');
    for (const marker of REQUEST_MARKERS) assert.ok(!notification.body.includes(marker), `notification body excludes ${marker}`);
    assert.ok(!/https?:\/\/|file:\/\/|--[a-z]|stderr|\.mp4/i.test(notification.body), 'notification body contains only a safe outcome label');
    assert.ok(fixture.notificationStates.at(-1).queue.some((entry) => entry.status === status), 'delivery follows committed terminal state');
}

async function enqueueViaPanel(fixture) {
    await fixture.send('queue-download', { requestId: 'fixture-enqueue', url: MEDIA_URL, format: 'best', quality: 'best' });
    await until(() => fixture.state().queue.length > 0, 'queue admission');
    return fixture.state().queue[0].id;
}

async function assertPanelHandlerInert(fixture) {
    if (!fixture.handlers.has('download')) return;
    const before = clone(fixture.state());
    const calls = fixture.downloadCalls.length;
    await fixture.send('queue-download', { requestId: 'disposed-enqueue', url: MEDIA_URL, format: 'best', quality: 'best' });
    assert.deepEqual(clone(fixture.state()), before, 'disposed panel callback cannot mutate state');
    assert.equal(fixture.downloadCalls.length, calls, 'disposed panel callback cannot execute downloads');
}

const REVIEW_REGRESSIONS = [
    ...[true, false].map((rejectRegistration) => ({
        name: rejectRegistration ? 'restore waits for successful registration' : 'restore starts after successful registration',
        run: async (make) => {
            const restoredQueue = deferred();
            const registration = deferred();
            const fixture = make({
                cacheGet: (key) => key === 'ytdlp:queue' ? restoredQueue.promise : null,
                registrationGate: { at: 3, pending: registration }, rejectRegistrationAt: rejectRegistration ? 3 : undefined,
            });
            const activation = fixture.activate().then(() => null, (error) => error);
            try {
                await until(() => fixture.registrations.length === 2, 'registration held before activation success');
                restoredQueue.resolve([queueEntry('queued')]);
                await tick();
                await tick();
                const whilePending = { executions: fixture.downloadCalls.length, notifications: fixture.notifications.length };
                registration.resolve();
                const error = await activation;
                if (rejectRegistration) assert.ok(error, 'required registration rejection rejects activation');
                else {
                    assert.equal(error, null, 'successful registration finishes activation');
                    await until(() => fixture.state().queue[0]?.status === 'complete', 'restored download after successful activation');
                }
                assert.deepEqual({
                    whilePending,
                    afterRegistration: { executions: fixture.downloadCalls.length, notifications: fixture.notifications.length },
                }, {
                    whilePending: { executions: 0, notifications: 0 },
                    afterRegistration: { executions: rejectRegistration ? 0 : 1, notifications: rejectRegistration ? 0 : 1 },
                }, 'restored download waits for successful activation and remains silent after registration rejection');
                assert.equal(fixture.actions.size, rejectRegistration ? 0 : 6);
            } finally {
                restoredQueue.resolve(null);
                registration.resolve();
                await activation;
            }
        },
    })),
    {
        name: 'clear preserves retained queue until current state ready',
        run: async (make) => {
            const first = make({ queue: [queueEntry('complete'), queueEntry('failed', { id: 'retained-failed' })] });
            await first.activate();
            const heldQueue = deferred();
            const next = make({ toolAvailable: false, cacheGet: (key) => key === 'ytdlp:queue' ? heldQueue.promise : null });
            const activation = first.sandbox.globalThis.activate(next.ctx);
            try {
                await activation;
                await tick();
                const retained = clone(next.state().queue);
                assert.equal(retained.length, 2, 'held restore exposes the retained terminal queue surface');
                const error = await next.invokeHandler('clear-completed').then(() => null, (value) => value);
                const preserved = JSON.stringify(clone(next.state().queue)) === JSON.stringify(retained);
                if (error) assert.ok(!REQUEST_MARKERS.some((marker) => String(error).includes(marker)), 'unready clear error is sanitized');
                heldQueue.resolve(retained);
                await tick();
                await tick();
                await next.invokeHandler('clear-completed');
                assert.deepEqual({
                    earlyRejected: !!error, queuePreserved: preserved,
                    laterClearedWithoutTool: next.state().queue.length === 0,
                    notifications: next.notifications.length,
                }, {
                    earlyRejected: true, queuePreserved: true, laterClearedWithoutTool: true, notifications: 0,
                }, 'clear waits for current owned state and remains available without yt-dlp afterward');
            } finally {
                heldQueue.resolve(null);
                await activation.catch(() => {});
            }
        },
    },
    ...['probe', 'playlist-probe', 'ensure-directory'].map((phase) => ({
        name: `dependency loss during ${phase} rejects admission`,
        run: async (make) => {
            const pending = deferred();
            let directoryCalls = 0;
            const hasShellProbe = phase !== 'ensure-directory';
            const requestedUrl = phase === 'playlist-probe' ? 'https://www.youtube.com/playlist?list=fixture-secret' : MEDIA_URL;
            const pendingResult = phase === 'probe'
                ? { exitCode: 0, stdout: JSON.stringify({ id: 'fixture', title: 'private-media', webpage_url: MEDIA_URL }), stderr: '' }
                : phase === 'playlist-probe'
                    ? { exitCode: 0, stdout: JSON.stringify({ id: 'dependency-list', title: 'private-media', playlist_count: 1, entries: [{ id: 'fixture', ie_key: 'Youtube' }] }), stderr: '' }
                    : undefined;
            const fixture = make(hasShellProbe ? {
                shell: () => pending.promise,
            } : {
                createDirectory: async () => {
                    directoryCalls++;
                    if (directoryCalls === 2) await pending.promise;
                },
            });
            await fixture.activate();
            const invocation = fixture.invokeHandler('downloadUrl', { url: requestedUrl }).then(
                (result) => ({ result, error: null }), (error) => ({ result: null, error }),
            );
            try {
                await until(() => hasShellProbe ? fixture.shellCalls.length === 1 : directoryCalls === 2, `pending ${phase} admission`);
                fixture.setToolAvailable(false);
                pending.resolve(pendingResult);
                const outcome = await invocation;
                await tick();
                const rejectedState = {
                    rejected: !!outcome.error, queue: fixture.state().queue.length,
                    downloads: fixture.downloadCalls.length, notifications: fixture.notifications.length,
                };
                if (outcome.error) assert.ok(!REQUEST_MARKERS.some((marker) => String(outcome.error).includes(marker)), 'dependency admission failure is sanitized');
                fixture.setToolAvailable(true);
                await fixture.send('pause-queue');
                const recovered = await fixture.invokeHandler('downloadUrl', { url: requestedUrl });
                assert.equal(recovered.enqueuedIds.length, 1, 'unavailable to available transition restores download admission');
                assert.deepEqual(rejectedState, { rejected: true, queue: 0, downloads: 0, notifications: 0 },
                    'dependency loss at an awaited boundary cannot admit or execute a download');
            } finally {
                pending.resolve(pendingResult);
                await invocation;
            }
        },
    })),
    {
        name: 'dependency loss fences next queued item until restored',
        run: async (make) => {
            const firstAttempt = deferred();
            const secondAttempt = deferred();
            const fixture = make({
                queue: [queueEntry('queued'), queueEntry('queued', { id: 'next-queued-entry', url: 'https://vimeo.com/next-fixture' })],
                download: (_opts, attempt) => attempt === 1 ? firstAttempt.promise : secondAttempt.promise,
            });
            const completed = { exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' };
            try {
                await fixture.activate();
                await until(() => fixture.downloadCalls.length === 1, 'first restored queue executor');
                fixture.setToolAvailable(false);
                firstAttempt.resolve(completed);
                await until(() => fixture.state().queue[0]?.status === 'complete', 'truthful first completion after dependency loss');
                await tick();
                await tick();
                const whileUnavailable = {
                    executions: fixture.downloadCalls.length,
                    nextStatus: fixture.state().queue[1]?.status,
                    library: fixture.state().library.length, notifications: fixture.notifications.length,
                };
                fixture.setToolAvailable(true);
                await until(() => fixture.downloadCalls.length === 2, 'next executor after dependency restore');
                secondAttempt.resolve(completed);
                await until(() => fixture.state().queue[1]?.status === 'complete', 'second completion after dependency restore');
                assert.deepEqual(whileUnavailable, { executions: 1, nextStatus: 'queued', library: 1, notifications: 1 },
                    'dependency loss allows the active result to commit and prevents the next queued execution');
                assert.equal(fixture.state().library.length, 2);
                assertTerminalNotification(fixture, 'complete', 2);
            } finally {
                firstAttempt.resolve(completed);
                secondAttempt.resolve(completed);
                await tick();
            }
        },
    },
];

async function assertOwnedQueueFlush(fixture, activeFixture = fixture) {
    const expectedQueue = clone(fixture.state().queue);
    const writesBeforeFlush = fixture.cacheWrites.length;
    await activeFixture.deactivate();
    const queueFlushes = fixture.cacheWrites.slice(writesBeforeFlush).filter(({ key }) => key === 'ytdlp:queue');
    assert.equal(queueFlushes.length, 1, 'deactivation flushes the current owner queue through cache.set');
    assert.deepEqual(queueFlushes[0].value, expectedQueue, 'owned flush saves the final queue state');
    assert.deepEqual(clone(queueFlushes[0].options), { persist: true }, 'owned queue flush requests host persistence');
    assert.deepEqual(await fixture.ctx.cache.get('ytdlp:queue'), expectedQueue, 'actual saved queue reads back through the cache adapter');
}

const RETAINED_STATE_REGRESSIONS = [
    ...[['cancel-download', 'queued'], ['retry-download', 'failed'], ['clear-completed', 'complete']].map(([type, status]) => ({
        name: `${type} refuses retained state before restoration`,
        run: async (make) => {
            const id = `retained-${status}`;
            const first = make({ statefulCache: true, toolAvailable: false, queue: [queueEntry(status, { id })] });
            await first.activate();
            const heldQueue = deferred();
            const next = make({ statefulCache: true, toolAvailable: false, cacheGet: (key) => key === 'ytdlp:queue' ? heldQueue.promise : null });
            const activation = first.sandbox.globalThis.activate(next.ctx);
            try {
                await activation;
                await tick();
                const retained = clone(next.state().queue);
                assert.equal(retained.length, 1, 'held restoration exposes the retained row');
                assert.equal(retained[0].status, status);
                assert.deepEqual(await first.ctx.cache.get('ytdlp:queue'), retained, 'previous owner flushed its retained row before reactivation');
                const before = {
                    effects: next.effects.length, logs: next.logs.length, messages: next.messages.length,
                    firstCacheWrites: first.cacheWrites.length, nextCacheWrites: next.cacheWrites.length,
                };
                await next.send(type, { id });
                const refusalEffects = next.effects.slice(before.effects);
                const refusalLogs = next.logs.slice(before.logs);
                const whileHeld = {
                    refused: refusalEffects.some((effect) => effect.type === 'toast' && effect.message === 'Download state is not ready.') ||
                        refusalLogs.some(({ text }) => text.includes(`Handler "${type}" failed`)),
                    queuePreserved: JSON.stringify(clone(next.state().queue)) === JSON.stringify(retained),
                    savedQueuePreserved: [...first.cacheWrites.slice(before.firstCacheWrites), ...next.cacheWrites.slice(before.nextCacheWrites)]
                        .every(({ key, value }) => key !== 'ytdlp:queue' || JSON.stringify(value) === JSON.stringify(retained)) &&
                        JSON.stringify(await first.ctx.cache.get('ytdlp:queue')) === JSON.stringify(retained),
                    reportedCancelled: next.messages.slice(before.messages).some(({ msg }) => msg.type === 'download-status' && msg.id === id && msg.status === 'cancelled'),
                    executions: next.downloadCalls.length, notifications: next.notifications.length,
                };
                for (const text of [...refusalLogs.map(({ text }) => text), ...refusalEffects.map(({ message }) => message ?? '')]) {
                    assert.ok(!REQUEST_MARKERS.some((marker) => text.includes(marker)), 'retained-state refusal is sanitized');
                }
                const messagesBeforeRestore = next.messages.length;
                heldQueue.resolve(clone(retained));
                await until(() => next.messages.slice(messagesBeforeRestore).some(({ msg }) => msg.type === 'state-update'), 'current owned restoration completed');
                await next.send(type, { id });
                assert.equal(next.downloadCalls.length, 0, 'ready queue mutation does not execute without yt-dlp');
                assert.equal(next.notifications.length, 0, 'ready queued cancel/clear/retry stays silent');
                if (type === 'retry-download') {
                    assert.equal(next.state().queue[0]?.status, 'queued', 'ready retry can queue while the tool is unavailable');
                    assert.deepEqual(clone(next.state().queue[0].request), retained[0].request, 'ready retry preserves the request');
                    next.setToolAvailable(true);
                    await until(() => next.state().queue[0]?.status === 'complete', 'retried execution after tool return');
                    assert.equal(next.downloadCalls.length, 1);
                    assertTerminalNotification(next, 'complete');
                } else {
                    assert.equal(next.state().queue.length, 0, 'ready cancel/clear works while the tool is unavailable');
                }
                await assertOwnedQueueFlush(next, first);
                assert.deepEqual(await first.ctx.cache.get('ytdlp:queue'), retained, 'current-owner mutation never alters the previous owner saved queue');
                assert.deepEqual(whileHeld, {
                    refused: true, queuePreserved: true, savedQueuePreserved: true, reportedCancelled: false, executions: 0, notifications: 0,
                }, 'unrestored retained state cannot report a successful mutation');
            } finally {
                heldQueue.resolve(null);
                await activation.catch(() => {});
            }
        },
    })),
    {
        name: 'active cancellation remains available after dependency loss',
        run: async (make) => {
            const attempt = deferred();
            const fixture = make({ statefulCache: true, download: () => attempt.promise });
            const completed = { exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' };
            try {
                await fixture.activate();
                const id = await enqueueViaPanel(fixture);
                await until(() => fixture.downloadCalls.length === 1, 'active attempt before dependency loss');
                fixture.setToolAvailable(false);
                await fixture.send('cancel-download', { id });
                assert.equal(fixture.state().queue[0].status, 'cancelled', 'dependency loss must not prevent active cancellation');
                attempt.resolve(completed);
                await tick();
                await tick();
                assert.equal(fixture.state().queue[0].status, 'cancelled');
                assert.equal(fixture.state().library.length, 0);
                assert.equal(fixture.notifications.length, 0, 'cancelled active work stays silent after late success');
                await assertOwnedQueueFlush(fixture);
            } finally {
                attempt.resolve(completed);
                await tick();
            }
        },
    },
];

async function runReviewRegressions(make) {
    for (const regression of REVIEW_REGRESSIONS) await regression.run(make);
    for (const regression of RETAINED_STATE_REGRESSIONS) await regression.run(make);
    console.log('OK: review regressions for activation success, clear readiness and dependency drift');
}

async function runContractFixtures() {
    console.log('\n--- Real-bundle launch action and terminal contracts ---');
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const fixtures = [];
    const make = (options) => { const fixture = createFixture(options); fixtures.push(fixture); return fixture; };
    try {
        const manifest = JSON.parse(await fs.readFile(path.resolve(__dirname, '..', 'plugin.json'), 'utf8'));
        assert.equal(manifest.minHostVersion, '1.0.0', 'manifest retains the AppOS launch host version declaration');
        for (const permission of ['actions.register', 'actions.invoke', 'notifications.emit']) assert.ok(manifest.permissions.includes(permission), `manifest requires ${permission}`);
        assert.deepEqual(manifest.dependencies.plugins, [{ id: 'space.appos.core.notifications', minVersion: '1.0.0', required: true }]);
        assert.deepEqual(manifest.shellCommands, ['yt-dlp', 'ffmpeg'], 'external-tool shell policy is preserved');
        assert.deepEqual(manifest.dependencies.system.map(({ name, required }) => ({ name, required })), [
            { name: 'yt-dlp', required: true }, { name: 'ffmpeg', required: false },
        ], 'system dependency policy is preserved');

        await runReviewRegressions(make);

        const actionFixture = make({ settings: { defaultFormat: 'webm', defaultQuality: '720p' } });
        await actionFixture.activate();
        assert.deepEqual([...actionFixture.actions.keys()].sort(), ACTION_IDS);
        assert.equal(actionFixture.registrations.filter(({ kind }) => kind === 'command').length, 5);
        assert.equal(actionFixture.registrations.filter(({ kind }) => kind === 'direct').length, 1);
        assert.ok(actionFixture.registrations.filter(({ kind }) => kind === 'command')
            .every(({ definition }) => definition.visibility.includes('palette') && definition.visibility.includes('api')),
            'all five command adapters support palette and default plugin invocation');
        await actionFixture.invokeHandler('recheck-dependencies', { ignored: true });
        assert.equal(actionFixture.effects.filter(({ type }) => type === 'recheck').length, 1);
        const hostSuccess = await actionFixture.ctx.actions.invoke('recheck-dependencies');
        assert.equal(hostSuccess.source, 'plugin');
        assert.equal(hostSuccess.result.kind, 'succeeded');
        assert.ok(!Object.hasOwn(hostSuccess, 'output'), 'host receipt does not expose handler output');
        const recheckAction = actionFixture.actions.get(qualifyActionId('recheck-dependencies'));
        const previousVisibility = recheckAction.definition.visibility;
        recheckAction.definition.visibility = ['palette'];
        const beforeVisibilityHandlers = actionFixture.effects.filter(({ type }) => type === 'action-handler').length;
        const beforeVisibilityReceipts = actionFixture.actionReceipts.length;
        await assert.rejects(() => actionFixture.ctx.actions.invoke('recheck-dependencies'), /host visibility rejects/);
        assert.equal(actionFixture.effects.filter(({ type }) => type === 'action-handler').length, beforeVisibilityHandlers);
        assert.equal(actionFixture.actionReceipts.length, beforeVisibilityReceipts, 'visibility rejection precedes receipt creation');
        recheckAction.definition.visibility = previousVisibility;
        for (const [id, panelId, pane] of [['open-download-panel', 'download', 'left'], ['open-library-panel', 'library', 'right']]) {
            await actionFixture.invokeHandler(id);
            assert.ok(actionFixture.effects.some((effect) => effect.type === 'pane' && effect.panelId === panelId && effect.pane === pane));
        }
        await actionFixture.send('pause-queue');
        const admitted = await actionFixture.invokeHandler('downloadUrl', { url: MEDIA_URL }, true);
        assert.equal(admitted.enqueuedIds.length, 1);
        assert.equal(actionFixture.state().queue[0].id, admitted.enqueuedIds[0]);
        assert.equal(actionFixture.state().queue[0].request.format, 'webm');
        assert.equal(actionFixture.state().queue[0].request.quality, '720p');
        await actionFixture.invokeHandler('downloadUrl', { url: 'https://vimeo.com/explicit', format: 'mp3', quality: '1080p' }, true);
        assert.equal(actionFixture.state().queue.at(-1).request.format, 'mp3');
        assert.equal(actionFixture.state().queue.at(-1).request.quality, '1080p');
        const beforeInvalid = clone(actionFixture.state().queue);
        const shellCount = actionFixture.shellCalls.length;
        for (const input of [null, [], {}, { url: 123 }, { url: MEDIA_URL, format: 123 }, { url: MEDIA_URL, quality: null },
            { url: MEDIA_URL, advancedArgs: ['--exec'] }, { url: MEDIA_URL, outputDir: '/tmp' },
            { url: MEDIA_URL, format: 'unsupported' }, { url: '-raw-secret' }, { url: 'javascript:raw-secret' }]) {
            await assert.rejects(() => actionFixture.invokeHandler('downloadUrl', input),
                (error) => !REQUEST_MARKERS.some((marker) => String(error).includes(marker)),
                'direct handler rejects invalid input with a sanitized error even without the host schema');
        }
        const handlerCalls = actionFixture.effects.filter(({ type }) => type === 'action-handler').length;
        await assert.rejects(() => actionFixture.invokeHandler('downloadUrl', { url: MEDIA_URL, extra: true }, true), /host schema rejects extra/);
        assert.equal(actionFixture.effects.filter(({ type }) => type === 'action-handler').length, handlerCalls, 'schema rejection precedes handler execution');
        const receiptsBeforeSchema = actionFixture.actionReceipts.length;
        await assert.rejects(() => actionFixture.ctx.actions.invoke('downloadUrl', { url: MEDIA_URL, extra: true }), /host schema rejects extra/);
        assert.equal(actionFixture.actionReceipts.length, receiptsBeforeSchema, 'host schema rejection creates no action receipt');
        assert.equal(actionFixture.effects.filter(({ type }) => type === 'action-handler').length, handlerCalls);
        const invalidUrlReceipt = await actionFixture.ctx.actions.invoke('downloadUrl', { url: '-raw-secret' });
        assert.equal(invalidUrlReceipt.result.kind, 'failed', 'handler rejection resolves with the host failed outcome');
        assert.ok(!invalidUrlReceipt.result.error.includes('raw-secret'));
        assert.ok(!Object.hasOwn(invalidUrlReceipt, 'output'));
        assert.deepEqual(clone(actionFixture.state().queue), beforeInvalid);
        assert.equal(actionFixture.shellCalls.length, shellCount, 'invalid input never reaches probes or shell');
        await actionFixture.invokeHandler('paste-and-download');
        assert.equal(actionFixture.state().queue.length, 3, 'legacy clipboard command keeps queue behavior');
        await actionFixture.invokeHandler('clear-completed');
        assert.equal(actionFixture.state().queue.length, 3, 'clear-completed preserves queued entries');
        const writesBeforeDeactivate = actionFixture.cacheWrites.length;
        await actionFixture.deactivate();
        assert.equal(actionFixture.actions.size, 0, 'deactivation unregisters all opaque action tokens');
        assert.deepEqual(actionFixture.cacheWrites.slice(writesBeforeDeactivate).map(({ key }) => key).sort(),
            ['ytdlp:history', 'ytdlp:library', 'ytdlp:queue'], 'ordinary deactivation flushes all three owned state shards');

        for (const options of [{ toolAvailable: false }, { settings: { outputDir: 'relative' } },
            { settings: { filenameTemplate: '../raw-secret' } }, { createDirectory: async () => { throw new Error('raw-secret output failure'); } }]) {
            const fixture = make(options);
            await fixture.activate();
            assert.equal(fixture.actions.size, 6, 'recovery actions survive unavailable download admission');
            await assert.rejects(() => fixture.invokeHandler('downloadUrl', { url: MEDIA_URL }), (error) => !String(error).includes('raw-secret'));
            const failedReceipt = await fixture.ctx.actions.invoke('downloadUrl', { url: MEDIA_URL });
            assert.equal(failedReceipt.result.kind, 'failed', 'admission rejection resolves as a failed host receipt');
            assert.ok(!failedReceipt.result.error.includes('raw-secret'));
            assert.equal(fixture.state().queue.length, 0);
            assert.equal(fixture.shellCalls.length, 0, 'admission guards run before metadata or download');
        }
        for (const options of [{ missingActions: true }, { missingActionMethod: 'registerFromCommand' },
            { missingNotifications: true }, { missingEmit: true }, { rejectRegistrationAt: 3 }]) {
            const fixture = make(options);
            await assert.rejects(() => fixture.activate());
            assert.equal(fixture.actions.size, 0, 'registration failure cleans partial action registrations');
            await assertPanelHandlerInert(fixture);
        }
        const repeated = make();
        await repeated.activate();
        await repeated.activate();
        assert.deepEqual([...repeated.actions.keys()].sort(), ACTION_IDS, 'repeated activation converges to six actions');
        assert.equal(repeated.unregistered.length, 6, 'repeated activation disposes prior action tokens');

        const heldCache = deferred();
        const heldRestore = make({ cacheGet: () => heldCache.promise });
        let heldActivationFinished = false;
        let heldActivationError;
        const heldActivation = heldRestore.activate().then(
            () => { heldActivationFinished = true; },
            (error) => { heldActivationError = error; },
        );
        try {
            await until(() => heldActivationFinished || heldActivationError, 'activation without waiting for held cache');
            assert.equal(heldActivationError, undefined);
            assert.equal(heldRestore.actions.size, 6, 'held cache preserves six recovery actions');
            assert.ok(heldRestore.handlers.has('download') && heldRestore.handlers.has('library'), 'held cache preserves both UI panels');
            assert.equal(heldRestore.ctx.settings.get('outputDir'), '/tmp/yt-dlp-smoke-test', 'held cache preserves configured absolute output');
            await assert.rejects(() => heldRestore.invokeHandler('downloadUrl', { url: MEDIA_URL }));
            assert.equal(heldRestore.state().queue.length, 0);
            assert.equal(heldRestore.shellCalls.length, 0, 'unready owned state cannot reach a URL probe');

            const newerRestore = make({ queue: [queueEntry('complete', { id: 'newer-restored-entry' })] });
            await heldRestore.sandbox.globalThis.activate(newerRestore.ctx);
            await tick();
            assert.equal(heldRestore.actions.size, 0, 'new activation disposes previous action handles');
            assert.equal(newerRestore.actions.size, 6);
            heldCache.resolve([queueEntry('complete', { id: 'stale-restored-entry' })]);
            await heldActivation;
            await tick();
            assert.deepEqual(Array.from(newerRestore.state().queue, ({ id }) => id), ['newer-restored-entry'], 'stale restore cannot overwrite newer activation state');
            assert.equal(newerRestore.notifications.length, 0, 'restoring current or stale terminal entries stays silent');
        } finally {
            heldCache.resolve(null);
            await heldActivation;
        }
        const deactivatedCache = deferred();
        const heldDeactivation = make({ cacheGet: () => deactivatedCache.promise });
        await heldDeactivation.activate();
        await heldDeactivation.deactivate();
        assert.equal(heldDeactivation.actions.size, 0, 'held restoration does not block action teardown');
        deactivatedCache.resolve([queueEntry('complete', { id: 'deactivated-stale-entry' })]);
        await tick();
        await assertPanelHandlerInert(heldDeactivation);
        assert.equal(heldDeactivation.state().queue.length, 0, 'deactivated restore cannot admit stale queue state');
        assert.ok(heldDeactivation.cacheWrites.every(({ key, value }) => key !== 'ytdlp:queue' || !value.some(({ id }) => id === 'deactivated-stale-entry')),
            'deactivated restore cannot persist stale queue state');
        const rejectedCache = make({ cacheGet: async () => { throw new Error('raw-secret cache failure'); } });
        await rejectedCache.activate();
        assert.equal(rejectedCache.actions.size, 6, 'current cache rejection preserves recovery UI/actions');
        await rejectedCache.send('pause-queue');
        assert.equal((await rejectedCache.invokeHandler('downloadUrl', { url: MEDIA_URL })).enqueuedIds.length, 1, 'current cache rejection recovers with an empty owned state');

        const registrationGate = { at: 3, pending: deferred() };
        const pendingRegistration = make({ registrationGate });
        const activating = pendingRegistration.activate();
        const activationOutcome = activating.then(() => null, (error) => error);
        await until(() => pendingRegistration.registrations.length === 2, 'pending action registration');
        const deactivating = pendingRegistration.deactivate();
        registrationGate.pending.resolve();
        await Promise.all([activationOutcome, deactivating]);
        assert.equal(pendingRegistration.actions.size, 0, 'deactivation fences delayed registration');
        await assertPanelHandlerInert(pendingRegistration);

        const pendingProbe = deferred();
        const handlerFixture = make({ shell: () => pendingProbe.promise });
        await handlerFixture.activate();
        const invoking = handlerFixture.invokeHandler('downloadUrl', { url: MEDIA_URL });
        const invocationOutcome = invoking.then(() => null, (error) => error);
        await until(() => handlerFixture.shellCalls.length > 0, 'pending URL probe');
        await handlerFixture.deactivate();
        pendingProbe.resolve({ exitCode: 0, stdout: JSON.stringify({ id: 'fixture', title: 'private-media', webpage_url: MEDIA_URL }), stderr: '' });
        assert.ok(await invocationOutcome, 'stale direct handler rejects after deactivation');
        assert.equal(handlerFixture.state().queue.length, 0, 'stale handler cannot enqueue');

        for (const [playlist, expectedCount] of [
            [{ id: 'list', playlist_count: 2, entries: [{ id: 'first', ie_key: 'Youtube' }, { id: 'second', ie_key: 'Youtube' }] }, 2],
            [{ id: 'oversized', playlist_count: 501, entries: [{ id: 'first', ie_key: 'Youtube' }] }, 0],
            [{ id: 'empty', playlist_count: 0, entries: [] }, 0],
            [{ id: 'unresolved', playlist_count: 1, entries: [{ id: 'raw-secret' }] }, 0],
        ]) {
            const fixture = make({ playlist });
            await fixture.activate();
            await fixture.send('pause-queue');
            const invoke = () => fixture.invokeHandler('downloadUrl', { url: 'https://www.youtube.com/playlist?list=fixture-secret' });
            if (expectedCount) assert.equal((await invoke()).enqueuedIds.length, expectedCount);
            else await assert.rejects(invoke);
            assert.equal(fixture.state().queue.length, expectedCount);
            const probe = fixture.shellCalls.find(({ args }) => args.includes('--flat-playlist'));
            assert.ok(probe, 'playlist action uses existing flat playlist service');
            assert.equal(probe.args[probe.args.indexOf('--playlist-end') + 1], '500', 'playlist expansion is bounded');
            assert.equal(fixture.downloadCalls.length, 0, 'paused playlist does not execute downloads');
        }

        const terminalCases = [
            ['normal completion with late active cancellation', { cancelOnTerminal: true }, 'complete', 1],
            ['executor throw with late active cancellation', { cancelOnTerminal: true, download: async () => { throw new Error('raw-secret executor failure'); } }, 'failed', 0],
            ['exhausted timeout', { download: async () => ({ exitCode: 143, stdout: '', stderr: 'raw-secret execution timed out' }) }, 'failed', 0],
            ['nonzero result', { download: async () => ({ exitCode: 1, stdout: '', stderr: 'ERROR: raw-secret' }) }, 'failed', 0],
            ['missing output marker', { download: async () => ({ exitCode: 0, stdout: '', stderr: '' }) }, 'failed', 0],
            ['invalid output metadata', { getFileInfo: async (url) => ({ ...fileInfo(url), isDirectory: true }) }, 'failed', 0],
            ['missing output file', { getFileInfo: async () => { throw new Error('raw-secret missing output'); } }, 'failed', 0],
            ['archive without path', { download: async () => ({ exitCode: 0, stdout: 'has already been recorded in the archive\n', stderr: '' }) }, 'failed', 0],
            ['verified archive link', { library: [libraryEntry()], download: async () => ({ exitCode: 0, stdout: `[download] ${OUTPUT_PATH} has already been downloaded\n`, stderr: '' }) }, 'complete', 1],
            ['invalid archive link', { library: [libraryEntry()], getFileInfo: async () => { throw new Error('raw-secret missing archive output'); }, download: async () => ({ exitCode: 0, stdout: `[download] ${OUTPUT_PATH} has already been downloaded\n`, stderr: '' }) }, 'failed', 1],
        ];
        for (const [label, options, status, libraryCount] of terminalCases) {
            const fixture = make(options);
            await fixture.activate();
            const id = await enqueueViaPanel(fixture);
            await until(() => fixture.state().queue[0]?.status === status, label);
            assert.equal(fixture.state().library.length, libraryCount, label);
            if (label === 'exhausted timeout') assert.equal(fixture.downloadCalls.length, 3, 'stalled timeout retries are bounded before terminal failure');
            assertTerminalNotification(fixture, status);
            const savedEntry = clone(fixture.state().queue[0]);
            await fixture.send('cancel-download', { id });
            assert.deepEqual(clone(fixture.state().queue[0]), savedEntry, 'late cancellation preserves terminal state');
            const lastExecutor = fixture.downloadCalls.at(-1);
            lastExecutor?.onData?.({ stream: 'stdout', data: '[Merger] raw-secret\n[download] 88.0% of 10MiB at 1MiB/s ETA 00:01\n' });
            await tick();
            assert.deepEqual(clone(fixture.state().queue[0]), savedEntry, 'settled callbacks cannot mutate terminal state');
            assertTerminalNotification(fixture, status);
        }

        const deliveredFailure = make({ rejectNotification: true });
        await deliveredFailure.activate();
        await enqueueViaPanel(deliveredFailure);
        await until(() => deliveredFailure.state().queue[0]?.status === 'complete', 'delivery rejection after completion');
        await tick();
        assertTerminalNotification(deliveredFailure, 'complete');
        assert.equal(deliveredFailure.downloadCalls.length, 1, 'delivery rejection never retries a download');
        assert.equal(deliveredFailure.state().library.length, 1, 'delivery rejection never rolls back library');
        assert.ok(deliveredFailure.logs.every(({ text }) => !REQUEST_MARKERS.some((marker) => text.includes(marker))), 'delivery rejection logs are static and sanitized');

        const retryPending = deferred();
        const retry = make({ download: async (_opts, attempt) => attempt === 1
            ? { exitCode: 143, stdout: '[download] 10.0% of 10MiB at 1MiB/s ETA 00:01\n', stderr: '' }
            : retryPending.promise });
        await retry.activate();
        await enqueueViaPanel(retry);
        await until(() => retry.downloadCalls.length === 2, 'bounded retry');
        assert.equal(retry.notifications.length, 0, 'intermediate retry is silent');
        retry.downloadCalls[0].onData?.({ stream: 'stdout', data: '[Merger] stale-attempt\nafter_move:filepath:/tmp/stale-attempt.mp4\n' });
        assert.equal(retry.state().queue[0].status, 'downloading', 'prior attempt callback is fenced');
        retryPending.resolve({ exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' });
        await until(() => retry.state().queue[0]?.status === 'complete', 'retried completion');
        assert.equal(retry.state().library[0].filePath, OUTPUT_PATH, 'stale retry marker cannot select final file');
        assertTerminalNotification(retry, 'complete');

        const cancelledMetadata = deferred();
        const newAttempt = deferred();
        let metadataAttempt = 0;
        const retriedRequest = make({
            download: async (_opts, attempt) => attempt === 1
                ? { exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' }
                : newAttempt.promise,
            getFileInfo: async (url) => ++metadataAttempt === 1
                ? cancelledMetadata.promise
                : fileInfo(url),
        });
        await retriedRequest.activate();
        const retriedId = await enqueueViaPanel(retriedRequest);
        await until(() => retriedRequest.metadataCalls.length === 1, 'first request metadata');
        await retriedRequest.send('cancel-download', { id: retriedId });
        await retriedRequest.send('retry-download', { id: retriedId });
        assert.equal(retriedRequest.state().queue[0].status, 'cancelled', 'retry waits for the active cancellation boundary');
        cancelledMetadata.resolve(fileInfo());
        await tick();
        assert.equal(retriedRequest.notifications.length, 0);
        await retriedRequest.send('retry-download', { id: retriedId });
        await until(() => retriedRequest.downloadCalls.length === 2, 'new request with same queue id');
        retriedRequest.downloadCalls[0].onData?.({ stream: 'stdout', data: '[Merger] stale-request\nafter_move:filepath:/tmp/stale-request.mp4\n' });
        assert.equal(retriedRequest.state().queue[0].status, 'downloading', 'cancelled request cannot mutate a new active attempt with the same id');
        newAttempt.resolve({ exitCode: 0, stdout: `after_move:filepath:${OUTPUT_PATH}\n`, stderr: '' });
        await until(() => retriedRequest.state().queue[0]?.status === 'complete', 'new request completion');
        assert.equal(retriedRequest.state().queue[0].id, retriedId);
        assert.equal(retriedRequest.state().library.length, 1);
        assert.equal(retriedRequest.state().library[0].filePath, OUTPUT_PATH);
        assertTerminalNotification(retriedRequest, 'complete');

        const restored = make({ queue: [queueEntry('complete'), queueEntry('failed', { id: 'restored-failure' })] });
        await restored.activate();
        assert.equal(restored.notifications.length, 0, 'restored terminal records are silent');
        await restored.invokeHandler('clear-completed');
        assert.equal(restored.state().queue.length, 0, 'legacy clear command removes every terminal entry');
        const queued = make();
        await queued.activate();
        await queued.send('pause-queue');
        const queuedId = await enqueueViaPanel(queued);
        await queued.send('cancel-download', { id: queuedId });
        assert.equal(queued.state().queue.length, 0);
        assert.equal(queued.downloadCalls.length, 0);
        assert.equal(queued.notifications.length, 0, 'queued cancellation is silent');

        for (const drift of ['cancel', 'entry', 'request', 'reactivate']) {
            const pendingMetadata = deferred();
            const fixture = make({ getFileInfo: () => pendingMetadata.promise });
            await fixture.activate();
            const id = await enqueueViaPanel(fixture);
            await until(() => fixture.metadataCalls.length === 1, 'awaited final metadata');
            if (drift === 'cancel') await fixture.send('cancel-download', { id });
            if (drift === 'entry') fixture.state().queue[0] = { ...fixture.state().queue[0], status: 'cancelled' };
            if (drift === 'request') fixture.state().queue[0].request = requestSnapshot({ format: 'mp3' });
            if (drift === 'reactivate') {
                await fixture.deactivate();
                await fixture.activate();
            }
            fixture.downloadCalls[0].onData?.({ stream: 'stdout', data: '[Merger] stale-finalization\n[download] 99.0% of 10MiB at 1MiB/s ETA 00:01\n' });
            pendingMetadata.resolve(fileInfo());
            await tick();
            await tick();
            assert.equal(fixture.state().library.length, 0, `${drift} during metadata prevents library mutation`);
            assert.ok(fixture.state().queue.every(({ status }) => status !== 'complete'), `${drift} during metadata prevents completion`);
            assert.equal(fixture.notifications.length, 0, `${drift} during metadata remains silent`);
            if (drift === 'cancel') assert.equal(fixture.state().queue[0].status, 'cancelled');
        }
        console.log('OK: real-bundle action admission, ownership, terminal notification and cancellation fixtures');
    } finally {
        for (const fixture of fixtures) await fixture.deactivate();
        await tick();
        process.off('unhandledRejection', onUnhandled);
    }
    assert.deepEqual(unhandled, [], 'real-bundle fixtures must not create unhandled rejections');
}

await runContractFixtures();

// ── Step 7: Source-level error parser cross-checks ──────────────────
// These import directly from TypeScript source (resolved by tsx) as a
// secondary validation layer. The primary bundle-level checks above
// ensure the shipped artifact works; these verify source correctness.

console.log('\n--- Source-level error parser cross-checks ---');

const { parseYtDlpError, isRecoverable, extractErrorLine } = await import('../src/core/error-parser.ts');

// DRM
const drm = parseYtDlpError('ERROR: This video is DRM protected');
assert.equal(drm.category, 'drm', 'DRM detection');
assert.equal(drm.recoverable, false, 'DRM is not recoverable');
console.log('OK: DRM error parsed');

// Geo-restriction
const geo = parseYtDlpError('ERROR: This content is geo-restricted');
assert.equal(geo.category, 'geo', 'geo detection');
assert.equal(geo.recoverable, false, 'geo is not recoverable');
console.log('OK: geo error parsed');

// Auth
const auth = parseYtDlpError('ERROR: Sign in to confirm your age');
assert.equal(auth.category, 'auth', 'auth detection');
console.log('OK: auth error parsed');

// Rate limiting
const rate = parseYtDlpError('ERROR: HTTP Error 429 Too Many Requests');
assert.equal(rate.category, 'rate_limit', 'rate limit detection');
assert.equal(rate.recoverable, true, 'rate_limit is recoverable');
console.log('OK: rate_limit error parsed');

// Network
const net = parseYtDlpError('ERROR: Unable to download: connection timed out');
assert.equal(net.category, 'network', 'network detection');
assert.equal(net.recoverable, true, 'network is recoverable');
console.log('OK: network error parsed');

// Disk full
const disk = parseYtDlpError('ERROR: No space left on device');
assert.equal(disk.category, 'disk_full', 'disk_full detection');
console.log('OK: disk_full error parsed');

// Invalid URL
const badUrl = parseYtDlpError('ERROR: Unsupported URL: ftp://example.com');
assert.equal(badUrl.category, 'invalid_url', 'invalid_url detection');
console.log('OK: invalid_url error parsed');

// Dependency missing
const dep = parseYtDlpError('yt-dlp: command not found');
assert.equal(dep.category, 'dependency_missing', 'dependency_missing detection');
console.log('OK: dependency_missing error parsed');

// Unknown fallback
const unknown = parseYtDlpError('some random error');
assert.equal(unknown.category, 'unknown', 'unknown fallback');
console.log('OK: unknown fallback');

// isRecoverable
assert.equal(isRecoverable('network'), true);
assert.equal(isRecoverable('rate_limit'), true);
assert.equal(isRecoverable('drm'), false);
assert.equal(isRecoverable('unknown'), false);
console.log('OK: isRecoverable');

// extractErrorLine
assert.equal(extractErrorLine('WARNING: foo\nERROR: bar\n'), 'ERROR: bar');
assert.equal(extractErrorLine('no match'), '');
console.log('OK: extractErrorLine');

// ── Step 8: Source-level security cross-checks ──────────────────────

console.log('\n--- Source-level security cross-checks ---');

const { isValidMediaUrl, sanitizeYtDlpArgs, sanitizeFilenameTemplate } = await import('../src/core/security.ts');

// URL validation
assert.equal(isValidMediaUrl('https://youtube.com/watch?v=abc').ok, true, 'valid URL');
assert.equal(isValidMediaUrl('').ok, false, 'empty URL');
assert.equal(isValidMediaUrl('-malicious').ok, false, 'dash URL');
assert.equal(isValidMediaUrl('ftp://example.com').ok, false, 'ftp URL');
assert.equal(isValidMediaUrl('javascript:alert(1)').ok, false, 'javascript URL');
console.log('OK: isValidMediaUrl');

// Arg sanitization
assert.equal(sanitizeYtDlpArgs(['--format', 'best']).ok, true, 'safe args');
assert.equal(sanitizeYtDlpArgs(['--exec', 'cmd']).ok, false, 'denied --exec');
assert.equal(sanitizeYtDlpArgs(['-otemplate']).ok, false, 'denied -o attached');
assert.equal(sanitizeYtDlpArgs(['-P/tmp']).ok, false, 'denied -P attached');
console.log('OK: sanitizeYtDlpArgs');

// Template sanitization
assert.equal(sanitizeFilenameTemplate('%(title)s.%(ext)s').ok, true, 'valid template');
assert.equal(sanitizeFilenameTemplate('$HOME/%(title)s').ok, false, 'shell metachar');
assert.equal(sanitizeFilenameTemplate('%(title)s/sub.%(ext)s').ok, false, 'path separator');
assert.equal(sanitizeFilenameTemplate('../%(title)s.%(ext)s').ok, false, 'path traversal');
assert.equal(sanitizeFilenameTemplate('no-id-or-title.mp4').ok, false, 'missing title/id');
console.log('OK: sanitizeFilenameTemplate');

// ── Done ────────────────────────────────────────────────────────────

console.log('\n=== All smoke tests passed ===');
