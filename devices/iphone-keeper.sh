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
# The second case (4637): the test app's WebKit network process fills its
# kernel flow table — the iPhone's log reads `flow_owner_flowadv_index_alloc
# com.apple.WebKit(<pid>) flow advisory table full: num 512 max 512` about
# once a second, and the page's requests and lines to the server hang
# („Server per HTTP: keine Antwort") while the server answers everyone else.
# Only 9 peer connections were alive then, so it is WebKit's own leak, as on
# the Mac (4625). Every 5 minutes a round reads 20 s of the iPhone's log
# (idevicesyslog) and, at 5 or more such lines naming that process, starts the
# test app anew (devicectl launch --terminate-existing). At most once an hour.
# These are kernel lines, so the pid is matched in the text.
# Ending only the network process is not enough (4640): the page stays and
# its HTTP comes back, but WebRTC does not — every new peer connection of
# that page stays at ICE „gathering" with no candidate pairs, and every
# partner's chat, picture, call and pair room with elternteil went red
# (10.11, from about 02:15 UTC to the fresh start). A fresh app is a fresh
# page with a fresh network process.
#
# The third case (5487): on 29.11 from 09:29 UTC the test app ran on, but its
# page stood dark — no content, no result, not even device.metrics — for 2 h 20
# until a fresh start by hand. The process list showed the app alive, so the
# rounds above saw nothing. Like the Mac's keeper (4069), each round now asks
# GET /testgeraete/rollen for `elternteil`'s `lastAt` (its last result, server
# clock): silent SILENT_MIN minutes while the app runs and was not started in
# that time = started anew (--terminate-existing), under the same once-an-hour
# bound as the network renewal.
#
# The fourth case (7138): that look at the flow table needs the cable, and the
# cable has carried no data since 11.12 (6379). Most likely it filled unseen
# (nobody could read it): on 15.12 (6375) and again on 28.12, 2.6 days after the app's start, the first
# lines of a call page still stood while every further one got no relay address
# („C kam nicht dazu (active, Leitung new)"). So without the cable the age of
# the network process decides: seen for NET_MAX_AGE_S, the test app is started
# anew, under the same once-an-hour bound. The shell's own renewal (5496)
# changes only the page's process, never this one.
#
#   kz-device mac start <folder> iphone-keeper install   lays it on the Mac as
#       ~/kz/iphone-keeper.sh with a launchd agent (one round a minute) and
#       runs one round at once; again = the newer script replaces the old one
#   kz-device mac start <folder> iphone-keeper log       its last 40 lines
#   kz-device mac start <folder> iphone-keeper count     the network process
#       and its full-table lines in 20 s of the iPhone's log, nothing changed
#   kz-device mac start <folder> iphone-keeper renew-net starts the test app
#       anew at once (the cure for the full table and for a dead WebRTC)
#   kz-device mac start <folder> iphone-keeper silence   how long elternteil
#       has been silent, nothing changed
#
# A walk in the REAL app (5689): while ~/kz/iphone-walk holds a time still to
# come (epoch seconds, laid by devices/nest-first-iphone.sh `hold` / part 1),
# every round does nothing — no start, no renewal. A walk there leaves the
# test app in the background on purpose (the device link reaches only the
# real app in front); a start of the test app would pull it to the front in
# the middle of the walk (5662f). The hold ends by itself at its time, so a
# walk that died leaves no keeper asleep for good.
#   (no word)                                             one round — launchd's call
# Bash 3.2 (macOS): no associative arrays, no mapfile.
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
BASE=$HOME/kz
LOG=$BASE/iphone-keeper.log
STATE=$BASE/iphone-keeper.springboard
NET_LOOK=$BASE/iphone-keeper.netlook   # mtime = the last log read
NET_RENEW=$BASE/iphone-keeper.netrenew # mtime = the last renewal
NET_SEEN=$BASE/iphone-keeper.netseen   # 7138: the network process's id; mtime = first seen
NET_MAX_AGE_S=86400
STARTED=$BASE/iphone-keeper.started    # mtime = the keeper's last start of the app
WALK=$BASE/iphone-walk                  # 5689: epoch seconds a walk in the real app holds the keeper back
# 5487: the role the test app holds, and how long it may stay silent — the
# longest scenario waits about 6 minutes on its partner (as the Mac, 4069)
ROLE=elternteil
SILENT_MIN=20
ROLES_URL=https://dev.aregoland.eu/testgeraete/rollen
LABEL=de.aregoland.iphonekeeper
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist

