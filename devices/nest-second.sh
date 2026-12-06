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
#   kz-device nest start <folder> nest-second code-a <A>  the 6 characters the app shows after „Annehmen“
#   kz-device nest start <folder> nest-second status      unit, paired or not, pairing log, /nest/health
#   kz-device nest start <folder> nest-second remove      unit, env and data away
#
# In the app: Wolke → Menü → „Nest hinzufügen“ → „Code eingeben“ → Code S →
# „Annehmen“ → Code A. The Galaxy reaches this Nest through the laptop
# (devices/nest-galaxy.ps1 `on second`: relay to port 8766 + adb reverse) as
# http://127.0.0.1:8765. Since 5665 the Galaxy's app is a device of the FIRST
# Nest's account instead (devices/README.md „The Galaxy on the first Nest“).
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
	$S sh -c "printf 'NEST_DATA_DIR=%s\nNEST_BYTE_PORT=%s\nNEST_DEVICE_NAME=\"Nest (Galaxy-Test)\"\n' '$DATA' '$PORT' >> $ENVF"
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
status)
	echo "— unit: $($S systemctl is-active "$UNIT" 2>/dev/null || echo none)"
	wd=$($S systemctl show -p WorkingDirectory --value "$UNIT" 2>/dev/null || true)
	echo "— daemon: ${wd:-none} — $(cat "$wd/nest/version.json" 2>/dev/null)"
	echo "— paired: $(paired && echo yes || echo no)"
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
*) echo "nest-second: install | code | code-a <A> | status | remove"; exit 2 ;;
esac
