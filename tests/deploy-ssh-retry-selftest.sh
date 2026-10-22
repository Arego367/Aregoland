#!/usr/bin/env bash
#
# Selbsttest der Deploy-SSH-Hilfe `~/.ssh/dssh` aus .forgejo/workflows/deploy.yml
# (Aufgabe 1360) — und aus jedem anderen Workflow, der den Bau- oder App-Server
# per SSH anspricht (Aufgabe 1363). Alle Kopien muessen wortgleich sein.
#
# WARUM ES DIESEN PRUEFLAUF GIBT
# Port 1612 steht unter dauerndem, verteiltem Einbruchs-Flood. sshd wirft dabei
# Verbindungen weg, BEVOR sich jemand angemeldet hat (MaxStartups). Gemessen am
# 2026-08-25 ueber 24 h auf dem App-Server: 1191 Throttle-Episoden, zusammen
# 15 % der Zeit, laengste 66 s. Lauf 3179 ist genau daran gestorben — fertig
# gebaut, fertig uebertragen, und die erste Verbindung des Ausliefer-Schritts
# wurde beim Schluesseltausch zurueckgesetzt. Die Hilfe faengt das ab.
#
# Das Empfindliche daran ist nicht, DASS sie wiederholt, sondern WANN. Sie darf
# nur wiederholen, wenn die Verbindung vor der Anmeldung starb — dann kann das
# entfernte Kommando nicht gelaufen sein. Wiederholte sie auch einen Abbruch
# MITTEN in der Sitzung, liefe der zweite Anlauf gegen den eigenen, drueben noch
# lebenden Waisen-Prozess: zwei Bauten unter demselben Lock, zwei Ausliefer-
# Vorgaenge. Dieser Fehler waere LEISE — er braucht einen Abbruch zum richtigen
# Zeitpunkt, um sich zu zeigen. Genau die Klasse, gegen die das Gate gebaut ist.
#
# Geprueft wird die Hilfe so, wie sie WIRKLICH ausgeliefert wird: aus dem
# Workflow herausgeloest. Damit haengt auch die YAML-Einrueckung des Heredocs mit
# im Netz — kippt sie, entstuende drueben ein kaputtes Skript.
#
# Kein Netz, kein Server, kein Browser: `ssh` wird durch eine Attrappe ersetzt.
# Laufzeit unter einer Sekunde (die Wartezeiten werden fuer den Test gekuerzt).
#
# Lokal:  bash tests/deploy-ssh-retry-selftest.sh

set -euo pipefail
cd "$(dirname "$0")/.."

# Jeder Workflow, der per SSH auf Port 1612 arbeitet. deploy-watchdog.yml fehlt
# bewusst: der wiederholt aus eigenem Anlass selbst (drei Versuche).
# land-gate.yml auch: seit 2561dq laeuft das Einspiel-Gate auf eigenem Runner
# (Konto build-gate) und geht per SSH nirgendwohin (2986ac).
# 2981: since the root path is off only deploy.yml still talks to a server — to
# the app server's door, with build-deploy's key. The desktop, Android and
# seat-build jobs build on their own accounts on the build server and ssh
# nowhere; android-release.yml and call-tests.yml are gone.
WORKFLOWS=(
  .forgejo/workflows/deploy.yml
)
ARBEIT="$(mktemp -d)"
trap 'rm -rf "$ARBEIT"' EXIT

fehler=0
ok()   { echo "   ✓ $1"; }
nein() { echo "   ✗ $1" >&2; fehler=$((fehler + 1)); }
# 2457f: the two points that only compare workflow TEXT (all dssh copies alike,
# no direct ssh call left) report through warn_point and do not stop; the
# behaviour points — the helper driven against a fake ssh — do.
# shellcheck source=tests/gate-warn-point.bash
WARN_POINT_FILE=tests/deploy-ssh-retry-selftest.sh
source "$(dirname "$0")/gate-warn-point.bash"

