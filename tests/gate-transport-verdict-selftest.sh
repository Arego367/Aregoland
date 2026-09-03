#!/usr/bin/env bash
#
# Deckblatt 1613 — Selbsttest fuer tests/gate-transport-verdict.mjs.
#
# WARUM DAS URTEIL GEPRUEFT WIRD: Es entscheidet, ob ein ROTES Gate noch einmal
# antreten darf. Verrutscht es in die eine Richtung, wird eine echte Regression
# wegwiederholt und geht raus — genau das, wogegen das Gate gebaut ist.
# Verrutscht es in die andere, ist es wirkungslos und der naechste
# Dev-Server-Aussetzer haelt wieder den Deploy fuer alle auf. Beide Richtungen
# sind hier festgenagelt, denn im Normalfall laeuft dieser Code NIE (nur bei
# rotem Gate) — man sieht ihm nicht an, ob er noch richtig urteilt.
# Gleiche Klasse wie port-waechter-selftest.sh und tmp-space-guard-selftest.sh.
#
# WIE GEPRUEFT WIRD: gegen KUENSTLICHE Playwright-Berichte in einem
# Wegwerf-Ordner. Kein Browser, kein Server, kein Port — reines Textlesen, darum
# Phase 0. Fall A ist der echte Bericht aus Lauf 10861 in seiner Form
# nachgebaut: zwei Versuche mit der Transport-Zeile, der dritte ein Timeout.
# Genau daran scheitert die naheliegende Regel „ALLE Versuche muessen die
# Transport-Zeile tragen": der dritte Versuch trug sie nicht mehr, weil der Lauf
# am selben Import haengen blieb, statt abzubrechen. Als Mutant gemessen (siehe
# unten) — er faellt an Fall A, und nur an ihm.
#
# GEMESSEN (03.09.2026, gegen 61f5ff0e):
#   · heiler Stand, 5 Laeufe  -> 5x gruen (kein Fehlalarm)
#   · 10 Mutanten des Urteils -> alle 10 rot, jeder mit dem Fall, der ihn faellt
#   · 1 Mutant, der gruen BLEIBEN muss (alle Bezeichner durchgehend umbenannt)
#     -> gruen. Der Selbsttest haengt also am Verhalten, nicht an Namen; eine
#     spaetere Umbenennung haelt nicht den Deploy fuer alle auf.
#   UND DORT, WO DAS GATE LAEUFT (Bau-Server, node v22.23.2 gegen v22.22.1 am
#   Arbeitsplatz): 5/5 gruen, und der Mutant „ALLE Versuche muessen die
#   Transport-Zeile tragen" faellt auch dort rot — das Urteil beisst also
#   wirklich auf jener Laufzeit, statt dort nur gruen zu drucken.
#   NACHGEMESSEN gegen den zusammengefuehrten Stand 6ba67f0c (1606f hatte die
#   Gate-Datei inzwischen an anderer Stelle geaendert, SMOKE_TESTS): Selbsttest
#   gruen, derselbe Mutant dort ebenfalls rot — die Zahlen oben handeln also
#   nicht von einem Baum, den danach niemand mehr hat.
#   Die Zahlen stehen HIER und nicht auch noch in der Card — eine zweite Kopie
#   laeuft beim ersten neuen Fall auseinander.
#
# Aufruf:  bash tests/gate-transport-verdict-selftest.sh [urteil.mjs]
#          Das Argument gibt es nur fuer die Mutanten-Messung (Kopie des Urteils
#          mutieren, statt das Original kaputtzumachen und zurueckdrehen zu
#          muessen — dabei bleibt irgendwann etwas liegen). Ohne Argument gilt
#          das echte Urteil.
set -euo pipefail
cd "$(dirname "$0")/.."

URTEIL="${1:-$(pwd)/tests/gate-transport-verdict.mjs}"
BAU=$(mktemp -d /tmp/gate-transport-verdict-selftest-XXXXXX)
trap 'rm -rf "$BAU"' EXIT
fehler=0

# Ein Test-Ergebnis mit beliebig vielen Versuchen. Jeder Versuch ist eine
# Fehlermeldung; die Form ist die des Playwright-JSON-Reporters.
versuche_json() {
  local erster=1
  for meldung in "$@"; do
    [ $erster -eq 1 ] || printf ','
    erster=0
    printf '{"status":"failed","errors":[{"message":%s}]}' "$meldung"
  done
}

