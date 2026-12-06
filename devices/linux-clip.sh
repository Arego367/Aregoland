#!/bin/bash
# The Linux VM desktop's clipboard (cover sheet 5665): a long code goes in by
# paste instead of being typed key by key. On 5665d the Galaxy's 205-character
# device code typed into the Linux app arrived changed („Das ist kein gültiger
# Geräte-Code“), while the code itself reads fine on main — so the code goes
# onto the clipboard here and is pasted with Ctrl+V into the field.
#
#   kz-device linux start <folder> linux-clip set <text>
#       puts <text> on the desktop session's clipboard (DISPLAY :0) and reads
#       it back. For an `AG1d:` device code it first checks the shape:
#       AG1d:<id>:<key 87>[:<seal key 87>] — a code of another shape is a
#       misread, not something to paste.
#   kz-device linux start <folder> linux-clip get
#       what the clipboard holds now (and its length).
#   kz-device linux start <folder> linux-clip front [start|restart]
#       brings the REAL app's window to the front (5689o): the VM runs two
#       apps — the real one (~/Applications/aregoland-check.AppImage, the live
#       account paired to the first Nest) and the test app (aregoland-test,
#       role kind2, on dev). A code pasted into the test app goes to dev, and
#       a phone waiting on live never gets its anchor (5689: two walks lost).
#       Found by its process (APPIMAGE), never by the window title; `start`
#       starts it when it does not run. Closed with X it lies hidden in the
#       tray; then a second start of the AppImage makes it show its window.
#       A picture of the whole screen comes back (linux-real-app.png): look
#       at it. Shows it „Aktualisieren erforderlich“ (an old page; on 5689o
#       the real app hung there and could send nothing), run `front restart`
#       — the real app is ended and started fresh with the current page.
#       Paste only into the window this put in front.
#       The test app's windows are minimised for that — and the test app then
#       runs its loop „im Hintergrund“: kind2's own calls and every partner
#       calling kind2 go red (5767: 03.12 04:33–06:15Z after the 5689p walk).
#       So `front` gives them back by itself after <min> minutes (default 20,
#       `front [start|restart] [<min>]`; every `front` renews the time).
#   kz-device linux start <folder> linux-clip back
#       gives the front back at once: the test app's windows are restored and
#       activated. Run it when the walk on the real app is done.
#
# Holds the selection with a small detached Gtk process (python3-gi, part of
# Ubuntu's GNOME desktop) until something else takes the clipboard; xclip or
# xsel are used instead when installed. A test tool, never shipped (3273c).
set -euo pipefail
export DISPLAY=${DISPLAY:-:0}
DIR=$HOME/kz
HOLDER=$DIR/clip-hold.py

check_device_code() {
	local c=$1
	[[ "$c" == AG1d:* ]] || return 0
	if [[ "$c" =~ ^AG1d:[0-9A-Za-z-]{8,64}:[A-Za-z0-9_-]{87}(:[A-Za-z0-9_-]{87})?$ ]]; then
		echo "device code shape ok: $(( $(tr -cd ':' <<<"$c" | wc -c) )) colons, ${#c} characters"
	else
		echo "error: not the shape of a device code (AG1d:<id>:<key 87>[:<seal key 87>]), ${#c} characters — read it again from the Galaxy"; exit 2
	fi
}

read_back() {
	if command -v xclip >/dev/null; then xclip -selection clipboard -o 2>/dev/null
	elif command -v xsel >/dev/null; then xsel --clipboard --output 2>/dev/null
	else python3 - <<'PY'
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gtk, Gdk
print(Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD).wait_for_text() or "", end="")
PY
	fi
}

case "${1:-get}" in
set)
	shift
	text="$*"
	[ -n "$text" ] || { echo "linux-clip: set <text>"; exit 2; }
	check_device_code "$text"
	if command -v xclip >/dev/null; then
		printf '%s' "$text" | setsid xclip -selection clipboard -loops 0 >/dev/null 2>&1 &
	elif command -v xsel >/dev/null; then
		printf '%s' "$text" | xsel --clipboard --input
	else
		mkdir -p "$DIR"
		cat > "$HOLDER" <<'PY'
