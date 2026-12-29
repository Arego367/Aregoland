#!/bin/bash
# The Linux hand (cover sheet 5929) on the Ubuntu VM: devices/hand/kz-hand with
# devices/hand/linux_hand.py — xdotool for the hand, AT-SPI for the elements, a
# picture of the window. No server, no agent: the door's word `hand` runs
# ~/kz/hand/kz-hand at once. Reached through devices/hand.sh (the job `hand`):
#
#   kz-device linux job hand install    lays ~/kz/hand/ (kz-hand, linux_hand.py,
#                                       linux-clip.sh) and asks it once (ping)
#   kz-device linux job hand log        the hand's last lines
#   kz-device linux job hand try <command> [arg…]   one command as a job (picture into the result)
#   kz-device linux job hand remove     ~/kz/hand goes
#
# A test tool, never shipped (3273c).
set -euo pipefail
HAND=$HOME/kz/hand
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
case "${1:-}" in
	install)
		mkdir -p "$HAND"
		for f in hand/kz-hand hand/linux_hand.py linux-clip.sh; do
			install -m 0755 "$KZ_SRC/devices/$f" "$HAND/$(basename "$f")"
		done
		echo "hand: laid in $HAND"
		missing=''
		for t in xdotool xwininfo python3; do command -v "$t" >/dev/null || missing="$missing $t"; done
		[ -z "$missing" ] || echo "WARNING: missing on the VM:$missing (apt install xdotool x11-utils — root work, arego-ki)"
		python3 -c 'import gi; gi.require_version("Atspi", "2.0")' 2>/dev/null \
			|| echo "WARNING: no AT-SPI for Python (gir1.2-atspi-2.0): pictures and taps by point only"
		"$HAND/kz-hand" linux ping
		;;
	log) tail -60 "$HAND/linux.log" 2>/dev/null || echo "no log yet" ;;
	try)
		shift
		mkdir -p "$KZ_RESULT"
		TMPDIR=$KZ_RESULT exec "$HAND/kz-hand" linux "$@"
		;;
	remove) rm -rf "$HAND"; echo "hand: $HAND removed" ;;
	*) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