# Ein Bericht mit GENAU EINEM roten Test und den uebergebenen Versuchen.
bericht_mit() {
  local datei="$1"; shift
  {
    printf '{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":0,"skipped":0},'
    printf '"suites":[{"title":"chromium","specs":[{"title":"destroy raeumt alles auf",'
    printf '"file":"tests/call-edge-cases.spec.ts","line":162,'
    printf '"tests":[{"status":"unexpected","results":['
    versuche_json "$@"
    printf ']}]}]}]}'
  } > "$datei"
}

pruefe() {
  local name="$1" datei="$2" erwartet="$3"
  local rc=0
  node "$URTEIL" "$datei" > "$BAU/ausgabe.txt" 2>&1 || rc=$?
  if [ "$rc" -eq "$erwartet" ]; then
    echo "   ok   — $name (Ausgang $rc)"
  else
    echo "   FEHL — $name: erwartet Ausgang $erwartet, bekommen $rc"
    sed 's/^/          /' "$BAU/ausgabe.txt"
    fehler=$((fehler + 1))
  fi
}

# Die Meldungen als JSON-Strings, mit den ECHTEN Wortlauten aus Lauf 10861 bzw.
# aus einem gerissenen expect(). Die Farb-Steuerzeichen stehen als \u001b wirklich
# drin (JSON macht daraus das Byte 0x1B) — nur so faellt auf, wenn Playwright den
# Marker `expect(` eines Tages MITTENDRIN einfaerbt und ihn damit unlesbar macht.
TRANSPORT='"Error: page.evaluate: TypeError: Failed to fetch dynamically imported module: http://127.0.0.1:5173/src/app/lib/call-manager.ts"'
TIMEOUT='"Test timeout of 90000ms exceeded.\n\nError: page.evaluate: Test timeout of 90000ms exceeded."'
ZUSICHERUNG='"Error: \u001b[2mexpect(\u001b[22m\u001b[31mreceived\u001b[39m\u001b[2m).\u001b[22mtoBe\u001b[2m(\u001b[22m\u001b[32mexpected\u001b[39m\u001b[2m) // Object.is equality\u001b[22m\n\nExpected: \u001b[32midle\u001b[39m\nReceived: \u001b[31mringing\u001b[39m"'
LOCATOR_TIMEOUT='"Error: locator.click: Timeout 30000ms exceeded.\nwaiting for getByTestId(\"tile-people\")"'

echo "── Selbsttest: Urteil ueber einen roten Playwright-Bericht ─────────"

# ── A: der echte Fall (10861) ───────────────────────────────────────────────
# Zwei Versuche mit der Transport-Zeile, der dritte lief in den Zeitrahmen.
# Nichts gemessen -> zweiter Anlauf.
bericht_mit "$BAU/a.json" "$TRANSPORT" "$TRANSPORT" "$TIMEOUT"
pruefe "A: 10861 — zweimal Transport, einmal Timeout -> zweiter Anlauf" "$BAU/a.json" 0

# ── B: eine gerissene Zusicherung wird NIE wegwiederholt ────────────────────
bericht_mit "$BAU/b.json" "$ZUSICHERUNG" "$ZUSICHERUNG" "$ZUSICHERUNG"
pruefe "B: gerissene Zusicherung -> kein zweiter Anlauf" "$BAU/b.json" 1

# ── L: die Zusicherung reisst erst im ZWEITEN Versuch ───────────────────────
# Faellt durch, wenn nur der erste Versuch angeschaut wird.
bericht_mit "$BAU/l.json" "$TRANSPORT" "$ZUSICHERUNG"
pruefe "L: Zusicherung erst im zweiten Versuch -> kein zweiter Anlauf" "$BAU/l.json" 1

# ── D: rot ohne Transport-Zeile bleibt rot ──────────────────────────────────
# Der wackelige Test, der einfach zu langsam war: hier wird NICHTS gerettet.
bericht_mit "$BAU/d.json" "$LOCATOR_TIMEOUT" "$LOCATOR_TIMEOUT" "$LOCATOR_TIMEOUT"
pruefe "D: Locator-Timeout ohne Transport -> kein zweiter Anlauf" "$BAU/d.json" 1

# ── C: gemischt — einer Transport, einer Zusicherung ────────────────────────
cat > "$BAU/c.json" <<EOF
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":2,"flaky":0,"skipped":0},
 "suites":[{"title":"chromium","specs":[
   {"title":"destroy raeumt alles auf","file":"tests/call-edge-cases.spec.ts","line":162,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$TRANSPORT}]}]}]},
   {"title":"Anruf wird angenommen","file":"tests/call-e2e.spec.ts","line":274,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$ZUSICHERUNG}]}]}]}
 ]}]}
