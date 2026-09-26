#!/usr/bin/env bash
#
# Selbsttest der Frontend-Bau-Entscheidung (Aufgabe 1476).
#
# Geprueft werden zwei Sachen, die zusammen den Fehler von Fehler #96 verhindern:
#   1. das Urteil selbst — .forgejo/scripts/frontend-build-needed.sh, gegen echte
#      kleine Git-Repos (kein Netz, kein Server, kein Browser);
#   2. die Verdrahtung in .forgejo/workflows/deploy.yml — dass die drei
#      Frontend-Schritte wirklich an diesem Urteil haengen, der Mess-Schritt
#      selbst an NICHTS haengt, und dass NUR ein ausdrueckliches „nein" den Bau
#      ueberspringt. Der Schritt wird dafuer aus dem Workflow herausgeloest und
#      mit einer ssh-Attrappe ECHT ausgefuehrt.
#
# WARUM ES DIESEN PRUEFLAUF GIBT
# Vorher entschied der Frontend-Zweig am Datei-Diff EINES Commits. Faellt fuer
# einen Frontend-Commit der Lauf aus (Kern-Ablauf-Gate rot, auch an fremdem
# Code), sieht kein spaeterer Lauf dessen Dateien mehr — und das Buendel bleibt
# stehen, waehrend jeder folgende Lauf `success` meldet, weil sein Bau-Schritt
# gar nicht erst anlief. Belegt am 27.08.2026: Deploy 10107 gruen in unter einer
# Minute, /version zwei Commits zurueck, geheilt hat es erst ein spaeterer
# Commit, der ZUFAELLIG wieder Frontend-Dateien anfasste.
#
# Genau diese Bruchart sieht man dem Deploy nicht an: Der Fehlerfall ist GRUEN.
# Kippt die Entscheidung zurueck — die Regel umgedreht, die `if`-Bedingung wieder
# an einen Datei-Diff gehaengt, das „nein" zum Standard gemacht —, meldet nichts
# davon etwas. Erst der Deploy-Waechter faellt es nach 2 h auf, und auch der
# repariert nichts. Die Gegenrichtung ist genauso wichtig: entscheidet das Skript
# bei einem reinen Signaling-Push auf „bauen", laeuft bei jedem Signaling-Commit
# ein voller Oberflaechen-Bau mit, den vorher niemand brauchte.
#
# Lokal:  bash tests/frontend-build-needed-selftest.sh

set -euo pipefail
cd "$(dirname "$0")/.."

SKRIPT="$PWD/.forgejo/scripts/frontend-build-needed.sh"
WORKFLOW="$PWD/.forgejo/workflows/deploy.yml"
ARBEIT="$(mktemp -d)"
trap 'rm -rf "$ARBEIT"' EXIT

fehler=0
ok()   { echo "   ✓ $1"; }
nein() { echo "   ✗ $1" >&2; fehler=$((fehler + 1)); }

[ -f "$SKRIPT" ]   || { echo "FEHLT: $SKRIPT" >&2; exit 1; }
[ -f "$WORKFLOW" ] || { echo "FEHLT: $WORKFLOW" >&2; exit 1; }

echo "── Frontend-Bau-Entscheidung (Aufgabe 1476) ─────────────────────────"

# ── Teil 1: das Urteil, gegen echte Git-Repos ────────────────────────────────
#
# Jeder Fall baut sich sein eigenes Repo. Die Historie ist immer dieselbe Form
# wie auf main: ein Ausgangs-Commit, danach eine Mischung aus Frontend- und
# Signaling-Commits. „Ausgeliefert" wird ueber dist-<ziel>/build-commit.txt
# gesetzt — genau die Datei, die restart-frontend.sh beim Bauen schreibt und die
# mit dem Buendel auf den App-Server wandert.
repo_bauen() {
  local dir="$1"
  rm -rf "$dir"; mkdir -p "$dir"
  git -C "$dir" init -q .
  git -C "$dir" config user.email selbsttest@aregoland.eu
  git -C "$dir" config user.name Selbsttest
  mkdir -p "$dir/signaling-server" "$dir/src" "$dir/dist-app" "$dir/dist-dev"
}

