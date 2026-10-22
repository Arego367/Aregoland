#!/usr/bin/env bash
#
# Selbsttest: Gate und Deploy arbeiten an EINEM Stand (Aufgabe 1909).
#
# WARUM ES DIESEN PRUEFLAUF GIBT
# Das Kern-Ablauf-Gate pruefte `github.sha`, der Job `deploy` baute
# `origin/main`. Ist die Warteschlange leer, ist das derselbe Commit; staut sie
# sich, fallen die beiden auseinander, und es gehen Commits live, die kein Gate
# gesehen hat — gemessen an Lauf 5214 (15.09.2026): geprueft `193b683a`,
# ausgeliefert `0a4a9e3f`, sieben Commits dazwischen. Seitdem loest das Gate
# `origin/main` selbst auf, meldet ihn als Job-Ausgabe `stand`, und jeder
# Checkout im Job `deploy` setzt auf genau diesen Commit.
#
# Genau diese Bruchart sieht man keinem Lauf an: ein `git reset --hard
# origin/main`, das in den Job `deploy` zurueckkommt, ist bei leerer Schlange
# GRUEN und liefert denselben Stand wie vorher. Rot wird es nirgends — nur unter
# Rueckstau geht wieder Ungeprueftes raus.
#
# Geprueft werden zwei Sachen:
#   1. die Verdrahtung in .forgejo/workflows/deploy.yml, am geparsten YAML;
#   2. die beiden Schritte, die den Stand erzeugen und uebernehmen, ECHT
#      ausgefuehrt — aus dem Workflow geloest, mit einer Attrappe des
#      Gate-Skripts (2981: .forgejo/scripts/deploy-gate.sh, bis dahin ssh).
#
# Lokal:  bash tests/deploy-gate-stand-selftest.sh

set -euo pipefail
cd "$(dirname "$0")/.."

WORKFLOW="$PWD/.forgejo/workflows/deploy.yml"
# 2981: the gate's work stands in this script (the deploy runner builds itself,
# no ssh); the step only calls it and reads the state from its log.
GATE_SKRIPT="$PWD/.forgejo/scripts/deploy-gate.sh"
ARBEIT="$(mktemp -d)"
trap 'rm -rf "$ARBEIT"' EXIT

fehler=0
ok()   { echo "   ✓ $1"; }
nein() { echo "   ✗ $1" >&2; fehler=$((fehler + 1)); }

# ── Teil 1: die Verdrahtung ──────────────────────────────────────────────────
echo "  Verdrahtung (deploy.yml):"

set +e
python3 -B - "$WORKFLOW" "$ARBEIT" "$GATE_SKRIPT" <<'PY'
import re, sys

try:
    import yaml
except ModuleNotFoundError:
    sys.exit(
        "PyYAML fehlt auf dieser Maschine — ohne den Parser laesst sich der\n"
        "   Workflow nicht lesen. Beheben mit:\n"
        "       python3 -m pip install --break-system-packages PyYAML"
    )

workflow, arbeit, gate_skript = sys.argv[1], sys.argv[2], sys.argv[3]
d = yaml.safe_load(open(workflow, encoding="utf-8").read())

fehler = []
def ok(text):   print("   ✓ %s" % text)
def nein(text): fehler.append(text); print("   ✗ %s" % text, file=sys.stderr)

def code(run):
    """Zeilen ohne Kommentare — ein Kommentar ueber origin/main ist kein Checkout."""
    return [l for l in (run or "").splitlines() if not l.lstrip().startswith("#")]

AUSGABE = "${{ needs.core-flows-gate.outputs.stand }}"

gate = d["jobs"]["core-flows-gate"]
deploy = d["jobs"]["deploy"]

# Gate: gibt den Stand heraus, und zwar aus dem Schritt, der prueft.
if (gate.get("outputs") or {}).get("stand") == "${{ steps.gate.outputs.stand }}":
    ok("Gate-Job gibt `stand` aus dem Schritt `gate` heraus")
else:
    nein("Gate-Job hat keine Ausgabe stand = steps.gate.outputs.stand (%r)" % gate.get("outputs"))

