#!/bin/bash
# Keeps the test page in Safari in front on the test iPhone (3624, 7415). The
# role elternteil runs in Safari since 01.01.2027 (7415); until then it ran in
# the WKWebView test app, and the cases below were measured there. Safari has the
# same WebKit, so they stay guarded.
#
# 1. The iPhone's own SpringBoard hangs (mostly under heat) and watchdogd kills
#    it (crash reports bug type 409); the new one starts on the lock screen and
#    the page is no longer in front. Once a minute the Mac reads SpringBoard's
#    process id: a new id, or no Safari at all → Safari is brought to the front.
#    The test iPhone therefore has no code (Aras, 3624). Safari, unlike the test
#    app, cannot keep the screen on by itself: Einstellungen > Anzeige &
#    Helligkeit > Automatische Sperre stands on „Nie".
# 2. (4637, 4640) WebKit's network process fills its kernel flow table — the log
#    reads `com.apple.WebKit(<pid>) flow advisory table full`. Every 5 minutes a
#    round reads 20 s of the iPhone's log over the cable; at 5 or more such lines
#    Safari is started anew (never the network process alone: the page would stay
#    with a dead WebRTC). At most once an hour.
# 3. (5487) The role's page stands dark: silent SILENT_MIN minutes on
#    GET /testgeraete/rollen → Safari started anew with the role's page.
# 4. (7138) No cable, no look at the table: then the age of the network process
#    decides (NET_MAX_AGE_S).
# 5. (7415l) Safari deletes what a site stored when nobody tapped on it for a long
#    time, also under the open page: the page writes on without the vault's header
#    and the next start says „Der Schlüssel dazu fehlt". A role nobody taps is such
#    a site, so Einstellungen > Apps > Safari > „Cross-Sitetracking verhindern"
#    stands OFF here. Set by hand; a reset of the phone brings it back.
# Nothing happens while a job runs (the runner's lock).
#
#   kz-device mac start <folder> iphone-keeper install   lays it on the Mac as
#       ~/kz/iphone-keeper.sh with a launchd agent (one round a minute) and
#       runs one round at once; again = the newer script replaces the old one
#   … iphone-keeper log        its last 40 lines
#   … iphone-keeper count      the network process and its full-table lines in
#                              20 s of the iPhone's log, nothing changed
#   … iphone-keeper renew-net  Safari started anew at once
#   … iphone-keeper silence    how long elternteil has been silent
#   … iphone-keeper setup      opens the role's page with its set-up mark (free
#                              the role first: kz-host action app dev-testrolle
#                              freigeben elternteil; and with it szenario-verwalter, szenario-kind and
#                              szenario-haus: their keys lie in this role's
#                              storage and are gone with it, 7415m)
#   … iphone-keeper hold [min] a walk elsewhere on the phone: the keeper and the
#                              quiet script leave the front alone (at most 180)
#   … iphone-keeper release    that walk is over
#   (no word)                  one round — launchd's call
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
WALK=$BASE/iphone-walk                  # 5689: epoch seconds a walk holds the keeper back
# 5487: the role the page holds, and how long it may stay silent — the
# longest scenario waits about 6 minutes on its partner (as the Mac, 4069)
ROLE=elternteil
SILENT_MIN=20
BUNDLE=com.apple.mobilesafari
PAGE='https://dev.aregoland.eu/#testwelt=1'
ROLES_URL=https://dev.aregoland.eu/testgeraete/rollen
LABEL=de.aregoland.iphonekeeper
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist

say() {
	# one line per change, not one a minute: a refused start repeats itself
	local line="$*"
	[ "$(tail -1 "$LOG" 2>/dev/null | cut -d' ' -f3-)" = "$line" ] && return 0
	echo "$(date '+%Y-%m-%d %H:%M:%S') $line" >>"$LOG"
}

