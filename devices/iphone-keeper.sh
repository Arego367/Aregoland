#!/bin/bash
# Keeps the test iPhone's app in front (cover sheet 3624). The iPhone falls
# silent because its own SpringBoard hangs (main thread stuck 30 s, mostly
# under heat) and watchdogd kills it — the crash reports say so (bug type 409,
# „monitoring timed out for service"). The new SpringBoard starts on the lock
# screen, the test app is no longer in front, iOS suspends it, and every
# partner's pair room waits on it. No setting on the phone prevents that, and
# the shell's screen-on flag does not either.
#
# So the Mac watches: once a minute it reads SpringBoard's process id on the
# iPhone. A new id (SpringBoard was restarted, or the phone rebooted) or no
# test app at all → the app is started again, which brings it to the front.
# A phone with a code stays locked after such a restart and refuses the start;
# the test iPhone therefore has no code (Aras, 3624). Nothing happens while a
# job runs (the runner's lock), so no job's own start is disturbed.
#
#   kz-device mac start <folder> iphone-keeper install   lays it on the Mac as
#       ~/kz/iphone-keeper.sh with a launchd agent (one round a minute) and
#       runs one round at once; again = the newer script replaces the old one
#   kz-device mac start <folder> iphone-keeper log       its last 40 lines
#   (no word)                                             one round — launchd's call
# Bash 3.2 (macOS): no associative arrays, no mapfile.
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
BASE=$HOME/kz
LOG=$BASE/iphone-keeper.log
STATE=$BASE/iphone-keeper.springboard
LABEL=de.aregoland.iphonekeeper
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist

say() {
	# one line per change, not one a minute: a refused start repeats itself
	local line="$*"
	[ "$(tail -1 "$LOG" 2>/dev/null | cut -d' ' -f3-)" = "$line" ] && return 0
	echo "$(date '+%Y-%m-%d %H:%M:%S') $line" >>"$LOG"
}

case "${1:-}" in
	install)
		mkdir -p "$BASE" "$(dirname "$PLIST")"
		cp "${BASH_SOURCE[0]}" "$BASE/iphone-keeper.sh" && chmod 755 "$BASE/iphone-keeper.sh"
		cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$LABEL</string>
	<key>ProgramArguments</key>
	<array><string>/bin/bash</string><string>$BASE/iphone-keeper.sh</string></array>
	<key>StartInterval</key><integer>60</integer>
	<key>RunAtLoad</key><true/>
	<key>StandardOutPath</key><string>$LOG</string>
	<key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
		uid=$(id -u)
		for domain in "gui/$uid" "user/$uid"; do
			launchctl bootout "$domain/$LABEL" 2>/dev/null
			if launchctl bootstrap "$domain" "$PLIST" 2>&1; then
				echo "iphone-keeper: loaded in $domain"
				launchctl print "$domain/$LABEL" 2>&1 | grep -E 'state|run interval|program' | head -5
				say "installed ($domain)"
				exec /bin/bash "$BASE/iphone-keeper.sh"
			fi
		done
		echo "iphone-keeper: launchd refused both domains"
		exit 1
		;;
	log)
		tail -40 "$LOG" 2>/dev/null || echo "no log yet"
		exit 0
		;;
esac

# a job drives the devices right now — its own starts are its business
[ -f "$BASE/runner.lock/current" ] && exit 0
udid=$(idevice_id -l 2>/dev/null | head -1)
[ -n "$udid" ] || { say "no iPhone on the cable"; exit 0; }
procs=$(xcrun devicectl device info processes --device "$udid" 2>/dev/null)
springboard=$(printf '%s\n' "$procs" | awk '/\/SpringBoard\.app\/SpringBoard *$/ { print $1; exit }')
# 3653d: the test app (eu.aregoland.app.test) is what runs the test run
app=$(printf '%s\n' "$procs" | awk '/\/AregolandTest\.app\/AregolandTest *$/ { print $1; exit }')
[ -n "$springboard" ] || { say "no process list from the iPhone"; exit 0; }
before=$(cat "$STATE" 2>/dev/null)
[ "$springboard" = "$before" ] && [ -n "$app" ] && exit 0
why="SpringBoard ${before:-unknown} → $springboard, app ${app:-not running}"
if out=$(xcrun devicectl device process launch --device "$udid" eu.aregoland.app.test 2>&1); then
	echo "$springboard" >"$STATE"
	say "started the app ($why)"
else
	# kept as it was, so the next round tries again
	case "$out" in
		*Locked* | *unlocked*) say "start refused: the iPhone is locked with its code ($why)" ;;
		*) say "start failed ($why): $(printf '%s' "$out" | grep -v '^ *$' | tail -1)" ;;
	esac
fi
exit 0
