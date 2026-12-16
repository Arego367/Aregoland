#!/bin/bash
# The hands on the Mac (cover sheet 3643): the iPhone hand and the Mac hand,
# both the XCUITest of native/ios/AregolandHand (HandTests.testServe), and the
# command line devices/hand/kz-hand. A test tool, never shipped (3273c).
# kz-job-needs: native/ios versions.json
#   (6405d: `kz-device mac job hand install` sends these beside devices/)
#
#   kz-device mac start <folder> hand install [iphone|mac]
#       builds the hand for the iPhone and/or the Mac (build-for-testing, its
#       own scheme AregolandHand — no target app, so the test-world app on the
#       iPhone is never reinstalled), lays ~/kz/hand/ (kz-hand, hand-serve.sh,
#       the built tests, a token) and two launchd agents in the GUI session,
#       both ON DEMAND — kz-hand starts the hand with its first command, the
#       hand ends itself when no command came for a while:
#         de.aregoland.hand.iphone  iproxy 8701 → the iPhone's 8701, and the
#                                   hand test on it; ends after 3 idle minutes
#         de.aregoland.hand.mac     the hand test on the Mac; ends after 10
#       and asks both once (ping). Again = the newer build replaces the old one.
#       Never always-on (3643, measured 23.10.): with the iPhone hand kept up,
#       SpringBoard restarted five times in 30 minutes (keeper log; before it,
#       once in 90) — a running UI test keeps the phone's accessibility
#       automation on, and the busy test page made the hot phone stall.
#   kz-device mac start <folder> hand log     the last lines of both hands
#   kz-device mac start <folder> hand try <device> <command> [arg…]
#       one kz-hand command as a job (screenshot into the result) — for a Mac
#       whose door does not know the word `hand` yet
#   kz-device mac start <folder> hand remove  the agents and ~/kz/hand go
#
# Why launchd and the GUI session: the iPhone's automation mode does not come
# up in an ssh session (3375be/3461ec) — the agent runs in the session of the
# logged-in user, as the iphone-keeper does (3624).
# Bash 3.2 (macOS): no associative arrays, no mapfile.
set -euo pipefail
# 5929: on the Ubuntu VM the job `hand` is the Linux hand
[ "$(uname -s)" = Linux ] && exec bash "$KZ_SRC/devices/hand-linux.sh" "$@"
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
HAND=$HOME/kz/hand
uid=$(id -u)

case "${1:-}" in
	log)
		for d in iphone mac; do
			echo "— $d hand ($(launchctl print "gui/$uid/de.aregoland.hand.$d" 2>/dev/null | awk '/^\tstate =/ {print $3; exit}'))"
			tail -40 "$HAND/$d.log" 2>/dev/null || echo "no log yet"
			# the whole log into the result (kz-device mac result <run>)
			cp "$HAND/$d.log" "$KZ_RESULT/hand-$d.log" 2>/dev/null || true
			# why the last run ended: its result bundle (or, before 3643's log
			# change, the newest one Xcode kept)
			r=$HAND/$d.xcresult
			# (a bundle still being written has no Info.plist yet)
			[ -f "$r/Info.plist" ] || r=$(for b in $(ls -dt "$HOME"/Library/Developer/Xcode/DerivedData/Aregoland-*/Logs/Test/Test-AregolandHand-*.xcresult 2>/dev/null); do
				[ -f "$b/Info.plist" ] && { echo "$b"; break; }; done)
			[ -n "$r" ] && [ -f "$r/Info.plist" ] && { echo "— $d: $(basename "$r")"; xcrun xcresulttool get test-results summary --path "$r" 2>&1 | { head -c 4000; cat >/dev/null; }; echo; }
		done
		# what the iPhone itself says about the runner: its crash and jetsam
		# reports of the last day (the phone's clock), kept on the phone
		udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
		if [ -n "$udid" ]; then
			rep=$KZ_RESULT/iphone-reports
			mkdir -p "$rep"
			for f in AregolandHand JetsamEvent SpringBoard Aregoland; do idevicecrashreport -u "$udid" -k -e -f "$f" "$rep" >/dev/null 2>&1; done
			find "$rep" -type f -mtime +1 -delete 2>/dev/null
			echo "— iPhone reports of today (the phone's date):"; ls "$rep" 2>/dev/null | grep "$(date -u +%Y-%m-%d)" | tail -15
		fi
		exit 0
		;;
	try)
		shift
		mkdir -p "$KZ_RESULT"
		TMPDIR=$KZ_RESULT exec "$HAND/kz-hand" "$@"
		;;
	remove)
		for d in iphone mac; do
			launchctl bootout "gui/$uid/de.aregoland.hand.$d" 2>/dev/null || true
			rm -f "$HOME/Library/LaunchAgents/de.aregoland.hand.$d.plist"
		done
		rm -rf "$HAND"
		echo "hand: agents and $HAND removed"
		exit 0
		;;
	install) ;;
	*) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