EOF
pruefe "C: einer Transport, einer Zusicherung -> kein zweiter Anlauf" "$BAU/c.json" 1

# ── J: der rote Test liegt tief in verschachtelten Suites ───────────────────
cat > "$BAU/j.json" <<EOF
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":0,"skipped":0},
 "suites":[{"title":"chromium","suites":[{"title":"call-edge-cases.spec.ts","suites":[
   {"title":"Verbindungsverlust Edge Cases","specs":[
     {"title":"destroy raeumt alles auf","file":"tests/call-edge-cases.spec.ts","line":162,
      "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$TRANSPORT}]}]}]}
   ]}]}]}]}
EOF
pruefe "J: rot tief in verschachtelten Suites -> zweiter Anlauf" "$BAU/j.json" 0

# ── K: ein flaky daneben stoert nicht ───────────────────────────────────────
# Genau das Bild aus 10861: derselbe Aussetzer, aber der spaetere Versuch der
# Nachbar-Tests lag ausserhalb des Fensters. Die zaehlen als flaky, nicht rot.
cat > "$BAU/k.json" <<EOF
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":2,"skipped":0},
 "suites":[{"title":"chromium","specs":[
   {"title":"destroy raeumt alles auf","file":"tests/call-edge-cases.spec.ts","line":162,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$TRANSPORT}]}]}]},
   {"title":"Anrufer legt auf BEVOR angenommen","file":"tests/call-e2e.spec.ts","line":376,
    "tests":[{"status":"flaky","results":[
      {"status":"failed","errors":[{"message":$TRANSPORT}]},
      {"status":"passed","errors":[]}]}]}
 ]}]}
EOF
pruefe "K: flaky daneben -> zweiter Anlauf fuer den roten" "$BAU/k.json" 0

# ── E: gar kein roter Test ──────────────────────────────────────────────────
cat > "$BAU/e.json" <<'EOF'
{"config":{},"errors":[],"stats":{"expected":725,"unexpected":0,"flaky":0,"skipped":0},"suites":[]}
EOF
pruefe "E: kein roter Test -> kein zweiter Anlauf" "$BAU/e.json" 1

# ── F: die Zahl geht nicht auf (blinder Leser) ──────────────────────────────
# Playwright meldet 2 rote, gefunden wird 1. Ohne diese Gegenprobe waere ein
# Leser, der die Haelfte uebersieht, von einem eindeutigen Ergebnis nicht zu
# unterscheiden.
sed 's/"unexpected":1/"unexpected":2/' "$BAU/a.json" > "$BAU/f.json"
pruefe "F: Bericht meldet mehr rote als gefunden -> kein zweiter Anlauf" "$BAU/f.json" 1

# ── G: globaler Fehler im Lauf ──────────────────────────────────────────────
sed 's/"errors":\[\]/"errors":[{"message":"Error: No tests found"}]/' "$BAU/a.json" > "$BAU/g.json"
pruefe "G: globaler Fehler -> kein zweiter Anlauf" "$BAU/g.json" 1

# ── H: kaputter Bericht ─────────────────────────────────────────────────────
printf '{"config":{},"suites":[' > "$BAU/h.json"
pruefe "H: kaputtes JSON -> kein zweiter Anlauf" "$BAU/h.json" 1

# ── I: gar kein Bericht ─────────────────────────────────────────────────────
rc=0
node "$URTEIL" > "$BAU/ausgabe.txt" 2>&1 || rc=$?
if [ "$rc" -eq 1 ]; then
  echo "   ok   — I: ohne Argument -> kein zweiter Anlauf (Ausgang 1)"
else
  echo "   FEHL — I: ohne Argument: erwartet Ausgang 1, bekommen $rc"
  fehler=$((fehler + 1))
fi

# ── M: Bericht, den es gar nicht gibt ───────────────────────────────────────
rc=0
node "$URTEIL" "$BAU/gibt-es-nicht.json" > "$BAU/ausgabe.txt" 2>&1 || rc=$?
if [ "$rc" -eq 1 ]; then
  echo "   ok   — M: fehlende Datei -> kein zweiter Anlauf (Ausgang 1)"
else
  echo "   FEHL — M: fehlende Datei: erwartet Ausgang 1, bekommen $rc"
  fehler=$((fehler + 1))
fi

echo
if [ "$fehler" -gt 0 ]; then
  echo "Selbsttest ROT — $fehler Fall/Faelle stimmen nicht."
  exit 1
fi
echo "Selbsttest gruen — das Urteil rettet nur, was nachweislich nichts gemessen hat."
