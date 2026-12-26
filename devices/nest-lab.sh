#!/bin/bash
# The Nest lab on the Nest-Test VM (cover sheet 4307y) — for walking card 10
# P68/P69/P70 (content sealed at rest, resealing an old Nest) on real Nests.
#
# The VM's Nests (aregoland-nest on 8765, aregoland-nest2 on 8766 — the
# Galaxy's, devices/nest-second.sh) all run the one installed daemon in
# /opt/aregoland-nest. This job lays further daemons BESIDE it, each a commit of
# the app's main fetched by the VM itself (no file goes through the tunnel),
# and points one Nest at one of them. Data, pairing and port of the Nest stay.
#
#   kz-device nest start <folder> nest-lab lay <name> <commit|main>
#       /opt/aregoland-nest-lab/<name>: daemon/nest and what it imports at that
#       commit (Forgejo raw files), npm install. e.g. `lay v121 main`,
#       `lay v117 aebdaf6de34ab871ad530f11423b56fd468c2c43` (4307g = Nest 1.17).
#   kz-device nest start <folder> nest-lab keep-installed <name>
#       a copy of what /opt/aregoland-nest runs now (e.g. `keep-installed v116`),
#       so a Nest can go back to it.
#   kz-device nest start <folder> nest-lab use <unit> <name|installed>
#       the unit (aregoland-nest | aregoland-nest2 | aregoland-nest3) runs that
#       daemon from now on; restarted; its /nest/health printed.
#   kz-device nest start <folder> nest-lab third install [name] [live|dev]
#       a THIRD Nest, aregoland-nest3 on port 8767, data /var/lib/aregoland-nest3,
#       unpaired, running <name> (default: installed) — e.g. the „Nest on 1.17“.
#       `dev` (6179): it talks to dev (AREGOLAND_SERVER_URL/WS_URL of dev, as
#       devices/testknoten.sh), so a TEST app pairs to it — the test app of the
#       Linux VM (kind2) with devices/nest-test-app.sh. Default `live` = the
#       first Nest's env as it is. Another world than its data was paired in:
#       `third remove` first (the job refuses).
#   kz-device nest start <folder> nest-lab third code | wait | code-a <A> | remove
#       pair it: `code` prints the code to type in the app; since Nest 1.65 one
#       code links (5927k) — `wait` then waits for the terminal's last line
#       („✓ Verbunden mit …“). `code-a` is for a Nest before 1.65.
#   kz-device nest start <folder> nest-lab evidence <unit> [word …]
#       read as aregoland-nest (nest.db is 0600): the version, the plain and the
#       sealed rows (objects, folders, folder entries, rest objects/folders/
#       wraps, sync rows plain/sealed, legacy closed?), and for each word every
#       file under the Nest's data that holds it (grep -a, also nest.db-wal).
#   kz-device nest start <folder> nest-lab pairing-log <unit> [word …]
#       read only (6055): <data>/pairing.log of that Nest — its age, its line
#       count, how many runs it holds (one „Code hinterlegt“ per run; since 6055
#       only the last run), the whole file, and for each word (a phone's name,
#       an AL-ID) how many lines hold it. For aregoland-nest3 also the terminal
#       of the last `third code` (/run/aregoland-nest3-pair.log).
#   kz-device nest start <folder> nest-lab versions
#       which daemon each unit runs, and the laid ones.
#   kz-device nest start <folder> nest-lab orders <unit>
#       read only (6314): the owner's waiting orders the Nest carries (pot
#       delivery_order, clear carrier part only): per order its id, stamp,
#       target, author device, Nest/body/door flags, triesUntil, attemptsBy;
#       and the journal's last [nest-carrier] lines.
#   kz-device nest start <folder> nest-lab mail-log <unit> [lines]
#       read only (5975cm): the unit's journal lines about mail and its line
#       (why a nest_mail frame got no answer), and its last 15 lines.
#   kz-device nest start <folder> nest-lab turn [port …]
#       card 10 P241's VM lines, read only (5357m): `systemctl is-active
#       aregoland-nest-turn`, the UDP and TCP listeners on 3478, 5349 and every
#       port named (e.g. `turn 13478 15349`), and the last [nest-relay] lines
#       of aregoland-nest's journal.
#
# The Galaxy reaches aregoland-nest through the laptop (devices/nest-galaxy.ps1,
# relay to 8765; `on second` = aregoland-nest2 on 8766, 5665). Runs as the VM's job user `test`, which has sudo (4237o).
# A test tool, never shipped (3273c).
set -euo pipefail
S="sudo -n"
LAB=/opt/aregoland-nest-lab
INSTALLED=/opt/aregoland-nest
RAW=https://forgejo.aregoland.de/Aregoland/aregoland/raw/commit
API=https://forgejo.aregoland.de/api/v1/repos/Aregoland/aregoland

