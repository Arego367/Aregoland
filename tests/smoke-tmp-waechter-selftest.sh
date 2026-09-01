#!/usr/bin/env bash
#
# Selbsttest der Ablage-Wache (Deckblatt 1558b) — tests/smoke-tmp-waechter.sh.
#
# Reine Textpruefung gegen einen kleinen Wegwerf-Baum, kein Netz, kein Server,
# kein Browser, keine Datenbank — Millisekunden. Darum laeuft er in Phase 0.
#
# WARUM ES IHN GIBT: Die Wache tut im Gutfall NICHTS — man sieht ihr nicht an, ob
# sie noch richtig urteilt. Verrutscht ihr Muster, bleibt sie still gruen, und der
# naechste feste Pfad macht wieder den Lauf des NACHBARN rot (mit einer Meldung
# ueber Code, der heil ist — man sucht dann an der falschen Stelle). Verrutscht es
# andersherum, haelt sie JEDEN Deploy auf, ohne dass im Commit etwas steht. Beide
# Richtungen stehen in den Faellen unten.
set -euo pipefail
cd "$(dirname "$0")/.."
WACHE="$(pwd)/tests/smoke-tmp-waechter.sh"

BAU=$(mktemp -d /tmp/smoke-tmp-waechter-selftest-XXXXXX)
trap 'rm -rf "$BAU"' EXIT
fehler=0

frischer_baum() {
  rm -rf "$BAU"; mkdir -p "$BAU/signaling-server" "$BAU/daemon" "$BAU/tests"
  cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
// Frueher lag die Datenbank fest unter /tmp/aregoland-eins-smoke.db — genau
// das ist weg (1558b). Der Pfad steht hier im Fliesstext und ist KEINE
// Fundstelle: die Wache verlangt ein Anfuehrungszeichen davor UND eine Zeile,
// die kein Kommentar ist. Auch so zitiert nicht: `'/tmp/aregoland-alt.db'`
// und `` `/tmp/aregoland-alt-${x}.db` `` — genau daran war die Wache am
// eigenen Baum zuerst falsch rot.
import { smokeDbPath } from './test-db.mjs';
const TEST_DB = smokeDbPath('eins-smoke.db');
EOF
  cat > "$BAU/signaling-server/zwei.smoke.mjs" <<'EOF'
import { smokeDbPath } from './test-db.mjs';
const TEST_DB = smokeDbPath('zwei-smoke.db');
EOF
  cat > "$BAU/daemon/smoke.mjs" <<'EOF'
import { smokeDbPath } from '../signaling-server/test-db.mjs';
const DATA_DIR = smokeDbPath('daemon-smoke-data');
EOF
  cat > "$BAU/tests/drei.smoke.mjs" <<'EOF'
import { smokeDbPath } from '../signaling-server/test-db.mjs';
const TEST_DB = smokeDbPath('drei-smoke.db');
EOF
}

fall() {
  local name="$1" erwartet="$2" brocken="${3:-}"
  local ausgabe rc got
  set +e; ausgabe=$("$WACHE" "$BAU" 2>&1); rc=$?; set -e
  got=$([ "$rc" -ne 0 ] && echo ROT || echo GRUEN)
  if [ "$got" != "$erwartet" ]; then
    echo "   ROT  — $name: Wache sagt $got, erwartet $erwartet"
    echo "$ausgabe" | head -4 | sed 's/^/          /'
    fehler=$((fehler + 1)); return
  fi
  if [ -n "$brocken" ] && ! echo "$ausgabe" | grep -q -- "$brocken"; then
    echo "   ROT  — $name: $got stimmt, aber die Meldung nennt '$brocken' nicht"
    echo "$ausgabe" | head -4 | sed 's/^/          /'
    fehler=$((fehler + 1)); return
  fi
  echo "   ok   — $name ($got)"
}

# Belegt, dass ein Mutant wirklich im Baum steht, BEVOR sein Ergebnis gelesen
# wird. Ein Mutant, der gar nicht greift, laeuft gruen durch und sieht aus wie
# eine Wache, die nichts taugt — der bequeme Schluss waere "raus damit".
belegt() {
  grep -q -- "$2" "$1" || { echo "   ROT — Mutant steht gar nicht im Baum: $1"; exit 1; }
}

echo "── Selbsttest Ablage-Wache ─────────────────────────────────────────"

frischer_baum
fall "heiler Baum ist gruen" GRUEN

# ── Die drei Schreibweisen eines Pfad-Literals ──────────────────────────────
frischer_baum
sed -i "s|smokeDbPath('eins-smoke.db')|'/tmp/aregoland-eins-smoke.db'|" "$BAU/signaling-server/eins.smoke.mjs"
belegt "$BAU/signaling-server/eins.smoke.mjs" "'/tmp/aregoland-eins-smoke.db'"
fall "einfache Anfuehrungszeichen fallen auf" ROT "eins.smoke.mjs"

frischer_baum
sed -i "s|smokeDbPath('eins-smoke.db')|\"/tmp/aregoland-eins-smoke.db\"|" "$BAU/signaling-server/eins.smoke.mjs"
belegt "$BAU/signaling-server/eins.smoke.mjs" '"/tmp/aregoland-eins-smoke.db"'
fall "doppelte Anfuehrungszeichen fallen auf" ROT "eins.smoke.mjs"

frischer_baum
sed -i "s|smokeDbPath('eins-smoke.db')|\`/tmp/aregoland-eins-\${x}.db\`|" "$BAU/signaling-server/eins.smoke.mjs"
belegt "$BAU/signaling-server/eins.smoke.mjs" '`/tmp/aregoland-eins-'
fall "Schablonen-Literal faellt auf" ROT "eins.smoke.mjs"

