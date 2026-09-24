import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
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

function commandPath(name) {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    const candidate = join(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Keep searching PATH for an executable command.
    }
  }
  throw new Error(`required test command not found on PATH: ${name}`);
}

function exposeCommands(directory, names) {
  for (const name of names) {
    symlinkSync(commandPath(name), join(directory, name));
  }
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

test("stage_release rejects an empty check path without entering staging mode", () => {
  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-empty-check-test-"));
  try {
    const outputRoot = join(testRoot, "output");
    mkdirSync(outputRoot);
    const result = spawnSync(
      stageScript,
      ["--check-zip", "", "--force", "--output-dir", outputRoot],
      { cwd: repoRoot, encoding: "utf8" },
    );

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /--check-zip requires a non-empty zip path argument/);
    assert.deepEqual(readdirSync(outputRoot), [], "empty check mode must not stage an artifact");
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("check mode does not require staging-only zip or checksum tools", { timeout: 120_000 }, () => {
  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-check-tools-test-"));
  try {
    const outputRoot = join(testRoot, "output");
    const toolBin = join(testRoot, "bin");
    mkdirSync(outputRoot);
    mkdirSync(toolBin);
    run(stageScript, ["--output-dir", outputRoot]);

    const version = JSON.parse(readFileSync(join(repoRoot, "plugin.json"), "utf8")).version;
    const zipPath = join(outputRoot, `space-appos-ytdlp-${version}.zip`);
    exposeCommands(toolBin, [
      "awk",
      "dirname",
      "grep",
      "mktemp",
      "python3",
      "rm",
      "unzip",
      "zipinfo",
    ]);

    const result = spawnSync(stageScript, ["--check-zip", zipPath], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: toolBin },
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /SELF-CHECK PASS:/);
    assert.equal(existsSync(join(toolBin, "zip")), false);
    assert.equal(existsSync(join(toolBin, "shasum")), false);
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("stage_release verifies and cleans a randomized destination-local copy", { timeout: 120_000 }, () => {
  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-placement-test-"));
  try {
    const outputRoot = join(testRoot, "output");
    const fakeBin = join(testRoot, "bin");
    const capturePath = join(testRoot, "incoming-path.txt");
    const fakeCp = join(fakeBin, "cp");
    mkdirSync(outputRoot);
    mkdirSync(fakeBin);
    const physicalOutputRoot = realpathSync(outputRoot);
    writeFileSync(fakeCp, `#!/bin/bash
/bin/cp "$@" || exit $?
case "$2" in
  "$PLACEMENT_OUTPUT"/.space-appos-ytdlp-*.incoming.*)
    printf '%s\n' "$2" > "$PLACEMENT_CAPTURE"
    if [ "\${CORRUPT_PLACEMENT:-0}" = "1" ]; then
      printf 'corrupt' >> "$2"
    fi
    ;;
esac
`);
    chmodSync(fakeCp, 0o755);

    const corruptResult = spawnSync(stageScript, ["--output-dir", outputRoot], {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        CORRUPT_PLACEMENT: "1",
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
        PLACEMENT_CAPTURE: capturePath,
        PLACEMENT_OUTPUT: physicalOutputRoot,
      },
    });
    assert.equal(corruptResult.status, 2, `${corruptResult.stdout}\n${corruptResult.stderr}`);
    assert.match(corruptResult.stderr, /destination copy verification failed/);

    const incomingPath = readFileSync(capturePath, "utf8").trim();
    assert.equal(dirname(incomingPath), physicalOutputRoot);
    assert.match(incomingPath, /\.space-appos-ytdlp-.*\.incoming\.[A-Za-z0-9]+$/);
    assert.equal(existsSync(incomingPath), false, "failed placement temp must be cleaned");

    const version = JSON.parse(readFileSync(join(repoRoot, "plugin.json"), "utf8")).version;
    const outputZip = join(outputRoot, `space-appos-ytdlp-${version}.zip`);
    assert.equal(existsSync(outputZip), false, "unverified bytes must never be published");

    const sentinel = join(testRoot, "sentinel.txt");
    writeFileSync(sentinel, "sentinel");
    symlinkSync(sentinel, outputZip);
    const successResult = spawnSync(stageScript, ["--output-dir", outputRoot, "--force"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
        PLACEMENT_CAPTURE: capturePath,
        PLACEMENT_OUTPUT: physicalOutputRoot,
      },
    });
    assert.equal(successResult.status, 0, `${successResult.stdout}\n${successResult.stderr}`);
    assert.equal(lstatSync(outputZip).isSymbolicLink(), false, "force must replace the link itself");
    assert.equal(readFileSync(sentinel, "utf8"), "sentinel", "placement must not follow target links");
    assert.equal(existsSync(readFileSync(capturePath, "utf8").trim()), false);
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("stage_release publishes non-force output with an atomic hard link", () => {
  const source = readFileSync(stageScript, "utf8");

  assert.doesNotMatch(source, /\bmv\s+-n\b/, "mv -n has a check-then-rename race on macOS");
  assert.match(source, /\bln\s+"\$INCOMING_ZIP"\s+"\$OUT_ZIP"/);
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
    writeFileSync(fakeNode, "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then printf 'v22.6.0\\n'; exit 0; fi\nprintf '%s\\n' \"$@\" > \"$CAPTURE_PATH\"\n");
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

    for (const forwarded of [
      ["--bundle", join(testRoot, "override.zip")],
      [`--bundle=${join(testRoot, "override.zip")}`],
      ["--slug", "override-slug"],
      ["--slug=override-slug"],
      ["--version", "9.9.9"],
      ["--version=9.9.9"],
    ]) {
      rmSync(capturePath, { force: true });
      const result = spawnSync(
        publishScript,
        ["dry-run", "--bundle", bundlePath, ...forwarded],
        {
          cwd: repoRoot,
          encoding: "utf8",
          env: {
            ...process.env,
            APPOS_STORE_ROOT: fakeStore,
            CAPTURE_PATH: capturePath,
            PATH: `${fakeBin}:${process.env.PATH ?? ""}`,
          },
        },
      );
      assert.equal(result.status, 1, `${forwarded.join(" ")}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /reserved identity option/);
      assert.equal(existsSync(capturePath), false, "rejected options must never reach Store CLI");
    }
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});

test("publish_ytdlp requires python3 and Node.js 22.6 or newer", () => {
  const testRoot = mkdtempSync(join(tmpdir(), "appos-ytdlp-publish-tools-test-"));
  try {
    const fakeStore = join(testRoot, "AppOS-Store");
    const fakeBin = join(testRoot, "bin");
    const fakeCli = join(fakeStore, "scripts", "seed-ytdlp", "cli.ts");
    const fakeNode = join(fakeBin, "node");
    const bundlePath = join(testRoot, "existing.zip");
    mkdirSync(dirname(fakeCli), { recursive: true });
    mkdirSync(fakeBin);
    writeFileSync(fakeCli, "// fake Store seed CLI\n");
    writeFileSync(bundlePath, "existing bundle bytes");
    exposeCommands(fakeBin, ["dirname"]);
    writeFileSync(fakeNode, "#!/bin/sh\nprintf 'v22.6.0\\n'\n");
    chmodSync(fakeNode, 0o755);

    const missingPython = spawnSync(
      publishScript,
      ["dry-run", "--bundle", bundlePath],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: { ...process.env, APPOS_STORE_ROOT: fakeStore, PATH: fakeBin },
      },
    );
    assert.equal(missingPython.status, 2, missingPython.stderr);
    assert.match(missingPython.stderr, /python3 is required/);

    symlinkSync(commandPath("python3"), join(fakeBin, "python3"));
    writeFileSync(fakeNode, "#!/bin/sh\nprintf 'v21.9.0\\n'\n");
    chmodSync(fakeNode, 0o755);
    const oldNode = spawnSync(
      publishScript,
      ["dry-run", "--bundle", bundlePath],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: { ...process.env, APPOS_STORE_ROOT: fakeStore, PATH: fakeBin },
      },
    );
    assert.equal(oldNode.status, 2, oldNode.stderr);
    assert.match(oldNode.stderr, /Node\.js 22\.6 or newer is required.*found v21\.9\.0/);

    writeFileSync(fakeNode, "#!/bin/sh\nprintf 'v22.5.1\\n'\n");
    chmodSync(fakeNode, 0o755);
    const unsupportedStripTypesNode = spawnSync(
      publishScript,
      ["dry-run", "--bundle", bundlePath],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: { ...process.env, APPOS_STORE_ROOT: fakeStore, PATH: fakeBin },
      },
    );
    assert.equal(unsupportedStripTypesNode.status, 2, unsupportedStripTypesNode.stderr);
    assert.match(
      unsupportedStripTypesNode.stderr,
      /Node\.js 22\.6 or newer is required.*found v22\.5\.1/,
    );
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});