port_of() { case "$1" in aregoland-nest) echo 8765 ;; aregoland-nest2) echo 8766 ;; aregoland-nest3) echo 8767 ;; *) echo "" ;; esac; }
data_of() { case "$1" in aregoland-nest) echo /var/lib/aregoland-nest ;; aregoland-nest2) echo /var/lib/aregoland-nest2 ;; aregoland-nest3) echo /var/lib/aregoland-nest3 ;; *) echo "" ;; esac; }
env_of() { case "$1" in aregoland-nest) echo /etc/aregoland-nest.env ;; aregoland-nest2) echo /etc/aregoland-nest2.env ;; aregoland-nest3) echo /etc/aregoland-nest3.env ;; *) echo "" ;; esac; }
dir_of() { [ "$1" = installed ] && echo "$INSTALLED" || echo "$LAB/$1"; }
health() { curl -s -m 5 "http://127.0.0.1:$1/nest/health" 2>/dev/null || echo "(port $1 answers nothing)"; }
need_unit() { [ -n "$(port_of "${1:-}")" ] || { echo "nest-lab: unit is aregoland-nest | aregoland-nest2 | aregoland-nest3"; exit 2; }; }
need_name() { [[ "${1:-}" =~ ^[A-Za-z0-9_-]{1,40}$ ]] || { echo "nest-lab: a name like v121"; exit 2; }; }

# One unit file from the daemon's own template, pointed at code dir + data dir + env.
write_unit() {
	local unit=$1 code=$2 data env
	data=$(data_of "$unit"); env=$(env_of "$unit")
	$S sh -c "sed -e 's#__APPDIR__#$code#g' -e 's#__DATADIR__#$data#g' -e 's#/etc/aregoland-nest.env#$env#' '$code/nest/aregoland-nest.service' > /etc/systemd/system/$unit.service"
	$S systemctl daemon-reload
}

case "${1:-versions}" in
lay)
	need_name "${2:-}"
	ref=${3:-main}
	if [ "$ref" = main ]; then
		ref=$(curl -fsS "$API/branches/main" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).commit.id))')
	fi
	[[ "$ref" =~ ^[0-9a-f]{40}$ ]] || { echo "nest-lab: a full commit or main"; exit 2; }
	tmp=$(mktemp -d)
	mkdir -p "$tmp/nest"
	for f in package.json identity.js s3-client.js websocket-client.js wishes-crypto.js; do
		curl -fsS "$RAW/$ref/daemon/$f" -o "$tmp/$f"
	done
	curl -fsS "$API/contents/daemon/nest?ref=$ref&limit=200" -o "$tmp/list.json"
	node -e 'for (const e of JSON.parse(require("fs").readFileSync(process.argv[1]))) if (e.type === "file") console.log(e.name)' "$tmp/list.json" > "$tmp/names"
	while read -r n; do curl -fsS "$RAW/$ref/daemon/nest/$n" -o "$tmp/nest/$n"; done < "$tmp/names"
	rm -f "$tmp/list.json" "$tmp/names"
	# The installed one's packages first (better-sqlite3 is built for this node), then topped up.
	[ -d "$INSTALLED/node_modules" ] && cp -a "$INSTALLED/node_modules" "$tmp/"
	( cd "$tmp" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || { echo "nest-lab: npm install failed in $tmp"; exit 1; }
	$S mkdir -p "$LAB"
	$S rm -rf "$LAB/$2"
	$S cp -a "$tmp" "$LAB/$2"
	$S chown -R root:root "$LAB/$2"; $S chmod -R a+rX "$LAB/$2"
	rm -rf "$tmp"
	echo "laid: $LAB/$2 = daemon at $ref — $(cat "$LAB/$2/nest/version.json")"
	;;
keep-installed)
	need_name "${2:-}"
	$S mkdir -p "$LAB"; $S rm -rf "$LAB/$2"; $S cp -a "$INSTALLED" "$LAB/$2"
	echo "kept: $LAB/$2 — $(cat "$LAB/$2/nest/version.json" 2>/dev/null)"
	;;
