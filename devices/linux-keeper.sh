#!/bin/bash
# The Linux VM's desktop survives a memory shortage (7207; since 7415 without the
# Tauri apps, which are retired — the VM is for checks in Firefox and Chrome):
#
#   kz-device linux job linux-keeper install   lays everything below (again after rebuilding the VM)
#   kz-device linux job linux-keeper state     looks only
#   kz-device linux job linux-keeper remove    takes it all away again
#   kz-device linux job linux-keeper retire    the retired apps end and no longer start
#                                              with the desktop; their files and data stay
#
# 1. systemd-oomd no longer watches the whole user session (Ubuntu's default:
#    at 50 % pressure it ended init.scope, that is the session's own manager).
# 2. gdm logs `test` in again 10 s after a session ended. AutomaticLogin alone
#    works once per boot; after that the greeter stayed.
set -u
DIR=$HOME/kz
UNITS=$HOME/.config/systemd/user
AUTOSTART=$HOME/.config/autostart
OOMD=/etc/systemd/system/user@.service.d/90-kz-session.conf
GDM=/etc/gdm3/custom.conf
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}

# the processes of any Aregoland AppImage (an app runs from its mount, so by APPIMAGE)
app_pids() {
	local p
	for p in $(pgrep -u "$(id -u)"); do
		{ tr '\0' '\n' <"/proc/$p/environ"; } 2>/dev/null | grep -q "^APPIMAGE=.*/aregoland-.*\.AppImage$" && echo "$p"
	done
}
# what 7207 laid to keep the apps running
drop_round() {
	systemctl --user disable --now kz-linux-keeper.timer 2>/dev/null
	rm -f "$UNITS"/kz-linux-keeper.* "$DIR/app-run.sh" "$DIR/linux-keeper.sh" "$DIR/linux-keeper.missed"
	local s
	for s in app-gnome-AregolandTest-.scope.d app-gnome-AregolandDesktop-.scope.d; do rm -f "$UNITS/$s/kz-memory.conf"; rmdir "$UNITS/$s" 2>/dev/null; done
	systemctl --user daemon-reload
}

case "${1:-}" in
install)
	set -e
	sudo -n mkdir -p "$(dirname "$OOMD")"
	printf '# 7207: never end the whole session for memory\n[Service]\nManagedOOMMemoryPressure=auto\n' | sudo -n tee "$OOMD" >/dev/null
	[ -f "$GDM.before-7207" ] || sudo -n cp -p "$GDM" "$GDM.before-7207"
	grep -q '^TimedLoginEnable=true' "$GDM" || sudo -n sed -i '/^TimedLogin/d; /^\[daemon\]/a TimedLoginEnable=true\nTimedLogin=test\nTimedLoginDelay=10' "$GDM"
	sudo -n systemctl daemon-reload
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
	echo "Aregoland apps running: $(app_pids | wc -l) processes; started with the desktop: $(grep -lsi 'aregoland-.*AppImage' "$AUTOSTART"/*.desktop | xargs -r -n1 basename | tr '\n' ' ')"
	free -m
	;;
retire)
	drop_round
	for f in $(grep -lsi 'aregoland-.*AppImage' "$AUTOSTART"/*.desktop); do mv "$f" "$f.retired-7415"; echo "no longer started with the desktop: $(basename "$f")"; done
	p=$(app_pids); [ -z "$p" ] || kill $p 2>/dev/null
	for _ in 1 2 3 4 5 6 7 8 9 10; do [ -z "$(app_pids)" ] && break; sleep 1; done
	p=$(app_pids); [ -z "$p" ] || kill -9 $p 2>/dev/null
	bash "$0" state
	;;
remove)
	drop_round
	sudo -n rm -f "$OOMD"
	[ -f "$GDM.before-7207" ] && sudo -n mv "$GDM.before-7207" "$GDM"
	sudo -n systemctl daemon-reload
	echo "removed"
	;;
*) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
