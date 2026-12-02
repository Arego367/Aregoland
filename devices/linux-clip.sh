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
*) echo "linux-clip: set <text> | get"; exit 2 ;;
esac