use)
	need_unit "${2:-}"
	code=$(dir_of "${3:-}")
	[ -f "$code/nest/index.js" ] || { echo "nest-lab: nothing laid as '${3:-}' (lay it first)"; exit 2; }
	write_unit "$2" "$code"
	$S systemctl restart "$2"
	sleep 5
	echo "$2 runs $code — $(cat "$code/nest/version.json")"
	echo "unit: $($S systemctl is-active "$2" || true)"
	echo "health: $(health "$(port_of "$2")")"
	$S journalctl -u "$2" -n 8 --no-pager 2>/dev/null || true
	;;
third)
	unit=aregoland-nest3; data=/var/lib/aregoland-nest3; envf=/etc/aregoland-nest3.env; port=8767
	codeA=/run/aregoland-nest3-code-a; pairlog=/run/aregoland-nest3-pair.log
	case "${2:-}" in
	install)
		code=$(dir_of "${3:-installed}")
		[ -f "$code/nest/index.js" ] || { echo "nest-lab: nothing laid as '${3:-installed}'"; exit 2; }
		world=${4:-live}
		case "$world" in live|dev) ;; *) echo "nest-lab: third install [name] [live|dev]"; exit 2 ;; esac
		# 6179: the world the data was paired in stays with the data — a Nest
		# paired on live does not start anew on dev (its account is not there).
		had=$($S sh -c "cat $data/.kz-world 2>/dev/null" || true)
		if [ -n "$($S ls -A "$data" 2>/dev/null | grep -v '^\.kz-world$' || true)" ] && [ "${had:-live}" != "$world" ]; then
			echo "nest-lab: $data holds a Nest of the ${had:-live} world — \`third remove\` first, then \`third install … $world\`"; exit 2
		fi
		$S mkdir -p "$data"; $S chown aregoland-nest:aregoland-nest "$data"
		$S sh -c "echo $world > $data/.kz-world"
		$S sh -c "grep -v '^NEST_DATA_DIR=\|^NEST_UPDATE_STATUS_DIR=\|^NEST_BYTE_PORT=\|^NEST_DEVICE_NAME=\|^AREGOLAND_SERVER_URL=\|^AREGOLAND_WS_URL=' /etc/aregoland-nest.env > $envf"
		if [ "$world" = dev ]; then
			# as devices/testknoten.sh: the test world's server, never live
			$S sh -c "printf 'AREGOLAND_SERVER_URL=https://dev.aregoland.de\nAREGOLAND_WS_URL=wss://dev.aregoland.de/ws-signal\n' >> $envf"
			name="Nest (Lab 3, dev)"
		else
			$S sh -c "grep '^AREGOLAND_SERVER_URL=\|^AREGOLAND_WS_URL=' /etc/aregoland-nest.env >> $envf" || true
			name="Nest (Lab 3)"
		fi
		$S sh -c "printf 'NEST_DATA_DIR=%s\nNEST_BYTE_PORT=%s\nNEST_DEVICE_NAME=\"%s\"\n' '$data' '$port' '$name' >> $envf"
		$S chown aregoland-nest:aregoland-nest "$envf"; $S chmod 600 "$envf"
		write_unit "$unit" "$code"
		$S systemctl enable "$unit" >/dev/null 2>&1
		$S systemctl restart "$unit"
		sleep 4
		echo "laid: $unit on port $port, data $data, world $world ($($S grep '^AREGOLAND_SERVER_URL=' "$envf" | cut -d= -f2-)), daemon $code — $(cat "$code/nest/version.json")"
		echo "health: $(health $port)"
		# 6179e: an unpaired Nest keeps its byte port shut until it is paired
		# (index.js, 2098bo) — silence on 8767 here is no fault.
		echo "unit: $($S systemctl is-active "$unit" || true)"
		$S journalctl -u "$unit" -n 4 --no-pager -o cat 2>/dev/null | sed 's/^/   /' || true
		$S journalctl -u "$unit" -n 20 --no-pager -o cat 2>/dev/null | grep -q "Noch nicht verbunden" \
			&& echo "(unpaired: port $port opens only after the pairing — by design, not a fault)"
		;;
	code)
		code=$($S systemctl show -p WorkingDirectory --value "$unit")
		$S systemctl stop "$unit" || true
		$S rm -f "$codeA" "$pairlog"
		$S setsid bash -c "set -a; . $envf; set +a; cd $code; NEST_PAIR_INTERACTIVE=1 NEST_PAIR_CODE_A_FILE=$codeA node nest/index.js </dev/null >$pairlog 2>&1; chown -R aregoland-nest:aregoland-nest $data; systemctl start $unit" </dev/null >/dev/null 2>&1 &
		for _ in $(seq 1 30); do sleep 2; $S grep -q "Code S\|Gib diesen Code" "$pairlog" 2>/dev/null && break; done
		sleep 1; $S tail -25 "$pairlog" 2>/dev/null
		;;
	code-a)
		[[ "${3:-}" =~ ^[A-Za-z0-9]{6}$ ]] || { echo "nest-lab: third code-a needs the 6 characters from the app"; exit 2; }
		$S sh -c "echo '$3' > $codeA"
		for _ in $(seq 1 45); do sleep 2; $S grep -q "Kopplung abgeschlossen\|abgebrochen\|Fehler" "$pairlog" 2>/dev/null && break; done
		$S tail -12 "$pairlog"; sleep 5
		echo "unit: $($S systemctl is-active "$unit" || true) — health: $(health $port)"
		;;
	wait)
		# 6055: one code since Nest 1.65 — wait for the terminal's last line.
		for _ in $(seq 1 90); do sleep 2; $S grep -q "Verbunden mit\|Abgebrochen\|Kopplung abgebrochen" "$pairlog" 2>/dev/null && break; done
		$S tail -12 "$pairlog" 2>/dev/null || echo "(no terminal — run \`third code\` first)"; sleep 5
		echo "unit: $($S systemctl is-active "$unit" || true) — health: $(health $port)"
		# 6179e: while the code's terminal still waits, the unit stays stopped and
		# the port shut — by design; it starts once the pairing ended.
		pgrep -f "NEST_PAIR_INTERACTIVE=1 NEST_PAIR_CODE_A_FILE=$codeA" >/dev/null 2>&1 \
			&& echo "(the pairing from \`third code\` still waits for the app — unit stopped and port shut until then, by design)"
		;;
	remove)
		$S systemctl disable --now "$unit" 2>/dev/null || true
		$S rm -f "/etc/systemd/system/$unit.service" "$envf" "$codeA" "$pairlog"; $S rm -rf "$data"
		$S systemctl daemon-reload
		echo "removed: $unit"
		# 7098: only the machine is wiped, the account still lists this Nest.
		echo "NOW: remove the Nest in the test app it was linked to as well (Wolke, its page, remove) — else that app keeps mailing a Nest that is gone, and its connection.nest-mail-* turn red (7098)"
		;;
	*) echo "nest-lab third: install [name] [live|dev] | code | wait | code-a <A> | remove"; exit 2 ;;
	esac
	;;
