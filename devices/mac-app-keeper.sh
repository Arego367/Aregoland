#!/bin/bash
# Renews the Mac test app when its WebKit network process runs out of flows
# (cover sheets 3837, 3989). After about a day and a half of the test loop the
# network process of the test app (eu.aregoland.app.test) refuses every new
# connection: the Mac's log reads `NECP_CLIENT_ACTION_ADD_FLOW … [12: Cannot
# allocate memory]` thousands of times an hour (3837: from 25.10 ~06:00 UTC,
# 3989: from 28.10 06:29 UTC, 8,111 in the hour to 09:00). The page sees its
# lines hang (line-proof, world), and a call gathers only its host candidates —
# no STUN, no TURN answer ever comes back (calls.video-accept, freund and
# chrome-laptop → grosseltern). Safari on the same Mac has none of it, and a
# fresh start of the test app cures it.
#
# A start that never finishes is the second case (4069): on 29.10 at 15:13 UTC
# grosseltern's page reloaded for new code and hung on „Der Start ist nicht
# fertig geworden." — no refused flow anywhere in the Mac's log, a tap on
# „Erneut versuchen" hung again, only a fresh start of the app cured it. Forty
# minutes nobody tapped, and every scenario of freund and chrome-laptop that
# needs grosseltern went red. So the keeper also asks the test server when the
# app's role last sent a result (GET /testgeraete/rollen, `lastAt`): silent for
# SILENT_MIN minutes while the app has run at least as long = renewed, under
# the same once-an-hour bound. Since 4994 Safari is watched the same way
# (safari-mac silent SILENT_MIN minutes while Safari has run that long =
# Safari renewed, under Safari's own once-an-hour bound): on 17.11 its page
# hung on that same notice after a build reload, the retry hung again, and
# every partner's pair room with safari-mac stood red for 50 minutes.
#
# Safari's own network process is the third case (4625): on 09.11, after 18
# days of running, Safari's WebKit network process (the one serving safari-mac)
# had its kernel flow table full — the kernel logged `com.apple.WebKit(<pid>)
# failed to add flow … flow advisory table full: num 1024 max 1024` some
# 570,000 times in 14 hours, in a burst every half hour. safari-mac's requests
# to dev then hung for minutes (`/whoami`, `/version`, „Server per HTTP: keine
# Antwort") and its results reached dev up to 12 minutes late, while
# grosseltern on the same Mac stayed on time. Those lines come from the kernel,
# not from the process, so they are counted by the process id they name; the
# test app's process is counted the same way. From 4625 to 4910 only that
# network process got the signal (WebKit started a new one at the next request).
# Its own once-an-hour bound, and it does not wait for the test app to run.
#
# Ending only that network process broke Safari's WebRTC (4910), as it did the
# iPhone's (4640): the page's HTTP came back, but from that kill on 09.11
# 23:03 local every peer connection of safari-mac gathered not one candidate —
# no host, no STUN, no TURN, ICE „gathering" for good — through every reload
# and even in page processes started days later; pair rooms, calls and
# calls.camera-switch (both ends in the same page) stayed red until 15.11. So
# the cure is Safari itself, ended and started anew: `open -a Safari` brings
# back its own window, and when safari-mac sends no result within
# SAFARI_BACK_S its page is opened (SAFARI_URL) — never both, so no second
# tab runs the role.
#
# A closed lid is the fourth case (4670), and no restart cures it: from 08.11
# ~15:37 UTC the MacBook stood clamshelled (sleep is off, so it ran on), its
# built-in microphone cut off in hardware. Every capture start of a call then
# waited coreaudiod's 10 s for a microphone timeline that never came
# („could not establish a timeline after waiting 10000000 microseconds"), and
# WebKit held the page that long — grosseltern's `connection.page-load` read a
# 10 s block in every window with a call. `count` names the lid; opening it is
# a person's job — and not enough: the microphone stayed dead after the lid
# was opened until coreaudiod was restarted (`sudo killall coreaudiod`, launchd
# starts it again) and the test app renewed.
#
# So the Mac watches: every five minutes it counts those lines of the test
# app's own network process (the one whose open files lie in the app's
# container) over the last ten minutes. At BOUND or more the app is ended and
# started anew, at most once an hour. Nothing happens while a job runs (the
# runner's lock), nor when the test app is not running — starting it is not
# this keeper's business.
#
#   kz-device mac start <folder> mac-app-keeper install   lays it on the Mac as
#       ~/kz/mac-app-keeper.sh with a launchd agent (one round every 5 minutes);
#       again = the newer script replaces the old one
#   kz-device mac start <folder> mac-app-keeper log       its last 40 lines
#   kz-device mac start <folder> mac-app-keeper count     the counts right now, and the lid (4670)
#   kz-device mac start <folder> mac-app-keeper renew     a renewal at once
#   kz-device mac start <folder> mac-app-keeper renew-safari   Safari ended and
#       started anew at once, its network process with it (4625, 4910)
#   kz-device mac start <folder> mac-app-keeper renew-audio    coreaudiod restarted,
#       then the test app and Safari renewed (6554)
#   kz-device mac start <folder> mac-app-keeper safari-grants  Safari's site settings
#       camera and microphone for dev set to „Erlauben" at once (6960)
#   (no word)                                             one round — launchd's call
# Bash 3.2 (macOS): no associative arrays, no mapfile.
set -uo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
BASE=$HOME/kz
LOG=$BASE/mac-app-keeper.log
STATE=$BASE/mac-app-keeper.renewed
LABEL=de.aregoland.macappkeeper
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
BUNDLE=eu.aregoland.app.test
# 4625: Safari's container, and when its network process was last renewed
SAFARI_BUNDLE=com.apple.Safari
SAFARI_STATE=$BASE/mac-app-keeper.safari-renewed
# 4910: Safari's role, its page, and how long a fresh Safari may take to send
# 6816a: Safari carries `kind` in a Safari profile of its own, „Kind". The
# account of safari-mac sleeps untouched in the default profile. Safari >
# Einstellungen > Websites > „Links mit Profil öffnen" sends dev.aregoland.eu
# to „Kind", so the page opened below lands with the right account.
SAFARI_ROLE=kind
SAFARI_URL='https://dev.aregoland.eu/#testwelt=1'
SAFARI_BACK_S=180
# 6960: Safari's „Erlauben" for camera and microphone does not last: set on
# 24.11. 08:31Z (5234), both stood on „Fragen" again on 24.12. 09:02Z — 30 days —
# and every scenario with a camera or a microphone went red (NotAllowedError)
# until it was set again. So it is set anew every GRANT_DAYS; the log names the
# value found before, which shows whether it had ended earlier.
GRANT_STATE=$BASE/mac-app-keeper.safari-grants
GRANT_DAYS=14
GRANT_RETRY_S=21600
# A healthy network process logs none; 3989's onset was ~12 in ten minutes,
# a sick one some 1,300.
BOUND=50
SPACING=3600
# 4069: the role the test app holds, and how long it may stay silent — the
# longest scenario waits about 6 minutes on its partner, a loop round is far
# shorter than this.
ROLE=grosseltern
SILENT_MIN=20
ROLES_URL=https://dev.aregoland.eu/testgeraete/rollen
# 6554: coreaudiod's microphone that hangs with the lid open — its own state,
# how many 10 s timeline waits in 10 minutes count as hung (a healthy Mac logs none)
AUDIO_STATE=$BASE/mac-app-keeper.audio-renewed
AUDIO_BOUND=3

