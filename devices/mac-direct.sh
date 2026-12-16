#!/bin/bash
# The Mac app as a download from our own site (cover sheet 3375, Aras 3375f):
# the same app as in the store, signed with Developer ID instead, checked by
# Apple (notarized) and stapled, so macOS opens it without a warning. This run
# builds, signs and hands the disk image to Apple; `mac-notary <id>` staples it
# once Apple accepted (the run never waits for Apple, see apple-common.sh).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
echo "Mac download, version $APPLE_VERSION ($APPLE_BUILD)"
web_bundle
app_icon
xcode_project
signing_keychain
# The Developer ID certificate Aras made from mac-devid-csr.sh's request.
if ! grep -q 'Developer ID Application' <<<"$(security find-identity -v -p codesigning)"; then
	[ -f "$HOME/kz/developer-id.cer" ] || { echo "error: no Developer ID certificate — run mac-devid-csr first, Aras makes it from the request"; exit 2; }
	security import "$HOME/kz/developer-id.cer" -k "$HOME/kz/signing.keychain-db"
fi
work=$HOME/kz/direct-mac
rm -rf "$work"; mkdir -p "$work/dmg"
cat >"$work/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>method</key><string>developer-id</string>
	<key>destination</key><string>export</string>
	<key>signingStyle</key><string>automatic</string>
	<key>teamID</key><string>X76H4B3YAG</string>
</dict></plist>
PLIST
cd "$KZ_SRC/native/ios"
set +e
xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Release \
	-destination "generic/platform=macOS" -derivedDataPath "$DERIVED/macOS-release" \
	-archivePath "$work/Aregoland.xcarchive" "${ASC_AUTH[@]}" \
	MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" AREGOLAND_BUILD_COMMIT="$APPLE_COMMIT" \
	archive 2>&1 | grep -E 'error|warning: |\*\* ' | tail -80
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
xcodebuild -exportArchive -archivePath "$work/Aregoland.xcarchive" \
	-exportOptionsPlist "$work/export.plist" -exportPath "$work/export" "${ASC_AUTH[@]}" 2>&1 | tail -40
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
set -e
app=$work/export/Aregoland.app
codesign -dv "$app" 2>&1 | grep -E 'Authority=Developer ID|TeamIdentifier'
dmg=$KZ_RESULT/Aregoland-$APPLE_VERSION.dmg
cp -R "$app" "$work/dmg/"
ln -s /Applications "$work/dmg/Programme"
hdiutil create -volname Aregoland -srcfolder "$work/dmg" -ov -format UDZO "$dmg" >/dev/null
codesign --sign "Developer ID Application" --timestamp "$dmg"
notary_submit "$dmg"
echo "download built: $(basename "$dmg") ($(du -h "$dmg" | cut -f1)) — Apple checks it now; then: mac-notary <id>"
