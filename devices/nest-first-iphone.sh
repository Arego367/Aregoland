#!/bin/bash
# The iPhone on the first Nest (cover sheet 5689) — the iPhone twin of
# devices/steps/nest-first-galaxy-1/-2.txt (5665), for card 10 P240 (the
# iPhone block, 5662) and every Nest point walked on the iPhone.
#
# The iPhone's REAL app (eu.aregoland.app, the ad-hoc build `ios-device adhoc`
# laid on the Mac) becomes a further device of the live account the Nest-Test
# VM's FIRST Nest is paired to (the Linux VM's app, 4237). No Nest pairing and
# no relay: the account secret comes with the device link, the Nest asks the
# server for its account's devices for every wake, and the Nest's ONE address
# http://127.0.0.1:8765 travels to the iPhone like to every device (value pot
# nest_endpoints). On the iPhone nothing answers there — iOS has no adb reverse
# and its loopback is its own — so the page takes the Nest's direct line
# instead (nestFetch → overLine, 4220ax: the byte mesh's WebRTC line through
# the signaling server, TURN when no direct way). A second, LAN address would
# travel to every device as a second Nest; none is laid.
#
# Driven by the iPhone hand from inside this job (~/kz/hand/kz-hand iphone,
# devices/hand.sh install). The test app (eu.aregoland.app.test, role
# elternteil) must not come to the front during the walk (5662f: it did and
# disturbed the hand), because the Linux app's device link reaches only a real
# app standing IN FRONT. Four things pulled it there, each held here:
#   * its own test loop (partners' calls and messages) — paused („Anhalten")
#     at the start of part 1, resumed („Weiter") at the end of part 2; a paused
#     role is named as paused, so its partners' reds are held back (3779);
#   * the iPhone keeper (iphone-keeper.sh) — it starts the test app when
#     elternteil stays silent 20 min or SpringBoard restarts: the walk lays
#     ~/kz/iphone-walk (epoch seconds), the keeper does nothing until then;
#   * the Mac's quiet script after EVERY job (~/kz/quiet.sh, CC's
#     deploy/devices/quiet-mac.sh, laid by arego-ki) launches the test app —
#     since 5689 not while ~/kz/iphone-walk holds; a quiet.sh laid before
#     that pulls the test app forward right after part 1 (this job warns);
#   * the hand's give-back (5690, HandTests.swift giveBackFront): a hand
#     session that STARTED with the test app in front activates it again when
#     it ends (3 idle minutes) — so the hand is stopped after the pause and the
#     real app brought to the front by devicectl BEFORE the next hand session
#     starts; that session found the real app and gives nothing back.
#
#   kz-device mac start <folder> nest-first-iphone 1 wipe=yes
#       part 1: hold (60 min), test loop paused, the real app REMOVED and the
#       same ad-hoc build installed again (its own account on the iPhone goes),
#       first-run screens, „Vorhandenes Konto hinzufügen"; the log line
#       `devcode = AG1d:…` is the iPhone's code — paste it WHOLE into the Linux
#       app (`kz-device linux start <jobs> linux-clip set <code>`, Ctrl+V; never
#       typed, never cut: 5665d). Ends with the real app in front on the screen
#       that waits for the 6 characters.
#   kz-device mac start <folder> nest-first-iphone 2 pair=<6 characters>
#       part 2: the 6 characters the Linux app shows NOW (every „Gerät
#       verbinden" makes new ones), „Verbinden", „Zurückholen", „Gerät
#       bestätigen", the notification question answered, the Wolke (the Nest
#       stands there, its address came from the Linux app); then the test app
#       back in front with its loop resumed, the hold gone.
#   kz-device mac start <folder> nest-first-iphone hold [minutes]
#       only the hold (default 60, at most 180) — for a walk by hand in the
#       real app (`kz-hand iphone …`); `release` ends it, the test app comes
#       back in front and its loop goes on (`release keep` leaves the front).
#   kz-device mac start <folder> nest-first-iphone status
#       the hold, the ad-hoc build on the Mac and the one on the iPhone, the
#       app in front — nothing changed.
# Screenshots (iphone-*.png) come back in the result.
# A test tool, never shipped (3273c).
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
BASE=$HOME/kz
WALK=$BASE/iphone-walk
STARTED=$BASE/iphone-keeper.started
HAND=$BASE/hand/kz-hand
BUILD=$BASE/adhoc-ios/Payload/Aregoland.app
REAL=eu.aregoland.app
TEST=eu.aregoland.app.test
RESULT=${KZ_RESULT:-/tmp}
# the hand lays its pictures under $TMPDIR/kz-hand
export TMPDIR=$RESULT
CODE_RE='AG1d:[0-9A-Za-z-]{8,64}:[A-Za-z0-9_-]{87}(:[A-Za-z0-9_-]{87})?'

