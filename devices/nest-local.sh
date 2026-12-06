#!/bin/bash
# A test Nest on the Mac itself (cover sheet 4238h) — for walking the folder
# sync (card 10 P61) and every Nest point on the Mac. No root: the daemon runs
# as the Mac's user, a launchd agent in the GUI session (like the hands,
# devices/hand.sh), on the Mac's loopback only (127.0.0.1:8765).
#
# WHICH APP (measured 03.11.2026): the REAL Mac app reaches a plain-http Nest —
# its page is the embedded bundle (aregoland://app.localhost, shell CSP
# connect-src *); a no-cors call from it reached this Nest on 127.0.0.1 and
# Aras' LAN Nest alike (mac-build run 20261103-010521-69648). The Mac TEST app
# does not: its page comes from https://dev.aregoland.eu, whose CSP allows no
# http: in connect-src, and WebKit blocks http from an https page as mixed
# content even for 127.0.0.1 („[blocked] … requested insecure content", Safari
# on dev and on example.com). So the walk runs in the real app's Debug build
# (`nest-local app`), on live: the Nest pairs through app.aregoland.eu.
# (The Nest-Test VM sits on the laptop's Hyper-V network, out of the Mac's reach.)
#
#   kz-device mac start <folder> nest-local install [live|dev]
#       lays ~/kz/nest-local (daemon/ of the sent folder on Homebrew's node@22,
#       npm install, an env file for the world — live = app.aregoland.eu, the
#       default; dev = dev.aregoland.eu —, data ~/kz/nest-local/data-<world>,
#       byte port 8765 on 127.0.0.1 only) and the agent de.aregoland.nest-local
#       (always on). One world at a time; again = the newer daemon replaces the
#       old one, each world's data and pairing stay in its folder.
#   kz-device mac start <folder> nest-local app
#       starts the real app's newest Debug build (the one mac-build made,
#       ~/kz/derived/mac/…/Aregoland.app) — the app P61 is walked in.
#   kz-device mac start <folder> nest-local code
#       the Nest's pairing code S (12 characters, card 10 „Mutual terminal
#       pairing") — fresh: one older than 4 minutes is replaced first. Enter it
#       in the app: Wolke → Menü → „Nest hinzufügen" → „Code eingeben"; then „Annehmen".
#   kz-device mac start <folder> nest-local code-a <code A>
#       the code the app shows after „Annehmen" — the pairing ends with it.
#   kz-device mac start <folder> nest-local status
#       the Nest's log, agent, paired or not, /nest/health, its connections.
#   kz-device mac start <folder> nest-local stop | start
#       the Nest away / back (the agent leaves launchd and comes back; data and
#       pairing stay) — to see what the app does while its Nest does not answer.
#   kz-device mac start <folder> nest-local heal-node
#       the Mac's default node starts again after a brew step broke it.
#   kz-device mac start <folder> nest-local remove
#       the agent and ~/kz/nest-local go (in the app the Nest is then removed by hand).
#
# The app's address of this Nest: http://127.0.0.1:8765 (on the „Nest
# hinzufügen" page, card „Adresse des Nests"). A test tool, never shipped (3273c).
# Bash 3.2 (macOS).
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
NEST=$HOME/kz/nest-local
LABEL=de.aregoland.nest-local
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
uid=$(id -u)
LOG=$NEST/nest.log
CODE_A=$NEST/code-a
PORT=8765
APP=$HOME/kz/derived/mac/Build/Products/Debug/Aregoland.app

health() { curl -s -m 5 "http://127.0.0.1:$PORT/nest/health" 2>/dev/null || echo "(port $PORT answers nothing)"; }
state() { launchctl print "gui/$uid/$LABEL" 2>/dev/null | awk '/^\tstate =/ {print $3; exit}'; }
# the line number of the newest start of the run script (KZNEST start …), 1 without one
last_start_line() { local n; n=$(grep -n "^KZNEST start" "$LOG" 2>/dev/null | tail -1 | cut -d: -f1); echo "${n:-1}"; }
# what the newest start wrote
since_start() { sed -n "$(last_start_line),\$p" "$LOG" 2>/dev/null; }
# paired: the newest start found the pairing, or made it and runs the Nest now
paired() { grep -qE "Gekoppelt als|Schon gekoppelt" <<<"$(since_start)"; }

