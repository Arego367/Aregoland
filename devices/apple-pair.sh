#!/bin/bash
# Pairing between the two Apple apps (cover sheet 3375cc): the Mac app makes a
# new account and is the existing device, the app on the real iPhone joins it
# as a second device — both driven from inside the page (DebugDriver.swift,
# scenarios pairhost and pairjoin), both started fresh (in-memory data, so
# nothing stays on either device but one more test account on the server).
# This job carries the two codes across: the iPhone's device code to the Mac
# (served on 127.0.0.1:47391 — the Mac app's container is not ours to write),
# the Mac's short code to the iPhone (a file copied into the app's Documents).
# Back come both KZ logs and result/iphone-pair.png; green only when both
# sides end with KZDRIVE ok.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
web_bundle
app_icon
xcode_project
signing_keychain
cd "$KZ_SRC/native/ios"
for dest in "platform=iOS,id=$udid" "platform=macOS"; do
	set +e
	xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
		-destination "$dest" -derivedDataPath "$DERIVED/$([ "$dest" = platform=macOS ] && echo mac || echo ios)" \
		-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
		MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
		build 2>&1 | grep -E 'error|\*\* ' | tail -30
	rc=${PIPESTATUS[0]}
	set -e
	[ "$rc" -eq 0 ] || exit "$rc"
done
xcrun devicectl device install app --device "$udid" "$DERIVED/ios/Build/Products/Debug-iphoneos/Aregoland.app" 2>&1 | tail -2

work=$(mktemp -d)
mac_log=$work/mac.log phone_log=$work/phone.log
echo '{}' >"$work/kz-input.json"
python3 -m http.server 47391 --bind 127.0.0.1 --directory "$work" >/dev/null 2>&1 &
server=$!
osascript -e 'quit app "Aregoland"' >/dev/null 2>&1 || true
open -n -a "$DERIVED/mac/Build/Products/Debug/Aregoland.app" --stdout "$mac_log" --stderr "$mac_log" \
	--args -KZFresh YES -KZDrive pairhost
xcrun devicectl device process launch --console --terminate-existing --device "$udid" eu.aregoland.app -- \
	-KZFresh YES -KZDrive pairjoin >"$phone_log" 2>&1 &
phone=$!

val() { sed -n "s/^KZVAL $2 //p" "$1" | tail -1; }
sent_device='' sent_pair=''
for _ in $(seq 1 600); do
	if [ -z "$sent_device" ] && code=$(val "$phone_log" deviceCode) && [ -n "$code" ]; then
		python3 -c 'import json,sys; json.dump({"deviceCode": sys.argv[1]}, open(sys.argv[2], "w"))' "$code" "$work/kz-input.json"
		sent_device=1 && echo "job: device code handed to the Mac"
	fi
	if [ -z "$sent_pair" ] && code=$(val "$mac_log" pairCode) && [ -n "$code" ]; then
		python3 -c 'import json,sys; json.dump({"pairCode": sys.argv[1]}, open(sys.argv[2], "w"))' "$code" "$work/phone-input.json"
		xcrun devicectl device copy to --device "$udid" --domain-type appDataContainer \
			--domain-identifier eu.aregoland.app --source "$work/phone-input.json" \
			--destination Documents/kz-input.json 2>&1 | tail -1
		sent_pair=1 && echo "job: short code handed to the iPhone"
	fi
	grep -q '^KZDRIVE' "$mac_log" && grep -q '^KZDRIVE' "$phone_log" && break
	grep -q '^KZDRIVE fail' "$mac_log" "$phone_log" && break
	sleep 1
done
sleep 2
echo "— Mac (existing device)"; grep -E '^KZ' "$mac_log" | grep -v '^KZVAL' || tail -20 "$mac_log"
echo "— iPhone (joining device)"; grep -E '^KZ' "$phone_log" | grep -v '^KZVAL' || tail -20 "$phone_log"
xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-pair.png" 2>&1 | tail -1 || true
kill "$phone" "$server" 2>/dev/null || true
osascript -e 'quit app "Aregoland"' >/dev/null 2>&1 || true
ok=0
grep -q '^KZDRIVE ok' "$mac_log" && grep -q '^KZDRIVE ok' "$phone_log" && ok=1
rm -rf "$work"
[ "$ok" -eq 1 ] && echo "pairing: green" || { echo "pairing: red"; exit 4; }
