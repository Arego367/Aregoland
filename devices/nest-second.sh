#!/bin/bash
# A SECOND test Nest on the Nest-Test VM (cover sheet 4239ad) — for the Galaxy's
# own account (card 10 P62), beside the first Nest, which stays paired to the
# Linux VM's live account (4237). Same installed daemon (/opt/aregoland-nest,
# laid by the live installer in 4237o), its own data, env file, unit and port:
#
#   /var/lib/aregoland-nest2   data (identity, pairing, bytes)
#   /etc/aregoland-nest2.env   the first Nest's env with data dir, port 8766 and name changed
#   aregoland-nest2.service    the first Nest's unit with those paths
#   port 8766                  (the first Nest keeps 8765)
#
#   kz-device nest start <folder> nest-second install     lays and starts it, unpaired
#   kz-device nest start <folder> nest-second code        a fresh Code S (the pairing then waits up to 15 min for Code A)
#   kz-device nest start <folder> nest-second wait        since Nest 1.65 one code: waits for „Verbunden mit …“
#   kz-device nest start <folder> nest-second code-a <A>  (before 1.65) the 6 characters the app showed after „Annehmen“
#   kz-device nest start <folder> nest-second status      unit, paired or not, pairing log, /nest/health
#   kz-device nest start <folder> nest-second remove      unit, env and data away
#
# In the app: Wolke → Hinzufügen → „Nest hinzufügen“ → „Code eingeben“ → the
# 12 characters → „Verbinden“ (one code since Nest 1.65), then `wait`.
# Since 5665 the Galaxy's app is a device of the FIRST Nest's account
# (devices/README.md „The Galaxy on the first Nest“). Since 6302 (12.12.2026)
# this Nest belongs to the live account of the REAL app on emulator-5554
# (AL-100DX, „B with own Nest" of card 4 P314), paired by
# devices/steps/nest-pair-app.txt - through the server's signaling, no
# address or relay (the emulator does not resolve nest-test.mshome.net). After
# that app was wiped or replace-installed: `remove`, `install`, `code`, the
# step file, `wait`.
# Runs as the VM's job user `test`, which has sudo (4237o). A test tool, never shipped (3273c).
set -euo pipefail
APPDIR=/opt/aregoland-nest
DATA=/var/lib/aregoland-nest2
ENVF=/etc/aregoland-nest2.env
UNIT=aregoland-nest2
PORT=8766
CODE_A=/run/aregoland-nest2-code-a
PAIRLOG=/run/aregoland-nest2-pair.log
S="sudo -n"

health() { curl -s -m 5 "http://127.0.0.1:$PORT/nest/health" 2>/dev/null || echo "(port $PORT answers nothing)"; }
# Paired = the daemon holds an account secret; the pairing log says so at its end.
paired() { $S grep -q "Kopplung abgeschlossen" "$PAIRLOG" 2>/dev/null || grep -q "Schon gekoppelt\|Speicher-Gerät des Kontos" <<<"$($S journalctl -u "$UNIT" --no-pager 2>/dev/null)"; }

case "${1:-status}" in
install)
	[ -f "$APPDIR/nest/index.js" ] || { echo "error: no installed Nest at $APPDIR (the live installer, 4237o)"; exit 2; }
	$S mkdir -p "$DATA"
	$S chown aregoland-nest:aregoland-nest "$DATA"
	# The first Nest's settings (server, signaling) — data, port, name our own.
	$S sh -c "grep -v '^NEST_DATA_DIR=\|^NEST_UPDATE_STATUS_DIR=\|^NEST_BYTE_PORT=\|^NEST_DEVICE_NAME=' /etc/aregoland-nest.env > $ENVF"
	$S sh -c "printf 'NEST_DATA_DIR=%s\nNEST_BYTE_PORT=%s\nNEST_DEVICE_NAME=\"Nest (Test 2)\"\n' '$DATA' '$PORT' >> $ENVF"
	$S chown aregoland-nest:aregoland-nest "$ENVF"; $S chmod 600 "$ENVF"
	$S sh -c "sed -e 's#__APPDIR__#$APPDIR#g' -e 's#__DATADIR__#$DATA#g' -e 's#/etc/aregoland-nest.env#$ENVF#' $APPDIR/nest/aregoland-nest.service > /etc/systemd/system/$UNIT.service"
	$S systemctl daemon-reload
	$S systemctl enable --now "$UNIT" >/dev/null 2>&1
	sleep 4
	echo "laid: $UNIT on port $PORT, data $DATA"
	$S systemctl is-active "$UNIT" || true
	echo "health: $(health)"
	;;
