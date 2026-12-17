#!/bin/bash
# Put the AppImage of a seat's build check on the Linux VM (cover sheet 3381).
# The VM downloads it itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices/ only)
#   kz-device linux start <folder> install-linux <run> [test]
#
# Without <run>, the AppImage in the sent folder's artifacts/ is taken.
# An AppImage needs no install and no sudo: it goes to
# ~/Applications/aregoland-check.AppImage (the one before it is replaced) and
# is started there by whoever tests. Built without updater signatures.
# 3653d: with `test` the TEST APP's AppImage (the seat build's kind
# linux-test, aregoland-test-linux-*) goes to ~/Applications/aregoland-test.AppImage,
# beside the real app.
# 5375j: with `checkapp` the same test AppImage goes to
# ~/Applications/aregoland-checkapp.AppImage — the second, free dev app for
# checks under a fresh check account (devices/start-check-app.sh); kind2's
# test app is not touched.
set -u
want=store
[ "${2:-}" = test ] && want=test
[ "${2:-}" = checkapp ] && want=checkapp
# 4357: `install-linux linux-v0.0.<n>` takes that RELEASE's AppImage - the store
# gate's check before the updater offers it (devices/store-check-linux.sh starts it).
if [[ "${1:-}" =~ ^[0-9]+$ || "${1:-}" =~ ^linux-v[0-9.]+$ ]]; then
	if [[ "$1" =~ ^linux-v ]]; then rel=$1; else rel=seat-build-$1; fi
	api="https://forgejo.aregoland.de/api/v1/repos/Aregoland/aregoland/releases/tags/$rel"
	url=$(curl -fsS "$api" | WANT=$want python3 -c 'import json,os,sys
test = os.environ["WANT"] in ("test", "checkapp")
for a in json.load(sys.stdin).get("assets", []):
    if a["name"].endswith(".AppImage") and a["name"].startswith("aregoland-test-") == test: print(a["browser_download_url"]); break') \
		|| { echo "no release $rel — a seat build older than 7 days, or its publish job failed"; exit 2; }
	[ -n "$url" ] || { echo "$rel has no $want AppImage$([ "$want" = store ] || echo ' (a seat build with the kind linux-test)')"; exit 2; }
	mkdir -p "$KZ_SRC/artifacts"
	echo "downloading $url"
	curl -fsSL -o "$KZ_SRC/artifacts/$(basename "$url")" "$url" || { echo "download failed"; exit 1; }
fi
if [ "$want" = test ]; then
	f=$(ls "$KZ_SRC"/artifacts/aregoland-test-*.AppImage 2>/dev/null | sed -n 1p)
	target=$HOME/Applications/aregoland-test.AppImage
elif [ "$want" = checkapp ]; then
	f=$(ls "$KZ_SRC"/artifacts/aregoland-test-*.AppImage 2>/dev/null | sed -n 1p)
	target=$HOME/Applications/aregoland-checkapp.AppImage
else
	f=$(ls "$KZ_SRC"/artifacts/*.AppImage 2>/dev/null | grep -v '/aregoland-test-' | sed -n 1p)
	target=$HOME/Applications/aregoland-check.AppImage
fi
[ -n "$f" ] || { echo "no $want AppImage: give the run number, or send a folder with artifacts/*.AppImage"; exit 2; }
mkdir -p "$HOME/Applications"
install -m 755 "$f" "$target" || exit 1
echo "installed $(basename "$f") as $target ($(sha256sum "$target" | cut -d' ' -f1))"
# 6480i: laying the file does not touch a running app — kind2's test app kept
# its old shell for hours after an install (it reported `shell unknown`).
if [ "$want" = test ] && pgrep -f 'aregoland-desktop' >/dev/null 2>&1; then
	echo "NOTE: the running test app is still the OLD one — it takes this file only after"
	echo "      start-test-app <role> (e.g. kind2) ends and starts it anew"
fi
# 6578: a seat build in the REAL slot is a check build - it serves its own
# embedded page and never takes live's web part (ota_assets CHECK_BUILD).
if [ "$want" = store ] && ! [[ "${1:-}" =~ ^linux-v ]]; then
	echo "NOTE: the REAL app (aregoland-check.AppImage) is now a seat check build: it takes NO"
	echo "      web part update from live. When the check is done, put the release back:"
	echo "      kz-device linux start <jobs> store-check-linux linux-v0.0.<newest>"
fi