evidence)
	need_unit "${2:-}"
	unit=$2; shift 2
	cd /  # the job's run folder is not readable for aregoland-nest
	data=$(data_of "$unit")
	code=$($S systemctl show -p WorkingDirectory --value "$unit" 2>/dev/null || true)
	[ -d "$code/node_modules/better-sqlite3" ] || code=$INSTALLED
	echo "— $unit runs: $code — $(cat "$code/nest/version.json" 2>/dev/null)"
	echo "— health: $(health "$(port_of "$unit")")"
	echo "— rows in $data/nest.db (read as aregoland-nest):"
	$S -u aregoland-nest env NODE_PATH="$code/node_modules" node -e '
		const Database = require("better-sqlite3");
		const db = new Database(process.argv[1], { readonly: true, fileMustExist: true });
		const n = (sql) => { try { return db.prepare(sql).get().n; } catch { return "—"; } };
		const rows = {
			"plain objects": "SELECT COUNT(*) AS n FROM objects",
			"plain folders": "SELECT COUNT(*) AS n FROM folders",
			"plain folder entries": "SELECT COUNT(*) AS n FROM folder_entries",
			"sealed objects": "SELECT COUNT(*) AS n FROM rest_objects",
			"sealed folders": "SELECT COUNT(*) AS n FROM rest_folders",
			"sealed folder entries": "SELECT COUNT(*) AS n FROM rest_folder_entries",
			"rest secret wraps": "SELECT COUNT(*) AS n FROM rest_wraps",
			"sync rows plain": "SELECT COUNT(*) AS n FROM sync_items WHERE sealed = 0",
			"sync rows sealed": "SELECT COUNT(*) AS n FROM sync_items WHERE sealed = 1",
			"sync rows (before 4307j)": "SELECT COUNT(*) AS n FROM sync_items",
		};
		for (const [k, q] of Object.entries(rows)) console.log(`   ${k}: ${n(q)}`);
		let closed = "—"; try { closed = db.prepare("SELECT value FROM account WHERE key = ?").get("legacy_closed")?.value === "1" ? "yes" : "no"; } catch {}
		console.log(`   plain routes closed (legacy_closed): ${closed}`);
		try { for (const r of db.prepare("SELECT name, area, size_bytes FROM objects LIMIT 10").all()) console.log(`   plain row: ${r.area} ${r.name ?? "(no name)"} ${r.size_bytes} B`); } catch {}
	' "$data/nest.db"
	for w in "$@"; do
		hits=$($S -u aregoland-nest grep -rla -- "$w" "$data" 2>/dev/null || true)
		echo "— grep „$w“: ${hits:-nothing}"
	done
	echo "— files under $data: $($S -u aregoland-nest find "$data" -type f | wc -l), $($S du -sh "$data" | cut -f1)"
	;;