# 5665: own the clipboard with the text until another program takes it.
import sys, gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gtk, Gdk
text = sys.stdin.read()
cb = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
cb.set_text(text, -1)
cb.store()
cb.connect("owner-change", lambda *a: Gtk.main_quit() if cb.wait_for_text() != text else None)
Gtk.main()
PY
		pkill -f "python3 $HOLDER" 2>/dev/null || true
		printf '%s' "$text" | setsid nohup python3 "$HOLDER" >/dev/null 2>&1 &
	fi
	sleep 2
	got=$(read_back || true)
	if [ "$got" = "$text" ]; then echo "clipboard holds it (${#got} characters) — paste with Ctrl+V"
	else echo "error: the clipboard holds something else (${#got} characters): ${got:0:60}"; exit 1; fi
	;;
get)
	got=$(read_back || true)
	echo "clipboard (${#got} characters): $got"
	;;
back)
	# 5767: restore the test app's windows. `due` = the timed give-back laid by
	# `front`; it acts only when no later `front` renewed the time.
	if [ "${2:-}" = due ]; then
		until_s=$(cat "$DIR/linux-front-until" 2>/dev/null || echo 0)
		[ "$(date +%s)" -ge "$until_s" ] || exit 0
	fi
	rm -f "$DIR/linux-front-until"
	command -v xdotool >/dev/null || { echo "error: no xdotool on the VM"; exit 2; }
	wins=$(xdotool search --name 'Aregoland Test' 2>/dev/null || true)
	[ -n "$wins" ] || { echo "error: no window „Aregoland Test“ — does the test app run?"; exit 1; }
	for w in $wins; do
		xdotool windowmap "$w" 2>/dev/null || true
		if command -v wmctrl >/dev/null; then wmctrl -i -a "$(printf '0x%08x' "$w")" 2>/dev/null || true; fi
		xdotool windowactivate "$w" 2>/dev/null || true
	done
	sleep 1
	active=$(xdotool getactivewindow 2>/dev/null || echo '?')
	echo "test app given back: active window $active „$(xdotool getwindowname "$active" 2>/dev/null)“"
	;;
