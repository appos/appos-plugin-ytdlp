# release-staging — AppOS Catalog Bundle Layout v1

A published bundle zip carries **two manifests** because the catalog and the
desktop runtime read different schemas: the catalog `manifest-v1` document
sits at the zip root as `manifest.json` (the only member the catalog's
publish-time candidate scan may see), while the AppOS runtime manifest — the
repo's root `plugin.json` — rides at `appos/runtime/plugin.json`, two levels
deep and therefore invisible to that scan. A `plugin.json` at the zip root or
one level deep would either fail catalog validation (`manifest_invalid`) or
make the scan ambiguous (`ambiguous_bundle_root`). The desktop installer
normalizes the nested runtime manifest back to the plugin root at install
time, so the installed tree activates unchanged. Full rationale and contract:
AppOS desktop repo `docs/PLUGIN-DEV-GUIDE.md` §2.1 "Publishing to the
catalog: bundle layout".

Files here:

- `stage_release.sh` — reproducible staging: builds
  `space-appos-ytdlp-<version>.zip` in this layout from the dev tree and
  self-checks it (catalog candidate predicate, manifest coherence, entrypoint
  existence). `--check-zip <path>` runs the same checks against any zip.
- `manifest.json` — tracked source of truth for the catalog `manifest-v1`
  document (extracted from the published 1.1.0 seed zip).
- `publish_ytdlp.sh` — thin delegate to the Store-owned `seed-ytdlp` operator.
  It accepts an existing ZIP and owns no signing, credential, HTTP, catalog
  mutation, or recovery logic.
- `release-staging.test.mjs` — hermetic release checks. It stages twice under
  separate test-owned temporary roots with one recorded `SOURCE_DATE_EPOCH`,
  requires byte-identical ZIPs and SHA-256 values, checks the exact Desktop
  canonical member list and manifest/entrypoint coherence, and statically
  rejects direct HTTP or status mutation in the publisher wrapper.

Built zips and signing keys stay untracked (`.gitignore`); the published
1.1.0 zip is live evidence and `stage_release.sh` refuses to overwrite an
existing zip without `--force`.

## Reproducible release check

Run the focused release suite before handing a bundle to the Store operator:

```bash
node --test release-staging/release-staging.test.mjs
```

The test sets the same `SOURCE_DATE_EPOCH` for both isolated staging runs and
prints the epoch and resulting SHA-256. `stage_release.sh` remains the sole
artifact authority; the publisher wrapper never invokes it.

For a manual staging run, choose an isolated output directory and record the
epoch used:

```bash
SOURCE_DATE_EPOCH=1704067200 \
  ./release-staging/stage_release.sh --output-dir /absolute/test-owned/output
```

## Store-owned seed flow

The wrapper requires an explicit mode, an existing ZIP, Python 3, and Node.js
22.6 or newer. It supplies the yt-dlp slug and current tracked manifest version,
rejects forwarded `--bundle`, `--slug`, or `--version` overrides, then passes
the remaining Store options to `AppOS-Store/scripts/seed-ytdlp/cli.ts`:

The Store operator compares that expected identity with the embedded catalog
manifest from its single bounded in-memory ZIP read before it starts a signer
or catalog adapter. A stale or mismatched bundle fails before mutation.

```bash
APPOS_STORE_ROOT=/absolute/path/to/AppOS-Store \
  ./release-staging/publish_ytdlp.sh dry-run \
  --bundle /absolute/path/to/space-appos-ytdlp-1.2.0.zip
```

`dry-run` is keyless and networkless. `preflight` and `apply` require the
Store operator's complete signing-key, independently reviewed fingerprint,
repository-root, owner, staging, output, and evidence arguments. Consult the
Store runbook for the current option set. This repository does not load a
service-role credential, generate or read a publisher key, call catalog
endpoints, replay claims, or write publication status.

Task `.8` tests only hermetic or disposable adapters. The production seed is
owned by task `.9`; do not use this wrapper to perform an unreviewed live run.

## Executable policy and pending launch proof

