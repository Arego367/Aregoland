#!/bin/bash
# The second, free Linux dev app for checks (5375j, card 4 P86):
#
#   kz-device linux start <folder> install-linux <run> checkapp   (a seat build with the kind linux-test)
#   kz-device linux start <folder> start-check-app [fresh|stop]
#
# ~/Applications/aregoland-checkapp.AppImage is the TEST app's AppImage (it
# shows dev's page), started as `--check-instance` beside kind2's test app,
# never instead of it: its own single-instance place, its own window
# „Aregoland Check" (the hand: --app aregoland-checkapp) and its own profile in
# ~/checkapp (XDG_DATA_HOME, XDG_CONFIG_HOME, XDG_CACHE_HOME, XDG_STATE_HOME
# point there — the shell refuses to start on the default profile, which is
# kind2's). It takes no role: its shell answers the page's `get_world` with
# `check`, not `test` (5375n), so the page is dev's plain playground — no role
# pick — for a fresh check account walked by the hand.
#   fresh   the profile goes first — a new device, a new check account
#   stop    ends the check app; its profile stays
# Log: ~/Applications/aregoland-checkapp.log. The microphone is the VM's
# virtual „KZ Testmikrofon" (start-test-app.sh makes it, 3702m).
set -u
app=$HOME/Applications/aregoland-checkapp.AppImage
profile=$HOME/checkapp
log=$HOME/Applications/aregoland-checkapp.log
what=${1:-}
[[ "$what" =~ ^(|fresh|stop)$ ]] || { echo "usage: start-check-app [fresh|stop]"; exit 2; }
ours() {
	local p
	for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
		grep -qx "APPIMAGE=$app" <<<"$(tr '\0' '\n' <"/proc/$p/environ" 2>/dev/null)" && echo "$p"
	done
	pgrep -f "$app" 2>/dev/null
}
old=$(ours | sort -u)
if [ -n "$old" ]; then
	echo "ending the running check app: $(echo $old)"
	kill $old 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do [ -z "$(ours)" ] && break; sleep 1; done
	left=$(ours | sort -u)
	[ -n "$left" ] && { kill -9 $left 2>/dev/null; sleep 2; }
fi
[ "$what" = stop ] && { echo "check app ended; its profile stays in $profile"; exit 0; }
[ -x "$app" ] || { echo "no $app - install-linux <run> checkapp first"; exit 2; }
if [ "$what" = fresh ]; then
	rm -rf "$profile"
	echo "profile $profile removed - a fresh check account"
fi
mkdir -p "$profile"/{data,config,cache,state}
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
export XDG_DATA_HOME=$profile/data XDG_CONFIG_HOME=$profile/config XDG_CACHE_HOME=$profile/cache XDG_STATE_HOME=$profile/state
if command -v pw-cli >/dev/null; then
	grep -q 'node.name = "kz-mic"' <<<"$(pw-cli ls Node 2>/dev/null)" && echo "microphone: KZ Testmikrofon (virtual, silent)" \
		|| echo "microphone: no KZ Testmikrofon - start-test-app kind2 makes it; calls cannot be answered here until then"
fi
ulimit -n "$(ulimit -Hn)" 2>/dev/null
# 7207: a unit of its own (memory), ended after 4 h at the latest; linux-keeper ends it earlier, 45 min after the last use
run=$HOME/kz/app-run.sh; [ -x "$run" ] || run=env
KZ_APP_MAX=4h setsid nohup "$run" "$app" --check-instance >"$log" 2>&1 < /dev/null &
sleep 8
[ -n "$(ours)" ] || { echo "the check app did not start:"; tail -20 "$log"; exit 1; }
echo "check app started (pids $(ours | sort -u | tr '\n' ' ')), profile $profile; the hand reaches it as --app aregoland-checkapp"
tail -15 "$log"
