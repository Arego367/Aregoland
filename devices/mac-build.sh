#!/bin/bash
# The Apple app on the Mac itself (cover sheet 3375): the same project as the
# iPhone, built for macOS (sandboxed, as the store and the download carry it),
# signed for development with the API key, then the UI tests: the launch
# check (result/mac-start.png) and the page probe (result/mac-probe.png, its
# KZPROBE line in the log — WebCrypto and CSP on the custom scheme, 3375t)
# and the folder hands (result/mac-folder.png, KZFOLDER line, 4238).
# `mac-build drive` runs the account flow instead (result/mac-drive.png).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
echo "Mac, version $APPLE_VERSION ($APPLE_BUILD)"
# `mac-build drive`: only the account flow (DriveTests, 3375cc) — it makes a
# new account every run, so the plain build leaves it out
if [ "${1:-}" = drive ]; then tests=(-only-testing:AregolandUITests/DriveTests)
else tests=(-skip-testing:AregolandUITests/DriveTests); fi
web_bundle
app_icon
xcode_project
signing_keychain
cd "$KZ_SRC/native/ios"
# 3435aa: the Mac is a test device — the door resumes its test-world app after
# every job (3461). The UI tests launch the same bundle id, and with that app
# still running they met it instead of their own start: the probe saw a
# Testlauf window and never its line (3435p hung 30 s, 3435y 120 s). Stop every
# instance first, as apple-pair does; the door resumes it after this job.
pkill -x Aregoland 2>/dev/null || true
for _ in $(seq 1 20); do pgrep -x Aregoland >/dev/null || break; sleep 0.5; done
pkill -9 -x Aregoland 2>/dev/null || true
echo "test app stopped: $(pgrep -x Aregoland >/dev/null && echo NO || echo yes)"
# 3643: the Mac hand (devices/hand.sh, its own scheme AregolandHand — never run
# here) is a UI test too; it must not drive the screen beside these tests. It
# ends now, and kz-hand mac refuses to start it while this job runs.
[ -x "$HOME/kz/hand/kz-hand" ] && "$HOME/kz/hand/kz-hand" mac stop 2>&1 | sed -n 1,2p || true
set +e
xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
	-destination "platform=macOS" -derivedDataPath "$DERIVED/mac" \
	-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
	-resultBundlePath "$KZ_RESULT/mac.xcresult" \
	MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
	"${tests[@]}" test 2>&1 | grep -v '^\s*$' | tail -600
rc=${PIPESTATUS[0]}
set -e
# 3653d: the real app's build carries nothing of the test app (card 0.130).
if [ -d "$DERIVED/mac/Build/Products/Debug/Aregoland.app" ]; then
	node "$KZ_SRC/scripts/check-store-shell.mjs" "$DERIVED/mac/Build/Products/Debug/Aregoland.app" || rc=1
fi
# 3435ag: what the app itself said about its start (DebugStage, NSLog) — a UI
# test's app writes its stdout nowhere this job can read — and any crash
# report of this run.
echo "— app stages (system log)"
log show --last 15m --style compact --predicate 'process == "Aregoland" AND eventMessage CONTAINS "KZSTAGE"' 2>&1 | tail -80 || true
echo "— crash reports"
find "$HOME/Library/Logs/DiagnosticReports" -maxdepth 1 -iname 'Aregoland*' -mmin -20 2>/dev/null | while read -r f; do echo "$f"; head -40 "$f"; done
mkdir -p "$KZ_RESULT/shots"
xcrun xcresulttool export attachments --path "$KZ_RESULT/mac.xcresult" --output-path "$KZ_RESULT/shots" >/dev/null 2>&1 || true
# one picture per test: the launch check's „start", the probe's „probe" (3375t)
# — the export names its files by id; manifest.json carries the attachment names
python3 - "$KZ_RESULT/shots" "$KZ_RESULT" <<'PY' || true
import json, os, sys
shots, result = sys.argv[1:3]
for test in json.load(open(os.path.join(shots, "manifest.json"))):
    for a in test.get("attachments", []):
        name = a.get("suggestedHumanReadableName", "")
        for want in ("start", "probe", "drive", "folder"):
            if name.startswith(want) and a["exportedFileName"].endswith(".png"):
                os.replace(os.path.join(shots, a["exportedFileName"]), os.path.join(result, f"mac-{want}.png"))
                print(f"screenshot: mac-{want}.png")
PY
rm -rf "$KZ_RESULT/shots" "$KZ_RESULT/mac.xcresult"
exit "$rc"
