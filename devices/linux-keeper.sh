#!/bin/bash
# The Linux VM comes back by itself after a memory shortage, and no check app
# stays behind (7207):
#
#   kz-device linux job linux-keeper install   lays everything below (again after rebuilding the VM)
#   kz-device linux job linux-keeper state     looks only
#   kz-device linux job linux-keeper remove    takes it all away again
#
# 1. systemd-oomd no longer watches the whole user session (Ubuntu's default:
#    at 50 % pressure it ended init.scope, that is the session's own manager).
#    Each app is watched on its own instead: the desktop's autostarted ones by a
#    drop-in for their scopes, the ones a job starts by ~/kz/app-run.sh. Each
#    has at most 1.8 GB and 1 GB of swap (an app needs 0.5 to 0.7 GB), so one
#    that runs away is ended alone and does not drag the others down.
# 2. gdm logs `test` in again 10 s after a session ended. AutomaticLogin alone
#    works once per boot; after that the greeter stayed.
# 3. A round every 2 minutes (user timer kz-linux-keeper): the test app missing
#    in two rounds in a row is started again, unless pause-test holds it; a
#    check app is ended when nobody used the VM's hand or ran a job for 45 min.
#    Log: ~/kz/linux-keeper.log
set -u
DIR=$HOME/kz
UNITS=$HOME/.config/systemd/user
TEST=$HOME/Applications/aregoland-test.AppImage
CHECK=$HOME/Applications/aregoland-checkapp.AppImage
LOG=$DIR/linux-keeper.log
MISSED=$DIR/linux-keeper.missed
PAUSE=$DIR/hand/test-pause.json # linux_hand.py, pause-test
QUIET_MIN=${KZ_QUIET_MIN:-45}
OOMD=/etc/systemd/system/user@.service.d/90-kz-session.conf
GDM=/etc/gdm3/custom.conf
SCOPES="app-gnome-AregolandTest-.scope.d app-gnome-AregolandDesktop-.scope.d"
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
# 7207: the session names its display - :0 after a boot, :1 after a new login
DISPLAY=${DISPLAY:-$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')}
export DISPLAY=${DISPLAY:-:0}

pids_of() {
	local p
	for p in $(pgrep -u "$(id -u)"); do
		grep -qxF "APPIMAGE=$1" <<<"$({ tr '\0' '\n' <"/proc/$p/environ"; } 2>/dev/null)" && echo "$p"
	done
}
note() { echo "$(date -u '+%F %TZ') $*" | tee -a "$LOG"; }
end_app() {
	local left
	kill $(pids_of "$1") 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do [ -z "$(pids_of "$1")" ] && return; sleep 1; done
	left=$(pids_of "$1"); [ -z "$left" ] || kill -9 $left 2>/dev/null
}
# when somebody last used the VM: a hand's command, a job, the check app's own start
last_use() {
	local newest since main
	[ -f "$DIR/runner.lock/current" ] && { date +%s; return; }
	newest=$(ls "$DIR/runs" 2>/dev/null | sort | tail -1)
	main=$(pids_of "$CHECK" | head -1)
	since=$(( $(date +%s) - $(ps -o etimes= -p "${main:-0}" 2>/dev/null || echo 0) ))
	{ stat -c %Y "$DIR/hand/linux.log" "$DIR/runs/$newest/state" 2>/dev/null; echo "$since"; } | sort -n | tail -1
}

round() {
	local quiet
	# no desktop, no app: gdm brings the session back first
	pgrep -u "$(id -u)" -x gnome-shell >/dev/null || exit 0
	if [ -n "$(pids_of "$CHECK")" ]; then
		quiet=$(( ($(date +%s) - $(last_use)) / 60 ))
		[ "$quiet" -lt "$QUIET_MIN" ] || { end_app "$CHECK"; note "check app ended: the VM was not used for $quiet min"; }
	fi
	if [ ! -x "$TEST" ] || [ -f "$PAUSE" ] || [ -n "$(pids_of "$TEST")" ]; then rm -f "$MISSED"; exit 0; fi
	# start-test-app and an app's own restart are a gap of seconds, not two rounds
	[ -f "$MISSED" ] || { touch "$MISSED"; exit 0; }
	rm -f "$MISSED"
	ulimit -n "$(ulimit -Hn)" 2>/dev/null
	echo "--- linux-keeper $(date -u '+%F %TZ'): the test app was gone, started again" >>"${TEST%.AppImage}.log"
	setsid nohup "$DIR/app-run.sh" "$TEST" >>"${TEST%.AppImage}.log" 2>&1 </dev/null &
	sleep 10
	[ -n "$(pids_of "$TEST")" ] && note "test app was gone, started again" || note "test app was gone and did NOT start - see ${TEST%.AppImage}.log"
}

case "${1:-}" in
round) round ;;
install)
	set -e
	install -m 755 "$KZ_SRC/devices/linux-app-run.sh" "$DIR/app-run.sh"
	install -m 755 "$KZ_SRC/devices/linux-keeper.sh" "$DIR/linux-keeper.sh"
	mkdir -p "$UNITS"
	printf '[Unit]\nDescription=Keeps the Linux test VM going (7207)\n[Service]\nType=oneshot\nExecStart=%s round\n' "$DIR/linux-keeper.sh" >"$UNITS/kz-linux-keeper.service"
	printf '[Unit]\nDescription=Keeps the Linux test VM going (7207)\n[Timer]\nOnStartupSec=3min\nOnUnitActiveSec=2min\n[Install]\nWantedBy=timers.target\n' >"$UNITS/kz-linux-keeper.timer"
	for s in $SCOPES; do
		mkdir -p "$UNITS/$s"
		printf '[Scope]\nManagedOOMMemoryPressure=kill\nManagedOOMMemoryPressureLimit=50%%\nMemoryMax=1800M\nMemorySwapMax=1G\nOOMPolicy=continue\n' >"$UNITS/$s/kz-memory.conf"
	done
	sudo -n mkdir -p "$(dirname "$OOMD")"
	printf '# 7207: never end the whole session for memory; each app is watched on its own\n[Service]\nManagedOOMMemoryPressure=auto\n' | sudo -n tee "$OOMD" >/dev/null
	[ -f "$GDM.before-7207" ] || sudo -n cp -p "$GDM" "$GDM.before-7207"
	grep -q '^TimedLoginEnable=true' "$GDM" || sudo -n sed -i '/^TimedLogin/d; /^\[daemon\]/a TimedLoginEnable=true\nTimedLogin=test\nTimedLoginDelay=10' "$GDM"
	sudo -n systemctl daemon-reload
	systemctl --user daemon-reload
	systemctl --user enable kz-linux-keeper.timer
	systemctl --user restart kz-linux-keeper.timer
	# gdm reads its file only at its start; the restart ends the session once
	if [ "$(stat -c %Y "$GDM")" -gt "$(date -d "$(systemctl show gdm -P ActiveEnterTimestamp)" +%s)" ]; then
		echo "gdm restarted for its new settings - the desktop comes back in half a minute"
		sudo -n systemctl restart gdm
	fi
	echo "installed"
	bash "$0" state
	;;
