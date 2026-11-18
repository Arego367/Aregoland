#!/bin/bash
# The call diagnostics of the two Apple test apps (cover sheet 5060n): the
# page's opt-in recording „Anruf-Diagnose" (call-diagnostics.ts, localStorage
# key aregoland_call_diag*) read off the iPhone's test app (its data container,
# copied with devicectl — the test app is development-signed) and off the Mac's
# test app (its sandbox container), so a check needs no reading of the screen.
# Read only: nothing on either device is changed, no app is ended. The lines are
# content-free by design (technical steps, shortened ids) — the same text the
# page's „Diagnose jetzt senden" carries.
#   call-diag-dump            both devices → result/call-diag-iphone.txt, result/call-diag-mac<n>.txt,
#                             and beside each the names and sizes of the files searched (*-tree.txt)
set -uo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
. "$KZ_SRC/devices/apple-common.sh"

# Every file under a WebKit folder that carries the key's bytes (UTF-16 or UTF-8):
# SQLite files are copied with their -wal/-shm beside them and opened as copies
# (so writes not yet checkpointed count), every ItemTable row whose key names the
# call recording is printed as „MM-DD HH:MM:SS.mmmZ ev detail" lines. 5060r: the
# first run found nothing — so the tree's names (not contents) go to the log too.
dump() { # $1 folder, $2 out file
	python3 - "$1" "$2" <<'PY'
import datetime, json, os, shutil, sqlite3, sys, tempfile
root, out = sys.argv[1], sys.argv[2]
KEY = 'aregoland_call_diag'
needles = (KEY.encode('utf-16-le'), KEY.encode())
lines, tree = [], []
tmp = tempfile.mkdtemp()
for d, _, files in os.walk(root):
    for f in files:
        p = os.path.join(d, f)
        try:
            size = os.path.getsize(p)
        except OSError:
            continue
        tree.append(f'{size:>10}  {p.replace(root, "")}')
        if f.endswith(('-wal', '-shm')) or size > 64 * 1024 * 1024:
            continue
        try:
            blob = open(p, 'rb').read()
            wal = open(p + '-wal', 'rb').read() if os.path.exists(p + '-wal') else b''
        except OSError:
            continue
        if not any(n in blob or n in wal for n in needles):
            continue
        lines.append(f'== key bytes in {p.replace(root, "")} ({size} bytes, wal {len(wal)})')
        copy = os.path.join(tmp, str(len(lines)))
        shutil.copy(p, copy)
        for side in ('-wal', '-shm'):
            if os.path.exists(p + side):
                shutil.copy(p + side, copy + side)
        try:
            db = sqlite3.connect(copy)
            tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
            rows = db.execute('SELECT key, value FROM ItemTable').fetchall() if 'ItemTable' in tables else []
            if not rows:
                lines.append(f'   (tables: {tables})')
        except Exception as e:
            lines.append(f'   (not SQLite or unreadable: {e})')
            continue
        for key, value in rows:
            k = key if isinstance(key, str) else bytes(key).decode('utf-16-le', 'replace')
            if KEY not in k:
                continue
            raw = bytes(value).decode('utf-16-le', 'replace') if isinstance(value, (bytes, memoryview)) else str(value)
            lines.append(f'== {k}')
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
shutil.rmtree(tmp, ignore_errors=True)
open(out, 'w').write('\n'.join(lines) + '\n')
open(out.replace('.txt', '-tree.txt'), 'w').write('\n'.join(tree) + '\n')
print(f'{out}: {len(lines)} lines; {len(tree)} files under {root}')
PY
}

udid=$(iphone_id)
if [ -n "$udid" ]; then
	work=$(mktemp -d)
	xcrun devicectl device copy from --device "$udid" --domain-type appDataContainer \
		--domain-identifier eu.aregoland.app.test --source Library --destination "$work/iphone" 2>&1 | tail -3
	dump "$work/iphone" "$KZ_RESULT/call-diag-iphone.txt"
	rm -rf "$work"
else
	echo "no iPhone on the cable"
fi
# The Mac test app's WebKit data: in its sandbox container, or (unsandboxed
# debug build) under ~/Library/WebKit/<bundle id> — every place that exists.
n=0
for mac in "$HOME/Library/Containers/eu.aregoland.app.test/Data/Library" \
	"$HOME/Library/WebKit/eu.aregoland.app.test" "$HOME/Library/WebKit/AregolandTest" \
	"$HOME/Library/Caches/eu.aregoland.app.test"; do
	[ -d "$mac" ] || { echo "not there: $mac"; continue; }
	n=$((n + 1))
	dump "$mac" "$KZ_RESULT/call-diag-mac$n.txt"
done
[ "$n" -gt 0 ] || ls -d "$HOME"/Library/Containers/*aregoland* "$HOME"/Library/WebKit/*regoland* 2>&1 | head
for f in "$KZ_RESULT"/call-diag-*.txt; do case $f in *-tree.txt) continue;; esac; echo "== $f"; tail -80 "$f"; done 2>/dev/null
exit 0
