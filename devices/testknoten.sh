#!/bin/bash
# The test devices' node (cover sheet 5793, card 6.73 „The test devices' node").
#
# RETIRED 22.12.2026 (6598v): the Testhaus runs on the NestHaus node
# (`nesthaus-knoten testknoten`, CC deploy/hosts/nesthaus/nesthaus-testknoten);
# this one is revoked and stopped, and testknoten.aregoland.de is gone.
#
# One Aregoland house node for the test devices only, on the Nest-Test VM on
# the laptop at Aras' home (the VM with sudo and systemd services; the Linux
# test-app VM stays a desktop). It talks to DEV, never live, and runs the
# daemon of the commit dev runs (dev's /version) — the same program the
# Prüf node on KZ runs (`devknoten-neu` in CC's cc-knopf), laid the same way:
# the commit's archive from Forgejo, fetched by the VM itself (nothing goes
# through the tunnel), its own scripts/lay-node-program.sh, `npm ci --omit=dev`.
#
#   kz-device nest start <folder> testknoten update
#       lay dev's commit (first time: user, data dir, env file, unit, started
#       with the VM) and restart; healthy = the node answers the server
#       (unpaired: it shows Code S; paired: node_auth_ok and, with a house line,
#       GET /house-line answers). Unhealthy = the program before comes back.
#       Nothing to do when it already runs dev's commit.
#   kz-device nest start <folder> testknoten status
#       the health read: unit, commit vs dev's, paired or not, the house line's
#       own answer ({service:'aregoland-house-line', space_id, node_id}) and the
#       node's counts (diag.json: line, house_lines, members, …).
#   kz-device nest start <folder> testknoten line <wss://name[:port]> [cert.pem key.pem]
#       the house line's address members use (HOUSE_LINE_URL) and, when the
#       node speaks TLS itself, its PEM files (read by the node's user); restart.
#       `line off-tls <wss://…>` drops the TLS files (a proxy in front speaks TLS).
#   kz-device nest start <folder> testknoten code         Code S of an unpaired node
#   kz-device nest start <folder> testknoten code-a <A>   Code A from the app (pairing)
#   kz-device nest start <folder> testknoten tunnel key
#       makes the tunnel's own key (once) and prints its public line for the
#       app server's account.
#   kz-device nest start <folder> testknoten tunnel on <known-hosts file>
#       the tunnel unit (starts with the VM, comes back by itself); the file in
#       the sent folder holds the app server's ssh host key line.
#   kz-device nest start <folder> testknoten tunnel status | off
#   kz-device nest start <folder> testknoten page on | off | status
#       the Testhaus' public page (6299, card 6 P67): the node's page door on
#       the VM's 127.0.0.1:8790 with PUBLIC_PAGE_URL=https://testknoten.aregoland.de
#       and a second reverse forward of the tunnel (app server 127.0.0.1:8461),
#       to which the app server's nginx hands every plain request but
#       /house-line. Only the page's data, calendar.ics and reports — no page
#       files are laid, so `/` answers 503 page_files_missing. Reports are only
#       sealed on to the founder, never kept (PUBLIC_PAGE_KEEP_REPORTS=0, Aras
#       question 1736 in 6476). Needs the tunnel
#       key's permitlisten to name 127.0.0.1:8461 too; without it the tunnel
#       cannot start, and `page on` takes the page back off so the house line stays.
#   kz-device nest start <folder> testknoten store on <file> | off | status
#       the house store (6518): the node keeps the house's sealed channel posts
#       only in an S3 bucket (house-store.js); without one it holds none and
#       never answers a member's catch-up digest (scenario house.transport,
#       step node). `on` takes S3_ENDPOINT/_REGION/_BUCKET/_ACCESS_KEY/
#       _SECRET_KEY from <file> in the sent folder — the test S3 of card 10
#       (5178, /srv/cc/pruef-s3.env on KZ) — into the env file (root:node 640,
#       kept on every update), deletes <file> from the run folder at once and
#       restarts; healthy = the node no longer says it has no house store,
#       else the store comes off again so the house line stays.
#   kz-device nest start <folder> testknoten log [n]      the node's last n journal lines
#   kz-device nest start <folder> testknoten stop         node and tunnel off for good (not
#                                                          started with the VM); data stays
#   kz-device nest start <folder> testknoten forget       stop, forget key + house (data
#                                                          wiped), start unpaired again
#
# Runs as the VM's job user `test`, which has sudo (4237o). A test tool, never
# shipped (3273c). Pairing the test house is piece 2 (cover 5794).
set -euo pipefail
S="sudo -n"
UNIT=aregoland-testknoten
USR=aregoland-testknoten
BASE=/opt/aregoland-testknoten
APP=$BASE/app
DATA=/var/lib/aregoland-testknoten
ENVF=/etc/aregoland-testknoten.env
LINE_PORT=8443
DEV=https://dev.aregoland.de
FORGEJO=https://forgejo.aregoland.de
# 5793c (Aras Q1309: „über unseren Server“): the house line is reached as
# wss://testknoten.aregoland.de — the app server's nginx (TLS, its certificate)
# passes it to its loopback 127.0.0.1:8460, the far end of this VM's reverse
# SSH tunnel to the node's plain house line on the VM's own 127.0.0.1:8443. The
# tunnel has its own key and an account on the app server that may only listen
# there (restrict, permitlisten), nothing else.
NAME=testknoten.aregoland.de
TUNNEL_UNIT=aregoland-testknoten-tunnel
TUNNEL_DIR=/etc/aregoland-testknoten
TUNNEL_HOST=46.225.115.51
TUNNEL_USER=knotentunnel
TUNNEL_PORT=8460
# 6299: the page's door on the VM and its far end on the app server. Not 8780:
# that is the Nest's own fallback port on this VM (daemon/nest/nest-home.js) —
# the node died at start on EADDRINUSE (6299d, 16.12).
PAGE_PORT=8790
TUNNEL_PAGE_PORT=8461

