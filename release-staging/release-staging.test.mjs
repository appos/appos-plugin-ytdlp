import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const releaseRoot = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(releaseRoot, "..");
const stageScript = join(releaseRoot, "stage_release.sh");
const publishScript = join(releaseRoot, "publish_ytdlp.sh");
const sourceDateEpoch = "1704067200";

// Kept byte-for-byte in sync with Desktop's
// CatalogBundleLayoutParityTests.canonicalSeedFileMembers.
const desktopCanonicalMembers = [
  "LICENSE",
  "CHANGELOG.md",
  "dist/main.js",
  "webview/library/index.html",
  "webview/library/styles.css",
  "webview/library/app.js",
  "webview/shared/styles.css",
  "webview/shared/bridge.js",
  "webview/shared/ui-helpers.js",
  "webview/shared/degraded-banner.js",
  "webview/shared/messages.js",
  "webview/download/index.html",
  "webview/download/switch.js",
  "webview/download/styles.css",
  "webview/download/queue.js",
  "webview/download/form.js",
  "README.md",
  "appos/runtime/plugin.json",
  "manifest.json",
  "assets/icon.png",
  "assets/README.md",
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 120_000,
    ...options,
  });
  assert.equal(
    result.status,
    0,
    [
      `${command} ${args.join(" ")} failed with status ${result.status}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join("\n"),
  );
  return result.stdout;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("stage_release produces byte-identical Desktop-parity bundles", { timeout: 120_000 }, () => {
  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-stage-test-"));
  try {
    const runs = ["a", "b"].map((name) => {
      const outputRoot = join(testRoot, `output-${name}`);
      const scratchRoot = join(testRoot, `scratch-${name}`);
      mkdirSync(outputRoot);
      mkdirSync(scratchRoot);

      const stdout = run(stageScript, ["--output-dir", outputRoot], {
        env: {
          ...process.env,
          SOURCE_DATE_EPOCH: sourceDateEpoch,
          TMPDIR: scratchRoot,
        },
      });
      assert.match(stdout, new RegExp(`SOURCE_DATE_EPOCH=${sourceDateEpoch}`));
      assert.match(stdout, /SELF-CHECK PASS:/);
      const reportedDigest = stdout.match(/^sha256: ([0-9a-f]{64})$/m)?.[1];
      assert.ok(reportedDigest, "stage_release must report the staged SHA-256");

      const version = JSON.parse(readFileSync(join(repoRoot, "plugin.json"), "utf8")).version;
      const zipPath = join(outputRoot, `space-appos-ytdlp-${version}.zip`);
      const bytes = readFileSync(zipPath);
      const members = run("zipinfo", ["-1", zipPath]).trim().split("\n");
      assert.deepEqual(members, desktopCanonicalMembers);

      const catalogManifest = JSON.parse(run("unzip", ["-p", zipPath, "manifest.json"]));
      const runtimeManifest = JSON.parse(
        run("unzip", ["-p", zipPath, "appos/runtime/plugin.json"]),
      );
      assert.equal(catalogManifest.version, runtimeManifest.version);
      assert.equal(catalogManifest.entry.path, runtimeManifest.entrypoint);
      assert.ok(members.includes(runtimeManifest.entrypoint));

      const digest = sha256(bytes);
      assert.equal(reportedDigest, digest);
      return { bytes, digest };
    });

    assert.deepEqual(runs[0].bytes, runs[1].bytes);
    assert.equal(runs[0].digest, runs[1].digest);
    process.stdout.write(`SOURCE_DATE_EPOCH=${sourceDateEpoch}\nsha256=${runs[0].digest}\n`);
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("publish_ytdlp is only a Store seed-tool delegate", () => {
  const source = readFileSync(publishScript, "utf8");
  const executableSource = source
    .replace(/^\s*cat <<'EOF'\n[\s\S]*?^EOF\n/gm, "")
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

  for (const [label, pattern] of [
    ["HTTP client", /\b(?:curl|wget|httpie)\b/],
    ["direct mutating HTTP method", /\b(?:PATCH|POST|PUT|DELETE)\b/i],
    ["catalog publish route", /\/v1\/(?:publish|catalog)\//],
    ["PostgREST route", /\/rest\/v1\//],
    ["item_versions mutation", /\bitem_versions\b/],
    ["publisher mutation", /\bpublishers\b/],
    ["service-role credential", /SUPABASE_(?:URL|SERVICE_ROLE_KEY)/],
    [
      "local bundle rewrite or signing",
      /(?:^|[;&|]\s*|\n\s*)(?:zip|unzip|shasum|openssl)\b/m,
    ],
    ["forced published status", /status[^\n]*published|published[^\n]*status/i],
  ]) {
    assert.doesNotMatch(executableSource, pattern, `${label} must stay Store-owned`);
  }
  assert.doesNotMatch(executableSource, /stage_release\.sh/, "publisher wrapper must consume an existing ZIP");
  assert.match(executableSource, /scripts\/seed-ytdlp\/cli\.ts/);

  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-publish-test-"));
  try {
    const fakeStore = join(testRoot, "AppOS-Store");
    const fakeBin = join(testRoot, "bin");
    const fakeCli = join(fakeStore, "scripts", "seed-ytdlp", "cli.ts");
    const fakeNode = join(fakeBin, "node");
    const capturePath = join(testRoot, "node-args.txt");
    const bundlePath = join(testRoot, "existing.zip");
    const bundleSource = join(testRoot, "bundle-source");
    mkdirSync(dirname(fakeCli), { recursive: true });
    mkdirSync(fakeBin);
    mkdirSync(bundleSource);
    writeFileSync(fakeCli, "// fake Store seed CLI\n");
    writeFileSync(join(bundleSource, "manifest.json"), JSON.stringify({
      slug: "deliberately-mismatched-slug",
      version: "9.9.9",
    }));
    const zipResult = spawnSync("zip", ["-q", bundlePath, "manifest.json"], {
      cwd: bundleSource,
      encoding: "utf8",
    });
    assert.equal(zipResult.status, 0, zipResult.stderr);
    const bundleBefore = readFileSync(bundlePath);
    writeFileSync(fakeNode, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$CAPTURE_PATH\"\n");
    chmodSync(fakeNode, 0o755);

    run(publishScript, ["dry-run", "--bundle", bundlePath], {
      env: {
        ...process.env,
        APPOS_STORE_ROOT: fakeStore,
        CAPTURE_PATH: capturePath,
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
      },
    });

    const args = readFileSync(capturePath, "utf8").trim().split("\n");
    const releaseManifest = JSON.parse(
      readFileSync(join(releaseRoot, "manifest.json"), "utf8"),
    );
    assert.deepEqual(args, [
      "--experimental-strip-types",
      join(realpathSync(fakeStore), "scripts/seed-ytdlp/cli.ts"),
      "dry-run",
      "--bundle",
      bundlePath,
      "--slug",
      releaseManifest.slug,
      "--version",
      releaseManifest.version,
    ]);
    assert.deepEqual(readFileSync(bundlePath), bundleBefore, "wrapper must leave Store-admitted bytes untouched");
    assert.notEqual(releaseManifest.slug, "deliberately-mismatched-slug");
    assert.notEqual(releaseManifest.version, "9.9.9");
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});