front)
	REAL=$HOME/Applications/aregoland-check.AppImage
	# 5767: the test app gets its windows back by itself — a walk that forgets
	# `back` must not leave kind2 in the background for hours.
	case "${2:-}" in start | restart) mins=${3:-20} ;; *) mins=${2:-20} ;; esac
	[[ "$mins" =~ ^[0-9]+$ ]] || mins=20
	mkdir -p "$DIR"
	echo $(( $(date +%s) + mins * 60 )) > "$DIR/linux-front-until"
	# a copy of this script: the run folder may be gone when the time is up
	cp "$(readlink -f "$0")" "$DIR/linux-clip-back.sh" && chmod +x "$DIR/linux-clip-back.sh"
	setsid nohup bash -c "sleep $(( mins * 60 + 5 )); exec \"\$0\" back due" "$DIR/linux-clip-back.sh" >/dev/null 2>&1 </dev/null &
	real_pids() {
		local p
		for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
			grep -qx "APPIMAGE=$REAL" <<<"$({ cat "/proc/$p/environ" 2>/dev/null || true; } | tr '\0' '\n')" && echo "$p"
		done
		return 0
	}
	command -v xdotool >/dev/null || { echo "error: no xdotool on the VM"; exit 2; }
	pids=$(real_pids)
	# restart: end the real app and start it again — a stale page (e.g. an old
	# „Aktualisieren erforderlich“ block, 5689o) is replaced at the start.
	if [ -n "$pids" ] && [ "${2:-}" = restart ]; then
		kill $pids 2>/dev/null || true; sleep 5
		left=$(real_pids); [ -n "$left" ] && kill -9 $left 2>/dev/null
		sleep 2; pids=''
		echo "the real app was ended for a fresh start"
	fi
	if [ -z "$pids" ]; then
		case "${2:-}" in start | restart) ;; *) false ;; esac || { echo "error: the real app ($REAL) does not run — linux-clip front start"; exit 2; }
		[ -x "$REAL" ] || { echo "error: no $REAL"; exit 2; }
		ulimit -n "$(ulimit -Hn)" 2>/dev/null || true
		setsid nohup "$REAL" >>"$HOME/Applications/aregoland-check.log" 2>&1 </dev/null &
		for _ in $(seq 1 30); do sleep 2; pids=$(real_pids); [ -n "$pids" ] && break; done
		sleep 8
	fi
	# The window of the real app: the biggest one of its pids (it may be hidden —
	# unmapped —, and the 10x10 helper windows are named after the binary).
	win='' best=0
	for p in $pids; do
		for w in $(xdotool search --pid "$p" 2>/dev/null); do
			size=$(xdotool getwindowgeometry "$w" 2>/dev/null | sed -n 's/.*Geometry: \([0-9]*\)x\([0-9]*\).*/\1 \2/p')
			set -- ${size:-0 0}
			[ $(( $1 * $2 )) -gt "$best" ] && { best=$(( $1 * $2 )); win=$w; }
		done
	done
	[ -n "$win" ] || { echo "error: the real app runs (pid $(echo $pids)) but shows no window"; exit 1; }
	# The test app („Aregoland Test“) steps aside: its windows are minimised, so it
	# cannot cover the real one (5689o: the paste went into the test app on dev).
	for w in $(xdotool search --name 'Aregoland Test' 2>/dev/null); do
		xdotool windowminimize "$w" 2>/dev/null || true
	done
	# Closed with X it lies hidden in the tray (close_to_tray): a second start of
	# the same AppImage only knocks on the running one (single instance, port
	# 47907), which shows its window itself and ends. xdotool cannot map it.
	if grep -q 'IsUnMapped' <<<"$(xwininfo -id "$win" 2>/dev/null)"; then
		setsid nohup "$REAL" >/dev/null 2>&1 </dev/null &
		for _ in $(seq 1 15); do
			sleep 1
			grep -q 'IsViewable' <<<"$(xwininfo -id "$win" 2>/dev/null)" && break
		done
	fi
	for _ in 1 2 3; do
		if command -v wmctrl >/dev/null; then wmctrl -i -a "$(printf '0x%08x' "$win")" 2>/dev/null || true; fi
		xdotool windowraise "$win" 2>/dev/null || true
		xdotool windowactivate "$win" 2>/dev/null || true
		xdotool windowfocus "$win" 2>/dev/null || true
		sleep 1
		[ "$(xdotool getactivewindow 2>/dev/null)" = "$win" ] && break
	done
	active=$(xdotool getactivewindow 2>/dev/null || echo '?')
	if [ -n "${KZ_RESULT:-}" ] && command -v import >/dev/null; then
		import -window root "$KZ_RESULT/linux-real-app.png" 2>/dev/null && echo "picture: linux-real-app.png (whole screen)"
	elif [ -n "${KZ_RESULT:-}" ] && command -v scrot >/dev/null; then
		scrot "$KZ_RESULT/linux-real-app.png" 2>/dev/null && echo "picture: linux-real-app.png (whole screen)"
	fi
	if [ "$active" != "$win" ]; then
		echo "error: the real app (window $win „$(xdotool getwindowname "$win")“) did not come to the front — active is $active „$(xdotool getwindowname "$active" 2>/dev/null)“"
		exit 1
	fi
	echo "in front: window $win „$(xdotool getwindowname "$win")“ of the real app (pid $(echo $pids)); the test app comes back by itself in $mins min — or at once with linux-clip back"
	;;
*) echo "linux-clip: set <text> | get | front [start|restart] [<min>] | back"; exit 2 ;;
esac