# commit <dir> <datei> <text>  → legt einen Commit an und gibt seine Kennung aus
commit() {
  local dir="$1" datei="$2" text="$3"
  mkdir -p "$dir/$(dirname "$datei")"
  echo "$text" > "$dir/$datei"
  git -C "$dir" add -A
  git -C "$dir" commit -qm "$datei $text"
  git -C "$dir" rev-parse HEAD
}

geliefert_setzen() {  # <dir> <wert-app> <wert-dev> — stellt den heilen Stand her
  mkdir -p "$1/dist-app" "$1/dist-dev"
  printf '%s\n' "$2" > "$1/dist-app/build-commit.txt"
  printf '%s\n' "$3" > "$1/dist-dev/build-commit.txt"
}

urteil() {  # <dir> [ziel] → "ja" | "nein" | "KEIN-URTEIL"
  local dir="$1" ziel="${2:-HEAD}" ausgabe
  ausgabe="$(cd "$dir" && bash "$SKRIPT" "$ziel" 2>&1)" || {
    echo "AUSGANG-NICHT-0"; return 0; }
  case "$(printf '%s\n' "$ausgabe" | tail -n 1)" in
    frontend-build=yes) echo ja ;;
    frontend-build=no)  echo nein ;;
    *)                 echo KEIN-URTEIL ;;
  esac
}

pruefe() {  # <erwartet> <beschreibung> <dir> [ziel]
  local erwartet="$1" was="$2" dir="$3" ziel="${4:-HEAD}" ist
  ist="$(urteil "$dir" "$ziel")"
  if [ "$ist" = "$erwartet" ]; then ok "$was → $ist"; else nein "$was → $ist (erwartet $erwartet)"; fi
}

R="$ARBEIT/repo"
repo_bauen "$R"
C_START="$(commit "$R" src/app.ts eins)"
C_SIG1="$(commit  "$R" signaling-server/server.js eins)"
C_FE="$(commit    "$R" src/app.ts zwei)"
C_SIG2="$(commit  "$R" signaling-server/server.js zwei)"
C_SIG3="$(commit  "$R" signaling-server/spaces.js eins)"

echo "  Urteil (Skript):"

# Der Normalfall, den es zu erhalten gilt: alles ausgeliefert.
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
pruefe nein "alles ausgeliefert (Buendel == Spitze)" "$R"

# DIE ERSPARNIS: reiner Signaling-Push bei sonst aktuellem Buendel. Faellt die
# hier um, laeuft bei jedem Signaling-Commit ein voller Oberflaechen-Bau mit.
geliefert_setzen "$R" "$C_SIG2" "$C_SIG2"
pruefe nein "nur Signaling-Commits offen" "$R"
geliefert_setzen "$R" "$C_FE" "$C_FE"
pruefe nein "zwei Signaling-Commits offen (Rueckstand, aber nur signaling-server/)" "$R"

# DER FALL AUS 1476: ein Frontend-Commit ist beim roten Gate liegengeblieben,
# danach kamen nur noch Signaling-Commits. Ohne die Haertung meldet der Deploy
# hier gruen und liefert nichts aus.
geliefert_setzen "$R" "$C_SIG1" "$C_SIG1"
pruefe ja "Frontend-Commit verschluckt, Spitze ist ein Signaling-Commit" "$R"
geliefert_setzen "$R" "$C_START" "$C_START"
pruefe ja "Rueckstand ueber mehrere Commits hinweg" "$R"

# Der alltaegliche Fall: der Push selbst faesst Frontend an.
pruefe ja "Frontend-Commit ist die Spitze" "$R" "$C_FE"

