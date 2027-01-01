#!/bin/bash
# Keeps the Mac's two test roles going (3837, 7415). Both run in Safari: `kind`
# in the Safari profile „Kind" (6816a), `grosseltern` in the default profile
# „Persönlich" (7415; until then in the WKWebView test app). Two windows side by
# side, both visible: a hidden page is slowed down and answers late.
#
# What goes wrong, each measured on this Mac:
#  - Safari's WebKit network process fills its kernel flow table after days
#    (4625: „flow advisory table full", requests to dev hang for minutes). Ending
#    only that process leaves the page with a dead WebRTC (4910), so Safari itself
#    is ended and started anew.
#  - A page hangs on „Der Start ist nicht fertig geworden." (4994) or Safari is
#    gone (5081): a role silent SILENT_MIN minutes = Safari started anew.
#  - Safari's „Erlauben" for camera and microphone ends after 30 days (6960): set
#    anew every GRANT_DAYS, in both profiles.
#  - A closed lid cuts the built-in microphone off (4670): a person opens it.
#  - coreaudiod hangs with the lid open (6554): restarted, then Safari.
#  - Safari deletes what a site stored when nobody clicked on it for a long time
#    (7415l, 1.1.2027: 13 s after the window opened, grosseltern's vault lost its
#    header and its next start stopped). So Safari > Einstellungen > Datenschutz >
#    „Websiteübergreifendes Tracking verhindern" stands OFF. Set by hand.
#  - „Websitedaten verwalten" removes a site from EVERY profile, whatever its
#    profile filter says (7415n): a removal meant for „Persönlich" took kind's
#    vault too, and kind stopped at its next reload. To empty one profile, use the
#    Web Inspector's console in that window (devices/README.md).
# At most one renewal an hour; nothing happens while a job runs.
#
#   kz-device mac start <folder> mac-app-keeper install   lays it on the Mac as
#       ~/kz/mac-app-keeper.sh with a launchd agent (one round every 5 minutes);
#       again = the newer script replaces the old one
#   … mac-app-keeper log            its last 40 lines
#   … mac-app-keeper count          the counts right now, and the lid (4670)
#   … mac-app-keeper renew-safari   Safari ended and started anew at once
#   … mac-app-keeper renew-audio    coreaudiod restarted, then Safari (6554)
#   … mac-app-keeper safari-grants  camera and microphone for dev set to
#                                   „Erlauben" at once (6960)
#   … mac-app-keeper windows        a window for each role that has none
#   (no word)                       one round — launchd's call
# Bash 3.2 (macOS): no associative arrays, no mapfile.
set -uo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
BASE=$HOME/kz
LOG=$BASE/mac-app-keeper.log
LABEL=de.aregoland.macappkeeper
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
# 4625: Safari's container, and when its network process was last renewed
SAFARI_BUNDLE=com.apple.Safari
SAFARI_STATE=$BASE/mac-app-keeper.safari-renewed
# The roles, each in its own Safari profile (role|profile as Safari's menu names
# it), their page, and how long a fresh Safari may take to send. Safari sends a
# link of dev.aregoland.eu to „Kind" („Websites > Links mit Profil öffnen"), so a
# page is opened by typing its address into a window of the right profile.
ROLES='kind|Kind
grosseltern|Persönlich'
PROFILES=(Kind Persönlich) # left, right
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
# 4069: how long a role may stay silent — the longest scenario waits about
# 6 minutes on its partner, a loop round is far shorter than this.
SILENT_MIN=20
ROLES_URL=https://dev.aregoland.eu/testgeraete/rollen
# 6554: coreaudiod's microphone that hangs with the lid open — its own state,
# how many 10 s timeline waits in 10 minutes count as hung (a healthy Mac logs none)
AUDIO_STATE=$BASE/mac-app-keeper.audio-renewed
AUDIO_BOUND=3

say() {
	echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG"
}

