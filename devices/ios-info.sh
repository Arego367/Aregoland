#!/bin/bash
# What the iPhone at the Mac says about itself and its apps (cover sheet 3375):
# connection, pairing and developer state, iOS version, installed developer
# apps, and the provisioning profiles on it — for a launch that iOS refuses.
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "no iPhone on the cable"; xcrun devicectl list devices; exit 2; }
echo "== device $udid"
xcrun devicectl device info details --device "$udid" 2>&1 | grep -iE 'name|osVersion|developerMode|pairing|ddi|tunnel|bootState|transport|reality|marketing' | sed -n 1,40p
echo "== apps (developer installed)"
xcrun devicectl device info apps --device "$udid" --include-all-apps 2>&1 | grep -iE 'aregoland|Name ' | sed -n 1,20p
echo "== lock state"
xcrun devicectl device info lockState --device "$udid" 2>&1 | sed -n 1,10p || true
echo "== display / developer mode"
xcrun devicectl device info details --device "$udid" 2>&1 | grep -iE 'developerModeStatus|ddiServicesAvailable|screen|passcode' | sed -n 1,10p || true
echo "== devicectl device help"
xcrun devicectl device --help 2>&1 | sed -n 1,40p
echo "== capture help"
xcrun devicectl device capture --help 2>&1 | sed -n 1,30p || true
xcrun devicectl device screenshot --help 2>&1 | sed -n 1,20p || true
echo "== signing identities on the Mac"
security find-identity -v -p codesigning | sed 's/[0-9A-F]\{40\}/<hash>/'
exit 0
