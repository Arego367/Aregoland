#!/bin/bash
# The two Apple test devices into the test world for good (cover sheet 3461ec,
# 3653d): the Mac and the iPhone get the TEST APP of this folder (scheme
# AregolandTest, eu.aregoland.app.test — its page is dev's; the real app
# eu.aregoland.app stays as it is), each is started once with the page
# driver's `testworld-<role>` (DebugDriver.swift) — dev's page makes the test
# account and takes the role — and then each is started again the plain way,
# so it runs its test run as any later start will (the role stays).
#   apple-testworld                    Mac → grosseltern, iPhone → elternteil
#   apple-testworld <mac> <iphone>     other roles (kind, elternteil, freund, grosseltern, kind2)
#   apple-testworld level [<mac> <iphone>]   the standing accounts to their role's
#                                      level (testlevel-<role>: adults Ab 18, Kind
#                                      Ab 12 — a level-0 account asks nobody for contact)
#   apple-testworld resume             no build, no driver: both apps started
#                                      again the plain way — after another Apple
#                                      job ended them (they share the one Mac)
#   apple-testworld notify             the iPhone's test app built and installed
#                                      (its data stays), started once with the
#                                      driver's `notifask`: it asks for camera,
#                                      microphone and notifications, and the iPhone hand
#                                      (devices/hand.sh, ~/kz/hand) presses
#                                      „Erlauben" (3691) — a fresh test app was
#                                      never asked, so calls did not ring there.
#                                      A new `apple-testworld` does it at its end.
#   apple-testworld bgwake [min]       4892ac: the test app built, its console held, the
#                                      phone sent home for [min] (8); reports whether a
#                                      message was fetched in the background (card 4.132)
#   apple-testworld macask             the Mac's test app started once with the
#                                      same `notifask`, and the job ends at once:
#                                      macOS lets no hand answer its privacy
#                                      questions (the dialog takes no click nor
#                                      key from XCUITest, 3696), so camera,
#                                      microphone and local network wait for ONE
#                                      click by a person on „Erlauben". The team
#                                      signature keeps the answer for every later
#                                      build. Afterwards `apple-testworld resume`.
# Not with -KZFresh: the dev page's storage is the one every later start uses.
# The account steps are optional, so a run that stopped at the role pick goes
# on there; a device that holds its role already needs only `resume`.
# Back come both KZ logs and result/iphone-testworld.png (no Mac picture: a job
# takes none, devices/README.md „Mac screen"; the Mac's KZ lines say it).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
mac_app=$HOME/Applications/AregolandTest.app
bundle=eu.aregoland.app.test

plain_start() {
	pkill -x AregolandTest 2>/dev/null || true
	# 3696: the real app's old debug copy held the Mac's role before the test
	# app (3653) and kept running beside it — not needed on the test Mac
	pkill -x Aregoland 2>/dev/null || true
	rm -rf "$HOME/Applications/Aregoland.app"
	# right after the kill LaunchServices still holds the old process (error -600)
	for _ in 1 2 3 4 5; do sleep 3; open -a "$mac_app" 2>/dev/null && break; done
	xcrun devicectl device process launch --terminate-existing --device "$udid" "$bundle" 2>&1 | tail -1
	sleep 30
	xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-testworld.png" 2>&1 | tail -1 || true
}

# 3691: the iPhone's test app asks for notifications (DebugDriver notifAsk) and
# the hand answers the system question; the state comes back as notifState.
notify_phone() {
	local log hand=$HOME/kz/hand/kz-hand state
	[ -x "$hand" ] || { echo "notify: no iPhone hand at $hand — devices/hand.sh install first"; return 4; }
	log=$(mktemp)
	xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$bundle" -- \
		-KZDrive notifask >"$log" 2>&1 &
	local phone=$!
	# every question of the drive in turn (camera, microphone, notifications —
	# the page's media ask and the shell's notification ask), until it ends
	local pressed
	for _ in $(seq 1 60); do
		grep -q '^KZDRIVE' "$log" && break
		pressed=$("$hand" iphone alert "Erlauben|Allow|OK" 2>/dev/null | tr -d '\r' | tail -3) &&
			echo "notify: the hand pressed — $pressed" | tr '\n' ' ' && echo
		sleep 4
	done
	grep -E '^KZ(STEP|VAL|DRIVE) ' "$log" | tr -d '\r'
	kill "$phone" 2>/dev/null || true
	state=$(sed -n 's/^KZVAL notifState //p' "$log" | tr -d '\r' | tail -1)
	rm -f "$log"
	case "$state" in *granted*) echo "notify: granted" ;; *) echo "notify: not granted (${state:-no answer})"; return 4 ;; esac
}

if [ "${1:-}" = notify ]; then
	debug_builds "$udid" AregolandTest
	rc=0
	notify_phone || rc=$?
	xcrun devicectl device process launch --terminate-existing --device "$udid" "$bundle" 2>&1 | tail -1
	sleep 30
	xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-testworld.png" 2>&1 | tail -1 || true
	exit "$rc"
fi