say() { echo "$(date -u +%H:%M:%S) $*"; }
# the hand ends itself after 3 idle minutes; the first command after that can
# meet the ending session („Connection reset", devices/README.md „hand") — once more
h() {
	local out rc
	out=$("$HAND" iphone "$@" 2>&1); rc=$?
	if [ "$rc" -ne 0 ] && grep -q 'Connection reset' <<<"$out"; then
		sleep 5
		out=$("$HAND" iphone "$@" 2>&1); rc=$?
	fi
	printf '%s\n' "$out"
	return "$rc"
}
# a tap/alert that may not show (first-run screens): never a failure
try() { local out; if out=$(h "$@"); then say "  did: $*"; else say "  not there: $*"; fi; }
must() {
	local out
	if out=$(h "$@"); then say "  did: $*"; return 0; fi
	say "FAILED: $* — $(printf '%s\n' "$out" | sed -n 1,2p | tr '\n' ' ')"
	shot failed
	h screen --no-shot | sed -n 1,60p
	console_show
	exit 1
}
# 5689l: what the real app's page says about its line and the anchor — the
# page's content-free lines (`AregoPage …`, nativeDeviceLog: „signal: auth_ok
# proven=1", „pairing: anchor arrived", „pairing: anchor not opened <why>")
# stand only on the app's console (the system log did not carry them). Part 1
# starts the real app WITH its console, detached so it outlives the job (its
# end would end the app); part 2, a failure and `release` show and end it.
# Measured 03.12: a probe anchor sent to the waiting iPhone arrived at once.
CONSOLE=$BASE/iphone-walk.console
CONSOLE_PID=$BASE/iphone-walk.console.pid
console_stop() { [ -f "$CONSOLE_PID" ] && kill "$(cat "$CONSOLE_PID")" 2>/dev/null; rm -f "$CONSOLE_PID"; }
console_start() {
	console_stop
	nohup xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$REAL" >"$CONSOLE" 2>&1 </dev/null &
	echo $! >"$CONSOLE_PID"
	disown 2>/dev/null || true
	say "  the real app started with its console read (AregoPage lines)"
}
console_show() {
	[ -s "$CONSOLE" ] || { say "  no console lines read"; return 0; }
	echo "— the real app's console lines (AregoPage):"
	tr -d '\r' <"$CONSOLE" | grep -a '^AregoPage' | grep -av 'Brücke verbunden' | tail -30 | cut -c1-200
}
# 5689r: wait until the page wrote a console line matching <regex> (after
# the line count <from>), at most <secs> seconds; prints the line found.
console_count() { tr -d '\r' <"$CONSOLE" 2>/dev/null | grep -ac '^AregoPage' || true; }
console_wait() {
	local re=$1 secs=$2 from=${3:-0} i line
	for i in $(seq 1 "$secs"); do
		line=$(tr -d '\r' <"$CONSOLE" 2>/dev/null | grep -a '^AregoPage' | tail -n +"$((from + 1))" | grep -aE "$re" | tail -1)
		[ -n "$line" ] && { printf '%s\n' "$line" | cut -c1-200; return 0; }
		sleep 1
	done
	return 1
}
fail() {
	say "FAILED: $*"
	shot failed
	h screen --no-shot | sed -n 1,60p
	console_show
	exit 1
}
shot() {
	xcrun devicectl device capture screenshot --device "$udid" --destination "$RESULT/iphone-$1.png" >/dev/null 2>&1 &&
		say "  picture: iphone-$1.png" || say "  no picture ($1)"
}
hold() {
	local min=${1:-60}
	case "$min" in '' | *[!0-9]*) echo "error: minutes must be a number"; exit 2 ;; esac
	[ "$min" -le 180 ] || min=180
	mkdir -p "$BASE"
	# a keeper laid before 5689 knows no hold: the one beside this job replaces it
	if ! grep -q iphone-walk "$BASE/iphone-keeper.sh" 2>/dev/null; then
		if [ -f "${KZ_SRC:-.}/devices/iphone-keeper.sh" ]; then
			say "hold: the installed iPhone keeper knows no hold — laying the one of this folder"
			bash "${KZ_SRC:-.}/devices/iphone-keeper.sh" install 2>&1 | tail -4
		else
			echo "error: the iPhone keeper on the Mac knows no hold and this folder has none (devices/iphone-keeper.sh)"; exit 2
		fi
	fi
	grep -q iphone-walk "$BASE/quiet.sh" 2>/dev/null ||
		say "WARNING: ~/kz/quiet.sh knows no hold — it brings the test app to the front after this job (arego-ki lays CC's deploy/devices/quiet-mac.sh)"
	echo $(($(date +%s) + min * 60)) >"$WALK"
	say "hold: the iPhone keeper starts nothing until $(date -r "$(cat "$WALK")" '+%H:%M:%S') (Mac time)"
}
release() {
	rm -f "$WALK"
	# the keeper's silence bound counts from here: the resumed loop needs a
	# round before elternteil sends again — no needless fresh start meanwhile
	touch "$STARTED"
	say "hold released"
}
# the test app's loop: „Testlauf ansehen" opens the sheet, `Anhalten` / `Weiter`
loop() {
	local want=$1
	must launch aregoland-test
	sleep 3
	try tap "Testlauf ansehen"
	sleep 2
	if [ "$want" = pause ]; then
		if h tap "Anhalten" >/dev/null; then say "  the test loop paused"; else say "  no „Anhalten" — paused already?"; fi
	else
		if h tap "Weiter" >/dev/null; then say "  the test loop goes on"; else say "  no „Weiter" — running already?"; fi
	fi
	sleep 1
	try tap "Zurück"
}
# the real app in front WITHOUT a hand session that saw the test app first
real_front() {
	h stop >/dev/null
	sleep 2
	xcrun devicectl device process launch --device "$udid" "$REAL" 2>&1 | tail -1
	sleep "${1:-4}"
}
installed_version() {
	xcrun devicectl device info apps --device "$udid" --bundle-id "$REAL" 2>/dev/null | grep -E "$REAL" | sed -n 1p
}
# 5689u: a label tap only works on the screen. On the SE (667 pt) the restore
# dialog's „Zurückholen" stood at y 678 and the start page's „Wolke" at 753 —
# the hand tapped beside the screen („did", nothing happened; one tap opened
# „Welt"). So: read the element's frame, swipe up until it lies inside the
# screen, then tap it. <label> is a plain label (no ~), alternatives with |.
tap_visible() {
	local label=$1 i tree screen_h line y hgt
	for i in 1 2 3 4 5; do
		tree=$(h screen --no-shot)
		screen_h=$(printf '%s\n' "$tree" | sed -n 1p | sed -nE 's/.* [0-9.]+x([0-9.]+) pt.*/\1/p')
		line=$(printf '%s\n' "$tree" | grep -aE "\"($label)\" \[" | sed -n 1p)
		if [ -n "$line" ]; then
			set -- $(printf '%s' "$line" | sed -nE 's/.*\[[0-9.-]+,([0-9.-]+) [0-9.]+x([0-9.]+)\].*/\1 \2/p')
			y=${1:-0} hgt=${2:-0}
			if awk -v y="$y" -v h="$hgt" -v s="${screen_h:-667}" 'BEGIN { exit !(y >= 0 && y + h <= s - 4) }'; then
				h tap "$label" >/dev/null && { say "  did: tap $label (at y $y)"; return 0; }
			fi
		fi
		h swipe up >/dev/null
		sleep 1
	done
	say "  not reachable on the screen: $label"
	return 1
}

