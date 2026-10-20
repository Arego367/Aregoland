#!/bin/bash
# The two Apple apps side by side, both driven from inside the page
# (DebugDriver.swift) and both started fresh (in-memory data, so nothing stays
# on either device but test accounts on the server):
#   apple-pair                         pairing (3375cc): the Mac makes an account,
#                                      the iPhone joins it (pairhost / pairjoin)
#   apple-pair <mac> <iphone>          any two scenarios, e.g. chathost chatguest (3375cd)
#   apple-pair filehost fileguest      files both ways (3435f): text, a ~5 KB picture and
#                                      a ~1 MB photo each way, then both devices' probes
#                                      (Zustellung, Chat-Versand, Verbindung) as KZDIAG lines;
#                                      red unless every file got its receipt
# Every value one side prints (`KZVAL <key> <value>`) is handed to the other:
# to the Mac on 127.0.0.1:47391 (the Mac app's container is not ours to write),
# to the iPhone as a file copied into the app's Documents.
# Back come both KZ logs and result/iphone-pair.png; green only when both
# sides end with KZDRIVE ok.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; exit 2; }
debug_builds "$udid"

work=$(mktemp -d)
mac_log=$work/mac.log phone_log=$work/phone.log
echo '{}' >"$work/kz-input.json"
python3 -m http.server 47391 --bind 127.0.0.1 --directory "$work" >/dev/null 2>&1 &
server=$!
pkill -x Aregoland 2>/dev/null || true
open -n -a "$DERIVED/mac/Build/Products/Debug/Aregoland.app" --stdout "$mac_log" --stderr "$mac_log" \
	--args -KZFresh YES -KZDrive "${1:-pairhost}"
xcrun devicectl device process launch --console --terminate-existing --device "$udid" eu.aregoland.app -- \
	-KZFresh YES -KZDrive "${2:-pairjoin}" >"$phone_log" 2>&1 &
phone=$!

# every KZVAL of one side, as JSON for the other (the device console ends lines with \r\n)
vals() { sed -n 's/^KZVAL \([A-Za-z]*\) \(.*\)$/\1\t\2/p' "$1" 2>/dev/null | tr -d '\r' | python3 -c 'import json,sys; print(json.dumps(dict(l.rstrip("\n").split("\t",1) for l in sys.stdin if "\t" in l)))'; }
to_mac='{}' to_phone='{}'
for _ in $(seq 1 600); do
	v=$(vals "$phone_log")
	if [ "$v" != "$to_mac" ]; then
		echo "$v" >"$work/kz-input.json"; to_mac=$v; echo "job: handed to the Mac: $(echo "$v" | python3 -c 'import json,sys; print(",".join(json.load(sys.stdin)))')"
	fi
	v=$(vals "$mac_log")
	if [ "$v" != "$to_phone" ] && [ "$v" != '{}' ]; then
		echo "$v" >"$work/phone-input.json"
		xcrun devicectl device copy to --device "$udid" --domain-type appDataContainer \
			--domain-identifier eu.aregoland.app --source "$work/phone-input.json" \
			--destination Documents/kz-input.json >/dev/null 2>&1
		to_phone=$v; echo "job: handed to the iPhone: $(echo "$v" | python3 -c 'import json,sys; print(",".join(json.load(sys.stdin)))')"
	fi
	grep -q '^KZDRIVE' "$mac_log" && grep -q '^KZDRIVE' "$phone_log" && break
	grep -q '^KZDRIVE fail' "$mac_log" "$phone_log" && break
	sleep 1
done
sleep 2
echo "— Mac (existing device)"; grep -E '^KZ' "$mac_log" | grep -vE '^KZVAL (deviceId|pushRegister|contactCode|alId|otherAlId) ' || tail -20 "$mac_log"
echo "— iPhone (joining device)"; grep -E '^KZ' "$phone_log" | grep -vE '^KZVAL (deviceId|pushRegister|contactCode|alId|otherAlId) ' || tail -20 "$phone_log"
xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-pair.png" 2>&1 | tail -1 || true
kill "$phone" "$server" 2>/dev/null || true
pkill -x Aregoland 2>/dev/null || true
ok=0
grep -q '^KZDRIVE ok' "$mac_log" && grep -q '^KZDRIVE ok' "$phone_log" && ok=1
# 3435f: the files' receipts, read from each SENDER's own Zustellung probe
receipts() { # log → "<with receipt> <files sent>"
	local sent got
	sent=$(grep -c '^KZFILE ' "$1" || true)
	# the receipt line is „#<n> Datei (file) → <i>/<n> Quittung  <how>nach <ms>" (delivery-diag.ts)
	got=$(tr -d '\r' <"$1" | grep -cE '^KZDIAG delivery [0-9:.]+ #[0-9]+ [^ ]+ \(file\) → [0-9]+/[0-9]+ Quittung  ' || true)
	echo "$got $sent"
}
if [ "${1:-}" = filehost ]; then
	read -r mac_got mac_sent <<<"$(receipts "$mac_log")"
	read -r phone_got phone_sent <<<"$(receipts "$phone_log")"
	echo "files Mac → iPhone: $mac_got of $mac_sent with receipt"
	echo "files iPhone → Mac: $phone_got of $phone_sent with receipt"
	{ [ "$mac_sent" -ge 2 ] && [ "$mac_got" -ge "$mac_sent" ] && [ "$phone_sent" -ge 2 ] && [ "$phone_got" -ge "$phone_sent" ]; } || ok=0
fi
rm -rf "$work"
[ "$ok" -eq 1 ] && echo "${1:-pairing}: green" || { echo "${1:-pairing}: red"; exit 4; }