The historical runtime baseline, inspected on 2026-10-08, is `space.appos.ytdlp` 1.2.0 at
`ba0bf623805104f21ee3c6d4e052a05756b74e46`, with catalog slug
`space-appos-ytdlp`. Its artifact contains neither yt-dlp nor ffmpeg, and it
registers no sidecar. Required external yt-dlp has minimum `2024.08.06`;
external ffmpeg has minimum `6.0` and is optional. Runtime execution uses
`shell.execute` and the `yt-dlp`/`ffmpeg` allowlist. The operator/user owns
tool installation and updates outside the plugin artifact; the Homebrew
hints are `brew install yt-dlp` and `brew install ffmpeg`. AppOS does not
execute those hints or upgrade packages. Plugin ZIP/signature verification
does not pin external tool bytes, and Homebrew updates do not participate in
sidecar executable-hash consent. Permission/command additions on a plugin
update can require renewed plugin approval.

Host lifecycle probes and **Re-check Dependencies** refresh tool status.
Missing or unsatisfied required yt-dlp retains UI in degraded state but blocks
yt-dlp execution/downloads; denied permission requires its own diagnosis.
Optional ffmpeg absence alone is not required-dependency degraded state,
although the UI can display its unsatisfied status. Conversion/merge choices
are limited, with native audio or single pre-muxed video fallback where the
source supports it; neither requested container nor quality is guaranteed.
Local dependency probes can run offline. Catalog access, installation
downloads and remote media operations require connectivity and separate
recovery checks; an offline failure is not proof of a missing local tool.

That historical baseline had five legacy commands, no public action
registrations or `downloadUrl`, and no runtime completion/failure notification
emissions. [Fn-201's accepted source repair](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/specs/fn-201-repair-yt-dlp-launch-action-and.md)
at `2b63b2f1f6ebbed13e5fedd0ccb9d06dec1a126f` retains the commands, registers
all six public actions, and implements sanitized terminal notification emission.
All five credential-free local gates and its read-only Codex source review
passed. Those source/fixture checks award no exact-artifact or native
acceptance. The final release candidate still must prove all six qualified
public actions in its exact installed artifact and native host:

```text
space.appos.ytdlp:recheck-dependencies
space.appos.ytdlp:open-download-panel
space.appos.ytdlp:open-library-panel
space.appos.ytdlp:clear-completed
space.appos.ytdlp:paste-and-download
space.appos.ytdlp:downloadUrl
```

Required runtime notifications use categories `download.complete` and
`download.failed`, titles **Download complete** and **Download failed**, and
thread `space.appos.ytdlp.downloads`. Canceled downloads must emit no
notification and retries must not duplicate delivery. No notification
definition registration is required or observed. Manifest permissions,
legacy commands, panel messages or passing staging checks do not prove these
runtime requirements.

[Fn-165.9](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/tasks/fn-165-ship-the-9-wave-plugin-ecosystem-sdk.9.md)
owns current exact-ZIP, native and production convergence proof. Before
production preflight/apply it requires accepted deployed fn-159.3/.5 and
fn-161.6 cleanup evidence; accepted final fn-195.8/.9 receipts also gate task
completion. Its reviewed candidate must pass exact unrepacked-ZIP
install/activation smoke in a disposable macOS profile, dependency-present
and missing-tool cases, offline/recovery checks and cleanup. Use VM images
without the tools for absence cases; never rename, uninstall or alter the
operator's Homebrew tools. Staging output and this documentation award no
native, publication, task-completion or release acceptance.

[Fn-202](https://github.com/acebytes/AppOS-Desktop/blob/main/.flow/specs/fn-202-future-bundled-yt-dlp-sidecar-migration.md)
records the deferred bundled yt-dlp direction, separate from current launch
work. Owner decisions and fresh implementation planning must settle pinned
upstream inputs/checksums, provenance/SBOM, licenses/NOTICE, architectures,
executable modes, size, signing/notarization, typed invocation/lifecycle,
consent, security maintenance, parity, state migration and rollback before
implementation. The future bundle-contained sidecar would use existing
containment and identity verification, including first-spawn and changed-hash
consent. ffmpeg remains external pending its own distribution decision.
Bundling yt-dlp would not make remote media or catalog operations work
offline. This README adds no binary, sidecar registration, permission change
or publication authorization.
