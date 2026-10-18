#!/bin/bash
# The Apple app on the real iPhone (cover sheet 3375): build the web bundle,
# make the Xcode project, sign it for development with the API key, install it
# on the iPhone at the Mac, start it and take a picture of its screen
# (devicectl — no UI test: the iPhone's automation mode does not come up over
# ssh, 3375be). The picture comes back as result/iphone-start.png, the app's
# start in the log. No simulator (Aras).
# `ios-device probe`: started with -KZProbe instead, its console read for a
# minute — the KZPROBE line (WebCrypto and CSP on the custom scheme, 3375t,
# native/ios/AregolandShell/DebugProbe.swift) and result/iphone-probe.png.
# `ios-device drive [account]`: started as a new device with the page driver
# (DebugDriver.swift, 3375cc) — its KZSTEP lines, the KZDRIVE end line and
# result/iphone-drive.png; a failed scenario fails the job.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; xcrun devicectl list devices; exit 2; }
echo "iPhone: $udid, version $APPLE_VERSION ($APPLE_BUILD)"
web_bundle
app_icon
xcode_project
signing_keychain
cd "$KZ_SRC/native/ios"
set +e
xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
	-destination "platform=iOS,id=$udid" -derivedDataPath "$DERIVED/ios" \
	-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
	MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
	build 2>&1 | grep -E 'error|warning: |\*\* ' | tail -60
rc=${PIPESTATUS[0]}
set -e
[ "$rc" -eq 0 ] || exit "$rc"
app="$DERIVED/ios/Build/Products/Debug-iphoneos/Aregoland.app"
xcrun devicectl device install app --device "$udid" "$app" 2>&1 | tail -5
shot="$KZ_RESULT/iphone-start.png"
if [ "${1:-}" = probe ] || [ "${1:-}" = drive ]; then
	if [ "$1" = probe ]; then args=(-KZProbe) last='^KZPROBE ' wait=60
	else args=(-KZFresh YES -KZDrive "${2:-account}") last='^KZDRIVE ' wait=300; fi
	shot="$KZ_RESULT/iphone-$1.png"
	console="$KZ_RESULT/.console.log"
	xcrun devicectl device process launch --console --terminate-existing --device "$udid" eu.aregoland.app -- "${args[@]}" >"$console" 2>&1 &
	pid=$!
	for _ in $(seq 1 "$wait"); do grep -q "$last" "$console" && break; sleep 1; done
	sleep 2
	grep -E '^KZ(FRESH|STEP|PROBE|DRIVE) ' "$console" || true
	grep -q "$last" "$console" || { echo "error: no ${last#^} line in $wait s"; tail -20 "$console"; drive_failed=1; }
	# the picture while the console still holds the app — ending it ends the app
	xcrun devicectl device capture screenshot --device "$udid" --destination "$shot" 2>&1 | tail -3 || true
	kill "$pid" 2>/dev/null || true
	grep -q '^KZDRIVE fail' "$console" && drive_failed=1
	rm -f "$console"
else
	xcrun devicectl device process launch --terminate-existing --device "$udid" eu.aregoland.app 2>&1 | tail -5
	sleep 20
	xcrun devicectl device capture screenshot --device "$udid" --destination "$shot" 2>&1 | tail -3 || true
fi
xcrun devicectl device info apps --device "$udid" 2>&1 | grep -i aregoland || true
[ -s "$shot" ] || { echo "error: no screen picture from devicectl (3384c)"; exit 3; }
echo "screenshot: $(basename "$shot")"
[ -z "${drive_failed:-}" ] || exit 4
