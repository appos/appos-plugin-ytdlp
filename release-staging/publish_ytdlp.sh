#!/bin/bash
# publish_ytdlp.sh — delegate an existing yt-dlp release bundle to the
# Store-owned seed operator. This wrapper owns no credentials, signing, HTTP,
# catalog state, or recovery logic.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

usage() {
    cat <<'EOF'
Usage:
  ./release-staging/publish_ytdlp.sh <dry-run|preflight|apply> --bundle <existing.zip> [Store seed options]

The bundle must already exist. Build and stage it separately, then pass that
exact immutable ZIP to this delegate.

Set APPOS_STORE_ROOT when the AppOS-Store checkout is not the sibling
../AppOS-Store directory. The Store seed operator owns signing, credentials,
catalog access, claim recovery, and public verification.
EOF
}

MODE="${1:-}"
case "$MODE" in
    dry-run|preflight|apply)
        shift
        ;;
    -h|--help)
        usage
        exit 0
        ;;
    *)
        usage >&2
        exit 1
        ;;
esac

if [ "${1:-}" != "--bundle" ] || [ -z "${2:-}" ]; then
    printf 'FATAL: expected --bundle <existing.zip> immediately after mode\n' >&2
    usage >&2
    exit 1
fi
BUNDLE_ZIP="$2"
shift 2

# The wrapper owns these identity fields. Allowing a second occurrence through
# to the Store CLI would let its argument parser replace the values validated
# here, so reject both supported option spellings before any delegation.
for forwarded_arg in "$@"; do
    case "$forwarded_arg" in
        --bundle|--bundle=*|--slug|--slug=*|--version|--version=*)
            printf 'FATAL: reserved identity option may not be forwarded: %s\n' "$forwarded_arg" >&2
            exit 1
            ;;
    esac
done

if [ ! -f "$BUNDLE_ZIP" ]; then
    printf 'FATAL: bundle zip not found: %s\n' "$BUNDLE_ZIP" >&2
    exit 2
fi

STORE_ROOT_INPUT="${APPOS_STORE_ROOT:-${REPO_ROOT}/../AppOS-Store}"
if [ ! -d "$STORE_ROOT_INPUT" ]; then
    printf 'FATAL: AppOS-Store checkout not found: %s (set APPOS_STORE_ROOT)\n' "$STORE_ROOT_INPUT" >&2
    exit 2
fi
APPOS_STORE_ROOT="$(cd "$STORE_ROOT_INPUT" && pwd -P)"
STORE_CLI="scripts/seed-ytdlp/cli.ts"
if [ ! -f "${APPOS_STORE_ROOT}/${STORE_CLI}" ]; then
    printf 'FATAL: Store seed operator not found: %s\n' "${APPOS_STORE_ROOT}/${STORE_CLI}" >&2
    exit 2
fi
if ! command -v python3 >/dev/null 2>&1; then
    printf 'FATAL: python3 is required to read the release manifest\n' >&2
    exit 2
fi
if ! command -v node >/dev/null 2>&1; then
    printf 'FATAL: Node.js 22.6 or newer is required to run the Store seed operator\n' >&2
    exit 2
fi
if ! NODE_VERSION="$(node --version 2>/dev/null)"; then
    printf 'FATAL: unable to determine Node.js version; Node.js 22.6 or newer is required\n' >&2
    exit 2
fi
NODE_SEMVER="${NODE_VERSION#v}"
NODE_MAJOR="${NODE_SEMVER%%.*}"
NODE_MINOR_AND_REST="${NODE_SEMVER#*.}"
if [ "$NODE_MINOR_AND_REST" = "$NODE_SEMVER" ]; then
    printf 'FATAL: Node.js 22.6 or newer is required; found %s\n' "$NODE_VERSION" >&2
    exit 2
fi
NODE_MINOR="${NODE_MINOR_AND_REST%%.*}"
case "$NODE_MAJOR" in
    ''|*[!0-9]*)
        printf 'FATAL: Node.js 22.6 or newer is required; found %s\n' "$NODE_VERSION" >&2
        exit 2
        ;;
esac
case "$NODE_MINOR" in
    ''|*[!0-9]*)
        printf 'FATAL: Node.js 22.6 or newer is required; found %s\n' "$NODE_VERSION" >&2
        exit 2
        ;;
esac
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 6 ]; }; then
    printf 'FATAL: Node.js 22.6 or newer is required; found %s\n' "$NODE_VERSION" >&2
    exit 2
fi

CATALOG_MANIFEST="${SCRIPT_DIR}/manifest.json"
SLUG="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["slug"])' "$CATALOG_MANIFEST")"
VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$CATALOG_MANIFEST")"
if [ -z "$SLUG" ] || [ -z "$VERSION" ]; then
    printf 'FATAL: could not read slug/version from %s\n' "$CATALOG_MANIFEST" >&2
    exit 2
fi

exec node --experimental-strip-types "${APPOS_STORE_ROOT}/${STORE_CLI}" \
    "$MODE" \
    --bundle "$BUNDLE_ZIP" \
    --slug "$SLUG" \
    --version "$VERSION" \
    "$@"