journal() { $S journalctl -u "$UNIT" --since "@$1" -o cat --no-pager 2>/dev/null || true; }
dev_commit() {
	curl -fsS -m 20 "$DEV/version" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const c=JSON.parse(s).buildCommit;console.log(/^[0-9a-f]{40}$/.test(c)?c:"")}catch{console.log("")}})'
}
running_commit() { cat "$APP/.commit" 2>/dev/null || true; }
line_answer() {
	local url scheme
	scheme=http; $S grep -q '^HOUSE_LINE_TLS_CERT=' "$ENVF" 2>/dev/null && scheme=https
	url="$scheme://127.0.0.1:$LINE_PORT/house-line"
	curl -sk -m 5 "$url" 2>/dev/null || echo "(no answer at $url)"
}
diag_read() {
	$S cat "$DATA/diag.json" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
		if(!s){console.log("diag: none yet (written every minute once paired)");return}
		try{const d=JSON.parse(s);const st=d.states||{};const t=Date.parse(d.written_at);const age=Number.isFinite(t)?Math.round((Date.now()-t)/1000)+" s ago":"?";
			console.log("diag ("+age+"): "+Object.entries(st).map(([k,v])=>k+"="+v).join(" "));
			const c=d.counters||{};const n=Object.entries(c).filter(([,v])=>v&&v.total).map(([k,v])=>k+"="+v.total);
			if(n.length)console.log("counts: "+n.join(" "))}catch(e){console.log("diag: unreadable ("+e.message+")")}})' || true
}

# The env file: written once, its HOUSE_LINE_URL / _TLS_ lines kept on every update.
write_env() {
	local keep=""
	[ -f "$ENVF" ] && keep=$($S grep -E '^(HOUSE_LINE_(URL|TLS_CERT|TLS_KEY)|PUBLIC_PAGE_(PORT|HOST|URL|KEEP_REPORTS)|S3_(ENDPOINT|REGION|BUCKET|ACCESS_KEY|SECRET_KEY))=' "$ENVF" || true)
	$S tee "$ENVF.neu" >/dev/null <<EOF
# The test devices' node (cover 5793) — talks to dev only, never live.
AREGOLAND_SERVER_URL=$DEV
AREGOLAND_WS_URL=wss://dev.aregoland.de/ws-signal
DAEMON_DATA_DIR=$DATA
DAEMON_LABEL=Testknoten Laptop
NODE_DIAG=1
HOUSE_LINE_PORT=$LINE_PORT
HOUSE_LINE_HOST=127.0.0.1
$keep
EOF
	$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
}