# Nur EIN Kanal haengt hinterher — gebaut werden immer beide, also muss ein
# einzelner zurueckliegender Kanal reichen. (Sie stehen praktisch immer gleich;
# wenn nicht, ist genau das der Rueckstand.)
geliefert_setzen "$R" "$C_SIG3" "$C_SIG1"
pruefe ja "nur dev haengt hinterher" "$R"
geliefert_setzen "$R" "$C_SIG1" "$C_SIG3"
pruefe ja "nur app haengt hinterher" "$R"

# Nicht belegbar → bauen. Die sichere Richtung ist einmal zu viel bauen.
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
rm -f "$R/dist-app/build-commit.txt"
pruefe ja "build-commit.txt fehlt" "$R"
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
rm -rf "$R/dist-dev"
pruefe ja "ganzes dist-Verzeichnis fehlt" "$R"
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
printf 'kaputt' > "$R/dist-app/build-commit.txt"
pruefe ja "build-commit.txt unlesbar (keine Kennung)" "$R"
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
printf '%s' "${C_SIG3:0:20}" > "$R/dist-app/build-commit.txt"
pruefe ja "build-commit.txt halb geschrieben (20 statt 40 Stellen)" "$R"
geliefert_setzen "$R" "0000000000000000000000000000000000000000" "$C_SIG3"
pruefe ja "ausgelieferter Commit im Checkout unbekannt" "$R"
geliefert_setzen "$R" "$C_SIG3" "$C_SIG3"
pruefe ja "Ziel-Stand nicht aufloesbar" "$R" "gibtsnicht"

# Der Praefix muss auf dem Schraegstrich enden: sonst zaehlen Nachbarn wie
# `signaling-server-notes.md` oder `docs/signaling-server/x` als Signaling und
# ein Commit, der nur sie anfasst, liesse die Oberflaeche faelschlich stehen.
N="$ARBEIT/nachbar"
repo_bauen "$N"
N_START="$(commit "$N" signaling-server/server.js eins)"
commit "$N" signaling-server-notes.md eins > /dev/null
geliefert_setzen "$N" "$N_START" "$N_START"
pruefe ja "Datei signaling-server-notes.md (Praefix ohne Schraegstrich)" "$N"

U="$ARBEIT/unterordner"
repo_bauen "$U"
U_START="$(commit "$U" signaling-server/server.js eins)"
commit "$U" docs/signaling-server/hinweis.md eins > /dev/null
geliefert_setzen "$U" "$U_START" "$U_START"
pruefe ja "Datei docs/signaling-server/hinweis.md (Praefix nicht am Anfang)" "$U"

# Ein Bereich, in dem KEIN Commit eine Datei anfasst (leerer Commit, auch ein
# Zusammenfuehrungs-Commit sieht fuer `git log --name-only` so aus). Hier ist
# `nein` richtig: am Inhalt hat sich nichts geaendert. Der Fall haelt gleichzeitig
# die Falle fest, an der eine leere Liste faelschlich als „etwas geaendert"
# gelesen wird — `echo ""` schickt eine LEERE ZEILE in den Vergleich, und die
# faengt sich jedes `grep -v` ein.
L="$ARBEIT/leer"
repo_bauen "$L"
L_START="$(commit "$L" src/app.ts eins)"
git -C "$L" commit -q --allow-empty -m "nichts geaendert"
geliefert_setzen "$L" "$L_START" "$L_START"
pruefe nein "Bereich ohne eine einzige geaenderte Datei (leerer Commit)" "$L"

# Ein Commit, der BEIDES anfasst, ist ein Frontend-Commit.
G="$ARBEIT/gemischt"
repo_bauen "$G"
G_START="$(commit "$G" signaling-server/server.js eins)"
mkdir -p "$G/src"; echo zwei > "$G/src/app.ts"; echo zwei > "$G/signaling-server/server.js"
git -C "$G" add -A; git -C "$G" commit -qm gemischt
geliefert_setzen "$G" "$G_START" "$G_START"
pruefe ja "Commit fasst Signaling UND Frontend an" "$G"