# Installing node@22 can upgrade a library the Mac's default node links
# (03.11.2026: simdjson → node 26 died at start with „Library not loaded:
# libsimdjson.34.dylib", and with it every job that builds the web bundle).
# The default node must start after every brew step here; if not, brew
# upgrades it onto the new library.
heal_default_node() {
	if /opt/homebrew/bin/node -v >/dev/null 2>&1; then return 0; fi
	echo "the Mac's default node does not start — brew upgrade node"
	brew upgrade node 2>&1 | tail -3 || true
	/opt/homebrew/bin/node -v >/dev/null 2>&1 || brew reinstall node 2>&1 | tail -3
	/opt/homebrew/bin/node -v || { echo "error: the default node still does not start"; return 1; }
}

case "${1:-}" in
heal-node)
	heal_default_node && echo "default node: $(/opt/homebrew/bin/node -v)"
	;;
install)
	# The Nest's own node: 22, as the installer's minimum and the Nests in use.
	# The Mac's default node (26 on 03.11.) has no better-sqlite3 11 build — its
	# V8 lost GetPrototype/This — so the test Nest takes Homebrew's keg-only
	# node@22 (its own folder; the Mac's default node stays as it is).
	brew list node@22 >/dev/null 2>&1 || brew install node@22 2>&1 | tail -3
	heal_default_node
	NODE_BIN=$(brew --prefix node@22)/bin
	[ -x "$NODE_BIN/node" ] || { echo "error: no node@22 from Homebrew"; exit 2; }
	export PATH=$NODE_BIN:$PATH
	world=${2:-live}
	case "$world" in
		live) SERVER=https://app.aregoland.eu ;;
		dev) SERVER=https://dev.aregoland.eu ;;
		*) echo "nest-local install [live|dev]"; exit 2 ;;
	esac
	# before the worlds (first lay of 03.11.): the one data folder was dev's
	[ -d "$NEST/data" ] && [ ! -e "$NEST/data-dev" ] && mv "$NEST/data" "$NEST/data-dev"
	mkdir -p "$NEST/data-$world" "$NEST/app"
	# the daemon of the sent folder; node_modules is built here, not copied
	rsync -a --delete --exclude node_modules "$KZ_SRC/daemon/" "$NEST/app/"
	echo "node $(node -v), npm $(npm -v)"
	rm -rf "$NEST/app/node_modules" # built for this node, every time
	(cd "$NEST/app" && npm install --omit=dev --no-audit --no-fund >"$NEST/npm.log" 2>&1) || {
		echo "error: npm install failed — the gyp part of its log:"
		grep -E "gyp (info|ERR!)|error:|prebuild|No prebuilt|ERR! (stack|find)" "$NEST/npm.log" | grep -v "gyp info spawn args" | tail -40
		exit 3
	}
	cat >"$NEST/env" <<EOF
AREGOLAND_SERVER_URL=$SERVER
AREGOLAND_WS_URL=${SERVER/https:/wss:}/ws-signal
NEST_DATA_DIR=$NEST/data-$world
NEST_APP_DIR=$NEST/app
NEST_BYTE_HOST=127.0.0.1
NEST_BYTE_PORT=$PORT
NEST_DEVICE_NAME="Nest (Mac-Test)"
EOF
	# run.sh: unpaired → the pairing (Code S into the log, Code A from the file;
	# it ends, launchd starts it again with a fresh code); paired → the Nest.
	cat >"$NEST/run.sh" <<EOF
#!/bin/bash
export PATH=$PATH
set -a; . "$NEST/env"; set +a
cd "$NEST/app"
echo "KZNEST start \$(date +%s) \$(date '+%Y-%m-%d %H:%M:%S')"
NEST_PAIR_INTERACTIVE=1 NEST_PAIR_CODE_A_FILE="$CODE_A" node nest/index.js </dev/null || exit 1
exec node nest/index.js
EOF
	chmod 755 "$NEST/run.sh"
	mkdir -p "$(dirname "$PLIST")"
	cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$LABEL</string>
	<key>ProgramArguments</key>
	<array><string>/bin/bash</string><string>$NEST/run.sh</string></array>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>
	<key>ThrottleInterval</key><integer>20</integer>
	<key>StandardOutPath</key><string>$LOG</string>
	<key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
	launchctl bootout "gui/$uid/$LABEL" 2>/dev/null || true
	# bootout returns before launchd let go: a bootstrap at once fails (5: I/O error)
	for _ in $(seq 1 20); do launchctl print "gui/$uid/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
	launchctl bootstrap "gui/$uid" "$PLIST"
	echo "nest-local ($world, $SERVER): node $(node -v), daemon $(node -p "require('$NEST/app/nest/version.json').version" 2>/dev/null || echo ?), agent $LABEL laid"
	sleep 8
	echo "— state: $(state)"; echo "— health: $(health)"; echo "— log:"; tail -25 "$LOG"
	;;
