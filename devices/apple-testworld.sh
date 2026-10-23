#!/bin/bash
# The two Apple test devices into the test world for good (cover sheet 3461ec,
# 3653d): the Mac and the iPhone get the TEST APP of this folder (scheme
# AregolandTest, eu.aregoland.app.test — its page is dev's; the real app
# eu.aregoland.app stays as it is), each is started once with the page
# driver's `testworld-<role>` (DebugDriver.swift) — dev's page makes the test
# account and takes the role — and then each is started again the plain way,
# so it runs its test run as any later start will (the role stays).
#   apple-testworld                    Mac → grosseltern, iPhone → elternteil
#   apple-testworld <mac> <iphone>     other roles (kind, elternteil, freund, grosseltern, kind2)
#   apple-testworld level [<mac> <iphone>]   the standing accounts to their role's
#                                      level (testlevel-<role>: adults Ab 18, Kind
#                                      Ab 12 — a level-0 account asks nobody for contact)
#   apple-testworld resume             no build, no driver: both apps started
#                                      again the plain way — after another Apple
#                                      job ended them (they share the one Mac)
# Not with -KZFresh: the dev page's storage is the one every later start uses.
# The account steps are optional, so a run that stopped at the role pick goes
# on there; a device that holds its role already needs only `resume`.
# Back come both KZ logs and result/iphone-testworld.png (no Mac picture: a job
# takes none, devices/README.md „Mac screen"; the Mac's KZ lines say it).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
mac_app=$HOME/Applications/AregolandTest.app
bundle=eu.aregoland.app.test

plain_start() {
	pkill -x AregolandTest 2>/dev/null || true
	# right after the kill LaunchServices still holds the old process (error -600)
	for _ in 1 2 3 4 5; do sleep 3; open -a "$mac_app" 2>/dev/null && break; done
	xcrun devicectl device process launch --terminate-existing --device "$udid" "$bundle" 2>&1 | tail -1
	sleep 30
	xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-testworld.png" 2>&1 | tail -1 || true
}

if [ "${1:-}" = resume ]; then
	[ -d "$mac_app" ] || { echo "error: no $mac_app — run apple-testworld first"; exit 2; }
	plain_start
	echo "resume: both apps started"
	exit 0
fi

drive=testworld
if [ "${1:-}" = level ]; then drive=testlevel; shift; fi
mac_role=${1:-grosseltern} phone_role=${2:-elternteil}
for r in "$mac_role" "$phone_role"; do
	case "$r" in kind|elternteil|freund|grosseltern|kind2) ;; *) echo "error: unknown role $r"; exit 2 ;; esac
done
[ "$mac_role" != "$phone_role" ] || { echo "error: one role per device"; exit 2; }
debug_builds "$udid" AregolandTest
node "$KZ_SRC/scripts/check-store-shell.mjs" "$DERIVED/mac/Build/Products/Debug/AregolandTest.app" --test
# the Mac app out of DerivedData, so a later build does not replace it under the running test device
mkdir -p "$HOME/Applications"
rm -rf "$mac_app"
ditto "$DERIVED/mac/Build/Products/Debug/AregolandTest.app" "$mac_app"

work=$(mktemp -d)
mac_log=$work/mac.log phone_log=$work/phone.log
pkill -x AregolandTest 2>/dev/null || true
open -n -a "$mac_app" --stdout "$mac_log" --stderr "$mac_log" --args -KZDrive "$drive-$mac_role"
xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$bundle" -- \
	-KZDrive "$drive-$phone_role" >"$phone_log" 2>&1 &
phone=$!
for _ in $(seq 1 600); do
	grep -q '^KZDRIVE' "$mac_log" && grep -q '^KZDRIVE' "$phone_log" && break
	sleep 1
done
sleep 2
echo "— Mac ($mac_role)"; grep -E '^KZ(STEP|DRIVE|PAGE|VAL shellError) ' "$mac_log" || tail -20 "$mac_log"
echo "— iPhone ($phone_role)"; grep -E '^KZ(STEP|DRIVE|PAGE|VAL shellError) ' "$phone_log" | tr -d '\r' || tail -20 "$phone_log"
kill "$phone" 2>/dev/null || true
ok=0
grep -q '^KZDRIVE ok' "$mac_log" && grep -q '^KZDRIVE ok' "$phone_log" && ok=1
rm -rf "$work"
plain_start
[ "$ok" -eq 1 ] && echo "$drive: green (Mac $mac_role, iPhone $phone_role)" || { echo "$drive: red"; exit 4; }