say() {
	echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG"
}

# The test app's process id (its executable inside AregolandTest.app).
app_pid() {
	pgrep -f '/AregolandTest\.app/Contents/MacOS/AregolandTest$' | sed -n 1p
}

# The WebKit network process serving the container $1 (default the test app):
# its open files lie in that container (Safari's in com.apple.Safari's).
net_pid() {
	local p box=${1:-$BUNDLE}
	for p in $(pgrep -f com.apple.WebKit.Networking); do
		# grep reads to the end: with -q lsof would die on a closed pipe, and pipefail fail the match
		lsof -p "$p" 2>/dev/null | grep -F "/Library/Containers/$box/" >/dev/null && { echo "$p"; return; }
	done
}

# 4069: the last result of the role $1 (default the test app's) on the test
# server, in ms; nothing when the server does not answer or does not say.
last_at() {
	curl -s -m 15 "$ROLES_URL" 2>/dev/null | /usr/bin/python3 -I -c '
import json, sys
try:
    r = [x for x in json.load(sys.stdin)["roles"] if x["role"] == sys.argv[1]]
    print(int(r[0]["lastAt"]) if r and r[0].get("lastAt") else "")
except Exception:
    print("")' "${1:-$ROLE}" 2>/dev/null
}

# 4069: minutes since the role $1's last result (default the test app's role).
silent_minutes() {
	local last
	last=$(last_at "${1:-}")
	[ -n "$last" ] || return
	echo $((($(date +%s) - last / 1000) / 60))
}