which=${2:-all}
case "$which" in iphone | mac | all) ;; *) echo "hand install [iphone|mac]"; exit 2 ;; esac
. "$KZ_SRC/devices/apple-common.sh"
command -v xcodegen >/dev/null || brew install xcodegen
command -v iproxy >/dev/null || brew install libimobiledevice
xcode_project
signing_keychain
mkdir -p "$HAND"
[ -s "$HAND/token" ] || (umask 077; openssl rand -hex 16 >"$HAND/token")
cp "$KZ_SRC/devices/hand/kz-hand" "$KZ_SRC/devices/hand/hand-serve.sh" "$KZ_SRC/devices/hand/hand-relay.py" "$HAND/"
chmod 755 "$HAND/kz-hand" "$HAND/hand-serve.sh"
cd "$KZ_SRC/native/ios"

build() { # $1 iphone|mac, $2 destination
	local out=$HAND/$1.build.log rc
	set +e
	xcodebuild -project Aregoland.xcodeproj -scheme AregolandHand -configuration Debug \
		-destination "$2" -derivedDataPath "$DERIVED/hand-$1" \
		-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
		build-for-testing >"$out" 2>&1
	rc=$?
	set -e
	grep -E 'error|\*\* ' "$out" | tail -20
	[ "$rc" -eq 0 ] || { echo "— xcodebuild ($1), last lines:"; grep -v '^    export ' "$out" | tail -40; return "$rc"; }
	# the products with their .xctestrun (its paths are relative to its own folder)
	rm -rf "$HAND/$1"
	cp -R "$DERIVED/hand-$1/Build/Products" "$HAND/$1"
	echo "hand $1: built ($(ls "$HAND/$1"/*.xctestrun | xargs -n1 basename))"
}

lay_agent() { # $1 iphone|mac, $2 KeepAlive true|false
	local label=de.aregoland.hand.$1 plist=$HOME/Library/LaunchAgents/de.aregoland.hand.$1.plist
	mkdir -p "$(dirname "$plist")"
	cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$label</string>
	<key>ProgramArguments</key>
	<array><string>/bin/bash</string><string>$HAND/hand-serve.sh</string><string>$1</string></array>
	<key>RunAtLoad</key><$2/>
	<key>KeepAlive</key><$2/>
	<key>ThrottleInterval</key><integer>30</integer>
	<key>StandardOutPath</key><string>$HAND/$1.log</string>
	<key>StandardErrorPath</key><string>$HAND/$1.log</string>
</dict>
</plist>
EOF
	launchctl bootout "gui/$uid/$label" 2>/dev/null || true
	launchctl bootstrap "gui/$uid" "$plist"
	echo "hand $1: agent $label laid (KeepAlive $2)"
}

rc=0
if [ "$which" != mac ]; then
	udid=$(iphone_id)
	if [ -z "$udid" ]; then
		echo "error: no iPhone on the cable — the iPhone hand is not built"; rc=2
	elif build iphone "platform=iOS,id=$udid"; then
		lay_agent iphone false
	else rc=3; fi
fi
if [ "$which" != iphone ]; then
	if build mac "platform=macOS"; then lay_agent mac false; else rc=3; fi
fi
restore_default_keychain
# the first answers: each hand comes up for its ping, ends itself when idle
for d in iphone mac; do
	[ "$which" = all ] || [ "$which" = "$d" ] || continue
	[ -d "$HAND/$d" ] || continue
	# kz-hand starts the hand and waits for it by itself (up to 150 s)
	ok=
	"$HAND/kz-hand" "$d" ping >"$KZ_RESULT/.ping" 2>&1 && ok=1
	echo "— $d hand: $(head -3 "$KZ_RESULT/.ping")"
	[ -n "$ok" ] || { echo "— $d hand log:"; tail -30 "$HAND/$d.log" 2>/dev/null; rc=4; }
	rm -f "$KZ_RESULT/.ping"
done
exit "$rc"
