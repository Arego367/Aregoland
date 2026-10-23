#!/bin/bash
# Look at the Linux test app without touching it (3702):
#
#   kz-device linux start <folder> test-app-look
#
# Prints whether ~/Applications/aregoland-test.AppImage runs (its processes
# found the same way start-test-app finds them, each with its open files and
# their limit - 3702: the web process died at „Too many open files"), the last
# lines of its log, and
# puts a screenshot of the VM's screen into the result (screen.png) when the
# VM has a tool for it. Ends nothing, starts nothing.
set -u
app=$HOME/Applications/aregoland-test.AppImage
log=$HOME/Applications/aregoland-test.log
export DISPLAY=${DISPLAY:-:0}
pids=$(for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
	[ -r "/proc/$p/environ" ] || continue
	tr '\0' '\n' 2>/dev/null <"/proc/$p/environ" | grep -qx "APPIMAGE=$app" && echo "$p"
done | sort -u)
if [ -n "$pids" ]; then
	echo "test app runs:"
	ps -o pid,etime,pcpu,rss,args -p "$(echo $pids | tr ' ' ',')" | cut -c1-160
	for p in $pids; do
		echo "pid $p: $(ls /proc/$p/fd 2>/dev/null | wc -l) open files, limit $(awk '/Max open files/{print $4"/"$5}' /proc/$p/limits 2>/dev/null)"
	done
else
	echo "test app does NOT run"
fi
echo "--- $log (last 60 lines, modified $(date -r "$log" '+%F %T' 2>/dev/null || echo never))"
tail -60 "$log" 2>/dev/null | cut -c1-300
echo "--- screen"
if command -v gnome-screenshot >/dev/null && gnome-screenshot -f "$KZ_RESULT/screen.png" 2>/dev/null; then echo "screenshot: screen.png"
elif command -v import >/dev/null && import -window root "$KZ_RESULT/screen.png" 2>/dev/null; then echo "screenshot: screen.png"
elif command -v xwd >/dev/null && xwd -root -silent >"$KZ_RESULT/screen.xwd" 2>/dev/null; then echo "screenshot: screen.xwd"
else echo "no screenshot tool on this VM (gnome-screenshot, import, xwd)"; fi
uptime
exit 0
