#!/bin/bash
# The Linux VM's TEST app on an own Nest (cover sheet 6179) — so the role loop
# runs the scenarios that need an own Nest with its line key (connection.
# nest-mail-held of 5975, the seal/tamper steps of connection.nest-carry) on
# kind2 instead of skipping them („no own Nest entered on this device“).
#
# The Nest is the Nest-Test VM's THIRD Nest on the dev world (devices/nest-lab.sh
# `third install <name> dev`, port 8767) — the test app talks to dev, a Nest
# paired on live never reaches its account. The Linux VM reaches the Nest-Test
# VM directly (same Hyper-V network, as devices/nest-linux-relay.sh), so the
# Nest's address is http://nest-test.mshome.net:8767; the test app's page comes
# from https dev, so a plain-http fetch is mixed content and the page takes the
# Nest's direct line instead (nestFetch → overLine, through dev's signaling).
#
# This job is the hand's walk in the test app (devices/hand/kz-hand linux, laid
# by `kz-device linux job hand install`), the way a person adds a Nest:
#   the test loop paused („Testlauf ansehen“ → „Anhalten“), Wolke →
#   „Hinzufügen“ → „Nest hinzufügen“, the Nest's address into „Adresse des
#   Speicher-Geräts“ (Enter), „Code eingeben“, the 12 characters into „Code S“,
#   „Verbinden“ — then back to the Testlauf and „Weiter“. Pictures of each
#   stage land in the job's result.
#
#   kz-device linux job nest-test-app pair <CODE> [address]
#       the walk above with the code `nest-lab third code` printed on the
#       Nest-Test VM (12 characters, spaces and dashes dropped); address
#       default http://nest-test.mshome.net:8767. The Nest's terminal then says
#       „✓ Verbunden mit …“ (`nest-lab third wait`). Address `none` (6116er):
#       no address is entered — for a Nest this VM cannot reach by one
#       (`nest-fresh code`); the app then uses the Nest's direct line.
#   kz-device linux job nest-test-app look
#       a picture of the test app as it stands (nothing pressed).
#   kz-device linux job nest-test-app resume
#       back to the Testlauf and „Weiter“ — when a walk stopped half-way and
#       left the loop paused.
#
# The whole setup, in order (devices/README.md „The test app on an own Nest“):
#   1. nest:  nest-lab lay v<NN> main            (Nest 1.79 or newer)
#   2. nest:  nest-lab third remove              (only when it stands on live)
#   3. nest:  nest-lab third install v<NN> dev
#   4. nest:  nest-lab third code                → the 12 characters
#   5. linux: nest-test-app pair <the 12 characters>
#   6. nest:  nest-lab third wait                → „✓ Verbunden mit …“
# A test tool, never shipped (3273c).
set -uo pipefail
HAND=$HOME/kz/hand/kz-hand
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
RESULT=${KZ_RESULT:-/tmp/nest-test-app}
mkdir -p "$RESULT"
export TMPDIR=$RESULT
[ -x "$HAND" ] || { echo "nest-test-app: no hand at $HAND — kz-device linux job hand install"; exit 2; }

# One hand command in the test app; its answer printed. Exit code of the hand.
h() { echo "› $*"; "$HAND" linux "$@" --app aregoland-test; }
# The same, a miss is no failure (the person's „if it is there“).
h_opt() { h "$@" || echo "  (not there — passed)"; }
# Does the test app show this label now? (no tap)
shows() { "$HAND" linux wait "$1" --secs "${2:-3}" --app aregoland-test >/dev/null 2>&1; }
shot() { echo "— picture: $1"; h screen >/dev/null 2>&1 || true; }

pause_loop() {
	"$HAND" linux launch aregoland-test || return 1
	sleep 3
	shows Anhalten || h_opt tap "Testlauf ansehen"
	h_opt tap Anhalten
	h_opt wait "Weiter|Angehalten" --secs 30   # paused: „Weiter“ stands (6179l)
	h_opt tap "Zurück|Back"
	sleep 2
}