write_unit() {
	$S tee "/etc/systemd/system/$UNIT.service.neu" >/dev/null <<EOF
[Unit]
Description=Aregoland test devices' node on dev (cover 5793)
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
User=$USR
Group=$USR
WorkingDirectory=$APP
EnvironmentFile=$ENVF
ExecStart=/usr/bin/env node index.js
Restart=always
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
EOF
	$S mv -f "/etc/systemd/system/$UNIT.service.neu" "/etc/systemd/system/$UNIT.service"
	$S systemctl daemon-reload
	$S systemctl enable --quiet "$UNIT" 2>/dev/null || true
}

# Healthy after a (re)start at $1: paired → node_auth_ok (+ /house-line when the
# line is open); unpaired → Code S shown. Prints what it saw; exit 1 when not.
wait_healthy() {
	local ab=$1 log
	for _ in $(seq 1 30); do
		sleep 2
		log=$(journal "$ab")
		if grep -qE 'node_auth_error|aus dem Haus entfernt|ERR_MODULE_NOT_FOUND|EADDRINUSE|Pflicht|gehören zusammen|muss eine' <<<"$log"; then
			grep -m3 -E 'node_auth_error|aus dem Haus entfernt|ERR_MODULE_NOT_FOUND|EADDRINUSE|Pflicht|gehören zusammen|muss eine' <<<"$log"; return 1
		fi
		if grep -qE '^ +[A-Z2-9]( [A-Z2-9])+ – [A-Z2-9]( [A-Z2-9])+ *$' <<<"$log"; then
			echo "healthy: unpaired, Code S shown (testknoten code)"; return 0
		fi
		if grep -q 'node_auth_ok' <<<"$log"; then
			sleep 3
			if grep -q 'Haus-Leitung offen' <<<"$(journal "$ab")"; then
				echo "healthy: paired, at the server, house line: $(line_answer)"
			else
				echo "healthy: paired, at the server (house line not open yet: it opens with the house state)"
			fi
			return 0
		fi
	done
	echo "not healthy after 60 s:"; printf '%s\n' "$log" | tail -n 5; return 1
}

# The tunnel unit: the house line's forward, and the page's when the env file
# names a page port (6299, `page on`).
write_tunnel_unit() {
	local page_fwd=""
	$S grep -q '^PUBLIC_PAGE_PORT=' "$ENVF" 2>/dev/null && page_fwd=" -R 127.0.0.1:$TUNNEL_PAGE_PORT:127.0.0.1:$PAGE_PORT"
	$S tee "/etc/systemd/system/$TUNNEL_UNIT.service" >/dev/null <<EOF
[Unit]
Description=Test node's house line to the app server (cover 5793)
Wants=network-online.target
After=network-online.target
[Service]
User=$USR
ExecStart=/usr/bin/ssh -N -i $TUNNEL_DIR/tunnel_ed25519 -p 1612 -o IdentitiesOnly=yes -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$TUNNEL_DIR/known_hosts -R 127.0.0.1:$TUNNEL_PORT:127.0.0.1:$LINE_PORT$page_fwd $TUNNEL_USER@$TUNNEL_HOST
Restart=always
RestartSec=30
[Install]
WantedBy=multi-user.target
EOF
	$S systemctl daemon-reload
}
page_answer() { curl -s -m 5 "http://127.0.0.1:$PAGE_PORT/public-root" 2>/dev/null || echo "(no answer at 127.0.0.1:$PAGE_PORT)"; }
# The env file without the page's lines, plus $1 (more lines, or nothing).
env_page() {
	local lines
	lines=$($S grep -vE '^PUBLIC_PAGE_(PORT|HOST|URL|KEEP_REPORTS)=' "$ENVF")
	[ -n "$1" ] && lines="$lines
$1"
	printf '%s\n' "$lines" | $S tee "$ENVF.neu" >/dev/null
	$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
}

