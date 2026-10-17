#!/bin/bash
# The device's tools and what is plugged in — the first job on a new device
# (cover sheet 3273). Runs on the Mac and the Linux VM through
# kz-device-action; env.ps1 is the same for the Windows laptop.
set -u
echo "device $KZ_DEVICE, run $KZ_RUN, $(uname -a)"
for t in node npm xcodebuild xcrun adb java rustc cargo; do
	if command -v "$t" >/dev/null; then
		case "$t" in
			xcodebuild) echo "$t: $(xcodebuild -version | tr '\n' ' ')" ;;
			xcrun | adb) echo "$t: $(command -v "$t")" ;;
			*) echo "$t: $("$t" --version 2>&1 | head -1)" ;;
		esac
	else
		echo "$t: -"
	fi
done
command -v xcrun >/dev/null && xcrun devicectl list devices
command -v adb >/dev/null && adb devices -l
if [ "$(uname -s)" = Darwin ]; then
	# the Mac's own screen — needs „Bildschirmaufnahme" for sshd once
	screencapture -x "$KZ_RESULT/mac-screen.png" && echo "screenshot: mac-screen.png"
fi
for a in $(command -v adb >/dev/null && adb devices | awk 'NR>1 && $2=="device"{print $1}'); do
	adb -s "$a" exec-out screencap -p >"$KZ_RESULT/android-$a.png" && echo "screenshot: android-$a.png"
done
exit 0
