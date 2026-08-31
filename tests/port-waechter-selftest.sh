#!/usr/bin/env bash
#
# Deckblatt 1269 — Selbsttest der drei Port-Wachen (tests/port-waechter.sh).
#
# WARUM DIE WACHEN GEPRUEFT WERDEN: Sie tun im Normalfall NICHTS. Man sieht ihnen
# also nicht an, ob sie noch richtig urteilen. Und seit 1269 tragen sie die ganze
# Zusicherung allein — es gibt keinen eingefrorenen Bestand mehr, gegen den man
# ihr Urteil noch einmal von Hand pruefen koennte. Verrutscht ihr Muster, bleiben
# sie still gruen, und die naechste von Hand geschriebene Port-Zahl haelt wieder
# den Deploy fuer alle auf (1177b: 21 Minuten, sechs unbeteiligte Commits).
# Verrutscht es in die andere Richtung, halten sie JEDEN Deploy auf, ohne dass im
# Commit etwas steht. Beide Richtungen sind hier festgenagelt.
# Dieselbe Klasse wie tmp-space-guard-selftest.sh und deploy-watchdog-selftest.py.
#
# WIE GEPRUEFT WIRD: gegen einen kleinen KUENSTLICHEN Baum in einem Wegwerf-Ordner,
# nicht gegen den echten Bestand. Zwei Gruende. Erstens waeren die Faelle sonst an
# den heutigen Dateinamen festgenagelt und wuerden beim naechsten Aufraeumen falsch
# rot. Zweitens — und das ist der wichtigere — braucht ein Fall wie "derselbe Port
# in zwei Smokes" einen Baum, der wirklich kaputt ist; den echten dafuer kaputt zu
# machen hiesse, ihn hinterher wieder heil machen zu muessen, und genau dabei
# bleibt irgendwann etwas liegen. Der echte Bestand wird ohnehin bei JEDEM Gate-
# Lauf gegen dieselben Wachen gefahren (Phase 1b) — der Gutfall ist also gedeckt.
#
# Kein Netz, kein Server, kein Browser, kein Port wird gebunden: die Wachen lesen
# nur Text. Darum laeuft der Selbsttest in Phase 0.
#
# GEMESSEN: die Zahlen stehen beim Aufruf im Gate (Phase 0) und nur dort — 30
# Laeufe gegen den heilen Stand, jeder von zehn Mutanten der Wache 5x. Eine
# zweite Kopie hier lief nach dem ersten neuen Fall prompt daneben, darum keine.
# Der Bestand, den die Wache prueft, lief dreimal ganz durch: 134 Smokes, 0 rot.
set -euo pipefail
cd "$(dirname "$0")/.."

WACHE="$(pwd)/tests/port-waechter.sh"
BAU=$(mktemp -d /tmp/port-waechter-selftest-XXXXXX)
trap 'rm -rf "$BAU"' EXIT
fehler=0

# ── Der kuenstliche Baum ────────────────────────────────────────────────────
# Er hat alle drei Ordner, die die Wache verlangt, und in jedem einen Smoke, der
# seinen Port richtig holt. In diesem Zustand muss die Wache gruen sein; jeder
# Fall unten macht genau EINE Sache daran kaputt und dreht sie danach zurueck.
frischer_baum() {
  rm -rf "$BAU"; mkdir -p "$BAU/signaling-server" "$BAU/daemon" "$BAU/tests"
  cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
import { smokePort } from './test-port.mjs';
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
EOF
  cat > "$BAU/signaling-server/zwei.smoke.mjs" <<'EOF'
import { smokePort } from './test-port.mjs';
const TEST_PORT = await smokePort();
EOF
  cat > "$BAU/daemon/smoke.mjs" <<'EOF'
import { smokePort } from '../signaling-server/test-port.mjs';
const SERVER_PORT = await smokePort();
EOF
  cat > "$BAU/tests/drei.smoke.mjs" <<'EOF'
import { smokePort } from '../signaling-server/test-port.mjs';
const TEST_PORT = await smokePort();
EOF
}

# fall NAME ERWARTET [MELDUNGS-BROCKEN]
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

echo "── Selbsttest Port-Wachen ──────────────────────────────────────────"

# 0. Der heile Baum ist gruen. Ohne diesen Fall waere jedes ROT unten wertlos:
#    eine Wache, die IMMER rot ist, bestuende alle anderen Faelle.
frischer_baum
fall "heiler Baum ist gruen" GRUEN