case "${1:-status}" in
update)
	command -v node >/dev/null || { echo "testknoten: node is not installed on this VM"; exit 1; }
	stand=$(dev_commit)
	[ -n "$stand" ] || { echo "testknoten: dev names no commit ($DEV/version) — nothing done"; exit 1; }
	jetzt=$(running_commit)
	id "$USR" >/dev/null 2>&1 || $S useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$USR"
	$S install -d -o "$USR" -g "$USR" -m 700 "$DATA"
	$S install -d -m 755 "$BASE"
	write_env
	unit_before=$($S cat "/etc/systemd/system/$UNIT.service" 2>/dev/null || true)
	write_unit
	unit_now=$($S cat "/etc/systemd/system/$UNIT.service")
	if [ "$jetzt" = "$stand" ] && [ "$unit_before" = "$unit_now" ] && $S systemctl is-active --quiet "$UNIT"; then
		echo "nothing to do: runs dev's ${stand:0:9}"; exit 0
	fi
	if [ "$jetzt" != "$stand" ]; then
		tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
		curl -fsS -m 300 "$FORGEJO/aregoland/aregoland/archive/$stand.tar.gz" -o "$tmp/a.tgz" \
			|| { echo "testknoten: the archive of ${stand:0:9} is not loadable from Forgejo — nothing laid"; exit 1; }
		mkdir -p "$tmp/q"
		tar -xzf "$tmp/a.tgz" -C "$tmp/q" --no-same-owner --wildcards '*/daemon/*' '*/src/app/lib/core/wasm/*' '*/scripts/lay-node-program.sh'
		q=$(find "$tmp/q" -mindepth 1 -maxdepth 1 -type d | sed -n 1p)
		bash "$q/scripts/lay-node-program.sh" "$q" "$tmp/neu"
		( cd "$tmp/neu" && npm ci --omit=dev --no-audit --no-fund --loglevel=error >"$tmp/npm.log" 2>&1 ) \
			|| { echo "testknoten: npm ci failed:"; tail -n 5 "$tmp/npm.log"; exit 1; }
		printf '%s\n' "$stand" >"$tmp/neu/.commit"
		$S rm -rf "$APP.alt"; [ -d "$APP" ] && $S mv "$APP" "$APP.alt"
		$S cp -a "$tmp/neu" "$APP"; $S chown -R root:root "$APP"; $S chmod -R a+rX "$APP"
	fi
	ab=$(date +%s)
	$S systemctl restart "$UNIT"
	if wait_healthy "$ab"; then
		$S rm -rf "$APP.alt"
		before=${jetzt:-nothing}; echo "runs dev's ${stand:0:9} (before: ${before:0:9})"
	else
		if [ -d "$APP.alt" ]; then
			$S rm -rf "$APP.fehl"; $S mv "$APP" "$APP.fehl"; $S mv "$APP.alt" "$APP"
			$S systemctl restart "$UNIT"
			echo "testknoten: ${stand:0:9} not healthy — ${jetzt:0:9} back, the new one lies in $APP.fehl"
		fi
		exit 1
	fi
	;;
status)
	stand=$(dev_commit || true); jetzt=$(running_commit)
	echo "unit: $($S systemctl is-active "$UNIT" 2>/dev/null || true) (enabled: $($S systemctl is-enabled "$UNIT" 2>/dev/null || true))"
	echo "program: ${jetzt:0:9} — dev runs ${stand:0:9}$([ -n "$jetzt" ] && [ "$jetzt" = "$stand" ] && echo ' (same)' || echo ' (update due)')"
	paired=$($S journalctl -u "$UNIT" -o cat --no-pager -n 400 2>/dev/null | grep -E 'Gepairt als|Knoten verbunden:|Noch nicht gepairt' | tail -n 1 || true)
	echo "pairing: ${paired:-(nothing said yet)}"
	echo "house line url: $($S sed -n 's/^HOUSE_LINE_URL=//p' "$ENVF" 2>/dev/null || true) tls: $($S grep -q '^HOUSE_LINE_TLS_CERT=' "$ENVF" 2>/dev/null && echo own || echo none)"
	echo "house line answer: $(line_answer)"
	echo "tunnel: $($S systemctl is-active "$TUNNEL_UNIT" 2>/dev/null || true)"
	if $S grep -q '^PUBLIC_PAGE_PORT=' "$ENVF" 2>/dev/null; then
		echo "page: on, $(page_answer); from outside (https://$NAME/public-root): $(curl -s -m 8 "https://$NAME/public-root" 2>/dev/null || echo '(no answer)')"
	else
		echo "page: off (testknoten page on)"
	fi
	if $S grep -q '^S3_BUCKET=' "$ENVF" 2>/dev/null; then echo "store: on, bucket $($S sed -n 's/^S3_BUCKET=//p' "$ENVF")"; else echo "store: off — the node keeps no posts and answers no catch-up digest (testknoten store on <file>)"; fi
	echo "from outside (https://$NAME/house-line): $(curl -s -m 8 "https://$NAME/house-line" 2>/dev/null || echo '(no answer)')"
	diag_read
	;;