say() {
	# one line per change, not one a minute: a refused start repeats itself
	local line="$*"
	[ "$(tail -1 "$LOG" 2>/dev/null | cut -d' ' -f3-)" = "$line" ] && return 0
	echo "$(date '+%Y-%m-%d %H:%M:%S') $line" >>"$LOG"
}

# the WebKit network process of the test app; there is one per app
net_pid() {
	printf '%s\n' "$1" | awk '/\/com\.apple\.WebKit\.Networking *$/ { print $1; exit }'
}
# full-table lines naming pid $2 in 20 s of the iPhone $1's log
net_full_count() {
	local f="$BASE/iphone-keeper.syslog" p
	idevicesyslog -u "$1" >"$f" 2>/dev/null &
	p=$!
	sleep 20
	kill "$p" 2>/dev/null
	wait "$p" 2>/dev/null
	grep -c "com.apple.WebKit($2) flow advisory table full" "$f" 2>/dev/null
	rm -f "$f"
}
# 4640: the whole test app, never the network process alone — that leaves
# the page with a dead WebRTC (see above)
net_renew() {
	if out=$(xcrun devicectl device process launch --device "$1" --terminate-existing eu.aregoland.app.test 2>&1); then
		touch "$NET_RENEW" "$STARTED"
		say "started the test app anew, network process was $2 ($3)"
	else
		say "starting the test app anew failed (network process $2): $(printf '%s' "$out" | grep -v '^ *$' | tail -1)"
		# 6193: the failed launch (CoreDevice 10004) had still ended the old
		# app, and a new one came up behind — in the background. On 10.12 from
		# 09:44 UTC its page ran on hidden: no partner got an answer for half an
		# hour, and the rounds below saw a running app and did nothing. A plain
		# launch brings a running app to the front and starts a missing one.
		sleep 5
		if out=$(xcrun devicectl device process launch --device "$1" eu.aregoland.app.test 2>&1); then
			touch "$NET_RENEW" "$STARTED"
			say "brought the test app to the front after the failed start"
		else
			say "bringing the test app to the front failed too: $(printf '%s' "$out" | grep -v '^ *$' | tail -1)"
		fi
	fi
}
# 5487: minutes since the role's last result on the test server; nothing when
# the server does not answer or does not say
silent_minutes() {
	local last
	last=$(curl -s -m 15 "$ROLES_URL" 2>/dev/null | /usr/bin/python3 -I -c '
import json, sys
try:
    r = [x for x in json.load(sys.stdin)["roles"] if x["role"] == sys.argv[1]]
    print(int(r[0]["lastAt"]) if r and r[0].get("lastAt") else "")
except Exception:
    print("")' "$ROLE" 2>/dev/null)
	[ -n "$last" ] || return
	echo $((($(date +%s) - last / 1000) / 60))
}
# true when $1 is older than $2 seconds or missing
older() {
	[ -f "$1" ] || return 0
	[ $(($(date +%s) - $(stat -f %m "$1"))) -ge "$2" ]
}

# 6379: the paired test iPhone that devicectl reaches over Wi-Fi, or nothing
iphone_over_wifi() {
	local f=$BASE/.devices-$$.json
	xcrun devicectl list devices --json-output "$f" >/dev/null 2>&1 || { rm -f "$f"; return 0; }
	/usr/bin/python3 -I -c '
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    h, c = d.get("hardwareProperties", {}), d.get("connectionProperties", {})
    if h.get("platform") == "iOS" and h.get("reality") == "physical" and c.get("pairingState") == "paired":
        print(h["udid"]); break' "$f" 2>/dev/null
	rm -f "$f"
}

case "${1:-}" in
	count | renew-net)
		udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
		[ -n "$udid" ] || [ "$1" = count ] || udid=$(iphone_over_wifi)
		[ -n "$udid" ] || { echo "no iPhone on the cable$([ "$1" = count ] && echo ' (the flow-table look reads its log over the cable only)')"; exit 2; }
		net=$(net_pid "$(xcrun devicectl device info processes --device "$udid" 2>/dev/null)")
		[ -n "$net" ] || { echo "no WebKit network process on the iPhone"; exit 0; }
		if [ "$1" = count ]; then
			echo "network process $net: $(net_full_count "$udid" "$net") full-table lines in 20 s"
			ls -l "$NET_RENEW" 2>/dev/null | sed 's/^/last renewal: /'
		else
			net_renew "$udid" "$net" "by hand"
			tail -1 "$LOG"
		fi
		exit 0
		;;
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
				launchctl print "$domain/$LABEL" 2>&1 | grep -E 'state|run interval|program' | sed -n 1,5p
				say "installed ($domain)"
				exec /bin/bash "$BASE/iphone-keeper.sh"
			fi
		done
		echo "iphone-keeper: launchd refused both domains"
		exit 1
		;;
	silence)
		echo "$ROLE silent for $(silent_minutes) min (bound $SILENT_MIN)"
		ls -l "$STARTED" 2>/dev/null | sed 's/^/last start by the keeper: /'
		exit 0
		;;
	log)
		tail -40 "$LOG" 2>/dev/null || echo "no log yet"
		exit 0
		;;