code)
	if paired; then echo "the second Nest is paired already — health: $(health)"; exit 0; fi
	# 6302: its env named dev.aregoland.eu while the first Nest and the live
	# apps stand on app.aregoland.eu - the app answered „Code nicht gefunden",
	# the code lay on the other server. Unpaired, it takes the first Nest's
	# server anew before every code.
	$S sh -c "grep -v '^AREGOLAND_SERVER_URL=\|^AREGOLAND_WS_URL=' $ENVF > $ENVF.new && grep '^AREGOLAND_SERVER_URL=\|^AREGOLAND_WS_URL=' /etc/aregoland-nest.env >> $ENVF.new && mv $ENVF.new $ENVF"
	$S chown aregoland-nest:aregoland-nest "$ENVF"; $S chmod 600 "$ENVF"
	echo "server: $($S grep '^AREGOLAND_SERVER_URL=' "$ENVF" | cut -d= -f2-) (the first Nest's)"
	# a pairing of an earlier `code` that still waits holds the data folder: end
	# it - its shell carries the marker, its node child (only `node
	# nest/index.js`, as every Nest) goes by the parent ([n]: the pattern must
	# not match this line's own sudo)
	for p in $(pgrep -f "NEST_PAIR_CODE_A_FILE=$CODE_A [n]ode" || true); do
		$S pkill -P "$p" 2>/dev/null || true; $S kill "$p" 2>/dev/null || true
		echo "ended the earlier pairing that still waited (pid $p)"; sleep 2
	done
	# 4307ar: the pairing runs the daemon the unit runs (devices/nest-lab.sh `use`
	# may point it elsewhere) — an installed 1.16 cannot read a pairing anchor
	# from 4307g on (no account secret in it), and the Nest then stays without
	# byte receive.
	code=$($S systemctl show -p WorkingDirectory --value "$UNIT" 2>/dev/null || true)
	[ -f "$code/nest/index.js" ] || code=$APPDIR
	echo "pairing with the daemon in $code — $(cat "$code/nest/version.json" 2>/dev/null)"
	$S systemctl stop "$UNIT" || true
	$S rm -f "$CODE_A" "$PAIRLOG"
	# The pairing in the background, Code A from a file (as aregoland-nest-pair
	# --code-a-file); afterwards the data goes back to the Nest's user and the unit starts.
	$S setsid bash -c "set -a; . $ENVF; set +a; cd $code; NEST_PAIR_INTERACTIVE=1 NEST_PAIR_CODE_A_FILE=$CODE_A node nest/index.js </dev/null >$PAIRLOG 2>&1; chown -R aregoland-nest:aregoland-nest $DATA; systemctl start $UNIT" </dev/null >/dev/null 2>&1 &
	for _ in $(seq 1 30); do
		sleep 2
		$S grep -q "Code S" "$PAIRLOG" 2>/dev/null && break
	done
	sleep 1
	$S cat "$PAIRLOG" 2>/dev/null | tail -25
	;;
code-a)
	[[ "${2:-}" =~ ^[A-Za-z0-9]{6}$ ]] || { echo "nest-second: code-a needs the 6 characters from the app"; exit 2; }
	$S sh -c "echo '$2' > $CODE_A"
	for _ in $(seq 1 45); do
		sleep 2
		$S grep -q "Kopplung abgeschlossen\|abgebrochen\|Fehler" "$PAIRLOG" 2>/dev/null && break
	done
	$S tail -12 "$PAIRLOG"
	sleep 5
	echo "unit: $($S systemctl is-active "$UNIT" || true) — health: $(health)"
	;;
wait)
	# 6302: one code since Nest 1.65 (no Code A) - wait for the terminal's last
	# line, as `nest-lab third wait`.
	for _ in $(seq 1 90); do sleep 2; $S grep -q "Verbunden mit\|Abgebrochen\|Kopplung abgebrochen" "$PAIRLOG" 2>/dev/null && break; done
	$S tail -12 "$PAIRLOG" 2>/dev/null || echo "(no terminal - run \`code\` first)"
	# a Nest linked before takes only its own account's devices (5357): on
	# 12.12 it was still the Galaxy's old account from 4239ad (6302)
	$S grep -q "anderen Kontos wollte" "$PAIRLOG" 2>/dev/null &&
		echo "NOTE: this Nest is linked to another account and refuses this one - \`remove\`, \`install\`, then \`code\` again (its data goes)"
	sleep 5
	echo "unit: $($S systemctl is-active "$UNIT" || true) — health: $(health)"
	;;
status)
	echo "— unit: $($S systemctl is-active "$UNIT" 2>/dev/null || echo none)"
	wd=$($S systemctl show -p WorkingDirectory --value "$UNIT" 2>/dev/null || true)
	echo "— daemon: ${wd:-none} — $(cat "$wd/nest/version.json" 2>/dev/null)"
	echo "— paired: $(paired && echo yes || echo no)"
	echo "— server: $($S grep '^AREGOLAND_SERVER_URL=' "$ENVF" 2>/dev/null | cut -d= -f2-) (first Nest: $($S grep '^AREGOLAND_SERVER_URL=' /etc/aregoland-nest.env 2>/dev/null | cut -d= -f2-))"
	echo "— pairing log:"; $S tail -12 "$PAIRLOG" 2>/dev/null || echo "(none)"
	echo "— nest log:"; $S journalctl -u "$UNIT" -n 12 --no-pager 2>/dev/null || true
	echo "— health: $(health)"
	;;
remove)
	$S systemctl disable --now "$UNIT" 2>/dev/null || true
	$S rm -f "/etc/systemd/system/$UNIT.service" "$ENVF" "$CODE_A" "$PAIRLOG"
	$S rm -rf "$DATA"
	$S systemctl daemon-reload
	echo "removed: $UNIT, $ENVF, $DATA"
	;;
*) echo "nest-second: install | code | wait | code-a <A> | status | remove"; exit 2 ;;
esac
