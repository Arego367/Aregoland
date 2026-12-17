#!/bin/bash
# Card 10 P86 (5138, cover sheet 5210): a Nest takes only a SIGNED bundle —
# walked on the Nest-Test VM's first Nest (aregoland-nest, port 8765, paired to
# the Linux VM's live account; it is never reset, only pointed and put back).
#
# The job serves a local copy of the live delivery on the VM's loopback
# (http://127.0.0.1:<a free port the system picks>: nest/nest-version.json, nest/nest-bundle.tar.gz,
# SHA256SUMS, SHA256SUMS.minisig — fetched fresh from aregoland.eu and
# app.aregoland.eu each run), points /etc/aregoland-nest.env at it
# (NEST_UPDATE_MANIFEST_URL / _BUNDLE_URL / _SUMS_URL, read by nest-updater.js)
# and runs aregoland-nest-update.service once. The server lives only as long
# as the command; every request it answered is printed (the evidence that the
# bent bundle was never downloaded).
#
#   kz-device nest start <folder> nest-signed status
#       installed version and .bundle-sha256, whether the installed updater
#       checks signatures (5138), what the env points at, status.json, the
#       updater's last journal lines.
#   kz-device nest start <folder> nest-signed bend
#       the bundle with ONE byte appended, nest-version.json's sha256 set to
#       the bent hash, /opt/aregoland-nest/.bundle-sha256 = 0…0 → the unit.
#       SEE: „Abgelehnt: signature: the bundle … is not the signed
#       nest/nest-bundle.tar.gz", status.json state failed, no GET of the bundle.
#       Leaves env and zeros in place (`good` or `restore` next).
#   kz-device nest start <folder> nest-signed good
#       the untouched live files, .bundle-sha256 = 0…0 and the update request
#       (<data>/update/now, as „Jetzt aktualisieren") → the unit.
#       SEE: „Version <live> läuft.", status.json idle with signedAt, Nest
#       active. Then puts the env back (restore).
#   kz-device nest start <folder> nest-signed run
#       bend, good, restore in one job — the whole point.
#   kz-device nest start <folder> nest-signed restore
#       env file and .bundle-sha256 back as they were before the first bend.
#
# `bend` refuses while the installed updater has no signature check (an old
# updater would apply the bent bundle to the live-paired Nest): `good` first
# brings the live updater. Runs as the VM's job user `test`, which has sudo
# (4237o). A test tool, never shipped (3273c).
set -euo pipefail
S="sudo -n"
APPDIR=/opt/aregoland-nest
DATA=/var/lib/aregoland-nest
ENVF=/etc/aregoland-nest.env
LIBDIR=/usr/local/lib/aregoland-nest
STATUS=/var/lib/aregoland-nest-update/status.json
UNIT=aregoland-nest-update.service
KEEP=/var/lib/aregoland-nest-signed     # root's: the backups of env and sha
W=/var/tmp/nest-signed                  # ours: live copy, served files, server log
# 6116cz: no fixed port — 8790 is the test node's (its tunnel forwards to it
# since 16.12), our server died with EADDRINUSE and the updater asked the node
# (HTTP 404). The server takes a free port the system picks; BASE follows it.
BASE=""
ZEROS=0000000000000000000000000000000000000000000000000000000000000000
SERVER_PID=""

say() { echo "== $*"; }
installed_sha() { $S cat "$APPDIR/.bundle-sha256" 2>/dev/null | tr -d '\n' || true; }
installed_version() { node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).version)}catch{console.log("?")}' "$APPDIR/nest/version.json"; }
signed_updater() { $S grep -q "checkSignedBundle" "$LIBDIR/nest-updater.js" 2>/dev/null; }

show_status() {
	say "nest: $($S systemctl is-active aregoland-nest 2>/dev/null || true), runs $($S systemctl show -p WorkingDirectory --value aregoland-nest 2>/dev/null || true)"
	say "installed: version $(installed_version), .bundle-sha256 $(installed_sha)"
	say "updater $LIBDIR/nest-updater.js: $(signed_updater && echo 'checks the signature (5138)' || echo 'NO signature check (older than 5138)')"
	say "env update lines: $($S grep '^NEST_UPDATE_.*_URL=' "$ENVF" 2>/dev/null | tr '\n' ' ' || true)(none = the live origins)"
	say "backup before the first bend: $($S test -f "$KEEP/env" && echo kept || echo none)"
	say "status.json:"; $S cat "$STATUS" 2>/dev/null || echo "(none)"; echo
	say "updater journal (last 12):"; $S journalctl -u "$UNIT" -n 12 --no-pager -o short-iso 2>/dev/null || true
}

