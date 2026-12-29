#!/bin/bash
# Start an app on the Linux VM as a unit of its own (7207):
#
#   app-run.sh <AppImage> [arg…]     KZ_APP_MAX=4h: ended after that time at the latest
#
# Laid as ~/kz/app-run.sh by `linux-keeper install`. An app started from a job
# used to run in the job's ssh session, out of systemd-oomd's reach: when memory
# ran short, oomd could only end the desktop session itself (three times on
# 29.12.2026). In a scope of its own with ManagedOOMMemoryPressure=kill the app
# that is short of memory goes, never the session. The limits (the same as in
# linux-keeper.sh) hold one that runs away before it hurts the others. It stays in the foreground
# like the app itself - the caller puts it in the background.
max=${KZ_APP_MAX:-}
unset KZ_APP_MAX
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
if systemctl --user show-environment >/dev/null 2>&1; then
	exec systemd-run --user --scope --quiet --collect \
		--unit="kz-app-$(basename "$1" .AppImage)-$(date +%s%N)" \
		-p ManagedOOMMemoryPressure=kill -p ManagedOOMMemoryPressureLimit=50% \
		-p MemoryMax=1800M -p MemorySwapMax=1G -p OOMPolicy=continue \
		${max:+-p RuntimeMaxSec="$max"} -- "$@"
fi
echo "app-run: no user manager - the app runs without a unit of its own" >&2
exec "$@"