pruef = [s for s in gate["steps"] if s.get("id") == "gate"]
if len(pruef) != 1:
    nein("genau EIN Gate-Schritt mit id `gate` (gefunden: %d)" % len(pruef))
    sys.exit(1)
pruef = pruef[0]
schritt_zeilen = code(pruef["run"])
if any("deploy-gate.sh" in l for l in schritt_zeilen):
    ok("Schritt `gate` ruft .forgejo/scripts/deploy-gate.sh")
else:
    nein("Schritt `gate` ruft .forgejo/scripts/deploy-gate.sh nicht")
if any("github.sha" in l for l in schritt_zeilen):
    nein("Schritt `gate` benutzt wieder github.sha")
# 2981: what resolves, reports and checks out is the gate script.
zeilen = code(open(gate_skript, encoding="utf-8").read())
# 2869as — the gate step checks only build and start since 04.10.2026.
if not any("build-start-check.sh" in l for l in zeilen):
    nein("Schritt `gate` ruft scripts/build-start-check.sh nicht — falscher Schritt markiert")
else:
    ok("Schritt `gate` ist der Schritt, der das Gate faehrt")

aufl = [i for i, l in enumerate(zeilen) if 'git rev-parse --verify "origin/main^{commit}"' in l]
meld = [i for i, l in enumerate(zeilen) if 'echo "[gate-stand] $STAND"' in l]
resets = [(i, l.strip()) for i, l in enumerate(zeilen) if "git reset --hard" in l]
if len(aufl) == 1 and len(meld) == 1 and resets == [(resets[0][0], 'timeout 300 git reset --hard "$STAND"')] \
        and aufl[0] < meld[0] < resets[0][0]:
    ok("Gate loest origin/main einmal auf, meldet ihn und checkt genau ihn aus")
else:
    nein("Gate: Aufloesen/Melden/Auschecken nicht in dieser einen Form (aufl=%r meld=%r resets=%r)"
         % (aufl, meld, resets))
if any("github.sha" in l for l in zeilen):
    nein("Schritt `gate` benutzt wieder github.sha")
else:
    ok("Schritt `gate` kennt github.sha nicht mehr")
fetch = [i for i, l in enumerate(zeilen) if "git fetch origin main" in l]
if fetch and aufl and fetch[0] < aufl[0]:
    ok("aufgeloest wird NACH dem Fetch")
else:
    nein("origin/main wird nicht nach `git fetch origin main` aufgeloest")

# The reporting steps only: `--resolved` closes on green and reports nothing,
# so it has nothing to register for the outdated check (2737).
melde = [s for s in gate["steps"] if "report-failure.py" in (s.get("run") or "")
         and "--resolved" not in (s.get("run") or "")]
if melde and all((s.get("env") or {}).get("TIP_COMMIT") == "${{ steps.gate.outputs.stand }}" for s in melde):
    ok("Gate-Meldung meldet sich mit dem geprueften Stand zur Ueberholt-Pruefung an")
else:
    nein("Gate-Meldung: TIP_COMMIT ist nicht steps.gate.outputs.stand (%r)"
         % [(s.get("env") or {}).get("TIP_COMMIT") for s in melde])

# Deploy: haengt am Gate, uebernimmt den Stand zuerst, und nichts nimmt origin/main.
needs = deploy.get("needs")
needs = [needs] if isinstance(needs, str) else (needs or [])
if "core-flows-gate" in needs:
    ok("Deploy haengt per needs am Gate")
else:
    nein("Deploy haengt nicht am Gate (needs=%r) — needs.core-flows-gate.outputs waere leer" % needs)

schritte = deploy["steps"]
uebern = [i for i, s in enumerate(schritte) if s.get("name") == "Take over the tested state"]
if len(uebern) != 1:
    nein("Schritt „Take over the tested state“ fehlt im Job deploy")
    sys.exit(1)
u = uebern[0]
if schritte[u].get("if") is None and (schritte[u].get("env") or {}).get("STAND") == AUSGABE:
    ok("Uebernahme-Schritt laeuft bedingungslos und liest die Gate-Ausgabe")
else:
    nein("Uebernahme-Schritt hat eine Bedingung oder liest nicht die Gate-Ausgabe")