# 1. Fester Port im fluechtigen Bereich (>= 32768). Der Fall, der das Gate
#    zweimal grundlos rot gemacht hat (33754 und 34270).
frischer_baum
sed -i "s|await smokePort()|33754|" "$BAU/signaling-server/eins.smoke.mjs"
grep -q 33754 "$BAU/signaling-server/eins.smoke.mjs" || { echo "   ROT — Fall 1: Mutant steht gar nicht im Baum"; exit 1; }
fall "fluechtiger Port faellt auf" ROT "fluechtigen Bereich"

# 2. Derselbe feste Port in ZWEI Dateien. Muss die Doppel-Meldung geben, nicht
#    bloss irgendein Rot — daran erkennt der Leser, welche zwei sich beissen.
frischer_baum
sed -i "s|await smokePort()|30717|" "$BAU/signaling-server/eins.smoke.mjs" "$BAU/signaling-server/zwei.smoke.mjs"
fall "Doppel-Port faellt auf" ROT "in mehreren Smokes"

# 3. Zwei Aufrufe der Vergabe in EINER Datei sind keine Fundstelle. Der Fall
#    haengt am Muster, nicht an einer der drei Wachen: `await smokePort()` traegt
#    gar keine Zahl, darf also nie als Port-Zuweisung durchgehen. Wuerde das Muster
#    hier anschlagen, waere jeder umgestellte Smoke rot — also ausgerechnet der
#    heile Zustand.
#    (Was diese Zeile NICHT prueft, und das gehoert dazu: die Regel der zweiten
#    Wache, dass derselbe Port zweimal in EINER Datei erlaubt ist. Sie laesst sich
#    seit 1269 nicht mehr ausloesen — zwei feste Zahlen in einer Datei sind schon
#    fuer die dritte Wache rot, egal ob gleich oder verschieden. Die Regel steht
#    nur noch fuer den Fall, dass jemand die dritte Wache wieder lockert.)
frischer_baum
cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
import { smokePort } from './test-port.mjs';
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
EOF
fall "zwei Vergaben in einer Datei sind keine Fundstelle" GRUEN

# 4. EIN einzelner von Hand gewaehlter Port unter 32768, der mit keinem anderen
#    kollidiert. Bis 1269 war genau das erlaubt (eingefrorener Bestand) — das ist
#    der Fall, den dieses Deckblatt zugemacht hat.
frischer_baum
sed -i "s|await smokePort()|30717|" "$BAU/signaling-server/eins.smoke.mjs"
fall "einzelne Hand-Zahl faellt auf" ROT "von Hand gewaehlt"

# 5. Dieselbe Hand-Zahl in tests/. Bis 1269 hat die Wache diesen Ordner gar nicht
#    angesehen — dort standen 30733, 18765 und 18767 jahrelang unbemerkt.
frischer_baum
sed -i "s|await smokePort()|30733|" "$BAU/tests/drei.smoke.mjs"
fall "Hand-Zahl in tests/ faellt auf" ROT "drei.smoke.mjs"

# 6. Dieselbe Hand-Zahl in daemon/. Der Haupt-Smoke dort heisst schlicht
#    `smoke.mjs` — mit dem Muster `*.smoke.mjs` entginge er der Wache ganz.
frischer_baum
sed -i "s|await smokePort()|30980|" "$BAU/daemon/smoke.mjs"
fall "Hand-Zahl in daemon/smoke.mjs faellt auf" ROT "daemon/smoke.mjs"

# 7. Der Port als zweites Argument von `spawnServer` — die Schreibweise ohne
#    eigenen Bezeichner. Ohne diesen Zweig waere ein Smoke mit mehreren Servern
#    unsichtbar (space-sync-limits schreibt genau so).
frischer_baum
cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
const server = spawnServer('rate', 30819, { X: '3' });
EOF
fall "spawnServer-Argument faellt auf" ROT "von Hand gewaehlt"

# 8. camelCase-Bezeichner (`bytePort`) — so schreiben die beiden Nest-Smokes in
#    tests/. Ohne diesen Zweig waeren sie unsichtbar.
frischer_baum
cat > "$BAU/tests/drei.smoke.mjs" <<'EOF'
const cfg = { bytePort: 18767, byteHost: '127.0.0.1' };
EOF
fall "camelCase bytePort faellt auf" ROT "drei.smoke.mjs"