# Zusammenfuehrungs-Commits. Der gewoehnliche Fall (Zweig bringt seine eigenen
# Commits mit) faellt nicht auf — der zweite schon: eine Datei, die NUR im
# Zusammenfuehrungs-Commit steht, ist fuer `git log --name-only` ohne
# `--diff-merges=first-parent` unsichtbar und wuerde nie ausgeliefert.
Z="$ARBEIT/zusammenfuehrung"
repo_bauen "$Z"
Z_START="$(commit "$Z" signaling-server/s.js eins)"
Z_HAUPT="$(git -C "$Z" symbolic-ref --short HEAD)"
git -C "$Z" checkout -qb zweig
commit "$Z" src/a.ts eins > /dev/null
git -C "$Z" checkout -q "$Z_HAUPT"
commit "$Z" signaling-server/s.js zwei > /dev/null
git -C "$Z" merge -q --no-ff zweig -m zusammengefuehrt
geliefert_setzen "$Z" "$Z_START" "$Z_START"
pruefe ja "Zusammenfuehrung bringt einen Frontend-Zweig mit" "$Z"

B="$ARBEIT/boese-zusammenfuehrung"
repo_bauen "$B"
commit "$B" signaling-server/s.js eins > /dev/null
B_HAUPT="$(git -C "$B" symbolic-ref --short HEAD)"
git -C "$B" checkout -qb zweig
commit "$B" signaling-server/z.js eins > /dev/null
git -C "$B" checkout -q "$B_HAUPT"
B_START="$(git -C "$B" rev-parse HEAD)"
git -C "$B" merge -q --no-ff zweig -m zusammengefuehrt
# Die Frontend-Datei steht NUR im Zusammenfuehrungs-Commit, in keinem Vorfahren.
mkdir -p "$B/src"; echo "von Hand" > "$B/src/aufgeloest.ts"
git -C "$B" add -A; git -C "$B" commit -q --amend --no-edit
geliefert_setzen "$B" "$B_START" "$B_START"
pruefe ja "Frontend-Datei steht NUR im Zusammenfuehrungs-Commit" "$B"

# Historie umgeschrieben / von Hand gebaut: der ausgelieferte Commit ist kein
# Vorfahre der Spitze. Dann faellt der ganze Bereich an → bauen.
F="$ARBEIT/fremd"
repo_bauen "$F"
commit "$F" src/app.ts eins > /dev/null
F_HAUPT="$(git -C "$F" symbolic-ref --short HEAD)"
git -C "$F" checkout -q --orphan seitenast
F_FREMD="$(commit "$F" src/anders.ts eins)"
git -C "$F" checkout -q "$F_HAUPT"
geliefert_setzen "$F" "$F_FREMD" "$F_FREMD"
pruefe ja "ausgelieferter Commit liegt nicht in der Historie der Spitze" "$F"

# ── Teil 2: die Verdrahtung im Workflow ──────────────────────────────────────
echo "  Verdrahtung (deploy.yml):"

python3 -B - "$WORKFLOW" "$ARBEIT/schritt.sh" <<'PY'
import re, sys

try:
    import yaml
except ModuleNotFoundError:
    sys.exit(
        "PyYAML fehlt auf dieser Maschine — ohne den Parser laesst sich der\n"
        "   Mess-Schritt nicht aus dem Workflow loesen. Beheben mit:\n"
        "       python3 -m pip install --break-system-packages PyYAML\n"
        "   (auf dem Bau-Server war 6.0.1 vorhanden, Stand 2026-08-25)."
    )

workflow, ziel = sys.argv[1], sys.argv[2]
roh = open(workflow, encoding="utf-8").read()
d = yaml.safe_load(roh)

fehler = []
def ok(text):   print("   ✓ %s" % text)
def nein(text): fehler.append(text); print("   ✗ %s" % text, file=sys.stderr)

