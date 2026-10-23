#!/bin/bash
# Put the AppImage of a seat's build check on the Linux VM (cover sheet 3381).
# The VM downloads it itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices/ only)
#   kz-device linux start <folder> install-linux <run>
#
# Without <run>, the AppImage in the sent folder's artifacts/ is taken.
# An AppImage needs no install and no sudo: it goes to
# ~/Applications/aregoland-check.AppImage (the one before it is replaced) and
# is started there by whoever tests. Built without updater signatures.
set -u
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
	api="https://forgejo.aregoland.de/api/v1/repos/Aregoland/aregoland/releases/tags/seat-build-$1"
	url=$(curl -fsS "$api" | python3 -c 'import json,sys
for a in json.load(sys.stdin).get("assets", []):
    if a["name"].endswith(".AppImage"): print(a["browser_download_url"]); break') \
		|| { echo "no pre-release seat-build-$1 — older than 7 days, or its publish job failed"; exit 2; }
	[ -n "$url" ] || { echo "seat-build-$1 has no AppImage"; exit 2; }
	mkdir -p "$KZ_SRC/artifacts"
	echo "downloading $url"
	curl -fsSL -o "$KZ_SRC/artifacts/$(basename "$url")" "$url" || { echo "download failed"; exit 1; }
fi
f=$(ls "$KZ_SRC"/artifacts/*.AppImage 2>/dev/null | head -n 1)
[ -n "$f" ] || { echo "no AppImage: give the run number, or send a folder with artifacts/*.AppImage"; exit 2; }
mkdir -p "$HOME/Applications"
install -m 755 "$f" "$HOME/Applications/aregoland-check.AppImage" || exit 1
echo "installed $(basename "$f") as $HOME/Applications/aregoland-check.AppImage ($(sha256sum "$HOME/Applications/aregoland-check.AppImage" | cut -d' ' -f1))"
