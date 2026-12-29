#!/bin/bash
# A camera and a voice for the Linux VM, which has neither (6797, card 4 P469):
#
#   kz-device linux job linux-media start      the camera „KZ Testkamera" (moving colour bars) appears, and
#                                              the virtual „KZ Testmikrofon" beeps at 660 Hz
#   kz-device linux job linux-media listen [s] what each app on the VM plays: peak and pitch for each half
#                                              second (default 6 s). „still" = the app plays silence.
#   kz-device linux job linux-media stop       both go; the microphone is silent again
#
# The camera is a real one to the apps, /dev/video42: Ubuntu's own v4l2loopback,
# loaded until `stop` or the next restart (the VM's job user has sudo). A camera
# that lives in PipeWire only is none to the Linux app: its shell leaves cameras to
# V4L2 (6842, linux_webrtc.rs), as webcams come, and answered „Keine Kamera
# gefunden" (6797n). An app that already runs is told of the camera too.
# The sound is taken at each app's own streams: the VM's loudspeaker is muted, and
# behind the mute everything reads „still". The beep lasts half a second out of
# every second, so a gap is no fault; a call that carries the voice shows 660 Hz at
# the other end in some half seconds of every listen. Never shipped (3273c).
set -u
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
dir=$HOME/kz/media
units='kz-testkamera kz-teststimme'
cam=/dev/video42
end() { for u in $units; do systemctl --user stop "$u" 2>/dev/null; systemctl --user reset-failed "$u" 2>/dev/null; done; sudo -n modprobe -r v4l2loopback 2>/dev/null; }
case "${1:-}" in
	start)
		end
		mkdir -p "$dir"
		install -m 0644 "$KZ_SRC/devices/linux-media.py" "$dir/linux-media.py"
		grep -q 'node.name = "kz-mic"' <<<"$(pw-cli ls Node 2>/dev/null)" || { echo "no KZ Testmikrofon - start-test-app kind2 makes it"; exit 1; }
		lsmod | grep -q '^v4l2loopback' && { echo "the old camera is still held by an app - end its call, then start again"; exit 1; }
		# Ubuntu's slim VM kernel leaves the base of every camera (videodev) in this package; each kernel has its own.
		extra=linux-modules-extra-$(uname -r)
		modinfo videodev >/dev/null 2>&1 || { echo "installing $extra"; sudo -n DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get -qq -y -o DPkg::Lock::Timeout=60 install --no-install-recommends "$extra" 2>&1 | tail -3; }
		sudo -n modprobe v4l2loopback video_nr=42 card_label="KZ Testkamera" exclusive_caps=1 || { echo "no camera: v4l2loopback does not load"; exit 1; }
		for _ in $(seq 20); do [ -w $cam ] && break; sleep 0.25; done
		systemd-run --user --quiet --collect --unit=kz-testkamera python3 "$dir/linux-media.py" camera $cam
		systemd-run --user --quiet --collect --unit=kz-teststimme python3 "$dir/linux-media.py" voice
		# The first start after a boot takes longer than the next ones.
		for _ in $(seq 40); do sleep 0.5; [ "$(pw-link -l 2>/dev/null | grep -c '|<- kz-voice')" -ge 2 ] && break; done
		sleep 1
		sudo -n udevadm trigger --action=add $cam # it shows as a camera only now that a picture runs
		for u in $units; do
			echo "$u: $(systemctl --user is-active "$u")"
			systemctl --user is-active --quiet "$u" || { journalctl --user -u "$u" -n 10 --no-pager; bad=1; }
		done
		heard=$(python3 "$dir/linux-media.py" listen-at 3 kz-mic)
		echo "$heard"
		grep -q ' Hz' <<<"$heard" || { echo "the voice does not reach the microphone"; bad=1; }
		exit ${bad:-0}
		;;
	listen) python3 "$KZ_SRC/devices/linux-media.py" listen "${2:-6}" ;;
	stop) end; echo "camera and voice ended" ;;
	*) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