# ── Alle drei Ordner stehen im Geltungsbereich ──────────────────────────────
frischer_baum
sed -i "s|smokeDbPath('daemon-smoke-data')|'/tmp/aregoland-daemon-smoke-data'|" "$BAU/daemon/smoke.mjs"
belegt "$BAU/daemon/smoke.mjs" "'/tmp/aregoland-daemon-smoke-data'"
fall "daemon/smoke.mjs faellt auf (heisst nicht *.smoke.mjs)" ROT "daemon/smoke.mjs"

frischer_baum
sed -i "s|smokeDbPath('drei-smoke.db')|'/tmp/aregoland-drei-smoke.db'|" "$BAU/tests/drei.smoke.mjs"
belegt "$BAU/tests/drei.smoke.mjs" "'/tmp/aregoland-drei-smoke.db'"
fall "tests/ faellt auf" ROT "drei.smoke.mjs"

# ── Die Gegenrichtung: WAS NICHT ROT WERDEN DARF ────────────────────────────
# Ein falsches Rot haelt jeden Deploy auf, nicht nur den des Schreibenden.
frischer_baum
fall "ein zitierter Pfad im Kommentar-Fliesstext bleibt gruen" GRUEN

frischer_baum
cat >> "$BAU/signaling-server/zwei.smoke.mjs" <<'EOF'
// Erklaerung: bis 1558b stand hier '/tmp/aregoland-zwei-smoke.db'.
EOF
belegt "$BAU/signaling-server/zwei.smoke.mjs" "'/tmp/aregoland-zwei-smoke.db'"
fall "ein Pfad-Literal in einer Kommentar-Zeile bleibt gruen" GRUEN

# Die Kommentar-Ausnahme gilt der ZEILE, die als Kommentar BEGINNT — nicht jeder
# Zeile, in der irgendwo `//` steht. Sonst versteckte ein angehaengter Kommentar
# jede Fundstelle, und die Ausnahme fraesse die Regel auf.
frischer_baum
sed -i "s|smokeDbPath('zwei-smoke.db')|'/tmp/aregoland-zwei-smoke.db'; // alter Pfad|" "$BAU/signaling-server/zwei.smoke.mjs"
belegt "$BAU/signaling-server/zwei.smoke.mjs" "'/tmp/aregoland-zwei-smoke.db'; // alter Pfad"
fall "Code-Zeile mit angehaengtem Kommentar zaehlt MIT" ROT "zwei.smoke.mjs"

# Und hier haelt das Anfuehrungszeichen die Regel, wo die Kommentar-Ausnahme
# nicht mehr greift: die Fortsetzungszeile eines Block-Kommentars beginnt weder
# mit `//` noch mit `*`. Ohne die Forderung nach einem Anfuehrungszeichen waere
# so eine Zeile ein falsches Rot — und ein falsches Rot haelt jeden Deploy auf.
frischer_baum
cat >> "$BAU/signaling-server/zwei.smoke.mjs" <<'EOF'
/*
Frueher lag die Ablage unter /tmp/aregoland-zwei-smoke.db, siehe 1558b.
*/
EOF
belegt "$BAU/signaling-server/zwei.smoke.mjs" "Frueher lag die Ablage unter /tmp/aregoland-zwei-smoke.db"
fall "unzitierter Pfad in einem Block-Kommentar bleibt gruen" GRUEN

frischer_baum
mkdir -p "$BAU/signaling-server/node_modules/fremd"
cat > "$BAU/signaling-server/node_modules/fremd/vier.smoke.mjs" <<'EOF'
const TEST_DB = '/tmp/fremdes-paket.db';
EOF
belegt "$BAU/signaling-server/node_modules/fremd/vier.smoke.mjs" "'/tmp/fremdes-paket.db'"
fall "ein fremdes Paket unter node_modules zaehlt nicht mit" GRUEN

# Der Geltungsbereich ist die Datei-ENDUNG, nicht der Name: in Phase 0 bootet
# `account-export-scope-guard.mjs` ebenfalls einen Server auf eine
# Wegwerf-Datenbank und heisst nicht `*smoke.mjs`. Mit einem Smoke-Muster waere
# genau er durchgerutscht.
frischer_baum
cat > "$BAU/signaling-server/scope-guard.mjs" <<'EOF'
import { smokeDbPath } from './test-db.mjs';
const TEST_DB = '/tmp/aregoland-scope-guard.db';
EOF
belegt "$BAU/signaling-server/scope-guard.mjs" "'/tmp/aregoland-scope-guard.db'"
fall "ein .mjs, das kein Smoke ist, zaehlt MIT" ROT "scope-guard.mjs"

# Die Browser-Specs haengen ihre Datenbank an ${process.pid} und sind damit
# schon je Lauf eigen — ein anderes Mittel mit derselben Wirkung. Dass die Wache
# sie nicht liest, ist eine Grenze und keine Deckung; hier steht sie fest.
frischer_baum
cat > "$BAU/tests/irgendwas.spec.ts" <<'EOF'
const DB = `/tmp/aregoland-irgendwas-${process.pid}.db`;
EOF
belegt "$BAU/tests/irgendwas.spec.ts" '/tmp/aregoland-irgendwas-'
fall "eine .spec.ts liegt ausserhalb des Geltungsbereichs" GRUEN

# ── Und die Stelle, an der die Wache selbst blind wuerde ────────────────────
frischer_baum
rm -rf "$BAU/daemon"
fall "fehlender Ordner ist ROT, nicht 'nichts gefunden'" ROT "gibt es nicht"

echo
if [ "$fehler" -gt 0 ]; then
  echo "Selbsttest Ablage-Wache ROT — $fehler Fall(e) fehlgeschlagen."
  exit 1
fi
echo "Selbsttest Ablage-Wache gruen (14 Faelle)."