for i, s in enumerate(schritte):
    run = s.get("run") or ""
    name = s.get("name")
    zeilen = code(run)
    if AUSGABE in run and i < u:
        nein("%r benutzt den Stand VOR seiner Pruefung" % name)
    if (s.get("env") or {}).get("STAND") == AUSGABE and i < u:
        nein("%r liest den Stand VOR seiner Pruefung" % name)
    for l in zeilen:
        roh = l.strip()
        if "origin/main" in roh or "origin main" in roh.replace("git fetch origin main", ""):
            nein("%r greift auf die Spitze von main: %s" % (name, roh))
        if "git reset --hard" in roh and roh != "timeout 300 git reset --hard " + AUSGABE:
            nein("%r checkt etwas anderes aus als den geprueften Stand: %s" % (name, roh))
        if "github.sha" in roh:
            nein("%r benutzt github.sha in einem Befehl: %s" % (name, roh))

# 2650bz: bis dahin drei (messen, bauen, ausliefern); seit deploy.yml kein
# Frontend mehr baut, bleibt der eine, der den Checkout des App-Servers hebt.
# 2981: that checkout is the door's `align <stand>` — the step reads the gate's
# output as STAND and hands exactly it over, nothing else.
anzahl = sum(1 for s in schritte if (s.get("env") or {}).get("STAND") == AUSGABE
             and any('align "$STAND"' in l for l in code(s.get("run"))))
if anzahl >= 1:
    ok("%d Ausrichtung(en) des App-Servers im Job deploy, alle auf dem geprueften Stand" % anzahl)
else:
    nein("keine Ausrichtung des App-Servers auf den geprueften Stand (erwartet mind. 1: align \"$STAND\" mit STAND = Gate-Ausgabe)")

# Beide Schritt-Rumpfe fuer Teil 2 herauslegen. `${{ … }}` ist Workflow-Syntax
# und fuer bash ein Syntaxfehler — durch einen Platzhalter ersetzt. Der feste
# Log-Pfad des Gates wird in den Wegwerf-Ordner umgebogen, damit dieser Test nie
# ein echtes Gate-Log auf der Maschine ueberschreibt.
rumpf = re.sub(r"\$\{\{[^}]*\}\}", "attrappe", pruef["run"]).replace("/tmp/core-flows-gate.log", arbeit + "/gate.log")
open(arbeit + "/gate.sh", "w", encoding="utf-8").write(rumpf)
open(arbeit + "/uebernahme.sh", "w", encoding="utf-8").write(schritte[u]["run"])

sys.exit(1 if fehler else 0)
PY
teil1=$?
set -e
[ "$teil1" -eq 0 ] || fehler=$((fehler + 1))
if [ ! -s "$ARBEIT/gate.sh" ] || [ ! -s "$ARBEIT/uebernahme.sh" ]; then
  echo "✗ Gate-Stand: Schritte nicht aus dem Workflow loesbar — Teil 2 entfaellt." >&2
  exit 1
fi

# ── Teil 2: die Schritte, ECHT ausgefuehrt ───────────────────────────────────
echo "  Gate-Schritt (Attrappe des Gate-Skripts):"

# 2981: the step calls $GITHUB_WORKSPACE/.forgejo/scripts/deploy-gate.sh; a
# workspace of the test's own holds a stand-in that prints what it is told.
HEIM="$ARBEIT/heim"
WS="$ARBEIT/ws"
mkdir -p "$HEIM" "$WS/.forgejo/scripts"
cat > "$WS/.forgejo/scripts/deploy-gate.sh" <<'ATTRAPPE'
#!/bin/bash
printf '%s' "$ATTRAPPE_AUSGABE"
exit "${ATTRAPPE_AUSGANG:-0}"
ATTRAPPE

A="$(printf 'a%.0s' $(seq 40))"
B="$(printf 'b%.0s' $(seq 40))"