pairing-log)
	# 6055: read only — what the Nest keeps of its last pairing.
	need_unit "${2:-}"
	unit=$2; shift 2
	cd /
	file="$(data_of "$unit")/pairing.log"
	if ! $S test -f "$file"; then
		echo "— $file: none (no pairing yet, or deleted 7 days after its last line)"
	else
		mtime=$($S stat -c %Y "$file"); now=$(date +%s)
		lines=$($S wc -l < "$file"); runs=$($S grep -c "Code hinterlegt" "$file" || true)
		echo "— $file: $lines lines, $runs run(s) (one „Code hinterlegt“ per run), last line $(( (now - mtime) / 60 )) min ago ($(date -u -d "@$mtime" +%FT%TZ))"
		echo "— first line: $($S head -1 "$file")"
		echo "— the file:"
		$S head -200 "$file" | sed 's/^/   /'
		[ "$lines" -gt 200 ] && echo "   … ($lines lines, first 200 shown)"
		for w in "$@"; do
			echo "— lines holding „$w“: $($S grep -cF -- "$w" "$file" || true)"
		done
	fi
	if [ "$unit" = aregoland-nest3 ] && $S test -f /run/aregoland-nest3-pair.log; then
		echo "— terminal of the last \`third code\` (/run/aregoland-nest3-pair.log), last 12 lines:"
		$S tail -12 /run/aregoland-nest3-pair.log | sed 's/^/   /'
	fi
	true
	;;