# How long the app $1 has run, in minutes.
app_minutes() {
	local t
	t=$(ps -o etime= -p "$1" | tr -d ' ')
	# [[dd-]hh:]mm:ss
	echo "$t" | awk -F'[-:]' '{ if (NF == 4) print $1*1440 + $2*60 + $3; else if (NF == 3) print $1*60 + $2; else print $1 }'
}

# Its refused flows over the last ten minutes: its own NECP lines (3837) and
# the kernel's full-flow-table lines naming it (4625).
refusals() {
	log show --last 10m --style compact \
		--predicate "(processID == $1 AND eventMessage CONTAINS \"NECP_CLIENT_ACTION_ADD_FLOW\" AND eventMessage CONTAINS \"Cannot allocate memory\") OR (eventMessage CONTAINS \"flow advisory table full\" AND eventMessage CONTAINS \"com.apple.WebKit($1)\")" \
		2>/dev/null | grep -cE 'Cannot allocate memory|flow advisory table full'
}

# 4910: Safari's own process (the browser, not one of its helpers).
safari_pid() {
	pgrep -f '/Safari\.app/Contents/MacOS/Safari$' | sed -n 1p
}

# 4910: Safari ended and started anew; $1 its network process, $2 says why.
renew_safari() {
	local app net=$1 since back
	date +%s >"$SAFARI_STATE"
	app=$(safari_pid)
	say "$2 — ending Safari ${app:-(not running)} and its network process $net"
	# a signal, not an AppleEvent (no automation permission on a Mac nobody sits at)
	[ -n "$app" ] && kill "$app" 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "${app:-0}" 2>/dev/null || break; sleep 1; done
	[ -n "$app" ] && kill -0 "$app" 2>/dev/null && kill -9 "$app" 2>/dev/null
	# the network process goes with Safari; one left over would serve the new one
	[ -n "$net" ] && kill -0 "$net" 2>/dev/null && { kill "$net" 2>/dev/null; sleep 2; kill -9 "$net" 2>/dev/null; }
	sleep 3
	since=$(($(date +%s) * 1000))
	open -a Safari 2>/dev/null
	for _ in $(seq 1 $((SAFARI_BACK_S / 15))); do
		sleep 15
		back=$(last_at "$SAFARI_ROLE")
		[ -n "$back" ] && [ "$back" -gt "$since" ] && { say "Safari $(safari_pid) back, $SAFARI_ROLE sends again"; return; }
	done
	open -a Safari "$SAFARI_URL" 2>/dev/null
	say "Safari $(safari_pid): $SAFARI_ROLE silent ${SAFARI_BACK_S} s after the start — its page opened"
}

