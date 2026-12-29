#!/bin/bash
# Start the Linux test app for a role (3653ar, card 0.130):
#
#   kz-device linux start <folder> start-test-app <role>
#
# ~/Applications/aregoland-test.AppImage (install-linux <run> test) is ended if
# it runs and started anew as `--einrichten <role>`: its page walks the first
# start by itself (language, welcome, a new account at the role's level) and
# takes the role (testmode/setup-drive.ts). Free the role on the KZ first if
# another device holds it (`kz-host action app dev-testrolle freigeben <role>`).
# Then the role's rows show in /api/testgeraete within a few minutes.
set -u
role=${1:-}
[[ "$role" =~ ^[a-z][a-z0-9-]{0,29}$ ]] || { echo "usage: start-test-app <role> (kind, elternteil, freund, grosseltern, kind2)"; exit 2; }
app=$HOME/Applications/aregoland-test.AppImage
[ -x "$app" ] || { echo "no $app - install-linux <run> test first"; exit 2; }
# 3653bj: the app itself runs from the AppImage's mount (/tmp/.mount_…/usr/bin/
# aregoland-desktop), not under the AppImage's path — `pkill -f "$app"` left it
# running, the new start found the single-instance port taken and ended, and the
# old window stayed. Every process whose APPIMAGE is this file is ended.
ours() {
	local p
	for p in $(pgrep -u "$(id -u)" 2>/dev/null); do
		grep -qx "APPIMAGE=$app" <<<"$(tr '\0' '\n' <"/proc/$p/environ" 2>/dev/null)" && echo "$p"
	done
	pgrep -f "$app" 2>/dev/null
}
old=$(ours | sort -u)
if [ -n "$old" ]; then
	echo "ending the running test app: $(echo $old)"
	kill $old 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do [ -z "$(ours)" ] && break; sleep 1; done
	left=$(ours | sort -u)
	[ -n "$left" ] && { kill -9 $left 2>/dev/null; sleep 2; }
fi
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}
# 3702m: the VM has no sound card - WebKit found „no device amongst 0 devices"
# and kind2 could answer no call. PipeWire gets a silent virtual microphone:
# a drop-in for every later start of PipeWire (a reboot), and the same node at
# once for the PipeWire running now (object.linger keeps it after pw-cli ends).
if command -v pw-cli >/dev/null; then
	export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
	mic='{ factory.name=support.null-audio-sink node.name=kz-mic node.description="KZ Testmikrofon" media.class=Audio/Source/Virtual audio.position=[FL FR] object.linger=true }'
	conf=$HOME/.config/pipewire/pipewire.conf.d/kz-testmikrofon.conf
	[ -f "$conf" ] || { mkdir -p "$(dirname "$conf")" && printf 'context.objects = [\n  { factory = adapter args = %s }\n]\n' "$mic" >"$conf"; }
	grep -q 'node.name = "kz-mic"' <<<"$(pw-cli ls Node 2>/dev/null)" || pw-cli create-node adapter "$mic" >/dev/null 2>&1
	grep -q 'node.name = "kz-mic"' <<<"$(pw-cli ls Node 2>/dev/null)" && echo "microphone: KZ Testmikrofon (virtual, silent)" || echo "microphone: the virtual one could not be made - calls cannot be answered here"
fi
# 3702: after an hour and a half of the loop WebKit's web process aborted with
# „Too many open files" at the soft limit of 1024 - the app gets the hard limit
ulimit -n "$(ulimit -Hn)" 2>/dev/null
# 4322: a start overwrote the log of the run before it — the silence 13:45–16:36Z
# on 03.11 had no readable end. The last run's log is kept as aregoland-test.log.prev,
# with how it ended (still running and ended here, or already gone).
log=$HOME/Applications/aregoland-test.log
if [ -f "$log" ]; then
	{ cat "$log"; echo "--- start-test-app $(date -u '+%F %TZ'): $([ -n "$old" ] && echo "this run was still going and was ended" || echo "this run was already gone (last line $(date -u -r "$log" '+%F %TZ'))")"; } >"$log.prev"
fi
# 7207: a unit of its own, so a memory shortage ends the app and not the session
run=$HOME/kz/app-run.sh; [ -x "$run" ] || run=env
setsid nohup "$run" "$app" --einrichten "$role" >"$HOME/Applications/aregoland-test.log" 2>&1 < /dev/null &
sleep 5
[ -n "$(ours)" ] || { echo "the test app did not start:"; tail -20 "$HOME/Applications/aregoland-test.log"; exit 1; }
echo "test app started for role $role (pids $(ours | sort -u | tr '\n' ' ')); its page sets itself up within a few minutes"
# 3653bf: the shell's own lines after a minute — where the window went, whether dev's page reached it.
sleep 60
echo "--- the test app's log (~/Applications/aregoland-test.log):"
tail -40 "$HOME/Applications/aregoland-test.log"
