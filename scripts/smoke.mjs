/**
 * Smoke test script for the yt-dlp plugin.
 *
 * Loads the bundled dist/main.js into a VM context, verifies that
 * `activate()` runs without throwing against a mock `ctx`, and exercises
 * the error-parser fixtures to ensure TS type-erasure did not break
 * runtime logic.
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

// TS imports resolved by tsx at runtime.
// Use dynamic import() to let tsx resolve .ts extensions in .mjs context.
const { parseYtDlpError, isRecoverable, extractErrorLine } = await import('../src/core/error-parser.ts');
const { isValidMediaUrl, sanitizeYtDlpArgs, sanitizeFilenameTemplate } = await import('../src/core/security.ts');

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

// ── Step 2: Build mock ctx ──────────────────────────────────────────

function buildMockCtx() {
    const noop = () => {};
    const asyncNoop = async () => {};
    const asyncTrue = async () => true;
    const noopString = () => 'mock-token';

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
            postToWebPanel: noop,
            onWebPanelMessage: noop,
            pipeShellToWebPanel: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
            openInPane: noop,
            showPaneTab: noop,
        },
        feedback: {
            toast: asyncNoop,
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

// ── Step 3: Load bundle in VM and call activate ─────────────────────

const sandbox = { globalThis: {}, console, setTimeout, clearTimeout };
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

// Call deactivate for completeness
try {
    await sandbox.globalThis.deactivate();
} catch (err) {
    console.error('FAIL: deactivate() threw:', err.message);
    process.exit(1);
}
console.log('OK: deactivate() returned without throwing');

// ── Step 4: Error-parser fixtures ───────────────────────────────────

console.log('\n--- Error parser fixtures ---');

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

// ── Step 5: Security module fixtures ────────────────────────────────

console.log('\n--- Security module fixtures ---');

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