# 4625: one round for Safari (safari-mac) — its own bound and spacing.
# 4994: and a silent safari-mac, as 4069 for the test app — on 17.11 its page
# reloaded for new code at 02:27 UTC and hung on „Der Start ist nicht fertig
# geworden."; „Erneut versuchen" hung again in the same web process, only
# Safari ended and started anew cured it. Every pair room with safari-mac
# stood red for 50 minutes meanwhile.
# 5081: and a Safari that is gone — on 18.11 macOS ran out of application
# memory („Dein System hat keinen Programmspeicher mehr.") at about 19:04 UTC
# and Safari ended; with no Safari process the round above never fired, and
# safari-mac stayed silent 80 minutes until it was started by hand. Silent
# SILENT_MIN minutes with no Safari at all = Safari started, same bound.
safari_round() {
	local net n now last app silent why=
	net=$(net_pid "$SAFARI_BUNDLE")
	app=$(safari_pid)
	silent=$(silent_minutes "$SAFARI_ROLE")
	if [ -z "$app" ] && [ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ]; then
		why="$SAFARI_ROLE sent no result for $silent min and Safari is not running"
	elif [ -n "$app" ] && [ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ] && [ "$(app_minutes "$app")" -ge "$SILENT_MIN" ]; then
		why="$SAFARI_ROLE sent no result for $silent min"
	else
		[ -n "$net" ] || return 0
		n=$(refusals "$net")
		[ "${n:-0}" -ge "$BOUND" ] || return 0
		why="Safari's network process $net refused $n flows in 10 min"
	fi
	now=$(date +%s)
	last=$(cat "$SAFARI_STATE" 2>/dev/null || echo 0)
	if [ $((now - last)) -lt "$SPACING" ]; then
		say "$why — renewed $(((now - last) / 60)) min ago, waits"
		return 0
	fi
	renew_safari "$net" "$why"
}

