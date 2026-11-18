#!/bin/bash
# The call diagnostics of the two Apple test apps (cover sheet 5060n): the
# page's opt-in recording „Anruf-Diagnose" (call-diagnostics.ts, localStorage
# key aregoland_call_diag*) read off the iPhone's test app (its data container,
# copied with devicectl — the test app is development-signed) and off the Mac's
# test app (its sandbox container), so a check needs no reading of the screen.
# Read only: nothing on either device is changed, no app is ended. The lines are
# content-free by design (technical steps, shortened ids) — the same text the
# page's „Diagnose jetzt senden" carries.
#   call-diag-dump            both devices → result/call-diag-iphone.txt, result/call-diag-mac.txt
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
. "$KZ_SRC/devices/apple-common.sh"

# Every localStorage file under a WebKit folder: the rows whose key names the call
# recording, the JSON entries as „HH:MM:SS.mmm ev detail" lines (UTC and local).
dump() { # $1 folder, $2 out file
	python3 - "$1" "$2" <<'PY'
import datetime, json, os, sqlite3, sys
root, out = sys.argv[1], sys.argv[2]
lines = []
for d, _, files in os.walk(root):
    for f in files:
        if not f.endswith(('.sqlite3', '.localstorage')):
            continue
        p = os.path.join(d, f)
        try:
            db = sqlite3.connect('file:' + p + '?mode=ro', uri=True)
            rows = db.execute('SELECT key, value FROM ItemTable').fetchall()
        except Exception as e:
            lines.append(f'(unreadable {p}: {e})')
            continue
        for key, value in rows:
            k = key if isinstance(key, str) else bytes(key).decode('utf-16-le', 'replace')
            if 'aregoland_call_diag' not in k:
                continue
            raw = bytes(value).decode('utf-16-le', 'replace') if isinstance(value, (bytes, memoryview)) else str(value)
            lines.append(f'== {k}  ({p.replace(root, "")})')
            try:
                entries = json.loads(raw)
            except Exception:
                lines.append(raw[:2000])
                continue
            if not isinstance(entries, list):
                lines.append(raw[:2000])
                continue
            for e in entries:
                t = datetime.datetime.fromtimestamp(e.get('t', 0) / 1000, datetime.timezone.utc)
                lines.append(f"{t:%m-%d %H:%M:%S.%f}"[:-3] + 'Z  ' + str(e.get('ev', '')) + ('  ' + str(e['d']) if e.get('d') else ''))
open(out, 'w').write('\n'.join(lines) + '\n')
print(f'{out}: {len(lines)} lines')
PY
}

udid=$(iphone_id)
if [ -n "$udid" ]; then
	work=$(mktemp -d)
	xcrun devicectl device copy from --device "$udid" --domain-type appDataContainer \
		--domain-identifier eu.aregoland.app.test --source Library/WebKit --destination "$work/iphone" 2>&1 | tail -3
	dump "$work/iphone" "$KZ_RESULT/call-diag-iphone.txt"
	rm -rf "$work"
else
	echo "no iPhone on the cable"
fi
mac="$HOME/Library/Containers/eu.aregoland.app.test/Data/Library/WebKit"
if [ -d "$mac" ]; then
	dump "$mac" "$KZ_RESULT/call-diag-mac.txt"
else
	echo "no Mac test app container at $mac"
fi
tail -60 "$KZ_RESULT"/call-diag-*.txt 2>/dev/null
exit 0