line)
	mode=${2:-}; tls=keep
	[ "$mode" = off-tls ] && { tls=off; shift; }
	url=${2:-}
	[[ "$url" =~ ^wss://[^/[:space:]?#]+$ ]] || { echo "testknoten: line <wss://name[:port]> [cert key] | line off-tls <wss://…>"; exit 2; }
	[ -f "$ENVF" ] || { echo "testknoten: update first"; exit 2; }
	cert=${3:-}; key=${4:-}
	if [ -n "$cert$key" ]; then
		$S test -r "$cert" && $S test -r "$key" || { echo "testknoten: $cert / $key not readable"; exit 2; }
		$S -u "$USR" test -r "$cert" && $S -u "$USR" test -r "$key" || { echo "testknoten: $USR cannot read $cert / $key"; exit 2; }
		tls=set
	fi
	lines=$($S grep -vE '^HOUSE_LINE_URL=' "$ENVF")
	[ "$tls" = keep ] || lines=$(printf '%s\n' "$lines" | grep -vE '^HOUSE_LINE_TLS_(CERT|KEY)=')
	lines="$lines
HOUSE_LINE_URL=$url"
	[ "$tls" = set ] && lines="$lines
HOUSE_LINE_TLS_CERT=$cert
HOUSE_LINE_TLS_KEY=$key"
	printf '%s\n' "$lines" | $S tee "$ENVF.neu" >/dev/null
	$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
	ab=$(date +%s); $S systemctl restart "$UNIT"
	wait_healthy "$ab" || exit 1
	echo "house line: $url (tls: $tls)"
	;;
code)
	$S systemctl is-active --quiet "$UNIT" || { echo "testknoten: not running — update first"; exit 2; }
	z=$($S journalctl -u "$UNIT" -o cat --no-pager -n 300 | grep -E '^ +[A-Z2-9]( [A-Z2-9])+ – [A-Z2-9]( [A-Z2-9])+ *$' | tail -n 1 || true)
	[ -n "$z" ] || { echo "testknoten: no Code S in the journal (paired already? see status)"; exit 1; }
	echo "Code S: $(printf '%s' "$z" | tr -d ' –')"
	;;
code-a)
	[[ "${2:-}" =~ ^[A-Za-z2-9][A-Za-z2-9\ -]{2,38}[A-Za-z2-9]$ ]] || { echo "testknoten: code-a <Code A from the app>"; exit 2; }
	ab=$(date +%s)
	printf '%s\n' "$2" | $S tee "$DATA/pair-code-a" >/dev/null; $S chown "$USR:$USR" "$DATA/pair-code-a"
	for _ in $(seq 1 30); do
		sleep 2
		z=$(grep -m1 -E 'Knoten verbunden: |Gepairt als|Code stimmt nicht|Kein gültiger Code A|Bestätigen fehlgeschlagen' <<<"$(journal "$ab")" || true)
		[ -n "$z" ] && { echo "$z"; exit 0; }
	done
	echo "no answer after 60 s:"; journal "$ab" | tail -n 5
	exit 1
	;;