echo "── Deploy-SSH-Hilfe (dssh) ──────────────────────────────────────────"

# ── Die Hilfe aus dem Workflow herausloesen ──────────────────────────────────
# Der Workflow schreibt sie per Heredoc; wir ziehen genau diesen Block heraus.
# YAML entfernt die Blockeinrueckung bereits, python liefert also den Text, den
# die Shell auf dem Runner zu sehen bekommt.
python3 -B - "$ARBEIT/dssh" "${WORKFLOWS[@]}" <<'PY'
import sys

try:
    import yaml
except ModuleNotFoundError:
    # Einziger Baustein dieses Pruefstands, der nicht schon da ist. Lieber hier
    # laut anhalten als die Hilfe stillschweigend ungeprueft lassen — ein Gate,
    # das sich selbst ueberspringt, ist Deko. Ein Satz, der die Loesung nennt:
    sys.exit(
        "PyYAML fehlt auf dieser Maschine — ohne den Parser laesst sich die\n"
        "   SSH-Hilfe nicht aus dem Workflow loesen. Beheben mit:\n"
        "       python3 -m pip install --break-system-packages PyYAML\n"
        "   (auf dem Bau-Server war 6.0.1 vorhanden, Stand 2026-08-25)."
    )

ziel, workflows = sys.argv[1], sys.argv[2:]

bloecke = []
for workflow in workflows:
    d = yaml.safe_load(open(workflow))
    eigene = 0
    for name, job in d["jobs"].items():
        for schritt in job.get("steps", []):
            run = schritt.get("run") or ""
            # 2981: the helper lies in the job's own $RUNNER_TEMP (a host
            # runner's home persists, and two jobs may run at once).
            kopf = next((k for k in ("cat > \"$RUNNER_TEMP/bin/dssh\" <<'DSSH'", "cat > ~/.ssh/dssh <<'DSSH'") if k in run), None)
            if kopf:
                anfang = run.index(kopf)
                rumpf = run[anfang:].split("<<'DSSH'\n", 1)[1].split("\nDSSH", 1)[0]
                bloecke.append((f"{workflow} / {name}", rumpf))
                eigene += 1
    if not eigene:
        sys.exit(f"KEINE dssh-Hilfe in {workflow} gefunden — Heredoc umbenannt oder entfernt?")

# Jeder Job, der per SSH arbeitet, braucht seine eigene Kopie (getrennte Runner).
# Laufen sie auseinander, gilt in einem Job ein anderes Wiederhol-Urteil als im
# naechsten — darum hier festgenagelt, ueber alle Workflows hinweg.
vorlage = bloecke[0][1]
abweichend = [ort for ort, rumpf in bloecke if rumpf != vorlage]
if abweichend:
    # 2457f: a text comparison — it warns; the copy driven below is the first.
    import os
    punkt = f"dssh-Kopien NICHT gleich — weichen von {bloecke[0][0]} ab: " + ", ".join(abweichend)
    print(f"  WARN-POINT: {punkt}")
    if os.environ.get("GATE_WARNPUNKTE"):
        with open(os.environ["GATE_WARNPUNKTE"], "a") as f:
            f.write("tests/deploy-ssh-retry-selftest.sh\t" + punkt.replace("\t", " ").replace("\n", " ") + "\n")
bloecke = [rumpf for _, rumpf in bloecke]

if not bloecke[0].startswith("#!/bin/bash"):
    sys.exit("dssh beginnt nicht mit #!/bin/bash — Einrueckung des Heredocs kaputt?")

open(ziel, "w").write(bloecke[0])
print(f"   ✓ {len(bloecke)} gleichlautende Kopien in {len(workflows)} Workflows, Einrueckung sauber")
PY

chmod +x "$ARBEIT/dssh"
bash -n "$ARBEIT/dssh" || { nein "dssh ist syntaktisch kaputt"; exit 1; }