versions)
	for u in aregoland-nest aregoland-nest2 aregoland-nest3; do
		wd=$($S systemctl show -p WorkingDirectory --value "$u" 2>/dev/null || true)
		[ -n "$wd" ] || continue
		echo "$u ($($S systemctl is-active "$u" 2>/dev/null || true)), port $(port_of "$u"): $wd — $(cat "$wd/nest/version.json" 2>/dev/null)"
	done
	if [ -d "$LAB" ]; then
		for d in "$LAB"/*/; do [ -d "$d" ] && echo "laid: $(basename "$d") — $(cat "$d/nest/version.json" 2>/dev/null)"; done
	fi
	true
	;;
turn)
	shift
	ports=(3478 5349 "$@")
	for p in "${ports[@]}"; do [[ "$p" =~ ^[0-9]{1,5}$ ]] || { echo "nest-lab turn: ports are numbers"; exit 2; }; done
	echo "systemctl is-active aregoland-nest-turn: $($S systemctl is-active aregoland-nest-turn 2>/dev/null || true)"
	for p in "${ports[@]}"; do
		echo "— ss -lun | grep $p:"; $S ss -lun | grep -w -- "$p" || echo "  (nothing listens on UDP $p)"
		echo "— ss -ltn | grep $p:"; $S ss -ltn | grep -w -- "$p" || echo "  (nothing listens on TCP $p)"
	done
	echo "— journal aregoland-nest, last [nest-relay] lines:"
	$S journalctl -u aregoland-nest -n 400 --no-pager 2>/dev/null | grep -F '[nest-relay]' | tail -n 10 || echo "  (none)"
	;;
orders)
	# 6314: read only — which orders the Nest keeps carrying, to whom, until when.
	need_unit "${2:-}"
	unit=$2
	cd /
	data=$(data_of "$unit")
	code=$($S systemctl show -p WorkingDirectory --value "$unit" 2>/dev/null || true)
	[ -d "$code/node_modules/better-sqlite3" ] || code=$INSTALLED
	echo "— $unit runs: $code — $(cat "$code/nest/version.json" 2>/dev/null); now $(date -u +%FT%TZ)"
	$S -u aregoland-nest env NODE_PATH="$code/node_modules" node -e '
		const Database = require("better-sqlite3");
		const db = new Database(process.argv[1], { readonly: true, fileMustExist: true });
		const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : String(t));
		const short = (id) => String(id ?? "").replace(/^AC-/i, "").replace(/-/g, "").toUpperCase().slice(0, 10);
		const rows = db.prepare("SELECT id, updated_at, origin, payload, sealed FROM sync_items WHERE pot = ? ORDER BY updated_at").all("delivery_order");
		console.log(`— delivery_order rows: ${rows.length}; deletion notes: ${db.prepare("SELECT COUNT(*) AS n FROM sync_tombstones WHERE pot = ?").get("delivery_order").n}`);
		const now = Date.now();
		for (const r of rows) {
			let item; try { item = JSON.parse(r.payload); } catch { console.log(`   ${r.id}: broken row`); continue; }
			const o = item && item.v === 2 ? item.carrier : item;
			const c = o?.carry ?? {};
			const tu = o?.triesUntil;
			const state = !Number.isFinite(tu) ? "NO deadline (tried forever)" : tu < now ? `ended ${Math.round((now - tu) / 60000)} min ago` : `ends in ${Math.round((tu - now) / 60000)} min`;
			console.log(`   ${r.id} v${item?.v ?? 1} stamp=${r.updated_at} origin=${r.origin ?? "-"} bytes=${r.payload.length}`);
			console.log(`      target=${short(o?.target)} (as written: ${String(o?.target).slice(0, 14)}…, ${String(o?.target).length} chars) author=${short(c.from)} carryId=${c.id ?? "-"} nest=${c.nest ? short(c.nest.id) + (c.nest.proof ? "+proof" : "") : "-"} body=${c.body ? c.body.size + " B" : "-"} door=${c.door ? "yes" : "-"}`);
			console.log(`      triesUntil=${iso(tu)} (${state}) attemptsBy=${JSON.stringify(Object.fromEntries(Object.entries(o?.attemptsBy ?? {}).map(([k, v]) => [short(k), v])))}`);
		}
	' "$data/nest.db"
	echo "— last 30 [nest-carrier] lines of $unit:"
	$S journalctl -u "$unit" -n 20000 --no-pager -o short-iso 2>/dev/null | grep -F '[nest-carrier]' | tail -n 30 || echo "  (none)"
	echo "— [nest-carrier] lines in the whole journal, by kind (count, first, last):"
	$S journalctl -u "$unit" --no-pager -o short-iso 2>/dev/null | grep -F '[nest-carrier]' \
		| sed -E 's/^([^ ]+) .*\[nest-carrier\] /\1 /; s/[0-9]+ (wartende|Sendung)/N \1/' \
		| awk '{ t=$1; $1=""; k=$0; n[k]++; if (!(k in f)) f[k]=t; l[k]=t } END { for (k in n) printf "   %5d  %s .. %s %s\n", n[k], f[k], l[k], k }' | sort -k2 || true
	echo "— first [nest-carrier] line in the journal:"
	$S journalctl -u "$unit" --no-pager -o short-iso 2>/dev/null | grep -F '[nest-carrier]' | head -n 1 || true
	;;
mail-log)
	# 5975cm: read only — what the Nest said about mail on its line (the
	# „[nest-mail] verworfen: …"/„Postfach voll" lines and the line's own),
	# e.g. `mail-log aregoland-nest3 120`.
	unit=${2:-}; n=${3:-80}
	[[ "$unit" =~ ^aregoland-nest[23]?$ ]] || { echo "nest-lab mail-log: unit aregoland-nest|aregoland-nest2|aregoland-nest3"; exit 2; }
	[[ "$n" =~ ^[0-9]{1,4}$ ]] || { echo "nest-lab mail-log: lines are a number"; exit 2; }
	# 6380: and its direct lines to the owner's devices ([nest-mesh]) — a pickup
	# that never reached the Nest shows here whether its line stood open meanwhile.
	echo "$unit ($($S systemctl is-active "$unit" 2>/dev/null || true)) — last $n lines with nest-mail / nest-line / nest-mesh / mail:"
	$S journalctl -u "$unit" -n 5000 --no-pager -o short-iso 2>/dev/null | grep -iE 'nest-mail|nest-line|nest-mesh|mail|inbox|line' | tail -n "$n" || echo "  (none)"
	echo "— last 15 journal lines of $unit:"
	$S journalctl -u "$unit" -n 15 --no-pager -o short-iso 2>/dev/null || true
	;;
*) echo "nest-lab: lay <name> <commit|main> | keep-installed <name> | use <unit> <name|installed> | third install [name] [live|dev]|code|wait|code-a|remove | evidence <unit> [word …] | pairing-log <unit> [word …] | versions | turn [port …] | mail-log <unit> [lines] | orders <unit>"; exit 2 ;;
esac
