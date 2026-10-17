#!/bin/bash
# The Apple app on the real iPhone (cover sheet 3375): build the web bundle,
# make the Xcode project, sign it for development with the API key, install it
# on the iPhone at the Mac and run the launch check. The screenshot of the
# started app comes back as result/iphone-start.png, the test log in the log.
# No simulator (Aras).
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
	-resultBundlePath "$KZ_RESULT/ios.xcresult" \
	MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
	test 2>&1 | grep -v '^\s*$' | tail -200
rc=${PIPESTATUS[0]}
set -e
mkdir -p "$KZ_RESULT/shots"
xcrun xcresulttool export attachments --path "$KZ_RESULT/ios.xcresult" --output-path "$KZ_RESULT/shots" >/dev/null 2>&1 || true
shot=$(find "$KZ_RESULT/shots" -name '*.png' | head -1)
[ -n "$shot" ] && mv "$shot" "$KZ_RESULT/iphone-start.png" && echo "screenshot: iphone-start.png"
rm -rf "$KZ_RESULT/shots" "$KZ_RESULT/ios.xcresult"
exit "$rc"
