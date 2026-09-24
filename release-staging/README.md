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