deploy = d["jobs"]["deploy"]
schritte = deploy["steps"]

mess = [s for s in schritte if "frontend-build-needed.sh" in (s.get("run") or "")]
if len(mess) != 1:
    nein("genau EIN Schritt ruft frontend-build-needed.sh (gefunden: %d)" % len(mess))
    sys.exit(1 if fehler else 0)
mess = mess[0]
ok("genau ein Schritt ruft frontend-build-needed.sh")

# Der Mess-Schritt selbst darf an NICHTS haengen. Bekaeme er eine Bedingung,
# waere die Entscheidung wieder an etwas anderes gekettet als an den
# ausgelieferten Stand — und bei uebersprungenem Schritt stuende `bauen` leer,
# also wuerde NICHT gebaut. Genau der stille Ausfall aus Fehler #96.
if mess.get("if") is None:
    ok("Mess-Schritt laeuft bedingungslos")
else:
    nein("Mess-Schritt hat eine Bedingung (%r) — er muss bei JEDEM Push laufen" % mess["if"])

kennung = mess.get("id")
if kennung:
    ok("Mess-Schritt hat eine id (%s)" % kennung)
else:
    nein("Mess-Schritt hat keine id — dann kann kein anderer Schritt an ihm haengen")

erwartet = "steps.%s.outputs.bauen == 'true'" % kennung
# 2465: Uebertragen und Ausliefern haengen zusaetzlich an der Unterschrift —
# ein unsignierter Bau wird nie ausgeliefert (tests/deploy-watchdog-selftest.py).
signiert = erwartet + " && steps.bauen.outputs.ota_unsigniert != '1'"
frontend_schritte = [
    ("Build both frontends on the build server", erwartet),
    ("Transfer the bundle to the app server", signiert),
    ("Publish on the app server", signiert),
]
nach_name = {s.get("name"): s for s in schritte}
for name, bedingung in frontend_schritte:
    s = nach_name.get(name)
    if s is None:
        nein("Schritt %r nicht gefunden — umbenannt? Dann haengt er vielleicht an nichts mehr" % name)
    elif (s.get("if") or "").strip() == bedingung:
        ok("%r haengt am gemessenen Stand" % name)
    else:
        nein("%r haengt an %r statt an %r" % (name, s.get("if"), bedingung))

# Der Signaling-Abgleich muss bedingungslos bleiben (Aufgabe 950) — sonst faellt
# der Neustart wieder aus, sobald ein Lauf ausfaellt.
sig = [s for s in schritte if "restart-signaling.sh" in (s.get("run") or "")]
if len(sig) == 1 and sig[0].get("if") is None:
    ok("Signaling-Abgleich laeuft weiterhin bedingungslos")
else:
    nein("Signaling-Abgleich fehlt oder hat eine Bedingung bekommen (%r)" % [s.get("if") for s in sig])

# Der alte Weg darf nicht zurueckkommen — weder als Job noch als Bedingung.
if "detect-changes" in d["jobs"]:
    nein("Job detect-changes ist zurueck — zwei Regeln, die auseinanderlaufen")
else:
    ok("kein detect-changes-Job mehr")
rueckfall = [l for l in roh.splitlines()
             if "frontend_changed" in l and not l.lstrip().startswith("#")]
if rueckfall:
    nein("frontend_changed wird wieder benutzt: %s" % rueckfall[:2])
else:
    ok("keine Bedingung haengt mehr an frontend_changed")

# Den Rumpf des Mess-Schritts fuer Teil 3 herauslegen. `${{ … }}` ist
# Workflow-Syntax und fuer bash ein Syntaxfehler — hier durch einen Platzhalter
# ersetzt, sonst bliebe der Schritt ungeprueft.
rumpf = re.sub(r"\$\{\{[^}]*\}\}", "attrappe", mess["run"])
open(ziel, "w", encoding="utf-8").write(rumpf)