# 9. GEGENPROBE — ein Wort, das bloss auf „port" endet, darf NICHT rot werden.
#    `Import`, `Export`, `Support`, `Report`: in tests/gdpr-export.smoke.mjs steht
#    ein solcher Fall wirklich. Ein falsches Rot hier haelt jeden Deploy auf, auch
#    den von Leuten, die mit Ports nichts zu tun haben — es waere schaedlicher als
#    die Luecke, gegen die die Wache steht.
frischer_baum
cat >> "$BAU/tests/drei.smoke.mjs" <<'EOF'
const daten = { Import: 40960, Export: 30717, Support: 18765, Report: 33754 };
EOF
grep -q "Import: 40960" "$BAU/tests/drei.smoke.mjs" || { echo "   ROT — Fall 9: Mutant steht gar nicht im Baum"; exit 1; }
fall "Import/Export/Support/Report bleiben gruen" GRUEN

# 10. GEGENPROBE — eine Wartezeit hinter `PORT` darf nicht als Port zaehlen.
#     `PORT_TIMEOUT_MS = 60000` laege sonst im fluechtigen Bereich und gaebe ein
#     falsches Rot. Ein ganzes Wort hinter PORT zaehlt nicht mit, ein einzelnes
#     Anhaengsel (`PORT_A`) schon — Fall 11 haelt die andere Haelfte fest.
frischer_baum
cat >> "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
const PORT_TIMEOUT_MS = 60000;
EOF
fall "PORT_TIMEOUT_MS bleibt gruen" GRUEN

# 11. Ein einzelnes Anhaengsel hinter PORT zaehlt MIT (`PORT_A`, `PORT2`). So
#     nummeriert ein Smoke seine zwei Server durch; ohne diesen Zweig war die
#     Wache genau dort blind (turn-credentials kam mit 30822/30823 vorbei).
frischer_baum
cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
const PORT_A = '30822';
EOF
fall "PORT_A faellt auf" ROT "von Hand gewaehlt"

# 12. Ein Schalter-Nullwert ist kein fester Port. `process.env.PORT = '0'` heisst
#     "der Kernel waehlt"; zwei Smokes machen das absichtlich (auto-cleanup,
#     retention-deadlines): sie importieren den Server nur fuer das Schema und
#     rufen ihn nie ueber HTTP.
frischer_baum
cat > "$BAU/signaling-server/eins.smoke.mjs" <<'EOF'
process.env.PORT = '0';
EOF
fall "PORT = '0' bleibt gruen" GRUEN

# 12b. Und die ANDERE Null, die genauso aussieht und das Gegenteil bedeutet:
#      `bytePort: 0` schaltet den Server GANZ AUS (daemon/nest/byte-server.js:
#      `if (!cfg.bytePort) return { server: null }`; als NEST_BYTE_PORT=0 ein
#      echter Betriebs-Schalter). Sie steht hier als eigener Fall, obwohl beide
#      an derselben 1024er-Grenze haengen — nicht wegen der Wache, sondern wegen
#      des naechsten Lesers: wer die zwei Nullen verwechselt und dieser hier
#      `await smokePort()` gibt, macht aus einem Aus-Fall einen An-Fall, und der
#      Lauf wird davon NICHT rot. Er misst dann nur etwas anderes.
frischer_baum
cat > "$BAU/tests/drei.smoke.mjs" <<'EOF'
const cfg = { bytePort: 0, byteHost: '127.0.0.1' };
EOF
fall "bytePort: 0 bleibt gruen (Server AUS, nicht Kernel-Wahl)" GRUEN

# 13. Fehlt einer der drei Ordner, ist das ROT und nicht "nichts gefunden".
#     Ohne diese Pruefung wuerde ein Umbenennen die Wache still auf null
#     Fundstellen setzen — sie bliebe dauerhaft gruen und niemandem fiele es auf.
frischer_baum
rm -rf "$BAU/tests"
fall "fehlender Ordner faellt auf" ROT "gibt es nicht"

# 14. Und die Wache muss im Gate auch WIRKLICH GERUFEN werden. Ein Prueflauf, den
#     niemand scharf ruft, ist Deko. (Die Grenze davon, offen benannt: faellt der
#     Aufruf DIESES Selbsttests weg, merkt es niemand — kein Pruefwerkzeug
#     bemerkt seine eigene Abschaltung. Dieselbe Grenze wie bei den fuenf
#     Selbsttests in Phase 0.)
if grep -q '^bash tests/port-waechter\.sh$' tests/core-flows-gate.sh; then
  echo "   ok   — das Gate ruft tests/port-waechter.sh wirklich auf"
else
  echo "   ROT  — tests/core-flows-gate.sh ruft die Wache nicht mehr auf"
  fehler=$((fehler + 1))
fi

if [ "$fehler" -gt 0 ]; then
  echo "Selbsttest Port-Wachen ROT ($fehler Fall/Faelle)."
  exit 1
fi
echo "Selbsttest Port-Wachen gruen (15 Faelle)."
