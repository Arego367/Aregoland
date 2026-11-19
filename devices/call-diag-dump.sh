#!/bin/bash
# The call diagnostics of the iPhone's test app over the cable (cover sheet 5060).
# The page's opt-in recording „Anruf-Diagnose" cannot be read off the device as
# a file: localStorage lies sealed in the device vault (0.88 — no key names, no
# values; 5060o/5060s found nothing for that reason). Since 5060z every line of
# the recording also goes to the shell's device log as `AregoPage call <line>`
# (call-diagnostics.ts → log_line), so this job starts the iPhone's test app with
# its console held for [minutes] (default 4) and keeps those lines with the Mac's
# time (test app only: the store bundle writes no such lines, 5104). Meanwhile the tester runs the call on the devices. Read only: nothing is
# changed; the app restarts once at the start (devicectl --terminate-existing)
# and once at the end (the plain way, as `apple-testworld bgwake` does).
# Caveat: a console held by devicectl may change how iOS treats the app.
#   call-diag-dump [minutes]   → result/call-diag-iphone.txt (the whole console is deleted after the grep)
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
. "$KZ_SRC/devices/apple-common.sh"
minutes=${1:-4}
case "$minutes" in ''|*[!0-9]*) echo "error: minutes must be a number"; exit 2 ;; esac
bundle=eu.aregoland.app.test
udid=$(iphone_id)
[ -n "$udid" ] || { echo "no iPhone on the cable"; xcrun devicectl list devices; exit 2; }
log=$KZ_RESULT/iphone-console.log
xcrun devicectl device process launch --console --terminate-existing --device "$udid" "$bundle" 2>&1 |
	while IFS= read -r line; do printf '%s %s\n' "$(date +%H:%M:%S)" "$(printf '%s' "$line" | tr -d '\r')"; done >"$log" &
phone=$!
echo "call-diag-dump: test app started with its console at $(date +%H:%M:%S) — $minutes min for the call"
sleep $((minutes * 60))
kill "$phone" 2>/dev/null || true
sleep 2
# 5060be: also the shell's own screen-share lines (`AregoScreen …`: sheet, start, small window) —
# technical steps like the call lines, no content.
grep -E 'AregoPage call |AregoScreen ' "$log" >"$KZ_RESULT/call-diag-iphone.txt" || true
echo "call-diag-dump: $(wc -l <"$KZ_RESULT/call-diag-iphone.txt") call and share lines (Mac time)"
tail -120 "$KZ_RESULT/call-diag-iphone.txt"
# 5104: the whole console is not kept — only the call lines go out with the result
rm -f "$log"
# the console's end ended the app — start it again the plain way
xcrun devicectl device process launch --terminate-existing --device "$udid" "$bundle" 2>&1 | tail -1
exit 0