# the WebKit network process (Safari is the only browser app running there)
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
# Safari on iPhone $1 started anew on the role's page; $3 says why. A tab with
# the page is there already after a start, so the page is opened by address only
# when none came back: two tabs of one role would answer for each other.
net_renew() {
	local since back
	since=$(($(date +%s) * 1000))
	if ! out=$(xcrun devicectl device process launch --device "$1" --terminate-existing "$BUNDLE" 2>&1); then
		say "starting Safari anew failed (network process $2): $(printf '%s' "$out" | grep -v '^ *$' | tail -1)"
		# 6193: a failed launch may still have ended the old one; a plain launch
		# brings a running app to the front and starts a missing one
		sleep 5
		out=$(xcrun devicectl device process launch --device "$1" "$BUNDLE" 2>&1) || {
			say "bringing Safari to the front failed too: $(printf '%s' "$out" | grep -v '^ *$' | tail -1)"
			return 1
		}
	fi
	touch "$NET_RENEW" "$STARTED"
	say "started Safari anew, network process was $2 ($3)"
	for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
		sleep 15
		back=$(last_at)
		[ -n "$back" ] && [ "$back" -gt "$since" ] && return 0
	done
	open_page "$1" "$PAGE" && say "$ROLE silent 180 s after the start — its page opened"
}
# the page $2 in Safari on iPhone $1
open_page() {
	xcrun devicectl device process launch --device "$1" --payload-url "$2" "$BUNDLE" 2>&1 | grep -v '^ *$' | tail -1
}
# 5487: minutes since the role's last result on the test server; nothing when
# the server does not answer or does not say
silent_minutes() {
	local last
	last=$(last_at)
	[ -n "$last" ] || return
	echo $((($(date +%s) - last / 1000) / 60))
}
# the role's last result on the test server, in ms
last_at() {
	curl -s -m 15 "$ROLES_URL" 2>/dev/null | /usr/bin/python3 -I -c '
import json, sys
try:
    r = [x for x in json.load(sys.stdin)["roles"] if x["role"] == sys.argv[1]]
    print(int(r[0]["lastAt"]) if r and r[0].get("lastAt") else "")
except Exception:
    print("")' "$ROLE" 2>/dev/null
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
	setup)
		udid=$(idevice_id -l 2>/dev/null | sed -n 1p)
		[ -n "$udid" ] || udid=$(iphone_over_wifi)
		[ -n "$udid" ] || { echo "no iPhone reached"; exit 2; }
		open_page "$udid" "$PAGE&einrichten=$ROLE"
		touch "$STARTED"
		exit 0
		;;
	hold)
		min=$(printf '%s' "${2:-30}" | tr -cd '0-9')
		[ "${min:-0}" -ge 1 ] && [ "$min" -le 180 ] || { echo "iphone-keeper hold [1-180 minutes]"; exit 2; }
		echo $(($(date +%s) + min * 60)) >"$WALK"
		echo "the keeper leaves the iPhone's front alone until $(date -r "$(cat "$WALK")" '+%H:%M:%S')"
		exit 0
		;;
	release)
		rm -f "$WALK"
		echo "the keeper watches again"
		exit 0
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
# 5689: a walk elsewhere on the phone holds the keeper back until its time
walk_until=$(cat "$WALK" 2>/dev/null | tr -cd '0-9')
if [ -n "$walk_until" ] && [ "$(date +%s)" -lt "$walk_until" ]; then
	say "a walk on the phone until $(date -r "$walk_until" '+%H:%M:%S') — nothing started"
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
app=$(printf '%s\n' "$procs" | awk '/\/MobileSafari\.app\/MobileSafari *$/ { print $1; exit }')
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
# 5487: a living Safari whose page sends nothing (a dark page) — started anew
if [ -n "$app" ] && older "$STARTED" $((SILENT_MIN * 60)) && older "$NET_RENEW" 3600; then
	silent=$(silent_minutes)
	if [ -n "$silent" ] && [ "$silent" -ge "$SILENT_MIN" ]; then
		net_renew "$udid" "${net:-none}" "$ROLE sent no result for $silent min"
		exit 0
	fi
fi
before=$(cat "$STATE" 2>/dev/null)
[ "$springboard" = "$before" ] && [ -n "$app" ] && exit 0
why="SpringBoard ${before:-unknown} → $springboard, Safari ${app:-not running}"
if out=$(xcrun devicectl device process launch --device "$udid" "$BUNDLE" 2>&1); then
	echo "$springboard" >"$STATE"
	say "brought Safari to the front ($why)"
else
	# kept as it was, so the next round tries again
	case "$out" in
		*Locked* | *unlocked*) say "start refused: the iPhone is locked with its code ($why)" ;;
		*) say "start failed ($why): $(printf '%s' "$out" | grep -v '^ *$' | tail -1)" ;;
	esac
fi
exit 0
