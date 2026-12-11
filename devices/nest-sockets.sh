#!/bin/bash
# Read only (6252): a Nest unit's TCP sockets and its line's last journal lines —
# which hang keeps its line down (connect never opened, auth never answered).
#   kz-device nest start <folder> nest-sockets [unit]   (default aregoland-nest3)
# A test tool, never shipped.
set -uo pipefail
S="sudo -n"
u=${1:-aregoland-nest3}
[[ "$u" =~ ^aregoland-nest[23]?$ ]] || { echo "nest-sockets: unit aregoland-nest|aregoland-nest2|aregoland-nest3"; exit 2; }
pid=$($S systemctl show -p MainPID --value "$u")
echo "$u active=$($S systemctl is-active "$u") pid=$pid since=$($S systemctl show -p ActiveEnterTimestamp --value "$u")"
echo "— version: $(cat "$($S systemctl show -p WorkingDirectory --value "$u")/nest/version.json" 2>/dev/null)"
echo "— TCP sockets of pid $pid (ss -tnpoi):"
$S ss -tnpoi 2>/dev/null | grep -A1 "pid=$pid," || echo "  (none)"
echo "— server URLs in its env:"
$S grep -E '_URL=' /etc/"$u".env 2>/dev/null || echo "  (none)"
echo "— last [nest-line] lines:"
$S journalctl -u "$u" -n 20000 --no-pager -o short-iso 2>/dev/null | grep -F '[nest-line]' | tail -n 15
echo "— last 10 journal lines:"
$S journalctl -u "$u" -n 10 --no-pager -o short-iso 2>/dev/null
true
