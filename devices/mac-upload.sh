#!/bin/bash
# The Apple app for macOS to App Store Connect (cover sheet 3375): build the web
# bundle, archive, sign for the store with the API key, upload. It lands in
# App Store Connect as a new build of „Aregoland" (TestFlight processing);
# whether and when it goes to the store is a separate step there.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
echo "macOS upload, version $APPLE_VERSION ($APPLE_BUILD)"
web_bundle
app_icon
xcode_project
signing_keychain
set +e
store_upload macOS
rc=$?
set -e
exit "$rc"
