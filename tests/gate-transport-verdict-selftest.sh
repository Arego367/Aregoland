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
# GEMESSEN FUER DEN DRITTEN AUSGANG (08.09.2026, gegen 1f1ee903 + die Aenderung
# dieses Deckblatts; die zwoelf Faelle A–M von oben laufen unveraendert mit):
#   · heiler Stand, 15 Laeufe -> 15x gruen, 0x falsch-rot
#   · 13 Mutanten des Urteils, jeder 5x und jeder VOR dem Lesen des Ergebnisses
#     als im Baum stehend belegt -> 5/5 rot bei allen 13. Zu jedem steht der
#     Fall, an dem er STIRBT — zwei Mutanten am selben Halt hiessen, dass die
#     uebrigen Halte unbelegt sind:
#       Platz-Ausgang ganz weg ....................... N, O, T, W
#       Bericht-Marker nicht gelesen ................. N, T
#       Messung nicht gelesen ........................ O, W
#       Marker gross/klein-empfindlich ............... X
#       Titel zaehlen als Fehlermeldung .............. U
#       nur rote Tests statt aller ................... T
#       Schwelle auf 2000 MB ......................... P, Q, U, V
#       Schwellen-Vergleich <= statt < ............... V
#       kaputter Merker gilt als voll ................ R
#       Platz-Ausgang gibt 1 statt 2 ................. N, O, T, W
#       Platz erst NACH der Zusicherung .............. N, O, T, W
#       fehlender Merker gilt als voll ............... S
#       Zusicherung schlaegt Platz nicht mehr ........ L
#   · 1 Mutant, der gruen BLEIBEN muss (alle neuen Bezeichner durchgehend
#     umbenannt) -> 0/5 rot, zweimal unabhaengig gemessen.
#   UND DORT, WO DAS GATE LAEUFT (Bau-Server, node v22.23.2): 5/5 gruen.
#
#   EIN MUTANT BLIEB BEIM ERSTEN DURCHGANG GRUEN, und das war ein echter Befund
#   am Selbsttest, keine Gleichwertigkeit: „Marker gross/klein-empfindlich".
#   Der Kopf des Urteils begruendet sein `toLowerCase()` damit, dass auch
#   `No space left on device` trifft — nur trug jeder damalige Fall die
#   Kleinschreibung schon im Text. Fall X ist daraufhin dazugekommen (und deckt
#   im selben Zug den Zweig ab, der `bericht.errors` mitliest). Eine Zusage im
#   Kommentar, die kein Fall haelt, ist keine.
#
# MEASURED FOR THE FOURTH EXIT (25.09.2026, cover sheet 1621; every case above
# runs along unchanged): healthy tree green. 6 mutants, each red, with the case
# it dies on:
#       "never started" branch removed .............. Y
#       attempts in the report ignored .............. Z2
#       Playwright's own count ignored .............. Z
#       exit 1 instead of 3 ......................... Y
#       global message not printed .................. Y (path line)
#       stack not cut off ........................... Y (stack line)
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
  local name="$1" datei="$2" erwartet="$3" platz="${4:-}"
  local rc=0
  node "$URTEIL" "$datei" ${platz:+"$platz"} > "$BAU/ausgabe.txt" 2>&1 || rc=$?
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

# ══ Der volle Platz (Deckblatt 1792) ════════════════════════════════════════
#
# ANLASS, gemessen am 08.09.2026 (Forgejo-Aufgabe 11675, Commit df96b4bd):
# Waehrend Phase 2 lief `/` auf dem Bau-Server von 09:03:21 bis 09:07:49 UTC auf
# 100 %. Playwright meldete 157mal `browserType.launch: ENOSPC`, der Lauf endete
# mit 66 failed / 1 flaky / 744 passed — und dieses Urteil schrieb „ist ohne
# Transport-Aussetzer rot -> Befund ueber die App". An der App war nichts.
#
# BEIDE RICHTUNGEN stehen hier, und die zweite ist die wichtigere: ein roter
# Lauf OHNE Platzmangel muss weiter „Befund ueber die App" sagen (Faelle P, R,
# U, V). Sonst waere aus dem Riegel eine Ausrede geworden, hinter der echte
# Befunde verschwinden — und das waere schlimmer als der Zustand von vorher.

# Die Meldungen aus dem echten Lauf 11675, Wort fuer Wort aus dem Protokoll
# (`actions_log/Aregoland/aregoland/9b/11675.log.zst`).
ENOSPC='"Error: browserType.launch: ENOSPC: no space left on device, mkdtemp '"'"'/tmp/playwright-artifacts-E3G4hJ'"'"'"'
GESCHLOSSEN='"Error: browser.newContext: Error setting storage state:\nTarget page, context or browser has been closed"'

# Ein Platz-Merker in der Form, die tests/gate-space-sampler.sh schreibt.
platz_merker() { # datei, min_kb, proben
  cat > "$1" <<EOF
verzeichnis=/tmp
gestartet=2026-09-08T08:44:32Z
start_kb=2600000
min_kb=$2
min_zeit=2026-09-08T09:03:21Z
letzte_probe=2026-09-08T09:10:53Z
proben=$3
lesefehler=0
schreibfehler=0
EOF
}

