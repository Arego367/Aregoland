#!/bin/bash
# Checklist P58 by a device job (cover sheet 3375, step 3375ej): the Mac download
# as a stranger gets it — loaded from the public release URL, the quarantine flag
# set by hand (curl sets none; Safari would), then Gatekeeper's verdict on the
# .dmg and on the app copied out of it, and a start of that copy.
#   mac-download-check [tag]   (default macos-v0.0.1)
# The app is copied to a scratch folder, never into /Programme; it is started with
# `open -g` apart from the job and ended again by the job.
#
# 4357ah — THE STORE CHECK BEFORE THE DOWNLOAD IS PUBLISHED (Aras 4357z: no
# version reaches anybody before it ran on the real device):
#   mac-download-check file <path under ~/kz/…/*.dmg> macos-v0.0.<n>
# runs the same checks on the notarized image mac-notary laid, before
# `kz-knopf mac-download` publishes it; the tester answers on CC's store gate
# (POST /api/store-gate/macos-v0.0.<n>/green|red), and the button refuses
# without that green.
set -uo pipefail
quelle=
if [ "${1:-}" = file ]; then
	quelle=${2:-}
	case "$quelle" in "$HOME"/kz/*.dmg) [ -f "$quelle" ] || { echo "no file $quelle"; exit 2; } ;; *) echo "file: only a .dmg under ~/kz"; exit 2 ;; esac
	tag=${3:-}
	[[ "$tag" =~ ^macos-v0\.0\.[0-9]+$ ]] || { echo "usage: mac-download-check file <dmg> macos-v0.0.<n>"; exit 2; }
else
	tag=${1:-macos-v0.0.1}
fi
ver=${tag#macos-}
base=https://forgejo.aregoland.de/Aregoland/aregoland/releases/download/$tag
work=$(mktemp -d /tmp/p58.XXXXXX)
dmg=$work/Aregoland-macOS-$ver.dmg
fail=0
step() { echo; echo "== $*"; }

if [ -n "$quelle" ]; then
	step "the notarized image before it is published: $quelle"
	cp "$quelle" "$dmg" || { echo "FAIL copy"; exit 1; }
	echo "sha256 $(shasum -a 256 "$dmg" | cut -d' ' -f1) — the hash kz-knopf mac-download publishes"
else
	step "download $base"
	curl -fsSL -o "$dmg" "$base/Aregoland-macOS-$ver.dmg" || { echo "FAIL download"; exit 1; }
	curl -fsSL -o "$work/SHA256SUMS" "$base/SHA256SUMS" || { echo "FAIL SHA256SUMS"; exit 1; }
	have=$(shasum -a 256 "$dmg" | cut -d' ' -f1)
	want=$(grep "Aregoland-macOS-$ver.dmg" "$work/SHA256SUMS" | cut -d' ' -f1)
	echo "sha256 $have (SHA256SUMS: $want)"
	[ -n "$want" ] && [ "$have" = "$want" ] || { echo "FAIL hash"; fail=1; }
fi

step "quarantine flag set by hand (as Safari would)"
xattr -w com.apple.quarantine "0081;$(printf '%x' "$(date +%s)");Safari;" "$dmg"
xattr -p com.apple.quarantine "$dmg"

step "Gatekeeper on the .dmg"
spctl -a -vv -t open --context context:primary-signature "$dmg" 2>&1 || fail=1

step "mount, copy the app to a scratch folder"
mnt=$work/mnt; mkdir -p "$mnt" "$work/apps"
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null || { echo "FAIL mount"; exit 1; }
ls "$mnt"
# Finder carries the dmg's quarantine onto the copy; ditto does the same here
ditto "$mnt/Aregoland.app" "$work/apps/Aregoland.app"
hdiutil detach "$mnt" >/dev/null
xattr -p com.apple.quarantine "$work/apps/Aregoland.app" 2>/dev/null \
	|| xattr -w com.apple.quarantine "$(xattr -p com.apple.quarantine "$dmg")" "$work/apps/Aregoland.app"
echo "app quarantine: $(xattr -p com.apple.quarantine "$work/apps/Aregoland.app")"

step "Gatekeeper on the app"
spctl -a -vv "$work/apps/Aregoland.app" 2>&1 || fail=1
codesign --verify --deep --strict "$work/apps/Aregoland.app" 2>&1 && echo "codesign: valid" || fail=1
xcrun stapler validate "$work/apps/Aregoland.app" 2>&1 || true

step "start the copy"
open -g -n "$work/apps/Aregoland.app" 2>&1; echo "open rc=$?"
pid=""
for _ in $(seq 1 20); do
	# a quarantined app outside /Applications runs from a translocated copy (Gatekeeper's path)
	pid=$(pgrep -n -f "(AppTranslocation/.*|p58\..*/apps)/Aregoland.app/Contents/MacOS/")
	[ -n "$pid" ] && break
	sleep 1
done
if [ -n "$pid" ]; then
	echo "process: $(ps -o command= -p "$pid")"
	sleep 8
	if kill -0 "$pid" 2>/dev/null; then echo "running: pid $pid, still up after 8 s"; else echo "FAIL ended within 8 s"; fail=1; fi
else
	echo "FAIL no process"; fail=1
	ps axo pid,command | grep '[A]regoland.app' | sed -n 1,10p
fi
# what syspolicyd said about the start
log show --last 2m --style compact --predicate 'process == "syspolicyd" AND eventMessage CONTAINS "Aregoland"' 2>/dev/null | tail -10

# end every copy this job started (only translocated/scratch ones, never /Applications)
pkill -f "(AppTranslocation/.*|p58\..*/apps)/Aregoland.app/Contents/MacOS/" 2>/dev/null
rm -rf "$work"
echo
[ $fail = 0 ] && echo "P58 by device job: GREEN" || echo "P58 by device job: RED"
exit $fail