fetch_live() {
	rm -rf "$W/live"; mkdir -p "$W/live/nest"
	curl -fsS -m 60 https://aregoland.eu/nest/nest-version.json -o "$W/live/nest/nest-version.json"
	curl -fsS -m 600 https://aregoland.eu/nest/nest-bundle.tar.gz -o "$W/live/nest/nest-bundle.tar.gz"
	curl -fsS -m 60 https://app.aregoland.eu/SHA256SUMS -o "$W/live/SHA256SUMS"
	curl -fsS -m 60 https://app.aregoland.eu/SHA256SUMS.minisig -o "$W/live/SHA256SUMS.minisig"
	local man got
	man=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).sha256)' "$W/live/nest/nest-version.json")
	got=$(sha256sum "$W/live/nest/nest-bundle.tar.gz" | cut -d' ' -f1)
	say "live: nest-version.json $(cat "$W/live/nest/nest-version.json")"
	say "live: bundle sha256 $got, in SHA256SUMS: $(grep ' nest/nest-bundle.tar.gz$' "$W/live/SHA256SUMS" | cut -d' ' -f1)"
	[ "$man" = "$got" ] || { echo "error: the live manifest and bundle differ right now (a delivery under way?) — try again later"; exit 1; }
}

serve() { # $1 = folder to serve
	cat > "$W/serve.mjs" <<'JS'
import { createServer } from 'http';
import { createReadStream, statSync, appendFileSync } from 'fs';
import { join, normalize } from 'path';
const [root, port, logf] = process.argv.slice(2);
createServer((req, res) => {
  const p = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  const f = join(root, p);
  let st = null;
  try { st = statSync(f); } catch {}
  appendFileSync(logf, `${new Date().toISOString()} ${req.method} ${req.url} → ${st?.isFile() ? 200 : 404}\n`);
  if (!st?.isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-length': st.size });
  createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1', function () { appendFileSync(port, String(this.address().port)); });
JS
	: > "$W/served.log"
	rm -f "$W/port"
	node "$W/serve.mjs" "$1" "$W/port" "$W/served.log" </dev/null >"$W/serve.out" 2>&1 &
	SERVER_PID=$!
	# Ours only: the port our server wrote, and its own log shows the probe.
	for _ in $(seq 1 20); do
		if [ -s "$W/port" ]; then
			BASE="http://127.0.0.1:$(cat "$W/port")"
			curl -s -m 2 -o /dev/null "$BASE/" && grep -q ' GET / ' "$W/served.log" && { : > "$W/served.log"; say "serving on $BASE"; return 0; }
		fi
		kill -0 "$SERVER_PID" 2>/dev/null || break
		sleep 0.5
	done
	echo "error: the local server did not come up"; cat "$W/serve.out"; exit 1
}
stop_serve() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true; SERVER_PID=""; }
trap stop_serve EXIT

keep_originals() { # once, before the first change
	$S mkdir -p "$KEEP"
	if ! $S test -f "$KEEP/env"; then
		$S cp -p "$ENVF" "$KEEP/env"
		$S sh -c "cat '$APPDIR/.bundle-sha256' > '$KEEP/bundle-sha256' 2>/dev/null || true"
		say "kept: env file and .bundle-sha256 ($(installed_sha)) in $KEEP"
	fi
}

point_env() {
	$S sh -c "grep -v '^NEST_UPDATE_MANIFEST_URL=\|^NEST_UPDATE_BUNDLE_URL=\|^NEST_UPDATE_SUMS_URL=' '$KEEP/env' > '$ENVF.nest-signed'
printf 'NEST_UPDATE_MANIFEST_URL=%s\nNEST_UPDATE_BUNDLE_URL=%s\nNEST_UPDATE_SUMS_URL=%s\n' '$BASE/nest/nest-version.json' '$BASE/nest/nest-bundle.tar.gz' '$BASE/SHA256SUMS' >> '$ENVF.nest-signed'
chown --reference='$ENVF' '$ENVF.nest-signed'; chmod --reference='$ENVF' '$ENVF.nest-signed'
mv '$ENVF.nest-signed' '$ENVF'"
	say "env points at $BASE"
}

zero_sha() { $S sh -c "echo $ZEROS > '$APPDIR/.bundle-sha256'"; say ".bundle-sha256 = 0…0 (the Nest thinks it is behind)"; }

run_unit() { # prints the unit's journal of this run, status.json, the requests served
	local since
	since=$(date '+%Y-%m-%d %H:%M:%S')
	sleep 1
	say "systemctl start $UNIT ($since)"
	$S systemctl start "$UNIT" || say "the unit ended non-zero (exit $?)"
	sleep 1
	say "JOURNAL of this run:"; $S journalctl -u "$UNIT" --since "$since" --no-pager -o short-iso || true
	say "STATUS.JSON:"; $S cat "$STATUS" || true; echo
	say "REQUESTS SERVED:"; cat "$W/served.log"
	say "nest: $($S systemctl is-active aregoland-nest || true), installed version $(installed_version), .bundle-sha256 $(installed_sha)"
	say "left behind: $($S ls -d "$APPDIR.new" "$APPDIR.old" 2>/dev/null | tr '\n' ' ' || true)(none = nothing unpacked)"
}

do_bend() {
	signed_updater || { echo "error: the installed updater has no signature check (older than 5138) — it would APPLY the bent bundle. Run 'nest-signed good' first."; exit 2; }
	fetch_live
	rm -rf "$W/served"; cp -a "$W/live" "$W/served"
	printf 'x' >> "$W/served/nest/nest-bundle.tar.gz"
	local bent
	bent=$(sha256sum "$W/served/nest/nest-bundle.tar.gz" | cut -d' ' -f1)
	node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.argv[1]));m.sha256=process.argv[2];fs.writeFileSync(process.argv[1],JSON.stringify(m))' "$W/served/nest/nest-version.json" "$bent"
	say "BENT: one byte appended, bundle sha256 $bent, served nest-version.json $(cat "$W/served/nest/nest-version.json")"
	keep_originals; serve "$W/served"; point_env; zero_sha
	run_unit
	stop_serve
	if grep -q "nest-bundle.tar.gz" "$W/served.log"; then say "BEND: RED — the bent bundle was requested"; else say "BEND: nothing downloaded"; fi
	if $S grep -q '"state": *"failed"' "$STATUS" && $S grep -q "is not the signed nest/nest-bundle.tar.gz" "$STATUS"; then say "BEND: refused as P86 expects"; else say "BEND: RED — not the refusal P86 expects"; fi
}