# ── N: der echte Fall 11675 — ENOSPC im Bericht, ohne jede Messung ──────────
# Der Bericht ALLEIN muss tragen: der Abtaster kann fehlen (aelterer Stand,
# Aufruf von Hand), und dann bleibt dies der einzige Weg.
bericht_mit "$BAU/n.json" "$GESCHLOSSEN" "$ENOSPC" "$ENOSPC"
pruefe "N: 11675 — ENOSPC im Bericht, kein Merker -> kein Urteil" "$BAU/n.json" 2

# ── O: die Messung allein traegt auch ──────────────────────────────────────
# Der Gegenfall zu N: im Bericht steht KEIN ENOSPC (nur eine gerissene
# Zusicherung), aber der Abtaster hat 0 MB gesehen. Ein volles Dateisystem
# bricht Chromiums Profil unter /tmp — eine Zusicherung sagt dann nichts mehr
# ueber unseren Code. Ohne diesen Fall haenge alles an einer Zeichenkette, die
# Playwright jederzeit umformulieren kann.
platz_merker "$BAU/platz-voll.txt" 0 210
bericht_mit "$BAU/o.json" "$ZUSICHERUNG" "$ZUSICHERUNG"
pruefe "O: Merker sagt 0 MB, Bericht sagt Zusicherung -> kein Urteil" "$BAU/o.json" 2 "$BAU/platz-voll.txt"

# ── P: DER FALL, DER GRUEN BLEIBEN MUSS ─────────────────────────────────────
# Genug Platz gemessen + gerissene Zusicherung -> weiterhin „Befund ueber die
# App". Faellt dieser Fall, ist der neue Ausgang eine Ausrede geworden.
platz_merker "$BAU/platz-frei.txt" 1500000 210
pruefe "P: Platz frei + Zusicherung -> Befund ueber die App" "$BAU/b.json" 1 "$BAU/platz-frei.txt"

# ── Q: genug Platz haelt die Rettung nicht auf ──────────────────────────────
pruefe "Q: Platz frei + Transport-Aussetzer -> zweiter Anlauf" "$BAU/a.json" 0 "$BAU/platz-frei.txt"

# ── R: ein kaputter Merker wird NICHT zu „kein Urteil" ──────────────────────
# Sonst waere eine beschaedigte Datei die bequemste Ausrede von allen. Er faellt
# auf den Bericht-Weg zurueck und sagt das im Klartext.
printf 'verzeichnis=/tmp\nproben=0\nmin_kb=\n' > "$BAU/platz-kaputt.txt"
pruefe "R: kaputter Merker + Zusicherung -> Befund ueber die App" "$BAU/b.json" 1 "$BAU/platz-kaputt.txt"

# ── S: Merker, den es gar nicht gibt ────────────────────────────────────────
pruefe "S: fehlender Merker + Zusicherung -> Befund ueber die App" "$BAU/b.json" 1 "$BAU/gibt-es-nicht.txt"

# ── T: ENOSPC nur beim flaky Nachbarn ───────────────────────────────────────
# Ein voller Platz trifft die MASCHINE, nicht einen Test. Zeigt er sich nur an
# einem Nachbarn, der im zweiten Versuch durchkam, ist er trotzdem passiert —
# genau das Bild aus 11675 (66 rot, 1 flaky). Faellt dieser Fall, liest das
# Urteil nur die roten Tests und uebersieht den Beleg daneben.
cat > "$BAU/t.json" <<EOF
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":1,"skipped":0},
 "suites":[{"title":"chromium","specs":[
   {"title":"Eine Spanne erinnert an JEDEM ihrer Tage","file":"tests/reminder-plan-local.spec.ts","line":253,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$LOCATOR_TIMEOUT}]}]}]},
   {"title":"Anrufer legt auf BEVOR angenommen","file":"tests/call-e2e.spec.ts","line":376,
    "tests":[{"status":"flaky","results":[
      {"status":"failed","errors":[{"message":$ENOSPC}]},
      {"status":"passed","errors":[]}]}]}
 ]}]}
EOF
pruefe "T: ENOSPC nur beim flaky Nachbarn -> kein Urteil" "$BAU/t.json" 2

# ── U: ein Test, der ENOSPC im NAMEN traegt, kippt nichts ───────────────────
# Gelesen werden nur Fehlermeldungen, nie Titel. Ohne diese Grenze koennte ein
# Test das Urteil ueber die ganze Maschine umstellen, indem er so heisst.
cat > "$BAU/u.json" <<EOF
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":0,"skipped":0},
 "suites":[{"title":"chromium","specs":[
   {"title":"meldet no space left on device im Klartext","file":"tests/upload-quota.spec.ts","line":42,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":$ZUSICHERUNG}]}]}]}
 ]}]}
EOF
pruefe "U: ENOSPC nur im Test-NAMEN -> Befund ueber die App" "$BAU/u.json" 1 "$BAU/platz-frei.txt"