# Safari's WebKit network process: its open files lie in Safari's container. Both
# profiles share it (measured 01.01.2027: one process, both data stores open).
net_pid() {
	local p box=$SAFARI_BUNDLE
	for p in $(pgrep -f com.apple.WebKit.Networking); do
		# grep reads to the end: with -q lsof would die on a closed pipe, and pipefail fail the match
		lsof -p "$p" 2>/dev/null | grep -F "/Library/Containers/$box/" >/dev/null && { echo "$p"; return; }
	done
}

# 4069: the last result of the role $1 on the test server, in ms; nothing when the server does not answer or does not say.
last_at() {
	curl -s -m 15 "$ROLES_URL" 2>/dev/null | /usr/bin/python3 -I -c '
import json, sys
try:
    r = [x for x in json.load(sys.stdin)["roles"] if x["role"] == sys.argv[1]]
    print(int(r[0]["lastAt"]) if r and r[0].get("lastAt") else "")
except Exception:
    print("")' "$1" 2>/dev/null
}

# 4069: minutes since the role $1's last result.
silent_minutes() {
	local last
	last=$(last_at "$1")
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

# The roles that have sent nothing since $1 (ms), one name per line.
silent_since() {
	local role profile at
	while IFS='|' read -r role profile; do
		at=$(last_at "$role")
		[ -n "$at" ] && [ "$at" -gt "$1" ] || echo "$role"
	done <<<"$ROLES"
}
# 4910: Safari ended and started anew; $1 says why.
renew_safari() {
	local app net since left i
	net=$(net_pid)
	date +%s >"$SAFARI_STATE"
	app=$(safari_pid)
	say "$1 — ending Safari ${app:-(not running)} and its network process $net"
	# a signal, not an AppleEvent (no automation permission on a Mac nobody sits at)
	[ -n "$app" ] && kill "$app" 2>/dev/null
	for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "${app:-0}" 2>/dev/null || break; sleep 1; done
	[ -n "$app" ] && kill -0 "$app" 2>/dev/null && kill -9 "$app" 2>/dev/null
	# the network process goes with Safari; one left over would serve the new one
	[ -n "$net" ] && kill -0 "$net" 2>/dev/null && { kill "$net" 2>/dev/null; sleep 2; kill -9 "$net" 2>/dev/null; }
	sleep 3
	since=$(($(date +%s) * 1000))
	# Safari brings back its own windows
	open -a Safari 2>/dev/null
	for i in $(seq 1 $((SAFARI_BACK_S / 15))); do
		sleep 15
		left=$(silent_since "$since")
		[ -z "$left" ] && { say "Safari $(safari_pid) back, both roles send again"; return; }
	done
	say "Safari $(safari_pid): $(echo $left) silent ${SAFARI_BACK_S} s after the start"
	open_windows
}

# 7415: a window for each role whose profile has none, its page opened in it.
open_windows() {
	local out
	out=$(safari_windows 2>&1)
	say "windows: $(tail -1 <<<"$out")"
}

# One round for Safari: a role silent for SILENT_MIN minutes, or its network
# process out of flows.
safari_round() {
	local net n now last app role profile silent why=
	app=$(safari_pid)
	while IFS='|' read -r role profile; do
		silent=$(silent_minutes "$role")
		[ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ] || continue
		if [ -z "$app" ]; then why="$role sent no result for $silent min and Safari is not running"
		elif [ "$(app_minutes "$app")" -ge "$SILENT_MIN" ]; then why="$role sent no result for $silent min"; fi
	done <<<"$ROLES"
	if [ -z "$why" ]; then
		net=$(net_pid)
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
	renew_safari "$why"
}

# The Mac hand for the walks below: every place is read from the element tree,
# never a fixed point. (Bash 3.2 cannot read a here-document inside $(…) when it
# holds an apostrophe, so the lines go through a pipe.)
hand_py() {
	cat <<'PY'
import re, subprocess, sys, time
HAND = sys.argv[1]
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
PY
}
hand_walk() { # the walk's own lines on stdin, its arguments
	{ hand_py; cat; } | PATH=/opt/homebrew/bin:/usr/local/bin:$PATH python3 - "$BASE/hand/kz-hand" "$@"
}

# 7415: each profile (arguments 2…) has a window; one without gets a new one with
# the page (argument 1). The first window stands left, the second right, both
# whole on the screen: a hidden page is slowed down.
safari_windows() {
	hand_walk "$SAFARI_URL" "${PROFILES[@]}" <<'PY'
url, profiles = sys.argv[2], sys.argv[3:]
def windows(t):
    return [e for e in t if e[0] == 'window' and any(e[1].startswith(p + ' — ') for p in profiles)]
hand('launch', 'com.apple.Safari')
said = []
for p in profiles:
    if any(e[1].startswith(p + ' — ') for e in windows(tree())):
        said.append(f'{p} there')
        continue
    hand('tap', 'Ablage', '--app', 'Safari')
    item = find(tree(), 'menuitem', f'Neues Fenster „{p}“')
    if not item:
        hand('key', 'escape', '--app', 'Safari')
        sys.exit(f'no menu line for a window of {p}')
    tap(item)
    hand('key', 'l', '--mod', 'cmd', '--app', 'Safari')
    hand('type', url, '--app', 'Safari')
    hand('key', 'enter', '--app', 'Safari')
    time.sleep(4)
    said.append(f'{p} opened')
for side, p in enumerate(profiles):
    w = next((e for e in windows(tree()) if e[1].startswith(p + ' — ')), None)
    if not w or abs(w[3] - side * 703) <= 30:
        continue
    # Fenster > the window's own line (to the front), then Bewegen & Skalieren
    hand('tap', 'Fenster', '--app', 'Safari')
    line = next((e for e in tree() if e[0] == 'menuitem' and e[1].startswith(p + ' — ')), None)
    if not line:
        hand('key', 'escape', '--app', 'Safari')
        sys.exit(f'no menu line for the window of {p}')
    tap(line)
    for word in ('Fenster', 'Bewegen & Skalieren', ('Links', 'Rechts')[side]):
        hand('tap', word, '--app', 'Safari')
    said.append(f'{p} moved')
print(', '.join(said))
PY
}

# 6960: one walk through Safari > Einstellungen > Websites; it ends 0 only when
# both rows read „Erlauben" afterwards.
safari_grants() {
	hand_walk dev.aregoland.eu <<'PY'
SITE = sys.argv[2]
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

# 6554: coreaudiod hangs with the lid OPEN: every capture start waits its 10 s for
# a microphone timeline (17.12: 37 waits in two hours, none after the restart).
# Restarted (launchd starts it again; the job user's sudo needs no password), then
# Safari renewed — its GPU process holds the dead audio session. At AUDIO_BOUND
# waits in 10 minutes, at most once an hour. `process != "log"` keeps log show's
# own argument lines out of the count. A closed lid is a person's job (4670).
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

# 6554: coreaudiod restarted, then Safari renewed; $1 says why.
renew_audio() {
	local out
	date +%s >"$AUDIO_STATE"
	if out=$(sudo -n killall coreaudiod 2>&1); then say "$1 — coreaudiod restarted"
	else say "$1 — coreaudiod restart refused: $out"; return 0; fi
	sleep 5
	[ -n "$(safari_pid)" ] && renew_safari "after the coreaudiod restart"
	return 0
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
	renew-safari)
		renew_safari "asked by hand"
		tail -3 "$LOG"
		exit 0
		;;
	windows)
		open_windows
		tail -1 "$LOG"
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
		while IFS='|' read -r role profile; do
			echo "$role ($profile) silent for $(silent_minutes "$role") min (bound $SILENT_MIN)"
		done <<<"$ROLES"
		net=$(net_pid)
		if [ -n "$net" ]; then echo "Safari's network process $net: $(refusals "$net") refused flows in the last 10 minutes (bound $BOUND)"
		else echo "no network process of Safari"; fi
		# 4670: a closed lid cuts the built-in microphone off — every call's capture waits 10 s
		if lid_closed; then
			echo "lid: CLOSED — the built-in microphone is cut off; every call start holds the page 10 s (4670); a person opens it, then sudo killall coreaudiod (on the Mac) and renew-safari"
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
# 6554: a hung coreaudiod first — its cure renews Safari
audio_round
safari_round
grant_round
exit 0
