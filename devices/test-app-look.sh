#!/bin/bash
# Look at the Linux test app without touching it (3702):
#
#   kz-device linux start <folder> test-app-look
#
# Prints whether ~/Applications/aregoland-test.AppImage runs (its processes
# found the same way start-test-app finds them, each with its open files and
# their limit and what kind they are - 3702: the web process died at „Too many
# open files"), the last
# lines of its log, the audio sources a call could take, and
# puts a screenshot of the VM's screen into the result (screen.png) when the
# VM has a tool for it. Ends nothing, starts nothing.
set -u
app=$HOME/Applications/aregoland-test.AppImage
log=$HOME/Applications/aregoland-test.log
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
pids=$(for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
	[ -r "/proc/$p/environ" ] || continue
	grep -qx "APPIMAGE=$app" <<<"$(tr '\0' '\n' 2>/dev/null <"/proc/$p/environ")" && echo "$p"
done | sort -u)
if [ -n "$pids" ]; then
	echo "test app runs:"
	ps -o pid,etime,pcpu,rss,args -p "$(echo $pids | tr ' ' ',')" | cut -c1-160
	for p in $pids; do
		echo "pid $p: $(ls /proc/$p/fd 2>/dev/null | wc -l) open files, limit $(awk '/Max open files/{print $4"/"$5}' /proc/$p/limits 2>/dev/null)"
		# what they are (3702m): sockets, pipes, eventfds, memfds, files by path
		for f in /proc/$p/fd/*; do readlink "$f" 2>/dev/null; done | sed -E 's/\[[0-9]+\]$//; s#^/memfd:.*#memfd#; s#^/dev/shm/.*#/dev/shm/*#; s#^(/tmp/[^/]*).*#\1/*#' | sort | uniq -c | sort -rn | sed -n 1,8p | sed 's/^/    /'
	done
else
	echo "test app does NOT run"
fi
echo "--- $log (last 60 lines, modified $(date -r "$log" '+%F %T' 2>/dev/null || echo never))"
tail -60 "$log" 2>/dev/null | cut -c1-300
# 4322: the run before the last start-test-app, how it ended
[ -f "$log.prev" ] && { echo "--- $log.prev (the run before, last 20 lines)"; tail -20 "$log.prev" | cut -c1-300; }
# 3702m: a call needs a microphone - the VM has no sound card
echo "--- audio sources"
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
if command -v pw-cli >/dev/null; then pw-cli ls Node 2>&1 | grep -E 'node.name|media.class' | paste - - | grep 'Audio/Source' | sed -n 1,8p
elif command -v pactl >/dev/null; then pactl list short sources 2>&1 | sed -n 1,8p
else echo "neither pw-cli nor pactl"; fi
echo "--- screen"
if command -v gnome-screenshot >/dev/null && gnome-screenshot -f "$KZ_RESULT/screen.png" 2>/dev/null; then echo "screenshot: screen.png"
elif command -v import >/dev/null && import -window root "$KZ_RESULT/screen.png" 2>/dev/null; then echo "screenshot: screen.png"
elif command -v xwd >/dev/null && xwd -root -silent >"$KZ_RESULT/screen.xwd" 2>/dev/null; then echo "screenshot: screen.xwd"
else echo "no screenshot tool on this VM (gnome-screenshot, import, xwd)"; fi
uptime
exit 0