# ── X: die Gross-/Kleinschreibung, und der globale Fehler ───────────────────
# Zwei Luecken in einem Fall, beide beim Bauen aufgefallen und nicht vorher
# gedacht: (1) Der Kopf des Urteils begruendet sein `toLowerCase()` damit, dass
# auch `No space left on device` trifft — GEMESSEN blieb der Mutant „ohne
# toLowerCase" trotzdem gruen, weil jeder andere Fall die Kleinschreibung schon
# im Text traegt. Eine Zusage im Kommentar, die kein Fall haelt, ist keine.
# (2) Ein Platz-Marker im GLOBALEN Fehler des Laufs: so meldet die Shell es
# (`sh: 1: cannot create ...: No space left on device`), wenn der Dev-Server
# gar nicht erst hochkommt. Ohne diesen Fall waere der Zweig, der
# `bericht.errors` mitliest, von keinem Fall beruehrt.
cat > "$BAU/x.json" <<'EOF'
{"config":{},
 "errors":[{"message":"Error: Process from config.webServer exited early.\nsh: 1: cannot create /tmp/vite-cache/x: No space left on device"}],
 "stats":{"expected":0,"unexpected":0,"flaky":0,"skipped":0},"suites":[]}
EOF
pruefe "X: No space left on device im globalen Fehler -> kein Urteil" "$BAU/x.json" 2

# ── Y/Z: the run never started (cover sheet 1621, error #108) ──────────────
# globalSetup aborted because a FOREIGN dev server answered on the port.
# Playwright lists the tests, but none has an attempt. That is no finding about
# the app (exit 3) — and the message itself must stand in the log, because it
# names the reason (P14).
cat > "$BAU/y.json" <<'EOF'
{"config":{},
 "errors":[{"message":"Error: \n  Der Dev-Server unter http://127.0.0.1:5173 gehört NICHT zu diesem Arbeitsordner.\n\n    Dieser Arbeitsordner: /root/Aregoland-work/1620\n    Der Server liefert:   /root/Aregoland-work/1599\n\n    at mismatch (/root/Aregoland-work/1620/tests/assert-own-dev-server.ts:57:10)"}],
 "stats":{"expected":0,"unexpected":0,"flaky":0,"skipped":0},
 "suites":[{"title":"call-e2e.spec.ts","specs":[{"title":"x","file":"call-e2e.spec.ts","line":3,
   "tests":[{"status":"skipped","results":[]}]}]}]}
EOF
pruefe "Y: #108 — globaler Fehler, kein Test lief -> nicht angefangen" "$BAU/y.json" 3
for erwartet in 'PHASE 2 NEVER STARTED' 'Der Server liefert:   /root/Aregoland-work/1599'; do
  if grep -qF -- "$erwartet" "$BAU/ausgabe.txt"; then
    echo "   ok   — Y: Ausgabe nennt „$erwartet\""
  else
    echo "   FEHL — Y: Ausgabe nennt „$erwartet\" nicht"
    sed 's/^/          /' "$BAU/ausgabe.txt"
    fehler=$((fehler + 1))
  fi
done
# The stack does not belong in the log: the reporting site reads `at <file>`
# lines as Playwright's own output.
if grep -q 'at mismatch' "$BAU/ausgabe.txt"; then
  echo "   FEHL — Y: Stapel-Zeile steht in der Ausgabe"
  fehler=$((fehler + 1))
else
  echo "   ok   — Y: Stapel bleibt draussen"
fi
# Z: the same report, but Playwright's own count says something ran.
# Report and count contradict each other -> no "never started".
sed 's/"expected":0/"expected":5/' "$BAU/y.json" > "$BAU/z.json"
pruefe "Z: globaler Fehler, Zaehlung sagt gelaufen -> Befund (Zweifel)" "$BAU/z.json" 1
# Z2: the other way round — the count says 0, but a test has an attempt.
sed 's/"results":\[\]/"results":[{"status":"failed","errors":[]}]/' "$BAU/y.json" > "$BAU/z2.json"
pruefe "Z2: globaler Fehler, ein Test hat einen Versuch -> Befund (Zweifel)" "$BAU/z2.json" 1

# ── V/W: die Schwelle von BEIDEN Seiten ─────────────────────────────────────
# Wer die Grenze einer Toleranz behauptet, hat sie von beiden Seiten angefahren
# oder er hat sie geraten. Untergrenze sind 300 MB (GATE_PLATZ_MIN_MB).
platz_merker "$BAU/platz-genau.txt" 307200 210      # exakt 300 MB
pruefe "V: exakt an der Untergrenze (300 MB) -> noch kein Platzmangel" "$BAU/b.json" 1 "$BAU/platz-genau.txt"
platz_merker "$BAU/platz-knapp.txt" 306175 210      # 298,999 MB, rundet auf 299
pruefe "W: einen Schritt darunter (299 MB) -> kein Urteil" "$BAU/b.json" 2 "$BAU/platz-knapp.txt"

echo
if [ "$fehler" -gt 0 ]; then
  echo "Selbsttest ROT — $fehler Fall/Faelle stimmen nicht."
  exit 1
fi
echo "Selbsttest gruen — das Urteil rettet nur, was nachweislich nichts gemessen hat."
