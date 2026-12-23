#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# The vault extension to Firefox Add-ons (AMO) — 597dv.
#
#   desktop/extension-firefox-release.sh
#
# Run by the build server's button `firefox-release` (deploy/hosts/cc-action
# in the CC repo, 597dy: show, then `ja`; under the build lock) as root in
# its checkout of main (/root/Aregoland):
# only there lies the AMO key (secrets/amo.env: AMO_JWT_ISSUER, AMO_JWT_SECRET,
# root 600). Builds the live extension, packs the source archive Mozilla's
# reviewer rebuilds from, and hands both to scripts/amo-upload.ts — the first
# time it creates the add-on, afterwards it adds a version. Each upload needs a
# new version number (package.json "version"); AMO refuses one it has seen.
#
# It refuses a dirty tree or a commit that is not origin/main: what goes to
# Mozilla is exactly what stands on main.
# ────────────────────────────────────────────────────────────────────
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECRETS="${AREGOLAND_SECRETS:-/root/Aregoland/secrets}"
cd "$REPO_ROOT"
# pnpm's starter turns on Node's compile cache; without a folder of its own it
# lands in /tmp (as in release.sh).
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

log() { echo "[firefox-release] $*"; }
fail() { log "FEHLER: $*"; exit 1; }

[ -r "$SECRETS/amo.env" ] || fail "$SECRETS/amo.env fehlt oder ist nicht lesbar"
git fetch -q origin main
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "der Baum hat Änderungen — nur ein sauberer Stand von main geht zu Mozilla"
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || fail "HEAD ist nicht origin/main — erst 'git checkout --detach origin/main'"

version=$(node -p 'require("./package.json").version')
log "Erweiterung $version bauen (live) …"
pnpm install --frozen-lockfile
AREGOLAND_EXTENSION_TEST_HOSTS= pnpm build:extension
zip="dist-extension/aregoland-tresor-firefox-$version.zip"
[ -f "$zip" ] || fail "$zip fehlt nach dem Bau"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
src="$work/aregoland-tresor-source-$version.zip"
log "Quellarchiv packen …"
git archive --format=zip -o "$src" \
	--add-file=extension/store/SOURCE-BUILD.md \
	HEAD -- extension scripts/build-extension.ts scripts/extension-bundle-guard.ts src public vite.extension.config.ts vite.extension-content.config.ts package.json pnpm-lock.yaml tsconfig.json
log "Quellarchiv $(du -h "$src" | cut -f1)"

set -a
# shellcheck disable=SC1091
. "$SECRETS/amo.env"
set +a
pnpm exec tsx scripts/amo-upload.ts "$zip" "$src"