notify_ask() {
	# the system question for notifications (P240 needs the closed-app notice)
	local i
	for i in 1 2 3; do
		h alert "Erlauben|Allow" >/dev/null && { say "  notification question: Erlauben"; return 0; }
		sleep 2
	done
	return 0
}

# 5689e: the consent screen of a fresh iPhone app. Tapped by label once, the
# checkbox (a button with role checkbox — XCUITest reads it as a switch) stayed
# "0" and „Weiter" disabled, 2 s after the screen came; the screen is also
# taller than the iPhone SE (the switch ends at y 683, „Weiter" at 742 of 667).
# So: read the switch's value, tap the box at its top left (inside the screen)
# until it reads "1", scroll the page up, press „Weiter" and see the screen go.
CONSENT='(Ich habe die Datenschutzerklärung gelesen|I have read the privacy policy)'
consent_line() { h screen --no-shot | grep -E "^ *switch +\"$CONSENT" | sed -n 1p; }
consent() {
	local line x y i
	for i in 1 2 3 4 5; do
		line=$(consent_line)
		[ -n "$line" ] || { say "  no consent switch on the screen (passed already?)"; return 0; }
		case "$line" in *'= "1"'*) say "  consent switch on"; break ;; esac
		x=$(printf '%s' "$line" | sed -E 's/.*\[(-?[0-9]+),(-?[0-9]+) .*/\1/')
		y=$(printf '%s' "$line" | sed -E 's/.*\[(-?[0-9]+),(-?[0-9]+) .*/\2/')
		h tap $((x + 28)) $((y + 28)) >/dev/null && say "  tapped the consent box at $((x + 28)),$((y + 28)) (round $i)"
		sleep 2
	done
	case "$(consent_line)" in *'= "1"'*) ;; *) say "FAILED: the consent switch does not turn on"; shot failed; h screen --no-shot | sed -n 1,40p; exit 1 ;; esac
	h swipe up >/dev/null
	sleep 2
	for i in 1 2 3; do
		h tap "Weiter|Continue" >/dev/null && say "  did: tap Weiter (consent)"
		sleep 3
		[ -z "$(consent_line)" ] && { say "  consent screen passed"; return 0; }
		h swipe up >/dev/null
		sleep 1
	done
	say "FAILED: the consent screen stays after „Weiter\""; shot failed; h screen --no-shot | sed -n 1,40p; exit 1
}

