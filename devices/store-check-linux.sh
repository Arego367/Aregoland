#!/bin/bash
# THE STORE CHECK OF A LINUX RELEASE (Aras 4357z): no version reaches anybody
# before it ran on the real device. The updater offers a linux-v release only
# once CC's store gate is green (POST /api/store-gate/<tag>/green), and the
# tester says green only after this job:
#
#   kz-build-fetch --jobs
#   kz-device linux start <jobs> store-check-linux linux-v0.0.<n>
#
# It lays THAT release's AppImage as ~/Applications/aregoland-check.AppImage
# (install-linux.sh), starts it, waits, checks it is alive, ends it, starts it
# a second time (a cold start), waits, checks again, and prints the end of its
# log. GREEN = alive after both starts. The test app (aregoland-test.AppImage)
# and its role are not touched.
set -u
tag=${1:-}
[[ "$tag" =~ ^linux-v0\.0\.[0-9]+$ ]] || { echo "usage: store-check-linux linux-v0.0.<n>"; exit 2; }
bash "$(dirname "$0")/install-linux.sh" "$tag" || { echo "RED: the AppImage of $tag was not laid"; exit 1; }
app=$HOME/Applications/aregoland-check.AppImage
log=$HOME/Applications/aregoland-check.log
ours() {
	local p
	for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
		grep -qx "APPIMAGE=$app" <<<"$(tr '\0' '\n' <"/proc/$p/environ" 2>/dev/null)" && echo "$p"
	done
	pgrep -f "$app" 2>/dev/null
}
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
ulimit -n "$(ulimit -Hn)" 2>/dev/null
gruen=1
for start in 1 2; do
	old=$(ours | sort -u)
	[ -n "$old" ] && { kill $old 2>/dev/null; sleep 5; left=$(ours | sort -u); [ -n "$left" ] && kill -9 $left 2>/dev/null; sleep 2; }
	# 7207: a unit of its own, so a memory shortage ends the app and not the session
	run=$HOME/kz/app-run.sh; [ -x "$run" ] || run=env
	setsid nohup "$run" "$app" >"$log" 2>&1 </dev/null &
	echo "start $start: waiting 45 s"
	sleep 45
	if [ -n "$(ours)" ]; then
		echo "start $start: alive (pids $(ours | sort -u | tr '\n' ' '))"
	else
		echo "start $start: GONE - the app is not running 45 s after its start; its log:"
		tail -30 "$log"
		gruen=0
	fi
done
echo "--- the end of its log:"
tail -20 "$log"
old=$(ours | sort -u); [ -n "$old" ] && kill $old 2>/dev/null
[ "$gruen" = 1 ] && { echo "GREEN: $tag laid, alive after two starts"; exit 0; }
echo "RED: $tag did not stay alive"; exit 1
