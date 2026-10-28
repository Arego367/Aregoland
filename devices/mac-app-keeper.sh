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
#   kz-device mac start <folder> mac-app-keeper count     the count right now
#   kz-device mac start <folder> mac-app-keeper renew     a renewal at once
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
# A healthy network process logs none; 3989's onset was ~12 in ten minutes,
# a sick one some 1,300.
BOUND=50
SPACING=3600

say() {
	echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG"
}

# The test app's process id (its executable inside AregolandTest.app).
app_pid() {
	pgrep -f '/AregolandTest\.app/Contents/MacOS/AregolandTest$' | head -1
}

# The WebKit network process serving the test app: its open files lie in the
# app's container (Safari's in com.apple.Safari's).
net_pid() {
	local p
	for p in $(pgrep -f com.apple.WebKit.Networking); do
		# grep reads to the end: with -q lsof would die on a closed pipe, and pipefail fail the match
		lsof -p "$p" 2>/dev/null | grep -F "/Library/Containers/$BUNDLE/" >/dev/null && { echo "$p"; return; }
	done
}

# Its refused flows over the last ten minutes.
refusals() {
	log show --last 10m --style compact \
		--predicate "processID == $1 AND eventMessage CONTAINS \"NECP_CLIENT_ACTION_ADD_FLOW\" AND eventMessage CONTAINS \"Cannot allocate memory\"" \
		2>/dev/null | grep -c 'Cannot allocate memory'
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
				launchctl print "$domain/$LABEL" 2>&1 | grep -E 'state|run interval|program' | head -5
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
	count)
		net=$(net_pid)
		[ -n "$net" ] || { echo "no network process of the test app"; exit 0; }
		echo "network process $net: $(refusals "$net") refused flows in the last 10 minutes (bound $BOUND)"
		exit 0
		;;
esac

# a job drives the devices right now — its own starts are its business
[ -f "$BASE/runner.lock/current" ] && exit 0
app=$(app_pid)
[ -n "$app" ] || exit 0
net=$(net_pid)
[ -n "$net" ] || exit 0
n=$(refusals "$net")
[ "${n:-0}" -ge "$BOUND" ] || exit 0
now=$(date +%s)
last=$(cat "$STATE" 2>/dev/null || echo 0)
if [ $((now - last)) -lt "$SPACING" ]; then
	say "network process $net refused $n flows in 10 min — renewed $(((now - last) / 60)) min ago, waits"
	exit 0
fi
renew "$app" "network process $net refused $n flows in 10 min"
exit 0