# the ad-hoc build's time (CFBundleVersion = its UTC minute) against the commit
# time of live's app (/version buildCommitMs): "newer …", "older …" or "unknown …"
build_vs_live() {
	local b live bs
	b=$(plutil -extract CFBundleVersion raw -o - "$BUILD/Info.plist" 2>/dev/null)
	live=$(curl -s -m 15 https://app.aregoland.eu/version | python3 -c 'import json,sys; print(int(json.load(sys.stdin)["buildCommitMs"])//1000)' 2>/dev/null)
	bs=$(TZ=UTC date -j -f '%Y%m%d%H%M' "$b" +%s 2>/dev/null)
	if [ -z "$live" ] || [ -z "$bs" ]; then echo "unknown (build $b, live not read)"; return; fi
	if [ "$bs" -ge "$live" ]; then echo "newer (build $b, live commit $(TZ=UTC date -r "$live" +%Y%m%d%H%M))"
	else echo "older (build $b, live commit $(TZ=UTC date -r "$live" +%Y%m%d%H%M))"; fi
}

udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
[ -x "$HAND" ] || { echo "error: no iPhone hand at $HAND — kz-device mac start <folder> hand install iphone"; exit 2; }

part=${1:-status}
shift || true
wipe='' pair='' stale=''
for a in "$@"; do
	case "$a" in
		wipe=*) wipe=${a#wipe=} ;;
		pair=*) pair=${a#pair=} ;;
		stale=*) stale=${a#stale=} ;;
		keep) ;;
		*) [ "$part" = hold ] || { echo "error: unknown word '$a'"; exit 2; } ;;
	esac
