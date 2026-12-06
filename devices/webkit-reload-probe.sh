#!/bin/bash
# WebKit reload probe (3382aa) — Mac. Loads the live app in Playwright WebKit on
# a persistent test profile, reloads it, and logs from document start every
# IndexedDB open (blocked / upgrade / success / versionchange / close), every
# Web Lock request and grant, page lifecycle events and the document and script
# requests of both documents. Finds where a reload of an account with contacts
# hangs (tester finding 3382z).
#
#   kz-device mac start <folder> webkit-reload-probe [profile-dir] [url] [block-sw|close-ws|blank-first|static|close-idb|release-line|close-line-ws]
#
# block-sw: the same run with service workers blocked (3382bc).
# close-ws: closes the page's WebSockets right before the reload (3382bh).
# blank-first: about:blank, then the app again, instead of a reload (3382bk).
# static: after the app ran, reload a static page of the origin (3382bk).
# close-idb: like static, but the page's IndexedDB connections are closed first (3382bo).
# release-line / close-line-ws: like static, but the signaling-line Web Lock is
#   given back / only the signaling WebSockets are closed first (3382br).
# profile-dir defaults to the tester's WebKit profile under ~/kz-testkonten.
set -u
profile=${1:-}
url=${2:-https://app.aregoland.eu/}
mode=${3:-}
if [ -z "$profile" ]; then
	profile=$(find "$HOME/kz-testkonten" -maxdepth 2 -type d -iname '*webkit*' 2>/dev/null | grep -iv webkit2 | sed -n 1p)
fi
[ -d "$profile" ] || { echo "no WebKit profile found (give the profile dir as the first argument):"; ls -la "$HOME/kz-testkonten" 2>&1; exit 2; }
echo "profile: $profile"
echo "url: $url"
work="$HOME/kz/webkit-probe"
mkdir -p "$work"
cd "$work" || exit 2
[ -f package.json ] || echo '{"private":true}' >package.json
npm install --no-audit --no-fund --silent playwright@latest >/dev/null 2>&1 || { echo "npm install playwright failed"; exit 2; }
npx --yes playwright install webkit >/dev/null 2>&1 || echo "playwright install webkit: failed (going on with what is there)"
# a copy: a profile in use by another run would refuse a second browser
copy="$work/profile-copy"
rm -rf "$copy" && cp -R "$profile" "$copy"
node "$KZ_SRC/devices/webkit-reload-probe.cjs" "$copy" "$url" "$KZ_RESULT" "$mode" 2>&1 | tee "$KZ_RESULT/probe.log"
rm -rf "$copy"
exit 0