esac

# a job drives the devices right now — its own starts are its business
[ -f "$BASE/runner.lock/current" ] && exit 0
# 5689: a walk in the real app holds the keeper back until its time
walk_until=$(cat "$WALK" 2>/dev/null | tr -cd '0-9')
if [ -n "$walk_until" ] && [ "$(date +%s)" -lt "$walk_until" ]; then
	say "walk in the real app until $(date -r "$walk_until" '+%H:%M:%S') — nothing started"
	exit 0
fi
udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
cable=$udid
# 6379: the cable link hung for four days (11.–15.12) and the keeper was blind
# all that time — devicectl reaches the iPhone over Wi-Fi as well, so the
# rounds go on; only the flow-table look needs the cable (idevicesyslog)
[ -n "$udid" ] || udid=$(iphone_over_wifi)
[ -n "$udid" ] || { say "no iPhone on the cable and none over Wi-Fi"; exit 0; }
procs=$(xcrun devicectl device info processes --device "$udid" 2>/dev/null)
springboard=$(printf '%s\n' "$procs" | awk '/\/SpringBoard\.app\/SpringBoard *$/ { print $1; exit }')
# 3653d: the test app (eu.aregoland.app.test) is what runs the test run
app=$(printf '%s\n' "$procs" | awk '/\/AregolandTest\.app\/AregolandTest *$/ { print $1; exit }')
[ -n "$springboard" ] || { say "no process list from the iPhone"; exit 0; }
# 4637: the network process's flow table, every 5 minutes, renewed at most hourly
net=$(net_pid "$procs")
if [ -n "$cable" ] && [ -n "$app" ] && [ -n "$net" ] && older "$NET_LOOK" 290 && older "$NET_RENEW" 3600; then
	touch "$NET_LOOK"
	full=$(net_full_count "$udid" "$net")
	[ "${full:-0}" -ge 5 ] && net_renew "$udid" "$net" "$full full-table lines in 20 s"
fi
# 7138: no cable, no look at the table — its process goes by age
if [ -z "$cable" ] && [ -n "$app" ] && [ -n "$net" ]; then
	if [ "$(cat "$NET_SEEN" 2>/dev/null)" != "$net" ]; then
		echo "$net" >"$NET_SEEN"
	elif older "$NET_SEEN" "$NET_MAX_AGE_S" && older "$NET_RENEW" 3600; then
		net_renew "$udid" "$net" "no cable to read its flow table, seen for $((NET_MAX_AGE_S / 3600)) h"
		exit 0
	fi
fi
# 5487: a living app whose page sends nothing (a dark page) — started anew
if [ -n "$app" ] && older "$STARTED" $((SILENT_MIN * 60)) && older "$NET_RENEW" 3600; then
	silent=$(silent_minutes)
	if [ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ]; then
		net_renew "$udid" "${net:-none}" "$ROLE sent no result for $silent min"
		exit 0
	fi
fi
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
