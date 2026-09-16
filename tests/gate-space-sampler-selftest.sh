#!/usr/bin/env bash
#
# Deckblatt 1792 — Selbsttest fuer tests/gate-space-sampler.sh.
#
# WARUM DER ABTASTER GEPRUEFT WIRD: Er ist ein Zeuge, kein Wachhund — er bricht
# nie etwas ab und wird nie rot. Man sieht ihm also im Normalbetrieb NICHT an,
# ob er noch richtig misst. Verrutscht seine Rechnung, schreibt er weiter brav
# eine Zahl, und das Urteil darueber (tests/gate-transport-verdict.mjs) stuetzt
# sich auf sie. Der teuerste Fehler waere dabei still: schriebe er den LETZTEN
# statt den KLEINSTEN Wert, saehe jeder Lauf gesund aus — die Stoerung von
# 11675 heilte sich nach vier Minuten selbst, `/` war am Lauf-Ende wieder zu
# 52 % frei. Genau diese eine Verwechslung macht das Netz wertlos, ohne dass
# irgendwo etwas rot wird.
# Gleiche Klasse wie tmp-space-guard-selftest.sh und port-waechter-selftest.sh.
#
# WIE OHNE ECHTES VOLLLAUFEN GEPRUEFT WIRD — und warum das trotzdem etwas
# beweist: Ein Dateisystem absichtlich vollzuschreiben ist auf dem Bau-Server
# gefaehrlich (`/tmp` liegt dort auf `/dev/sda1` neben Forgejo, Docker und den
# Protokollen — so ist die Maschine am 05.09.2026 vollgelaufen, 1677). Gebraucht
# wird es auch nicht: der Abtaster liest den freien Platz mit `df`, und `df` ist
# eine ganz normale Eingabe. Ein `df` frueher im PATH stellt jede Folge von
# Messwerten her, ohne Backdoor und ohne Schalter, den nur der Test kennt.
#
# GEMESSEN (08.09.2026, gegen 1f1ee903 + die Aenderung dieses Deckblatts) — die
# Zahlen stehen HIER und nicht zusaetzlich in einer Card (eine zweite Kopie
# laeuft beim ersten neuen Fall auseinander):
#   · heiler Stand, 15 Laeufe -> 15x gruen, 0x falsch-rot, ein Lauf ~6 s
#   · 7 Mutanten des Abtasters + 4 der Gate-Verdrahtung, jeder 5x und jeder VOR
#     dem Lesen des Ergebnisses als im Baum stehend belegt -> 5/5 rot bei allen
#     11, jeder mit dem Halt, an dem er STIRBT:
#       letzter statt kleinster Wert ................. min_kb + Urteils-Paarung
#       Lesefehler beendet den Abtaster .............. „danach weitergemessen"
#       erfundene Zahl statt leerem min_kb ........... „ohne Lesung bleibt leer"
#       Eltern-Pruefung weg .......................... Waisenkind-Fall
#       start_kb wird mitgezogen ..................... „start_kb ist der ERSTE"
#       min_zeit faellt weg .......................... „min_zeit steht dabei"
#       min_kb traegt start_kb ....................... min_kb + Urteils-Paarung
#       Abtaster-Aufruf aus dem Gate entfernt ........ „Gate ruft den Abtaster"
#       Abtaster erst NACH dem Playwright-Lauf ....... Reihenfolge-Fall
#       Merker nicht ans Urteil weitergereicht ....... Zwei-Argumente-Fall
#       Selbsttest faellt aus Phase 0 ................ „Gate ruft diesen"
#   · 2 Mutanten, die gruen BLEIBEN muessen (alle Bezeichner des Abtasters bzw.
#     die Merker-Variable im Gate durchgehend umbenannt) -> je 0/5 rot.
#   UND DORT, WO DAS GATE LAEUFT (Bau-Server, node v22.23.2, bash 5.2.21):
#     5/5 gruen, und der Mutant „letzter statt kleinster Wert" faellt auch dort
#     5/5 rot — der Selbsttest beisst also wirklich auf jener Laufzeit, statt
#     dort nur gruen zu drucken.
#
#   EIN MUTANT BLIEB BEIM ERSTEN DURCHGANG GRUEN, und der Befund lag am Aufbau:
#   „start_kb wird mitgezogen". Die Messfolge lief damals 900000 → … → 900000,
#   erster und letzter Wert waren gleich, der Fall konnte die beiden gar nicht
#   unterscheiden. Seitdem endet sie auf 640000. Eine Zusicherung, die in ihrem
#   eigenen Aufbau nicht falsch werden KANN, misst nichts.
#
# Aufruf:  bash tests/gate-space-sampler-selftest.sh [abtaster.sh]
#          Das Argument gibt es nur fuer die Mutanten-Messung.
set -euo pipefail
cd "$(dirname "$0")/.."