state)
	echo "session watched as a whole by oomd: $(systemctl show "user@$(id -u).service" -P ManagedOOMMemoryPressure) (auto = no)"
	echo "gdm: $(grep -E '^(Automatic|Timed)Login' "$GDM" | tr '\n' ' ')"
	systemctl --user list-timers kz-linux-keeper.timer --no-pager | sed -n 1,2p
	for a in "$TEST" "$CHECK" "$HOME/Applications/aregoland-check.AppImage"; do
		p=$(pids_of "$a" | head -1)
		echo "$(basename "$a"): $([ -n "$p" ] && echo "runs in $(sed 's/.*\///' "/proc/$p/cgroup")" || echo "does not run")"
	done
	echo "oomd watches: $(oomctl | sed -n 's/^[[:space:]]*Path: .*\///p' | tr '\n' ' ')"
	free -m; tail -15 "$LOG" 2>/dev/null
	;;
remove)
	systemctl --user disable --now kz-linux-keeper.timer
	rm -f "$UNITS"/kz-linux-keeper.* "$DIR/app-run.sh" "$DIR/linux-keeper.sh" "$MISSED"
	for s in $SCOPES; do rm -f "$UNITS/$s/kz-memory.conf"; rmdir "$UNITS/$s" 2>/dev/null; done
	sudo -n rm -f "$OOMD"
	[ -f "$GDM.before-7207" ] && sudo -n mv "$GDM.before-7207" "$GDM"
	sudo -n systemctl daemon-reload; systemctl --user daemon-reload
	echo "removed"
	;;
*) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