do_good() {
	fetch_live
	rm -rf "$W/served"; cp -a "$W/live" "$W/served"
	keep_originals; serve "$W/served"; point_env; zero_sha
	# The request „Jetzt aktualisieren" lays — so no update policy holds it back.
	$S sh -c "mkdir -p '$DATA/update' && date -u +%FT%TZ > '$DATA/update/now'"
	run_unit
	stop_serve
	if $S grep -q '"state": *"idle"' "$STATUS" && $S grep -q '"signedAt": *[0-9]' "$STATUS" && [ "$(installed_sha)" != "$ZEROS" ]; then say "GOOD: applied as P86 expects"; else say "GOOD: RED — not applied"; fi
}

do_restore() {
	if ! $S test -f "$KEEP/env"; then say "nothing to restore (no backup)"; return 0; fi
	$S sh -c "cp -p '$KEEP/env' '$ENVF'"
	if [ "$(installed_sha)" = "$ZEROS" ]; then
		$S sh -c "cat '$KEEP/bundle-sha256' > '$APPDIR/.bundle-sha256'"
		say ".bundle-sha256 back to $(installed_sha)"
	else
		say ".bundle-sha256 stays $(installed_sha) (written by the update)"
	fi
	$S rm -rf "$KEEP"
	say "env back to the live origins: $($S grep -c '^NEST_UPDATE_.*_URL=' "$ENVF" || true) update URL lines"
}

mkdir -p "$W"
case "${1:-status}" in
status) show_status ;;
bend) do_bend ;;
good) do_good; do_restore ;;
restore) do_restore; show_status ;;
run) do_bend; echo; do_good; echo; do_restore ;;
*) echo "nest-signed: status | bend | good | run | restore"; exit 2 ;;
esac