tunnel)
	case "${2:-status}" in
	key)
		$S install -d -m 755 "$TUNNEL_DIR"
		if ! $S test -f "$TUNNEL_DIR/tunnel_ed25519"; then
			$S ssh-keygen -q -t ed25519 -N '' -C testknoten-tunnel -f "$TUNNEL_DIR/tunnel_ed25519"
		fi
		$S chown "$USR:$USR" "$TUNNEL_DIR/tunnel_ed25519"; $S chmod 600 "$TUNNEL_DIR/tunnel_ed25519"
		echo "public key: $($S cat "$TUNNEL_DIR/tunnel_ed25519.pub")"
		;;
	on)
		kh=${3:-}
		[ -f "$kh" ] && grep -q "^\[$TUNNEL_HOST\]:1612 ssh-ed25519 " "$kh" || { echo "testknoten: tunnel on <file with the line [$TUNNEL_HOST]:1612 ssh-ed25519 …>"; exit 2; }
		$S test -f "$TUNNEL_DIR/tunnel_ed25519" || { echo "testknoten: tunnel key first"; exit 2; }
		grep "^\[$TUNNEL_HOST\]:1612 ssh-ed25519 " "$kh" | sed -n 1p | $S tee "$TUNNEL_DIR/known_hosts" >/dev/null
		$S chmod 644 "$TUNNEL_DIR/known_hosts"
		write_tunnel_unit
		$S systemctl enable --quiet "$TUNNEL_UNIT"
		$S systemctl restart "$TUNNEL_UNIT"
		sleep 6
		echo "tunnel: $($S systemctl is-active "$TUNNEL_UNIT" || true)"
		$S journalctl -u "$TUNNEL_UNIT" -n 5 -o cat --no-pager || true
		;;
	off)
		$S systemctl disable --now "$TUNNEL_UNIT" 2>/dev/null || true
		echo "tunnel: off"
		;;
	status)
		echo "tunnel: $($S systemctl is-active "$TUNNEL_UNIT" 2>/dev/null || true)"
		$S journalctl -u "$TUNNEL_UNIT" -n 8 -o short-iso --no-pager 2>/dev/null || true
		;;
	*) echo "testknoten: tunnel key | on <known-hosts file> | off | status"; exit 2 ;;
	esac
	;;
page)
	[ -f "$ENVF" ] || { echo "testknoten: update first"; exit 2; }
	case "${2:-status}" in
	on|off)
		if [ "$2" = on ] && ! $S grep -q '^PUBLIC_PAGE_PORT=' "$ENVF" && ss -ltnH "( sport = :$PAGE_PORT )" 2>/dev/null | grep -q .; then
			echo "testknoten: 127.0.0.1:$PAGE_PORT is taken on this VM — nothing changed:"; $S ss -ltnpH "( sport = :$PAGE_PORT )" 2>/dev/null || true
			exit 1
		fi
		if [ "$2" = on ]; then
			env_page "PUBLIC_PAGE_PORT=$PAGE_PORT
PUBLIC_PAGE_HOST=127.0.0.1
PUBLIC_PAGE_URL=https://$NAME
PUBLIC_PAGE_KEEP_REPORTS=0"
		else
			env_page ""
		fi
		ab=$(date +%s); $S systemctl restart "$UNIT"
		if ! wait_healthy "$ab"; then
			# 6299d: never leave the node down for the page — the house line comes first
			if [ "$2" = on ]; then
				echo "testknoten: the node does not start with the page — page off again"
				env_page ""; ab=$(date +%s); $S systemctl restart "$UNIT"; wait_healthy "$ab" || true
			fi
			exit 1
		fi
		if $S test -f "/etc/systemd/system/$TUNNEL_UNIT.service"; then
			write_tunnel_unit
			$S systemctl restart "$TUNNEL_UNIT"
			sleep 8
			if [ "$2" = on ] && ! $S systemctl is-active --quiet "$TUNNEL_UNIT"; then
				$S journalctl -u "$TUNNEL_UNIT" -n 4 -o cat --no-pager || true
				echo "testknoten: the tunnel does not start with the page's forward (permitlisten 127.0.0.1:$TUNNEL_PAGE_PORT missing on the app server?) — page off again, house line kept"
				env_page ""; write_tunnel_unit
				ab=$(date +%s); $S systemctl restart "$UNIT" "$TUNNEL_UNIT"
				wait_healthy "$ab" || true
				exit 1
			fi
			echo "tunnel: $($S systemctl is-active "$TUNNEL_UNIT" || true)"
		else
			echo "tunnel: none laid (testknoten tunnel on first) — the page answers on the VM only"
		fi
		if [ "$2" = on ]; then
			sleep 2; echo "page: $(page_answer); from outside: $(curl -s -m 8 "https://$NAME/public-root" 2>/dev/null || echo '(no answer)')"
		else
			echo "page: off"
		fi
		;;
	status)
		if $S grep -q '^PUBLIC_PAGE_PORT=' "$ENVF"; then echo "page: on, $(page_answer)"; else echo "page: off"; fi
		echo "from outside (https://$NAME/public-root): $(curl -s -m 8 "https://$NAME/public-root" 2>/dev/null || echo '(no answer)')"
		echo "calendar (https://$NAME/calendar.ics): HTTP $(curl -s -o /dev/null -w '%{http_code}' -m 8 "https://$NAME/calendar.ics" 2>/dev/null || true)"
		;;
	*) echo "testknoten: page on | off | status"; exit 2 ;;
	esac
	;;