# 4892ac (card 4 P120, 4.132): does the iPhone fetch in the background? The test
# app of this folder built and installed (data stays), started with its console
# held, sent to the home screen by the iPhone hand, and left there for
# `bgwake [minutes]` (default 8) while its partners' test loops write to it.
# The console says what ran while it was away: the shell's
# 'push: background wake-up' (PushWake.swift, a message line woke it), the
# page's AregoPage lines (push-wakeup, wake-delivery, and 'filed while hidden'
# = a message was stored while nobody looked). Each line carries the Mac's time.
# Green = a background wake-up and a 'filed while hidden' after it; no
# background wake-up at all = "iOS did not run it" (the accepted limit, 4.132).
# Caveat: a console held by devicectl may change how iOS treats the app.
if [ "${1:-}" = bgwake ]; then
	minutes=${2:-8}
	case "$minutes" in ''|*[!0-9]*) echo "error: minutes must be a number"; exit 2 ;; esac
	hand=$HOME/kz/hand/kz-hand
	[ -x "$hand" ] || { echo "bgwake: no iPhone hand at $hand — devices/hand.sh install first"; exit 4; }
	debug_builds "$udid" AregolandTest
	log=$KZ_RESULT/iphone-bgwake.log
	xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$bundle" 2>&1 |
		while IFS= read -r line; do printf '%s %s\n' "$(date +%H:%M:%S)" "$(printf '%s' "$line" | tr -d '\r')"; done >"$log" &
	phone=$!
	echo "bgwake: app started, 90 s for its page and lines"
	sleep 90
	"$hand" iphone key home >/dev/null 2>&1 || { echo "bgwake: the hand could not press home"; kill "$phone" 2>/dev/null || true; exit 4; }
	away=$(date +%H:%M:%S)
	echo "bgwake: home pressed at $away — waiting $minutes min"
	sleep $((minutes * 60))
	xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-bgwake-home.png" 2>&1 | tail -1 || true
	kill "$phone" 2>/dev/null || true
	sleep 2
	after=$(awk -v t="$away" '$1 >= t' "$log")
	bg=$(printf '%s\n' "$after" | grep -c 'push: background wake-up' || true)
	filed=$(printf '%s\n' "$after" | grep -c 'AregoPage filed while hidden' || true)
	echo "— lines after home ($away):"
	printf '%s\n' "$after" | grep -E 'push: |AregoPage (push-wakeup|wake-delivery|filed while hidden|Rück-Weckruf)' | tail -40 || true
	echo "bgwake: background wake-ups=$bg, filed while hidden=$filed"
	if [ "$bg" -gt 0 ] && [ "$filed" -gt 0 ]; then echo "bgwake: GREEN — fetched in the background"
	elif [ "$bg" -eq 0 ]; then echo "bgwake: iOS did not run it (no background wake-up in $minutes min)"
	else echo "bgwake: woken but nothing filed while hidden"; fi
	# the console's end ended the app — start it again the plain way
	xcrun devicectl device process launch --terminate-existing --device "$udid" "$bundle" 2>&1 | tail -1
	exit 0
fi

if [ "${1:-}" = macask ]; then
	[ -d "$mac_app" ] || { echo "error: no $mac_app — run apple-testworld first"; exit 2; }
	pkill -x AregolandTest 2>/dev/null || true
	for _ in 1 2 3 4 5; do sleep 3; open -a "$mac_app" --args -KZDrive notifask 2>/dev/null && break; done
	echo "macask: the Mac test app asks now — a person clicks „Erlauben\" on the Mac for each question, then apple-testworld resume"
	exit 0
fi

if [ "${1:-}" = resume ]; then
	[ -d "$mac_app" ] || { echo "error: no $mac_app — run apple-testworld first"; exit 2; }
	plain_start
	echo "resume: both apps started"
	exit 0
fi

drive=testworld
if [ "${1:-}" = level ]; then drive=testlevel; shift; fi
mac_role=${1:-grosseltern} phone_role=${2:-elternteil}
for r in "$mac_role" "$phone_role"; do
	case "$r" in kind|elternteil|freund|grosseltern|kind2) ;; *) echo "error: unknown role $r"; exit 2 ;; esac
done
[ "$mac_role" != "$phone_role" ] || { echo "error: one role per device"; exit 2; }
debug_builds "$udid" AregolandTest
node "$KZ_SRC/scripts/check-store-shell.mjs" "$DERIVED/mac/Build/Products/Debug/AregolandTest.app" --test
# the Mac app out of DerivedData, so a later build does not replace it under the running test device
mkdir -p "$HOME/Applications"
rm -rf "$mac_app"
ditto "$DERIVED/mac/Build/Products/Debug/AregolandTest.app" "$mac_app"

work=$(mktemp -d)
mac_log=$work/mac.log phone_log=$work/phone.log
pkill -x AregolandTest 2>/dev/null || true
open -n -a "$mac_app" --stdout "$mac_log" --stderr "$mac_log" --args -KZDrive "$drive-$mac_role"
xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$bundle" -- \
	-KZDrive "$drive-$phone_role" >"$phone_log" 2>&1 &
phone=$!
for _ in $(seq 1 600); do
	grep -q '^KZDRIVE' "$mac_log" && grep -q '^KZDRIVE' "$phone_log" && break
	sleep 1
done
sleep 2
echo "— Mac ($mac_role)"; grep -E '^KZ(STEP|DRIVE|PAGE|VAL shellError) ' "$mac_log" || tail -20 "$mac_log"
echo "— iPhone ($phone_role)"; grep -E '^KZ(STEP|DRIVE|PAGE|VAL shellError) ' "$phone_log" | tr -d '\r' || tail -20 "$phone_log"
kill "$phone" 2>/dev/null || true
ok=0
grep -q '^KZDRIVE ok' "$mac_log" && grep -q '^KZDRIVE ok' "$phone_log" && ok=1
rm -rf "$work"
nrc=0
[ "$ok" -eq 1 ] && { notify_phone || nrc=$?; }
plain_start
[ "$nrc" -eq 0 ] || ok=0
[ "$ok" -eq 1 ] && echo "$drive: green (Mac $mac_role, iPhone $phone_role)" || { echo "$drive: red"; exit 4; }