sys.exit(1 if fehler else 0)
PY
[ $? -eq 0 ] || fehler=$((fehler + 1))

# ── Teil 3: der Mess-Schritt, ECHT ausgefuehrt mit einer ssh-Attrappe ────────
#
# Geprueft wird die Richtung der Entscheidung: NUR ein ausdrueckliches
# `frontend-bau=nein` darf den Bau ueberspringen. Faellt die Zeile aus, ist sie
# zerschossen oder steht sie nur als Teil einer anderen Zeile da, muss gebaut
# werden — sonst laesst ein einziger Ausrutscher in der Ausgabe main
# unausgeliefert liegen, bei gruenem Lauf.
echo "  Entscheidungs-Richtung (Schritt mit ssh-Attrappe):"

HEIM="$ARBEIT/heim"
mkdir -p "$HEIM/.ssh"
cat > "$HEIM/.ssh/dssh" <<'ATTRAPPE'
#!/bin/bash
# Gibt aus, was der Fall vorgibt, und nimmt den Ausgang aus ATTRAPPE_AUSGANG.
printf '%s' "$ATTRAPPE_AUSGABE"
exit "${ATTRAPPE_AUSGANG:-0}"
ATTRAPPE
chmod +x "$HEIM/.ssh/dssh"

schritt_laufen() {  # <ausgabe> <ausgang> → "true"/"false"/"SCHRITT-ROT"
  local ausgabe="$1" ausgang="$2" out="$ARBEIT/github-output"
  : > "$out"
  if ! HOME="$HEIM" GITHUB_OUTPUT="$out" RUNNER_TEMP="$ARBEIT" \
       ATTRAPPE_AUSGABE="$ausgabe" ATTRAPPE_AUSGANG="$ausgang" \
       bash "$ARBEIT/schritt.sh" > "$ARBEIT/schritt.log" 2>&1; then
    echo "SCHRITT-ROT"; return 0
  fi
  grep -oP '(?<=^bauen=)\S+' "$out" | tail -n 1
}

pruefe_schritt() {  # <erwartet> <beschreibung> <ausgabe> <ausgang>
  local erwartet="$1" was="$2" ist
  ist="$(schritt_laufen "$3" "${4:-0}")"
  if [ "$ist" = "$erwartet" ]; then ok "$was → bauen=$ist"; else nein "$was → $ist (erwartet $erwartet)"; fi
}

pruefe_schritt false "ausdrueckliches nein"          $'target: abc\nfrontend-build=no\n'
pruefe_schritt true  "ausdrueckliches ja"            $'reason: irgendwas\nfrontend-build=yes\n'
pruefe_schritt true  "gar keine Urteils-Zeile"       $'target: abc\n  app: abc\n'
pruefe_schritt true  "leere Ausgabe"                 ''
pruefe_schritt true  "nein nur als Teil einer Zeile" $'reason: frontend-build=no was yesterday\n'
pruefe_schritt true  "nein mit Anhang"               $'frontend-build=noX\n'
# Das Urteil ist die LETZTE Zeile. Steht danach noch etwas, ist die Ausgabe nicht
# die zugesagte — dann wird gebaut, statt einer Zeile mitten im Text zu glauben.
pruefe_schritt true  "nein, aber danach kommt noch eine Zeile" $'frontend-build=no\nnachklapp\n'
# Kommt die Gegenseite gar nicht durch, muss der Schritt ROT werden — ein
# stilles „dann bauen wir halt" verschleierte einen unerreichbaren App-Server.
pruefe_schritt SCHRITT-ROT "ssh scheitert" $'frontend-build=no\n' 1

echo
if [ "$fehler" -eq 0 ]; then
  echo "✓ Frontend-Bau-Entscheidung: alle Faelle wie erwartet."
else
  echo "✗ Frontend-Bau-Entscheidung: $fehler Fall/Faelle abweichend." >&2
  exit 1
fi