done

case "$part" in
	status)
		if [ -f "$WALK" ] && [ "$(date +%s)" -lt "$(cat "$WALK")" ]; then
			echo "hold: until $(date -r "$(cat "$WALK")" '+%H:%M:%S') (Mac time)"
		else echo "hold: none"; fi
		if [ -d "$BUILD" ]; then
			echo "ad-hoc build on the Mac: $(plutil -extract CFBundleShortVersionString raw -o - "$BUILD/Info.plist") ($(plutil -extract CFBundleVersion raw -o - "$BUILD/Info.plist"))"
		else echo "ad-hoc build on the Mac: none at $BUILD"; fi
		echo "on the iPhone: $(installed_version)"
		[ -d "$BUILD" ] && echo "build vs live: $(build_vs_live)"
		h screen --no-shot | sed -n 1,3p
		exit 0
		;;
	hold)
		hold "${1:-60}"
		exit 0
		;;
	release)
		console_show
		console_stop
		release
		[ "${1:-}" = keep ] || loop resume
		exit 0
		;;
	1)
		[ "$wipe" = yes ] || { echo "error: part 1 REMOVES the real app and its account on the iPhone — only with wipe=yes"; exit 2; }
		[ -d "$BUILD" ] || { echo "error: no ad-hoc build at $BUILD — kz-device mac start <full folder> ios-device adhoc first"; exit 2; }
		# 5689i: the real app's page is EMBEDDED (never OTA). A build older than
		# live's app cannot pair to it: 5713 made the server take a further device
		# only with the voucher (`link_proof`) a 1.12 page never sends, and the
		# Linux app's delivery waited forever. So the build must be newer than
		# live's commit (stale=ok overrides, for a deliberate old-page check).
		if [ "$stale" != ok ]; then
			fresh=$(build_vs_live)
			case "$fresh" in older*) echo "error: the ad-hoc build is $fresh — kz-device mac start <full main folder> ios-device adhoc first (or stale=ok)"; exit 2 ;; esac
			say "build vs live: $fresh"
		fi
		say "part 1: build $(plutil -extract CFBundleVersion raw -o - "$BUILD/Info.plist") on the Mac; before: $(installed_version)"
		hold 60
		loop pause
		say "the real app removed and installed again"
		xcrun devicectl device uninstall app --device "$udid" "$REAL" 2>&1 | tail -1
		xcrun devicectl device install app --device "$udid" "$BUILD" 2>&1 | tail -2
		say "now: $(installed_version)"
		h stop >/dev/null
		sleep 2
		console_start
		sleep 10
		notify_ask
		# language and privacy consent, each only if it shows
		try tap "Deutsch"
		try tap "Weiter|Continue"
		sleep 3
		consent
		sleep 3
		notify_ask
		must tap "~Vorhandenes Konto hinzufügen|~Assign this device to an account"
		sleep 4
		code=''
		for _ in 1 2 3 4 5 6 7 8 9 10; do
			code=$(h screen --no-shot | grep -oE "$CODE_RE" | sed -n 1p)
			[ -n "$code" ] && break
			sleep 3
		done
		shot devcode
		[ -n "$code" ] || { say "FAILED: no AG1d code on the screen"; h screen --no-shot | sed -n 1,60p; exit 1; }
		parts=$(printf '%s' "$code" | awk -F: '{ print NF - 1 }')
		echo "devcode = $code"
		say "the code: ${#code} characters, $parts parts — paste ALL of it into the Linux app"
		say "the real app stays in front; the hold runs until part 2 (or 60 min)"
		;;
	2)
		case "$pair" in [0-9A-Za-z][0-9A-Za-z][0-9A-Za-z][0-9A-Za-z][0-9A-Za-z][0-9A-Za-z]) ;;
			*) echo "error: pair=<the 6 characters the Linux app shows now>"; exit 2 ;; esac
		hold 60
		# part 1 left the real app in front; launch only makes sure of it
		real_front 3
		# the field comes once the Linux app's anchor arrived — give it a minute
		h wait "~Code vom anderen Gerät|~Code from the other device" --secs 60 >/dev/null ||
			say "  no code field after 60 s — the anchor did not arrive (console lines below)"
		if ! h tap "~Code vom anderen Gerät|~Code from the other device" >/dev/null; then
			say "  no code field by its label — typing into it by name"
		fi
		must type "$pair" --into "~Code vom anderen Gerät|~Code from the other device"
		sleep 1
		# 5689r: the keyboard stays up after typing and covers the lower half of
		# the SE — a tap on „Verbinden" by its label then landed on the keyboard,
		# the page never saw it. The keyboard goes first, and the page's own line
		# („pairing: join tapped …") says whether the tap arrived.
		try tap "Fertig|Done"
		sleep 1
		seen=$(console_count)
		must tap "Verbinden|Connect"
		if ! line=$(console_wait 'pairing: join tapped' 15 "$seen"); then
			say "  the page saw no tap on „Verbinden\" — once more after the enter key"
			h key enter >/dev/null || true
			sleep 1
			try tap "Verbinden|Connect"
			line=$(console_wait 'pairing: join tapped' 15 "$seen") || fail "the page never saw the tap on „Verbinden\" (no „pairing: join tapped“)"
		fi
		say "  page: ${line#AregoPage }"
		case "$line" in *pick=match*) ;; *) fail "the typed code took no anchor ($line) — take the 6 characters the Linux app shows NOW" ;; esac
		line=$(console_wait 'pairing: linked|pairing: join failed' 60 "$seen") || fail "no „pairing: linked“ 60 s after the tap"
		say "  page: ${line#AregoPage }"
		case "$line" in *'join failed'*) fail "the link failed on the iPhone" ;; esac
		# the page reloads as a device of the account: the pairing screen must be
		# GONE — „Menschen" alone proves nothing, the start page lies in the
		# element tree under the pairing overlay (5689r: a false green)
		h wait "~Code vom anderen Gerät|~Code from the other device" --gone --secs 60 >/dev/null ||
			fail "the code screen is still there after „pairing: linked“"
		# „Neues Gerät — was soll zurückkommen?": everything comes back (3495as)
		sleep 3
		if h wait "~was soll zurückkommen|~what should come back" --secs 20 >/dev/null; then
			tap_visible "Zurückholen|Restore" || fail "„Zurückholen\" not reachable on the screen"
			h wait "~was soll zurückkommen|~what should come back" --gone --secs 60 >/dev/null ||
				fail "the restore dialog is still there after „Zurückholen\""
		else
			say "  no restore dialog („was soll zurückkommen?\") — nothing to bring back?"
		fi
		must wait "Menschen|People" --secs 90
		try tap "Gerät bestätigen|Confirm device"
		notify_ask
		sleep 5
		shot linked
		tap_visible "Wolke|Cloud" || fail "„Wolke\" not reachable on the start page"
		h wait "~Nest" --secs 30 >/dev/null || fail "the Wolke shows no Nest"
		sleep 15
		h screen --no-shot | sed -n 1,40p
		shot wolke
		say "the iPhone is a device of the live account; the test app comes back"
		console_show
		console_stop
		release
		loop resume
		;;
	*)
		echo "error: nest-first-iphone 1 wipe=yes | 2 pair=<6> | hold [min] | release [keep] | status"
		exit 2
		;;
esac
exit 0