# ── Attrappe fuer `ssh` ──────────────────────────────────────────────────────
# dssh ruft `ssh` aus dem PATH. Die Attrappe spielt die Faelle durch und zaehlt
# ihre Aufrufe mit — daran haengt der eigentliche Beweis: WIE OFT wurde die
# Gegenseite angefasst?
mkdir -p "$ARBEIT/bin"
cat > "$ARBEIT/bin/ssh" <<'ATTRAPPE'
#!/bin/bash
# -E <datei> nachbilden: ssh-eigene Meldungen landen dort, nicht auf stderr.
log=""
while [ $# -gt 0 ]; do
  case "$1" in
    -E) log="$2"; shift 2 ;;
    -i|-p|-o) shift 2 ;;
    *) break ;;
  esac
done
n=$(cat "$ZAEHLER" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$ZAEHLER"
if [ "$n" -le "${FEHLVERSUCHE:-0}" ]; then
  printf '%s\n' "$SSH_MELDUNG" > "$log"
  exit 255
fi
printf 'AUS-DER-FERNE\n'
printf 'FEHLERSTROM-DER-FERNE\n' >&2
exit "${FERN_AUSGANG:-0}"
ATTRAPPE
chmod +x "$ARBEIT/bin/ssh"

export PATH="$ARBEIT/bin:$PATH"
export ZAEHLER="$ARBEIT/zaehler"
export HOME="$ARBEIT"

# Wartezeiten kuerzen — geprueft wird das Urteil, nicht die Uhr.
sed -i 's/1) w=5 ;; 2) w=15 ;; 3) w=30 ;; \*) w=60 ;;/*) w=0 ;;/' "$ARBEIT/dssh"

lauf() { # lauf <fehlversuche> <ssh-meldung> <fern-ausgang>
  : > "$ZAEHLER"
  FEHLVERSUCHE="$1" SSH_MELDUNG="$2" FERN_AUSGANG="$3" \
    "$ARBEIT/dssh" ziel@host 'kommando' > "$ARBEIT/aus" 2> "$ARBEIT/err"
  echo $?
}
versuche() { cat "$ZAEHLER"; }

VOR_ANMELDUNG='kex_exchange_identification: read: Connection reset by peer'
NACH_ANMELDUNG='client_loop: send disconnect: Broken pipe'

# ── 1. Der Fall aus Lauf 3179: vor der Anmeldung abgewiesen → wiederholen ────
rc=$(lauf 2 "$VOR_ANMELDUNG" 0)
[ "$rc" = "0" ] && [ "$(versuche)" = "3" ] \
  && ok "vor der Anmeldung abgewiesen: 2x weggeworfen, beim 3. Versuch durch" \
  || nein "vor der Anmeldung: rc=$rc nach $(versuche) Versuchen (erwartet rc=0 nach 3)"

# ── 2. Der gefaehrliche Fall: Abbruch MITTEN in der Sitzung → NICHT wiederholen
# Waere das falsch, liefe das entfernte Kommando ein zweites Mal, waehrend der
# erste Anlauf drueben noch laeuft. Der Zaehler ist hier der ganze Beweis.
rc=$(lauf 2 "$NACH_ANMELDUNG" 0)
[ "$rc" = "255" ] && [ "$(versuche)" = "1" ] \
  && ok "Abbruch mitten in der Sitzung: genau 1 Versuch, kein Doppellauf" \
  || nein "Sitzungsabbruch wurde wiederholt: rc=$rc nach $(versuche) Versuchen (erwartet rc=255 nach 1)"

# ── 3. Ausgang des entfernten Kommandos unveraendert durchreichen ────────────
# 255 ist SSHs eigener Fehlercode. Ein entferntes Kommando, das selbst 255
# liefert, darf trotzdem nicht als Verbindungsfehler gelten.
rc=$(lauf 0 "$VOR_ANMELDUNG" 7)
[ "$rc" = "7" ] && [ "$(versuche)" = "1" ] \
  && ok "Ausgang 7 der Gegenseite unveraendert durchgereicht" \
  || nein "Ausgang der Gegenseite verfaelscht: rc=$rc (erwartet 7)"

# ── 4. stdout und stderr der Gegenseite bleiben erhalten ────────────────────
# Der Deploy liest beides — der Bau-Schritt schiebt sogar ein tar-Archiv durch.
# Verschluckte die Hilfe stdout, kaeme drueben ein leeres Archiv an.
lauf 1 "$VOR_ANMELDUNG" 0 > /dev/null
grep -q 'AUS-DER-FERNE' "$ARBEIT/aus" \
  && ok "stdout der Gegenseite unversehrt (traegt im Deploy das Archiv)" \
  || nein "stdout der Gegenseite verschluckt"
grep -q 'FEHLERSTROM-DER-FERNE' "$ARBEIT/err" \
  && ok "stderr der Gegenseite unversehrt" \
  || nein "stderr der Gegenseite verschluckt"

# ── 5. Aufgeben statt endlos ────────────────────────────────────────────────
rc=$(lauf 99 "$VOR_ANMELDUNG" 0)
[ "$rc" = "255" ] && [ "$(versuche)" = "5" ] \
  && ok "dauerhaft abgewiesen: gibt nach genau 5 Versuchen auf" \
  || nein "Aufgeben-Pfad falsch: rc=$rc nach $(versuche) Versuchen (erwartet rc=255 nach 5)"

# ── 6. DSSH_TRIES=1 schaltet die Wiederholung ab ────────────────────────────
# Die Transfer-Pipe braucht das: dort wird die GANZE Pipe wiederholt, weil der
# Strom der sendenden Seite verloren ist, sobald die empfangende wegfaellt.
# Wiederholte die Hilfe zusaetzlich in sich, verschachtelten sich die Wartezeiten.
: > "$ZAEHLER"
rc=0
FEHLVERSUCHE=3 SSH_MELDUNG="$VOR_ANMELDUNG" FERN_AUSGANG=0 DSSH_TRIES=1 \
  "$ARBEIT/dssh" ziel@host 'kommando' >/dev/null 2>&1 || rc=$?
[ "$rc" = "255" ] && [ "$(versuche)" = "1" ] \
  && ok "DSSH_TRIES=1 wiederholt nicht (Transfer-Pipe steuert selbst)" \
  || nein "DSSH_TRIES=1 wirkungslos: rc=$rc nach $(versuche) Versuchen"

# ── 7. Die Workflows benutzen die Hilfe auch wirklich ueberall ──────────────
# Ein direkter `ssh` mit dem Schluessel waere ein Rueckfall auf den Stand, an
# dem Lauf 3179 gestorben ist — und faellt sonst niemandem auf, weil er im
# Normalbetrieb funktioniert. Gesucht wird nach dem Schluessel als ssh-Option,
# nicht nach einem Wortlaut: `ssh $SSH_OPTS` stand frueher genauso da. Die
# einzige erlaubte Stelle ist die Hilfe selbst (`-i "$HOME/.ssh/align"`, 2981).
direkt=$(grep -nE '(^|[^d])ssh .*(-i ~/\.ssh/(deploy_key|align)|\$SSH_OPTS)|SSH_OPTS=' "${WORKFLOWS[@]}" || true)
if [ -n "$direkt" ]; then
  warn_point "Ein Workflow ruft ssh direkt statt ueber dssh: $(awk 'NR<=3' <<< "$direkt" | tr '\n' ' ')"
else
  ok "keine direkte ssh-Aufrufstelle mehr in ${#WORKFLOWS[@]} Workflows"
fi

if [ "$fehler" -eq 0 ]; then
  echo "── dssh gruen ───────────────────────────────────────────────────────"
else
  echo "── dssh ROT: $fehler Punkt(e) ───────────────────────────────────────" >&2
  exit 1
fi
