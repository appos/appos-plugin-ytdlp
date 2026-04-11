/**
 * Unit tests for paths.ts.
 * Run via: tsx src/core/paths.test.ts
 */

import assert from 'node:assert/strict';
import {
    initPaths,
    expandPath,
    validateOutputDir,
    ensureOutputDir,
    archivePathFor,
    tempDirFor,
} from './paths.ts';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
    try {
        fn();
        passed++;
    } catch (e: any) {
        failed++;
        console.error(`FAIL: ${name}`, e.message);
    }
}

async function testAsync(name: string, fn: () => Promise<void>): Promise<void> {
    try {
        await fn();
        passed++;
    } catch (e: any) {
        failed++;
        console.error(`FAIL: ${name}`, e.message);
    }
}

(async () => {

    // ── initPaths ──────────────────────────────────────────────────

    const mockCtx: any = {
        fileOps: {
            createDirectory: async (_parentUrl: string, _name: string) => 'file:///created',
        },
    };

    await testAsync('initPaths completes without error', async () => {
        await initPaths(mockCtx);
    });

    // ── expandPath: absolute path unchanged ────────────────────────

    test('expandPath returns absolute path unchanged', () => {
        const result = expandPath('/already/absolute');
        assert.equal(result, '/already/absolute');
    });

    test('expandPath returns path with spaces unchanged', () => {
        const result = expandPath('/Users/me/My Downloads');
        assert.equal(result, '/Users/me/My Downloads');
    });

    // ── expandPath: tilde throws (no home-dir API) ────────────────

    test('expandPath with ~ prefix throws home directory not available', () => {
        assert.throws(
            () => expandPath('~/Downloads'),
            { message: /home directory not available/ },
        );
    });

    test('expandPath with bare ~ throws', () => {
        assert.throws(
            () => expandPath('~'),
            { message: /home directory not available/ },
        );
    });

    // ── validateOutputDir ──────────────────────────────────────────

    test('validateOutputDir with empty string returns ok:false', () => {
        const result = validateOutputDir('');
        assert.equal(result.ok, false);
    });

    test('validateOutputDir with whitespace-only returns ok:false', () => {
        const result = validateOutputDir('   ');
        assert.equal(result.ok, false);
    });

    test('validateOutputDir with absolute path returns ok:true', () => {
        const result = validateOutputDir('/absolute/path');
        assert.equal(result.ok, true);
        if (result.ok) {
            assert.equal(result.resolved, '/absolute/path');
        }
    });

    test('validateOutputDir with ~ returns ok:false (no home dir)', () => {
        const result = validateOutputDir('~/Downloads');
        assert.equal(result.ok, false);
    });

    test('validateOutputDir with relative path returns ok:false', () => {
        const result = validateOutputDir('relative/path');
        assert.equal(result.ok, false);
    });

    // ── ensureOutputDir ────────────────────────────────────────────

    await testAsync('ensureOutputDir calls createDirectory and returns POSIX path', async () => {
        const calls: Array<{ parentUrl: string; name: string }> = [];
        const spyCtx: any = {
            fileOps: {
                createDirectory: async (parentUrl: string, name: string) => {
                    calls.push({ parentUrl, name });
                    return `${parentUrl}/${name}`;
                },
            },
        };

        const result = await ensureOutputDir(spyCtx, '/Users/test/Downloads');
        assert.equal(result, '/Users/test/Downloads');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].name, 'Downloads');
        assert.ok(
            calls[0].parentUrl.startsWith('file:///'),
            `Expected file URL, got: ${calls[0].parentUrl}`,
        );
    });

    // ── archivePathFor ─────────────────────────────────────────────

    test('archivePathFor returns correct path', () => {
        assert.equal(archivePathFor('/out'), '/out/.ytdlp-archive');
    });

    // ── tempDirFor ─────────────────────────────────────────────────

    test('tempDirFor returns correct path', () => {
        assert.equal(tempDirFor('/out'), '/out/.ytdlp-temp');
    });

    // ── Summary ────────────────────────────────────────────────────

    console.log(`\npaths.test: ${passed} passed, ${failed} failed`);
    if (failed > 0) process.exit(1);

})();