# 6179l: the Wolke keeps its open columns between runs — the add column (its
# „Hinzufügen“ then a heading, not a button) or the pair page itself may stand
# already. Each stage is taken only when the next one is not on the screen yet.
on_pair_page() { shows "Code eingeben|Enter code" 2 || shows "Code S" 1 || shows "Adresse des Speicher-Geräts" 1; }
to_pair_page() {
	on_pair_page && { echo "  (the pair page stands already)"; return 0; }
	if ! shows "Nest hinzufügen|Add Nest" 2; then
		h tap "Wolke|Cloud" || return 1
		sleep 2
		on_pair_page && { echo "  (the pair page stood open in the Wolke)"; return 0; }
		if shows "Nest hinzufügen|Add Nest" 2; then
			echo "  (the add column stood open in the Wolke)"
		else
			h tap "Hinzufügen|Add" || return 1
			sleep 1
		fi
	fi
	h tap "Nest hinzufügen|Add Nest" || return 1
	sleep 2
	on_pair_page
}

resume_loop() {
	# up to the start page (its „Testlauf ansehen“), then „Weiter“
	for _ in 1 2 3 4 5; do
		shows "Testlauf ansehen" 2 && break
		h_opt tap "Zurück|Back"
		sleep 1
	done
	h_opt tap "Testlauf ansehen"
	h_opt tap Weiter
	if h wait Anhalten --secs 30; then echo "test loop: runs again"; else echo "WARNING: the test loop did not say „Anhalten“ — look: nest-test-app look, then resume"; fi
}

case "${1:-}" in
pair)
	code=$(printf '%s' "${2:-}" | tr -d ' -' | tr '[:lower:]' '[:upper:]')
	[[ "$code" =~ ^[A-Z2-9]{12}$ ]] || { echo "nest-test-app: pair <the 12 characters of \`nest-lab third code\`>"; exit 2; }
	address=${3:-http://nest-test.mshome.net:8767}
	[ "$address" = none ] || [[ "$address" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || { echo "nest-test-app: address like http://nest-test.mshome.net:8767"; exit 2; }
	[ "$address" = none ] || echo "— the Nest from here: $(curl -s -m 5 "$address/nest/health" || echo "(no answer at $address — an unpaired Nest keeps its port shut until the pairing, by design)")"
	pause_loop || { echo "nest-test-app: the test app did not come to the front"; exit 1; }
	failed=""
	to_pair_page || failed="the way to „Nest hinzufügen“"
	shot pair-page
	if [ -z "$failed" ]; then
		# the address card stands only in a shell (isTauri); without it the
		# pairing still holds, the scenarios then lack the address
		if [ "$address" = none ]; then
			echo "(no address entered — the app takes the Nest's direct line)"
		elif shows "Adresse des Speicher-Geräts" 3; then
			h type "$address" --into "Adresse des Speicher-Geräts" && h key enter || echo "WARNING: the address did not go in"
			sleep 1
		else
			echo "WARNING: no „Adresse des Speicher-Geräts“ on the page — address not entered"
		fi
		{
			h tap "Code eingeben|Enter code" && sleep 1 &&
			h type "$code" --into "Code S" && sleep 1 &&
			h tap "Verbinden|Connect"
		} || failed="entering the code"
	fi
	if [ -z "$failed" ]; then
		# „Nest verbunden …“ shows briefly, then the Nest's page; the Nest's
		# own terminal is the proof (`nest-lab third wait`)
		h_opt wait "~Nest verbunden" --secs 60
		sleep 5
		shot after-connect
	fi
	resume_loop
	[ -z "$failed" ] || { echo "nest-test-app: stopped at $failed — see the pictures"; exit 1; }
	echo "nest-test-app: code sent — now on the Nest-Test VM: nest-lab third wait"
	;;
look)
	h screen
	;;
resume)
	"$HAND" linux launch aregoland-test || exit 1
	resume_loop
	;;
*) sed -n '2,38p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
