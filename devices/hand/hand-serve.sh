#!/bin/bash
# One hand's server (cover sheet 3643), run by its launchd agent in the Mac's
# GUI session (laid by devices/hand.sh install as ~/kz/hand/hand-serve.sh):
#   hand-serve.sh iphone   iproxy 127.0.0.1:8701 → the iPhone's 8701 (without the
#                          cable: hand-relay.py → the CoreDevice tunnel, 6379), then the
#                          hand test on the iPhone; it ends itself after 3
#                          minutes without a command — never always-on: a
#                          running UI test keeps the phone's accessibility
#                          automation on, and the hot iPhone's SpringBoard
#                          restarted every few minutes under it (3643)
#   hand-serve.sh mac      the hand test on the Mac, port 8702; it ends itself
#                          after 10 minutes without a command, so it never sits
#                          beside the UI tests of mac-build
# kz-hand starts either again with its next command (launchctl kickstart).
# The test gets its port and token as TEST_RUNNER_KZ_HAND_* (xcodebuild hands
# TEST_RUNNER_<name> to the test runner as <name>).
# Bash 3.2 (macOS).
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
HAND=$(cd "$(dirname "$0")" && pwd)
device=${1:-}
say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
# keep the log short: the last 2000 lines
for f in "$HAND/$device.log"; do
	[ "$(wc -l <"$f" 2>/dev/null || echo 0)" -gt 4000 ] && tail -2000 "$f" >"$f.tmp" && mv "$f.tmp" "$f"
done
xctestrun=$(ls "$HAND/$device"/*.xctestrun 2>/dev/null | sed -n 1p)
[ -n "$xctestrun" ] || { say "no built hand for $device — devices/hand.sh install"; sleep 300; exit 1; }
export TEST_RUNNER_KZ_HAND_TOKEN
TEST_RUNNER_KZ_HAND_TOKEN=$(cat "$HAND/token" 2>/dev/null)
case "$device" in
	iphone)
		export TEST_RUNNER_KZ_HAND_PORT=8701 TEST_RUNNER_KZ_HAND_IDLE=180
		udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
		if [ -n "$udid" ]; then
			iproxy -u "$udid" -s 127.0.0.1 8701:8701 >>"$HAND/iproxy.log" 2>&1 &
			proxy=$!
		else
			# 6379: no cable link (from 11.12 the iPhone hung on the USB as
			# „!registered" for days, and a Mac reboot did not free it) —
			# devicectl still reaches the iPhone over Wi-Fi: the hand listens
			# on the CoreDevice tunnel's address and hand-relay.py carries
			# kz-hand's 127.0.0.1:8701 there
			way=$(/usr/bin/python3 -I -c '
import json, subprocess, tempfile, os
def ask(*args):
    f = tempfile.mktemp(suffix=".json")
    subprocess.run(["xcrun", "devicectl", *args, "--json-output", f],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90)
    try:
        return json.load(open(f))["result"]
    finally:
        if os.path.exists(f): os.unlink(f)
for d in ask("list", "devices")["devices"]:
    h = d.get("hardwareProperties", {})
    if h.get("platform") != "iOS" or h.get("reality") != "physical": continue
    if d.get("connectionProperties", {}).get("pairingState") != "paired": continue
    try:
        # asking for the details brings the tunnel up
        c = ask("device", "info", "details", "--device", h["udid"])["connectionProperties"]
    except Exception:
        continue
    if c.get("tunnelIPAddress"):
        print(h["udid"], c["tunnelIPAddress"]); break')
			udid=${way%% *}; tunnel=${way#* }
			[ -n "$way" ] && [ -n "$tunnel" ] || { say "no iPhone on the cable (usbmuxd sees none$(ioreg -p IOUSB -w0 2>/dev/null | grep -q 'iPhone@.*!registered' && echo '; the USB holds it unregistered')) and none over Wi-Fi (devicectl) — re-plug the iPhone's cable at the Mac"; exit 1; }
			say "no iPhone on the cable — over Wi-Fi through the CoreDevice tunnel [$tunnel]"
			export TEST_RUNNER_KZ_HAND_BIND=$tunnel
			/usr/bin/python3 -I "$HAND/hand-relay.py" 8701 "$tunnel" 8701 >>"$HAND/iproxy.log" 2>&1 &
			proxy=$!
		fi
		trap 'kill "$proxy" 2>/dev/null' EXIT
		dest="id=$udid"
		;;
	mac)
		export TEST_RUNNER_KZ_HAND_PORT=8702 TEST_RUNNER_KZ_HAND_IDLE=600
		dest="platform=macOS"
		;;
	*) say "hand-serve.sh iphone|mac"; exit 2 ;;
esac
say "starting the $device hand ($dest)"
# the run's result bundle stays until the next start: `hand log` reads why it ended
rm -rf "$HAND/$device.xcresult"
xcodebuild test-without-building -xctestrun "$xctestrun" -destination "$dest" \
	-resultBundlePath "$HAND/$device.xcresult" \
	-only-testing:AregolandHand/HandTests/testServe 2>&1 | grep --line-buffered -v -E 'IDESchemeActionSDKRecord|^[[:space:]]*$'
say "the $device hand ended (rc ${PIPESTATUS[0]})"