# 6960: one walk through Safari > Einstellungen > Websites with the Mac hand.
# Every place is read from the element tree, never a fixed point; it ends 0 only
# when both rows read „Erlauben" afterwards.
safari_grants() {
	PATH=/opt/homebrew/bin:/usr/local/bin:$PATH python3 - "$BASE/hand/kz-hand" dev.aregoland.eu <<'PY'
import re, subprocess, sys, time
HAND, SITE = sys.argv[1], sys.argv[2]
LINE = re.compile(r'^\s*(\S+)\s+"([^"]*)"(?: = "([^"]*)")?.*?\[(-?\d+),(-?\d+) (\d+)x(\d+)\]')

def hand(*args):
    try:
        r = subprocess.run([HAND, 'mac', *args], capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        sys.exit(f'the hand did not answer: {" ".join(args)}')
    return r.stdout + r.stderr

def tree():
    out = []
    for line in hand('screen', '--app', 'Safari', '--no-shot').splitlines():
        m = LINE.match(line)
        if m:
            out.append((m[1], m[2], m[3] or '', *map(int, m.group(4, 5, 6, 7))))
    return out

def tap(e):
    hand('tap', str(e[3] + e[5] // 2), str(e[4] + e[6] // 2))
    time.sleep(1)

def find(t, kind, label):
    return next((e for e in t if e[0] == kind and e[1] == label), None)

def pane(cell, words):
    # the first click on a window that is not in front only brings it there
    for _ in range(4):
        t = tree()
        if any(e[0] == 'text' and words in e[2] for e in t):
            return t
        row = find(t, 'cell', cell)
        if row:
            tap(row)
    sys.exit(f'the pane {cell} did not open')

def popup(t):
    site = next((e for e in t if e[0] == 'text' and e[2] == SITE), None)
    box = site and next((e for e in t if e[0] == 'popup' and e[2] and abs(e[4] + e[6] / 2 - site[4] - site[6] / 2) < 14 and e[3] > site[3]), None)
    if not box:
        sys.exit(f'no row for {SITE}')
    return box

def choose(cell, words, value):
    tap(popup(pane(cell, words)))
    item = find(tree(), 'menuitem', value)
    if not item:
        hand('key', 'escape')
        sys.exit(f'{cell}: the menu has no {value}')
    tap(item)

hand('launch', 'com.apple.Safari')
hand('tap', 'Safari')
hand('tap', 'Einstellungen …')
time.sleep(1)
try:
    if not find(tree(), 'cell', 'Kamera'):
        tab = find(tree(), 'button', 'Websites')
        if not tab:
            sys.exit('the settings window did not open')
        tap(tab)
    said = []
    for cell, words in (('Kamera', 'auf die Kamera'), ('Mikrofon', 'auf das Mikrofon')):
        found = popup(pane(cell, words))[2]
        # a value that already stands is set anew through „Fragen", so its time starts over
        if found == 'Erlauben':
            choose(cell, words, 'Fragen')
        choose(cell, words, 'Erlauben')
        now = popup(pane(cell, words))[2]
        said.append(f'{cell} {found} -> {now}')
        if now != 'Erlauben':
            sys.exit(', '.join(said))
    print(', '.join(said))
finally:
    # only the settings window is closed, never the role's page
    if find(tree(), 'cell', 'Kamera'):
        hand('key', 'w', '--mod', 'cmd')
PY
}

# 6960: the renewal, $1 says why. A failed walk is tried again after GRANT_RETRY_S.
renew_grants() {
	local out
	if out=$(safari_grants 2>&1); then
		date +%s >"$GRANT_STATE"
		say "Safari camera and microphone for dev, $1: $(tail -1 <<<"$out")"
	else
		echo $(($(date +%s) - GRANT_DAYS * 86400 + GRANT_RETRY_S)) >"$GRANT_STATE"
		say "Safari camera and microphone for dev, $1: FAILED — $(tail -1 <<<"$out")"
		return 1
	fi
}

grant_round() {
	local last d
	last=$(cat "$GRANT_STATE" 2>/dev/null || echo 0)
	[ $(($(date +%s) - last)) -ge $((GRANT_DAYS * 86400)) ] || return 0
	[ -n "$(safari_pid)" ] && [ -x "$BASE/hand/kz-hand" ] || return 0
	# a hand that is up is somebody's walk: the next round looks again
	for d in mac iphone; do
		launchctl print "gui/$(id -u)/de.aregoland.hand.$d" 2>/dev/null | grep -q 'state = running' && return 0
	done
	renew_grants "every $GRANT_DAYS days"
}

# 6554: coreaudiod's 10 s microphone timeline waits over the last $1 (10m).
timeline_waits() {
	log show --last "${1:-10m}" --style compact --predicate 'process != "log" AND eventMessage CONTAINS "could not establish a timeline"' \
		2>/dev/null | grep -c 'could not establish a timeline'
}

lid_closed() {
	grep -q '"AppleClamshellState" = Yes' <<<"$(ioreg -r -k AppleClamshellState -d 4 2>/dev/null)"
}

# 6554: the fifth case — coreaudiod hangs with the lid OPEN. On 17.12 from
# 02:30 to 04:30 UTC every capture start waited coreaudiod's 10 s for a
# microphone timeline (37 waits, none after the restart; the Mac's log clock
# reads UTC+1; `process != "log"` keeps log show's own argument lines out
# of every count — they quote the search words) while the lid stood
# open: grosseltern's and safari-mac's connection.page-load read ~10 s blocks
# together, and media.moment-camera's recorder never fired its stop (6538
# safari-mac 02:00Z, 6554 grosseltern 03:53Z). Same cure as 3899 and 4670d,
# done by hand each time so far: coreaudiod restarted (launchd starts it
# again; the job user's sudo needs no password), then both WebKit apps
# renewed — their GPU processes hold the dead audio session. At AUDIO_BOUND
# waits in 10 minutes with the lid open, at most once an hour. A closed lid
# is a person's job (4670) and is only named.
audio_round() {
	local n now last app
	n=$(timeline_waits 10m)
	[ "${n:-0}" -ge "$AUDIO_BOUND" ] || return 0
	if lid_closed; then
		say "coreaudiod: $n microphone timeline waits in 10 min, lid CLOSED — a person opens it (4670)"
		return 0
	fi
	now=$(date +%s)
	last=$(cat "$AUDIO_STATE" 2>/dev/null || echo 0)
	if [ $((now - last)) -lt "$SPACING" ]; then
		say "coreaudiod: $n microphone timeline waits in 10 min — restarted $(((now - last) / 60)) min ago, waits"
		return 0
	fi
	renew_audio "coreaudiod: $n microphone timeline waits in 10 min, lid open"
}

# 6554: coreaudiod restarted, then the test app and Safari renewed; $1 says why.
renew_audio() {
	local app out
	date +%s >"$AUDIO_STATE"
	if out=$(sudo -n killall coreaudiod 2>&1); then say "$1 — coreaudiod restarted"
	else say "$1 — coreaudiod restart refused: $out"; return 0; fi
	sleep 5
	app=$(app_pid)
	[ -n "$app" ] && renew "$app" "after the coreaudiod restart"
	[ -n "$(safari_pid)" ] && renew_safari "$(net_pid "$SAFARI_BUNDLE")" "after the coreaudiod restart"
	return 0
}

# Ends the test app $1 and starts it anew from where it ran; $2 says why.
renew() {
	local app=$1 path out
	path=$(ps -o comm= -p "$app" | sed 's#/Contents/MacOS/AregolandTest$##')
	date +%s >"$STATE"
	say "$2 — ending the test app $app"
	# a signal, not an AppleEvent: telling the app to quit would ask for an
	# automation permission on a Mac nobody sits at
	kill "$app" 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$app" 2>/dev/null || break; sleep 1; done
	kill -0 "$app" 2>/dev/null && { kill -9 "$app" 2>/dev/null; sleep 2; }
	if out=$(open "$path" 2>&1); then
		sleep 5
		say "started anew: app $(app_pid) ($path)"
	else
		say "start failed: $out"
	fi
}

case "${1:-}" in
	install)
		mkdir -p "$BASE" "$(dirname "$PLIST")"
		cp "${BASH_SOURCE[0]}" "$BASE/mac-app-keeper.sh" && chmod 755 "$BASE/mac-app-keeper.sh"
		cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$LABEL</string>
	<key>ProgramArguments</key>
	<array><string>/bin/bash</string><string>$BASE/mac-app-keeper.sh</string></array>
	<key>StartInterval</key><integer>300</integer>
	<key>RunAtLoad</key><false/>
	<key>StandardOutPath</key><string>$LOG</string>
	<key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
		uid=$(id -u)
		# the GUI session first: `open` starts the app on the Mac's screen from there
		for domain in "gui/$uid" "user/$uid"; do
			launchctl bootout "$domain/$LABEL" 2>/dev/null
			if launchctl bootstrap "$domain" "$PLIST" 2>&1; then
				echo "mac-app-keeper: loaded in $domain"
				launchctl print "$domain/$LABEL" 2>&1 | grep -E 'state|run interval|program' | sed -n 1,5p
				say "installed ($domain)"
				exit 0
			fi
		done
		echo "mac-app-keeper: launchd refused both domains"
		exit 1
		;;
	log)
		tail -40 "$LOG" 2>/dev/null || echo "no log yet"
		exit 0
		;;
	renew)
		app=$(app_pid)
		[ -n "$app" ] || { echo "the test app is not running"; exit 0; }
		renew "$app" "asked by hand"
		tail -2 "$LOG"
		exit 0
		;;
	renew-safari)
		renew_safari "$(net_pid "$SAFARI_BUNDLE")" "asked by hand"
		tail -3 "$LOG"
		exit 0
		;;
	safari-grants)
		renew_grants "asked by hand"
		rc=$?
		tail -1 "$LOG"
		exit $rc
		;;
	audio-log)
		# 6554: the last timeline waits in full, and what the process that wrote
		# the last one said in the 15 s before it (which device, who asked)
		tl=$(log show --last 30m --style compact --predicate 'process != "log" AND eventMessage CONTAINS "could not establish a timeline"' 2>/dev/null | grep 'could not establish a timeline')
		[ -n "$tl" ] || { echo "no timeline wait in the last 30 min"; exit 0; }
		echo "$tl" | tail -5 | cut -c1-400
		last=$(tail -1 <<<"$tl" | cut -c1-19)
		pname=$(tail -1 <<<"$tl" | awk '{ sub(/\[.*/, "", $4); print $4 }')
		start=$(date -j -v-15S -f '%Y-%m-%d %H:%M:%S' "$last" '+%Y-%m-%d %H:%M:%S')
		echo "--- $pname from $start to $last:"
		log show --start "$start" --end "$last" --style compact --predicate "process == \"$pname\"" \
			2>/dev/null | grep -v '^Timestamp' | cut -c1-300 | tail -60
		exit 0
		;;
	renew-audio)
		renew_audio "asked by hand"
		tail -4 "$LOG"
		exit 0
		;;
	count)
		echo "$ROLE silent for $(silent_minutes) min (bound $SILENT_MIN)"
		echo "$SAFARI_ROLE silent for $(silent_minutes "$SAFARI_ROLE") min (bound $SILENT_MIN)"
		net=$(net_pid)
		if [ -n "$net" ]; then echo "network process $net: $(refusals "$net") refused flows in the last 10 minutes (bound $BOUND)"
		else echo "no network process of the test app"; fi
		net=$(net_pid "$SAFARI_BUNDLE")
		if [ -n "$net" ]; then echo "Safari's network process $net: $(refusals "$net") refused flows in the last 10 minutes (bound $BOUND)"
		else echo "no network process of Safari"; fi
		# 4670: a closed lid cuts the built-in microphone off — every call's capture waits 10 s
		if lid_closed; then
			echo "lid: CLOSED — the built-in microphone is cut off; every call start holds the test app's page 10 s (4670); a person opens it, then sudo killall coreaudiod (on the Mac) and a renew"
		else echo "lid: open"; fi
		# 6554: the microphone can hang with the lid open too — coreaudiod's
		# 10 s timeline waits, per hour of the last three, with the first and last
		tl=$(log show --last 3h --style compact --predicate 'process != "log" AND eventMessage CONTAINS "could not establish a timeline"' 2>/dev/null | grep 'could not establish a timeline')
		if [ -n "$tl" ]; then
			echo "microphone timeline waits (10 s each) in the last 3 h: $(grep -c . <<<"$tl")"
			awk '{ print substr($2, 1, 2) ":00" }' <<<"$tl" | sort | uniq -c | sed 's/^/  hour /'
			echo "  first: $(sed -n 1p <<<"$tl" | cut -c1-23)  last: $(tail -1 <<<"$tl" | cut -c1-23)"
		else echo "microphone timeline waits in the last 3 h: none"; fi
		exit 0
		;;
esac

# a job drives the devices right now — its own starts are its business
[ -f "$BASE/runner.lock/current" ] && exit 0
# 6554: a hung coreaudiod first — its cure renews both apps
audio_round
# 4625: Safari first — it does not depend on the test app running
safari_round
grant_round
app=$(app_pid)
[ -n "$app" ] || exit 0
why=
silent=$(silent_minutes)
if [ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ] && [ "$(app_minutes "$app")" -ge "$SILENT_MIN" ]; then
	why="$ROLE sent no result for $silent min"
else
	net=$(net_pid)
	[ -n "$net" ] || exit 0
	n=$(refusals "$net")
	[ "${n:-0}" -ge "$BOUND" ] || exit 0
	why="network process $net refused $n flows in 10 min"
fi
now=$(date +%s)
last=$(cat "$STATE" 2>/dev/null || echo 0)
if [ $((now - last)) -lt "$SPACING" ]; then
	say "$why — renewed $(((now - last) / 60)) min ago, waits"
	exit 0
fi
renew "$app" "$why"
exit 0
