#!/bin/bash
# A reason for „Braucht deine Aufmerksamkeit" on the Nest-Test VM's FIRST Nest
# (aregoland-nest, port 8765, paired to the Linux VM's live account, 4237) —
# for walking card 10 P239 (5561g: the notice „Dein Nest braucht deine
# Aufmerksamkeit") and P235/P238 without a hand on the VM.
#
# The reason used is „Neustart nötig" (5352): the root updater reads
# /run/reboot-required on every run (`gatherHostReal`, nest-updater.js) and
# writes `host.reboot` into its status.json, which /nest/settings hands the app.
# Nothing else of the Nest is touched: no pairing, no data, no version. The VM
# is NOT rebooted — the file only says a reboot would be due.
#
#   kz-device nest start <folder> nest-reason on
#       touch /run/reboot-required, run aregoland-nest-update.service once.
#       SEE: status.json host.reboot true. In the app (Linux VM, live account)
#       the Nest's box shows „Neustart nötig" within the next sync minute.
#   kz-device nest start <folder> nest-reason off
#       remove the file, run the unit. SEE: host.reboot false — the reason is
#       gone, the notice closes. A later `on` counts as a NEW reason again.
#   kz-device nest start <folder> nest-reason status
#       the file, status.json's host block, the updater's last journal lines.
#
# /run is a tmpfs: a real reboot of the VM ends the reason by itself.
# Runs as the VM's job user `test`, which has sudo (4237o). A test tool, never
# shipped (3273c).
set -euo pipefail
S="sudo -n"
FLAG=/run/reboot-required
STATUS=/var/lib/aregoland-nest-update/status.json
UNIT=aregoland-nest-update.service

say() { echo "== $*"; }

host_block() {
	$S node -e 'try{const s=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(JSON.stringify(s.host??null))}catch(e){console.log("(unreadable: "+e.message+")")}' "$STATUS"
}

run_updater() {
	say "running $UNIT once"
	$S systemctl start "$UNIT" || say "the unit ended non-zero (see journal below)"
}

show() {
	say "$FLAG: $($S test -e "$FLAG" && echo present || echo absent)"
	say "status.json host: $(host_block)"
	say "updater journal (last 8):"; $S journalctl -u "$UNIT" -n 8 --no-pager -o short-iso 2>/dev/null || true
}

case "${1:-status}" in
	on)
		$S touch "$FLAG"
		run_updater
		show
		$S node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit(s.host&&s.host.reboot===true?0:1)' "$STATUS" \
			|| { echo "error: host.reboot is not true after the run"; exit 1; }
		say "reason on: the app's box should show „Neustart nötig“ within a minute"
		;;
	off)
		$S rm -f "$FLAG"
		run_updater
		show
		say "reason off"
		;;
	status) show ;;
	*) echo "usage: nest-reason on|off|status"; exit 2 ;;
esac
