#!/bin/bash
# The Apple app on the real iPhone (cover sheet 3375): build the web bundle,
# make the Xcode project, sign it for development with the API key, install it
# on the iPhone at the Mac, start it and take a picture of its screen
# (devicectl — no UI test: the iPhone's automation mode does not come up over
# ssh, 3375be). The picture comes back as result/iphone-start.png, the app's
# start in the log. No simulator (Aras).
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
xcrun devicectl device process launch --terminate-existing --device "$udid" eu.aregoland.app 2>&1 | tail -5
sleep 20
shot="$KZ_RESULT/iphone-start.png"
if ! xcrun devicectl device capture screenshot --device "$udid" --output "$shot" 2>/dev/null; then
	xcrun devicectl device capture screenshot --help 2>&1 | sed -n '/USAGE/,/OPTIONS/p'
	xcrun devicectl device capture screenshot --device "$udid" --destination "$shot" 2>&1 | tail -3 || true
fi
xcrun devicectl device info apps --device "$udid" 2>&1 | grep -i aregoland || true
[ -s "$shot" ] || { echo "error: no screen picture from devicectl (3384c)"; exit 3; }
echo "screenshot: iphone-start.png"
