#!/bin/bash
# Camera and microphone for the Apple apps (cover sheet 3375cd). The system
# asks once per app and device, and only a person can answer.
#   apple-permissions        lays the question on the iPhone and the Mac (the
#                            Debug apps started with `-KZDrive permissions`)
#                            and leaves them standing — the job does not wait
#                            for the answer; result/iphone-permissions.png
#                            shows what the iPhone asks
#   apple-permissions check  asks again and says what came back on each
#                            device: granted, NotAllowedError (refused) or no
#                            answer within a minute (still open)
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
mac_app="$DERIVED/mac/Build/Products/Debug/Aregoland.app"
pkill -x Aregoland 2>/dev/null || true
if [ "${1:-}" != check ]; then
	debug_builds "$udid"
	xcrun devicectl device process launch --terminate-existing --device "$udid" eu.aregoland.app -- \
		-KZDrive permissions 2>&1 | tail -1
	open -n -a "$mac_app" --args -KZDrive permissions
	sleep 15
	xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-permissions.png" 2>&1 | tail -1
	echo "the question stands on both devices"
	exit 0
fi
work=$(mktemp -d)
open -n -a "$mac_app" --stdout "$work/mac.log" --stderr "$work/mac.log" --args -KZFresh YES -KZDrive permissions
xcrun devicectl device process launch --console --terminate-existing --device "$udid" eu.aregoland.app -- \
	-KZFresh YES -KZDrive permissions >"$work/phone.log" 2>&1 &
phone=$!
for _ in $(seq 1 60); do
	grep -q '^KZMEDIA' "$work/mac.log" 2>/dev/null && grep -q '^KZMEDIA' "$work/phone.log" && break
	sleep 1
done
for side in mac phone; do
	answer=$(sed -n 's/^KZMEDIA //p' "$work/$side.log" | tail -1)
	echo "$side: ${answer:-no answer (the question is still open)}"
	[ -n "$answer" ] || grep -E '^KZ' "$work/$side.log" | tail -5
done
kill "$phone" 2>/dev/null || true
pkill -x Aregoland 2>/dev/null || true
rm -rf "$work"
