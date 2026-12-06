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
			*) echo "$t: $("$t" --version 2>&1 | sed -n 1p)" ;;
		esac
	else
		echo "$t: -"
	fi
done
command -v xcrun >/dev/null && xcrun devicectl list devices
command -v adb >/dev/null && adb devices -l
# No screenshot of the Mac's own screen here: `screencapture` over ssh needs
# „Bildschirmaufnahme" for sshd, which Aras does not grant (3273ao). A Mac
# screenshot comes from a UI test (XCUITest, automation mode) instead.
for a in $(command -v adb >/dev/null && adb devices | awk 'NR>1 && $2=="device"{print $1}'); do
	adb -s "$a" exec-out screencap -p >"$KZ_RESULT/android-$a.png" && echo "screenshot: android-$a.png"
done
exit 0