gate_laufen() {  # <ausgabe> <ausgang> → "<ausgang des Schritts> <stand|leer>"
  local out="$ARBEIT/github-output" rc=0
  : > "$out"
  HOME="$HEIM" GITHUB_WORKSPACE="$WS" GITHUB_OUTPUT="$out" ATTRAPPE_AUSGABE="$1" ATTRAPPE_AUSGANG="$2" \
    bash -e "$ARBEIT/gate.sh" > "$ARBEIT/schritt.log" 2>&1 || rc=$?
  # Die Ausgabe-Datei muss GENAU eine Zeile `stand=<commit>` tragen oder leer
  # sein. Alles andere (zwei Zeilen, ein Rest) zerschiesst das Ausgabe-Format
  # des Runners und heisst hier KAPUTT, statt die passende Zeile herauszusuchen.
  local stand inhalt
  inhalt="$(cat "$out")"
  if [ -z "$inhalt" ]; then
    stand=leer
  elif [ "$(wc -l < "$out")" -eq 1 ] && [[ "$inhalt" =~ ^stand=[0-9a-f]{40}$ ]]; then
    stand="${inhalt#stand=}"
  else
    stand="KAPUTT:$(tr '\n' '|' < "$out")"
  fi
  echo "$rc $stand"
}

pruefe_gate() {  # <erwartet> <beschreibung> <ausgabe> <ausgang>
  local ist
  ist="$(gate_laufen "$3" "$4")"
  if [ "$ist" = "$1" ]; then ok "$2 → $ist"; else nein "$2 → $ist (erwartet $1)"; fi
}

pruefe_gate "0 $A" "gruen mit Stand"                  $'[build-lock] obtained\n[gate-stand] '"$A"$'\n  ok\n' 0
pruefe_gate "1 $A" "rot mit Stand (Meldung nennt ihn)" $'[gate-stand] '"$A"$'\n  FAIL\n' 1
pruefe_gate "1 leer" "gruen OHNE Stand wird rot"      $'  ok\n' 0
pruefe_gate "1 leer" "leere Ausgabe wird rot"         '' 0
pruefe_gate "1 leer" "Lock nie erhalten bleibt rot"   $'[build-lock] lock not obtained after 5400s\n' 1
pruefe_gate "7 leer" "roter Ausgang bleibt erhalten"  $'kaputt\n' 7
pruefe_gate "1 leer" "Stand zu kurz"                  $'[gate-stand] '"${A:1}"$'\n' 0
pruefe_gate "1 leer" "Stand in Grossbuchstaben"       $'[gate-stand] '"${A^^}"$'\n' 0
pruefe_gate "1 leer" "Stand mit Anhang"               $'[gate-stand] '"$A"$'; rm -rf /\n' 0
pruefe_gate "1 leer" "Stand nicht am Zeilenanfang"    $'test sagt [gate-stand] '"$A"$'\n' 0
# Die Zeile steht VOR dem ersten Test. Druckt ein Test spaeter etwas, das so
# aussieht, zaehlt trotzdem der erste — der, den das Gate wirklich ausgecheckt hat.
pruefe_gate "0 $A" "nur die erste Stand-Zeile zaehlt" $'[gate-stand] '"$A"$'\n[gate-stand] '"$B"$'\n' 0

echo "  Uebernahme-Schritt im Job deploy:"
pruefe_uebernahme() {  # <erwartet 0|1> <beschreibung> <stand>
  local rc=0
  STAND="$3" bash -e "$ARBEIT/uebernahme.sh" > "$ARBEIT/schritt.log" 2>&1 || rc=$?
  [ "$rc" -ne 0 ] && rc=1
  if [ "$rc" = "$1" ]; then ok "$2 → $rc"; else nein "$2 → $rc (erwartet $1)"; fi
}
pruefe_uebernahme 0 "gueltiger Stand"           "$A"
pruefe_uebernahme 1 "leer (Gate-Ausgabe fehlt)" ""
pruefe_uebernahme 1 "zu kurz"                   "${A:1}"
pruefe_uebernahme 1 "Grossbuchstaben"           "${A^^}"
pruefe_uebernahme 1 "Anhang"                    "$A; rm -rf /"
pruefe_uebernahme 1 "zweite Zeile angehaengt"   "$A"$'\n'"evil"
pruefe_uebernahme 1 "Symbolname statt Commit"   "origin/main"

echo
if [ "$fehler" -eq 0 ]; then
  echo "✓ Gate-Stand: Gate und Deploy arbeiten an einem Stand."
else
  echo "✗ Gate-Stand: $fehler Fall/Faelle abweichend." >&2
  exit 1
fi
