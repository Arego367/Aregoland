#!/bin/bash
# A camera and a voice for the Linux VM, which has neither (6797, card 4 P469):
#
#   kz-device linux job linux-media start      „KZ Testkamera" (moving colour bars) appears, and the
#                                              virtual „KZ Testmikrofon" beeps at 660 Hz
#   kz-device linux job linux-media listen [s] what the VM's apps play: peak and pitch for each half
#                                              second (default 6 s). „still" = nothing is heard.
#   kz-device linux job linux-media stop       both go; the microphone is silent again
#
# Everything runs as the seat's own user in PipeWire, nothing is installed. An
# app takes the camera from its next „Kamera an" on. The beep lasts half a
# second out of every second, so a gap is no fault; a call that carries the
# voice shows 660 Hz at the other end in some half seconds of every listen.
# A test tool, never shipped (3273c).
set -u
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
dir=$HOME/kz/media
units='kz-testkamera kz-teststimme'
end() { for u in $units; do systemctl --user stop "$u" 2>/dev/null; systemctl --user reset-failed "$u" 2>/dev/null; done; }
case "${1:-}" in
	start)
		end
		mkdir -p "$dir"
		install -m 0644 "$KZ_SRC/devices/linux-media.py" "$dir/linux-media.py"
		grep -q 'node.name = "kz-mic"' <<<"$(pw-cli ls Node 2>/dev/null)" || { echo "no KZ Testmikrofon - start-test-app kind2 makes it"; exit 1; }
		systemd-run --user --quiet --collect --unit=kz-testkamera python3 "$dir/linux-media.py" camera
		systemd-run --user --quiet --collect --unit=kz-teststimme python3 "$dir/linux-media.py" voice
		sleep 4
		for u in $units; do
			echo "$u: $(systemctl --user is-active "$u")"
			systemctl --user is-active --quiet "$u" || { journalctl --user -u "$u" -n 10 --no-pager; bad=1; }
		done
		pw-link -l | grep -A2 kz-voice
		python3 "$dir/linux-media.py" listen 3 kz-mic
		exit ${bad:-0}
		;;
	listen) python3 "$KZ_SRC/devices/linux-media.py" listen "${2:-6}" ;;
	stop) end; echo "camera and voice ended" ;;
	*) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