app)
	[ -d "$APP" ] || { echo "error: no Debug build of the real app — kz-device mac start <folder> mac-build first"; exit 2; }
	open -n "$APP"
	sleep 5
	echo "started: $APP ($(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null), built $(stat -f '%Sm' "$APP/Contents/MacOS/Aregoland"))"
	pgrep -fl "$APP/Contents/MacOS" | sed -n 1,2p
	;;
code)
	[ -f "$PLIST" ] || { echo "error: no test Nest — nest-local install first"; exit 2; }
	if paired; then echo "the test Nest is paired already — health: $(health)"; exit 0; fi
	start=$(grep "^KZNEST start" "$LOG" 2>/dev/null | tail -1 | awk '{print $3}')
	now=$(date +%s)
	# Code S lives 5 minutes: one older than 4 is replaced by a fresh start
	if [ -z "$start" ] || [ $((now - start)) -gt 240 ] || ! grep -q "Code S hinterlegt" <<<"$(since_start)"; then
		echo "fresh code (the last one is older than 4 minutes or missing)"
		launchctl kickstart -k "gui/$uid/$LABEL"
		for _ in $(seq 1 30); do
			sleep 2
			grep -q "Code S hinterlegt" <<<"$(since_start)" && break
		done
	fi
	block=$(since_start)
	# the code line: „a b c d e f – g h i j k l" (2949al: the one-time half, the key half)
	code=$(echo "$block" | grep -A2 "Code S:" | tail -1 | tr -d ' ')
	[ -n "$code" ] || { echo "error: no Code S in the log:"; echo "$block" | tail -20; exit 3; }
	at=$(grep "^KZNEST start" "$LOG" | tail -1 | cut -d' ' -f4-)
	echo "CODE S: $code   (made $at, valid 5 minutes)"
	echo "Mac test app: Wolke → „+\" → „Nest hinzufügen\" → this code → „Annehmen\";"
	echo "then: kz-device mac start <folder> nest-local code-a <the code the app shows>"
	;;
code-a)
	a=${2:-}
	[ -n "$a" ] || { echo "nest-local code-a <code A>"; exit 2; }
	echo "$a" >"$CODE_A"
	for _ in $(seq 1 45); do
		sleep 2
		paired && break
	done
	if paired; then echo "paired — health: $(health)"; else echo "not paired yet — log:"; tail -20 "$LOG"; exit 3; fi
	echo "app address of this Nest: http://127.0.0.1:$PORT"
	;;
stop)
	launchctl bootout "gui/$uid/$LABEL" 2>/dev/null || true
	for _ in $(seq 1 20); do launchctl print "gui/$uid/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
	echo "stopped — health: $(health)"
	;;
start)
	[ -f "$PLIST" ] || { echo "error: no test Nest — nest-local install first"; exit 2; }
	launchctl print "gui/$uid/$LABEL" >/dev/null 2>&1 || launchctl bootstrap "gui/$uid" "$PLIST"
	for _ in $(seq 1 30); do sleep 1; curl -s -m 2 "http://127.0.0.1:$PORT/nest/health" >/dev/null 2>&1 && break; done
	echo "started — health: $(health)"
	;;
status)
	# the log first: a job's state shows only its last 40 lines
	echo "— log:"; tail -20 "$LOG" 2>/dev/null || echo "no log"
	echo "— agent: $(state || true)"
	echo "— paired: $(paired && echo yes || echo no)"
	echo "— health: $(health)"
	# whether the app's calls reach the Nest at all (the Nest logs only refusals):
	# its connections, also those closed in the last ~30 s (TIME_WAIT); the
	# listener and the health probe just above count too
	echo "— connections on $PORT:"
	netstat -an -p tcp 2>/dev/null | grep "127.0.0.1.$PORT " | sed -n 1,12p
	# who refused the page's call, if one did: WebKit (mixed content) or the
	# app's App Transport Security — both say so in the system log
	echo "— refusals of the last 10 minutes (system log):"
	log show --last 10m --style compact --predicate 'eventMessage CONTAINS "127.0.0.1:'"$PORT"'" OR eventMessage CONTAINS[c] "App Transport Security" OR eventMessage CONTAINS[c] "insecure content" OR eventMessage CONTAINS[c] "mixed content"' 2>/dev/null | grep -v "^Timestamp" | cut -c1-400 | tail -12
	;;
remove)
	launchctl bootout "gui/$uid/$LABEL" 2>/dev/null || true
	rm -f "$PLIST"
	rm -rf "$NEST"
	echo "nest-local: agent and $NEST removed"
	;;
*) sed -n '2,33p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
