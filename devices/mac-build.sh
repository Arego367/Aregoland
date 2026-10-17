#!/bin/bash
# The Apple app on the Mac itself (cover sheet 3375): the same project as the
# iPhone, built for macOS (sandboxed, as the store and the download carry it),
# signed for development with the API key, then the launch check. The
# screenshot of the started app comes back as result/mac-start.png.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
echo "Mac, version $APPLE_VERSION ($APPLE_BUILD)"
web_bundle
app_icon
xcode_project
signing_keychain
cd "$KZ_SRC/native/ios"
set +e
xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
	-destination "platform=macOS" -derivedDataPath "$DERIVED/mac" \
	-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
	-resultBundlePath "$KZ_RESULT/mac.xcresult" \
	MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
	test 2>&1 | grep -v '^\s*$' | tail -200
rc=${PIPESTATUS[0]}
set -e
mkdir -p "$KZ_RESULT/shots"
xcrun xcresulttool export attachments --path "$KZ_RESULT/mac.xcresult" --output-path "$KZ_RESULT/shots" >/dev/null 2>&1 || true
shot=$(find "$KZ_RESULT/shots" -name '*.png' | head -1)
[ -n "$shot" ] && mv "$shot" "$KZ_RESULT/mac-start.png" && echo "screenshot: mac-start.png"
rm -rf "$KZ_RESULT/shots" "$KZ_RESULT/mac.xcresult"
exit "$rc"