store)
	[ -f "$ENVF" ] || { echo "testknoten: update first"; exit 2; }
	S3_KEYS='^S3_(ENDPOINT|REGION|BUCKET|ACCESS_KEY|SECRET_KEY)='
	store_said() { journal "$1" | grep -E '\[store\]|\[storage\]' | tail -n 3 || true; }
	case "${2:-status}" in
	on)
		f=${3:-}
		[ -n "$f" ] && [ -f "$f" ] || { echo "testknoten: store on <file in the sent folder>"; exit 2; }
		new=$(grep -E "$S3_KEYS" "$f" || true); rm -f "$f"
		for n in ENDPOINT REGION BUCKET ACCESS_KEY SECRET_KEY; do
			printf '%s\n' "$new" | grep -q "^S3_$n=." || { echo "testknoten: S3_$n missing in the file — nothing changed"; exit 2; }
		done
		lines=$($S grep -vE "$S3_KEYS" "$ENVF")
		printf '%s\n%s\n' "$lines" "$new" | $S tee "$ENVF.neu" >/dev/null
		$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
		ab=$(date +%s); $S systemctl restart "$UNIT"
		if ! wait_healthy "$ab" || journal "$ab" | grep -q 'kein Haus-Speicher'; then
			store_said "$ab"
			echo "testknoten: the node does not take the store — store off again"
			lines=$($S grep -vE "$S3_KEYS" "$ENVF"); printf '%s\n' "$lines" | $S tee "$ENVF.neu" >/dev/null
			$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
			ab=$(date +%s); $S systemctl restart "$UNIT"; wait_healthy "$ab" || true
			exit 1
		fi
		store_said "$ab"
		echo "store: on, bucket $($S sed -n 's/^S3_BUCKET=//p' "$ENVF") at $($S sed -n 's/^S3_ENDPOINT=//p' "$ENVF")"
		;;
	off)
		lines=$($S grep -vE "$S3_KEYS" "$ENVF"); printf '%s\n' "$lines" | $S tee "$ENVF.neu" >/dev/null
		$S chown root:"$USR" "$ENVF.neu"; $S chmod 640 "$ENVF.neu"; $S mv -f "$ENVF.neu" "$ENVF"
		ab=$(date +%s); $S systemctl restart "$UNIT"; wait_healthy "$ab" || exit 1
		echo "store: off"
		;;
	status)
		if $S grep -q '^S3_BUCKET=' "$ENVF"; then echo "store: on, bucket $($S sed -n 's/^S3_BUCKET=//p' "$ENVF") at $($S sed -n 's/^S3_ENDPOINT=//p' "$ENVF")"; else echo "store: off"; fi
		$S journalctl -u "$UNIT" -o cat --no-pager -n 400 2>/dev/null | grep -E '\[store\]|\[storage\]' | tail -n 3 || true
		;;
	*) echo "testknoten: store on <file> | off | status"; exit 2 ;;
	esac
	;;
log)
	$S journalctl -u "$UNIT" -o short-iso --no-pager -n "${2:-60}"
	;;
stop)
	for u in "$TUNNEL_UNIT" "$UNIT"; do
		$S systemctl disable --now "$u" 2>/dev/null || true
		echo "$u: $($S systemctl is-active "$u" 2>/dev/null || true) ($($S systemctl is-enabled "$u" 2>/dev/null || true))"
	done
	;;
forget)
	$S systemctl stop "$UNIT" || true
	$S rm -rf "$DATA"; $S install -d -o "$USR" -g "$USR" -m 700 "$DATA"
	ab=$(date +%s); $S systemctl start "$UNIT"
	wait_healthy "$ab" || exit 1
	;;
*)
	echo "testknoten: update | status | line … | tunnel … | page on|off|status | store on <file>|off|status | code | code-a <A> | log [n] | stop | forget"; exit 2
	;;
esac
