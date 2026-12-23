#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# The vault extension to Microsoft Edge Add-ons — 6785p.
#
#   desktop/extension-edge-release.sh
#
# Run by the build server's button `edge-release` (deploy/hosts/cc-action in
# the CC repo: show, then `ja`; under the build lock) as root in its checkout
# of main (/root/Aregoland): only there lies the key (secrets/edge-addons.env:
# EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID, root 600). Builds the live
# extension and hands the chromium package to scripts/edge-upload.ts. Each
# upload needs a new version number (package.json "version").
#
# It refuses a dirty tree or a commit that is not origin/main: what goes to
# Microsoft is exactly what stands on main.
# ────────────────────────────────────────────────────────────────────
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECRETS="${AREGOLAND_SECRETS:-/root/Aregoland/secrets}"
cd "$REPO_ROOT"
# As in extension-firefox-release.sh: node's compile cache not in /tmp.
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

log() { echo "[edge-release] $*"; }
fail() { log "FEHLER: $*"; exit 1; }

[ -r "$SECRETS/edge-addons.env" ] || fail "$SECRETS/edge-addons.env fehlt oder ist nicht lesbar"
git fetch -q origin main
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "der Baum hat Änderungen — nur ein sauberer Stand von main geht zu Microsoft"
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || fail "HEAD ist nicht origin/main — erst 'git checkout --detach origin/main'"

version=$(node -p 'require("./package.json").version')
log "Erweiterung $version bauen (live) …"
pnpm install --frozen-lockfile
AREGOLAND_EXTENSION_TEST_HOSTS= pnpm build:extension
zip="dist-extension/aregoland-tresor-chromium-$version.zip"
[ -f "$zip" ] || fail "$zip fehlt nach dem Bau"

# Read as text, never sourced: Microsoft's key may carry `$` and other signs of
# the shell — sourcing broke on it and printed a piece of the key (6785p).
while IFS= read -r line || [ -n "$line" ]; do
	line=${line%$'\r'}
	name=${line%%=*}
	value=${line#*=}
	case "$value" in \"*\" | \'*\') value=${value:1:-1} ;; esac
	case "$name" in EDGE_CLIENT_ID | EDGE_API_KEY | EDGE_PRODUCT_ID) export "$name=$value" ;; esac
done <"$SECRETS/edge-addons.env"
pnpm exec tsx scripts/edge-upload.ts "$zip"