ABTASTER="${1:-$(pwd)/tests/gate-space-sampler.sh}"
BAU="$(mktemp -d)"
trap 'rm -rf "$BAU"' EXIT
fehler=0

pruefe() { # name, bedingung-erfuellt(0/1)
  if [ "$2" -eq 0 ]; then
    echo "   ok   — $1"
  else
    echo "   ROT  — $1"
    fehler=$((fehler + 1))
  fi
}

# Ein `df`, das eine vorgegebene Folge liefert. `X` heisst „df scheitert" —
# genau der Fall, in dem ein Abtaster, der beim ersten Stolpern aufgibt, den
# Rest der Stoerung verpasst.
mkdir -p "$BAU/bin"
cat > "$BAU/bin/df" <<'STUB'
#!/usr/bin/env bash
i="$(cat "$STUB_ZAEHLER" 2>/dev/null || echo 0)"
read -r -a werte <<< "$STUB_WERTE"
letzter=$(( ${#werte[@]} - 1 ))
[ "$i" -le "$letzter" ] || i="$letzter"
w="${werte[$i]}"
echo $(( $(cat "$STUB_ZAEHLER" 2>/dev/null || echo 0) + 1 )) > "$STUB_ZAEHLER"
[ "$w" = "X" ] && exit 1
printf 'Filesystem 1024-blocks Used Available Capacity Mounted-on\n'
printf '/dev/sda1 39321600 20000000 %s 52%% /\n' "$w"
STUB
chmod +x "$BAU/bin/df"
export STUB_ZAEHLER="$BAU/zaehler"

# Den Abtaster laufen lassen, bis er `anzahl` Werte verbraucht hat, dann TERM.
# Gewartet wird auf den ZAEHLER und nicht auf die Uhr: sonst haenge das Ergebnis
# an der Last der Maschine, und ein flackernder Eintrag im Gate haelt jeden
# Deploy auf, ohne dass etwas kaputt ist.
# Der Abstand ist hier 0,2 s statt der 5 s aus dem Gate: gemessen wird die
# RECHNUNG (Minimum behalten, Lesefehler ueberleben), und die haengt an der Zahl
# der Proben, nicht an der Uhr. Mit 1 s brauchte dieser Selbsttest 23 s und
# waere in Phase 0 der teuerste von allen — neben Pruefungen, die
# Millisekunden kosten.
laufen_lassen() { # werte..., -> $BAU/merker.txt
  : > "$STUB_ZAEHLER"
  echo 0 > "$STUB_ZAEHLER"
  rm -f "$BAU/merker.txt"
  export STUB_WERTE="$*"
  local anzahl=$#
  PATH="$BAU/bin:$PATH" bash "$ABTASTER" /tmp "$BAU/merker.txt" 0.2 0 120 &
  local pid=$!
  local i
  for i in $(seq 1 100); do
    [ "$(cat "$STUB_ZAEHLER" 2>/dev/null || echo 0)" -ge "$anzahl" ] && break
    sleep 0.1
  done
  kill -TERM "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}

feld() { sed -n "s/^$1=//p" "$BAU/merker.txt" | sed -n 1p; }

echo "── Selbsttest Platz-Abtaster (Deckblatt 1792) ──────────────────────"

# ── Fall 1: das MINIMUM, nicht der letzte Wert ─────────────────────────────
# Die Folge steigt am Ende wieder — genau wie die echte Stoerung, die sich nach
# vier Minuten selbst heilte. Wer den letzten Wert schreibt, bekommt 640000 und
# meldet eine gesunde Maschine.
#
# UND SIE ENDET NICHT AUF IHREM ANFANGSWERT, das ist kein Zufall: die erste
# Fassung lief 900000 → … → 900000, und der Mutant „start_kb wird mitgezogen"
# blieb dabei GEMESSEN gruen — erster und letzter Wert waren gleich, der Fall
# konnte die beiden gar nicht unterscheiden. Eine Zusicherung, die in ihrem
# eigenen Aufbau nicht falsch werden KANN, misst nichts.
laufen_lassen 900000 500000 200000 X 700000 640000
pruefe "Merker wurde ueberhaupt geschrieben" "$([ -s "$BAU/merker.txt" ] && echo 0 || echo 1)"
MIN="$(feld min_kb)"
pruefe "min_kb ist das Minimum der Folge (200000), gefunden: ${MIN:-nichts}" \
  "$([ "${MIN:-0}" = "200000" ] && echo 0 || echo 1)"
pruefe "min_zeit steht dabei: $(feld min_zeit)" \
  "$([ -n "$(feld min_zeit)" ] && echo 0 || echo 1)"
pruefe "start_kb ist der ERSTE Wert (900000), gefunden: $(feld start_kb)" \
  "$([ "$(feld start_kb)" = "900000" ] && echo 0 || echo 1)"

# ── Fall 2: ein gescheitertes df beendet den Abtaster NICHT ────────────────
# Der `X` in der Folge oben. Ein Zeuge, der beim ersten Stolpern den Raum
# verlaesst, ist keiner — und ausgerechnet wenn das Dateisystem klemmt, will man
# ihn behalten. Faellt diese Zeile, endet die Messung genau dann, wenn sie
# gebraucht wird, und der Merker traegt einen zu HOHEN Wert.
LESEFEHLER="$(feld lesefehler)"
PROBEN="$(feld proben)"
pruefe "der Lesefehler wurde gezaehlt (lesefehler=${LESEFEHLER:-?})" \
  "$([ "${LESEFEHLER:-0}" -ge 1 ] && echo 0 || echo 1)"
pruefe "danach wurde weitergemessen (proben=${PROBEN:-?}, mindestens 5)" \
  "$([ "${PROBEN:-0}" -ge 5 ] && echo 0 || echo 1)"

# ── Fall 3: gar keine Messung -> KEINE Zahl, die wie eine Messung aussieht ─
# Wenn df durchgehend scheitert, darf der Merker keine erfundene Zahl tragen.
# Das Urteil liest ihn dann als „nicht gemessen" und stuetzt sich auf den
# Bericht — das ist die Bruchstelle, an der aus einem kaputten Merker sonst
# eine Ausrede wuerde.
laufen_lassen X X X
pruefe "ohne jede Lesung bleibt min_kb leer, gefunden: [$(feld min_kb)]" \
  "$([ -z "$(feld min_kb)" ] && echo 0 || echo 1)"
pruefe "und proben bleibt 0 (gefunden: $(feld proben))" \
  "$([ "$(feld proben)" = "0" ] && echo 0 || echo 1)"

# ── Fall 4: DAS URTEIL liest genau diesen Merker ───────────────────────────
# Die beiden Skripte werden hier gegeneinander gehalten, nicht nur jedes fuer
# sich: ein Merker in einer Form, die das Urteil nicht versteht, waere in beiden
# Selbsttests einzeln gruen und zusammen wertlos. Gegen den ECHTEN Merker aus
# Fall 1 (200000 KB = 195 MB, unter der Untergrenze) muss das Urteil „kein
# Urteil" sagen (Ausgang 2).
laufen_lassen 900000 500000 200000 X 700000 640000
cat > "$BAU/bericht.json" <<'EOF'
{"config":{},"errors":[],"stats":{"expected":700,"unexpected":1,"flaky":0,"skipped":0},
 "suites":[{"title":"chromium","specs":[
   {"title":"Eine Spanne erinnert an JEDEM ihrer Tage","file":"tests/reminder-plan-local.spec.ts","line":253,
    "tests":[{"status":"unexpected","results":[{"status":"failed","errors":[{"message":"Error: locator.click: Timeout 30000ms exceeded."}]}]}]}
 ]}]}
EOF
rc=0
node tests/gate-transport-verdict.mjs "$BAU/bericht.json" "$BAU/merker.txt" > "$BAU/urteil.txt" 2>&1 || rc=$?
pruefe "das Urteil liest den echten Merker und faellt keins (Ausgang $rc)" \
  "$([ "$rc" -eq 2 ] && echo 0 || echo 1)"

# Und die Gegenrichtung am selben Paar: ein gesunder Merker darf das Urteil
# NICHT umstellen. Ohne diese Zeile waere ein Abtaster, der immer zu wenig
# meldet, hier gruen — und jeder rote Lauf hiesse „kein Urteil".
laufen_lassen 1500000 1400000 1600000
rc=0
node tests/gate-transport-verdict.mjs "$BAU/bericht.json" "$BAU/merker.txt" > "$BAU/urteil.txt" 2>&1 || rc=$?
pruefe "gesunder Merker -> Befund ueber die App bleibt stehen (Ausgang $rc)" \
  "$([ "$rc" -eq 1 ] && echo 0 || echo 1)"

# ── Fall 5: der Abtaster ueberlebt seinen Lauf nicht ───────────────────────
# deploy.yml gibt dem Gate `timeout -k 60s 2700s` — das schiesst am Ende mit
# SIGKILL, und dann laeuft KEIN trap mehr, der den Abtaster einsammelt. Ohne
# diese Zeile bliebe er auf dem Bau-Server liegen und schriebe stundenlang
# weiter in einen Repo-Baum, den der naechste Deploy per `git reset --hard`
# unter ihm umsetzt.
sleep 60 &
ELTERN=$!
: > "$STUB_ZAEHLER"; echo 0 > "$STUB_ZAEHLER"
export STUB_WERTE="900000"
rm -f "$BAU/waise.txt"
PATH="$BAU/bin:$PATH" bash "$ABTASTER" /tmp "$BAU/waise.txt" 0.2 "$ELTERN" 60 &
ABT=$!
sleep 1
kill "$ELTERN" 2>/dev/null || true
wait "$ELTERN" 2>/dev/null || true
lebt=1
for _ in $(seq 1 60); do
  if ! kill -0 "$ABT" 2>/dev/null; then lebt=0; break; fi
  sleep 0.1
done
kill -9 "$ABT" 2>/dev/null || true
wait "$ABT" 2>/dev/null || true
pruefe "Abtaster endet, wenn sein Lauf weg ist (kein Waisenkind auf dem Bau-Server)" "$lebt"

# ── Fall 6: das Gate ruft den Abtaster wirklich auf ────────────────────────
# Ein Prueflauf, den niemand scharf ruft, ist Deko (Developer.md). Und er muss
# VOR dem Playwright-Aufruf stehen: ein Abtaster, der erst danach startet, misst
# genau die Minuten nicht, um die es geht.
GATE="tests/core-flows-gate.sh"
pruefe "Gate ruft den Abtaster auf" \
  "$(grep -q "tests/gate-space-sampler.sh" "$GATE" && echo 0 || echo 1)"
Z_ABT="$(grep -n "tests/gate-space-sampler.sh" "$GATE" | sed -n 1p | cut -d: -f1)"
Z_PW="$(grep -n "npx playwright test .*PLAYWRIGHT_TESTS" "$GATE" | sed -n 1p | cut -d: -f1)"
pruefe "Aufruf steht VOR dem Playwright-Lauf (Zeile ${Z_ABT:-?} < ${Z_PW:-?})" \
  "$([ -n "$Z_ABT" ] && [ -n "$Z_PW" ] && [ "$Z_ABT" -lt "$Z_PW" ] && echo 0 || echo 1)"
# Gefragt wird die FORM, nicht der Name: das Urteil bekommt ZWEI Argumente
# (Bericht und Merker). Eine Zeile, die auf `$GATE_PLATZ_DATEI` besteht, waere
# beim naechsten Umbenennen falsch rot und hielte den Deploy fuer alle auf,
# ohne dass etwas kaputt ist. Die Zeichenklasse enthaelt Ziffern, weil sehr
# viele unserer Namen eine tragen (`ART15`, `AL_ID`) — `[A-Za-z_]` sieht aus wie
# „irgendein Bezeichner" und ist es nicht.
pruefe "Gate reicht dem Urteil ZWEI Argumente (Bericht und Merker)" \
  "$(grep -qE 'gate-transport-verdict[.]mjs +"?[$][{]?[A-Za-z0-9_]+[}]?"? +"?[$][{]?[A-Za-z0-9_]+[}]?"?' "$GATE" && echo 0 || echo 1)"
# Und dass das Gate DIESEN Selbsttest scharf ruft. Die Grenze gehoert
# ausgesprochen: FAELLT der Aufruf weg, laeuft der Selbsttest im Gate gar nicht
# mehr und meldet darum auch nichts — kein Pruefwerkzeug bemerkt seine eigene
# Abschaltung. Was die Zeile leistet, ist der andere Fall: wer ihn von Hand
# aufruft, sieht sofort rot statt eine Deko-Datei vor sich zu haben.
pruefe "Gate ruft diesen Selbsttest auf" \
  "$(grep -q "^bash tests/gate-space-sampler-selftest.sh" "$GATE" && echo 0 || echo 1)"

echo
if [ "$fehler" -gt 0 ]; then
  echo "Selbsttest ROT — $fehler Fall/Faelle stimmen nicht."
  exit 1
fi
echo "Selbsttest gruen — der Abtaster haelt das Minimum fest und das Urteil liest es."
