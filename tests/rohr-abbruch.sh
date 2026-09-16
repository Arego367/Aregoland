#!/bin/bash
# Rohr-Abbruch — „ein Prueflauf, der mal rot und mal gruen ausgeht, ist kein
# Prueflauf."
#
# ANLASS. Am 16.09.2026 ging das AL-Bau-Gate an einer Suche rot, deren Wort die
# ganze Zeit dastand. Die Ursache war die FORM, nicht die Suche:
#
#   set -o pipefail
#   printf '%s\n' "$KOERPER" | grep -qE 'runBefehlIn' || { echo rot; exit 1; }
#
# `grep -q` steigt beim ERSTEN Treffer aus und schliesst das Rohr. Schreibt die
# linke Seite danach noch etwas, bekommt sie SIGPIPE und endet mit 141 — und
# `pipefail` macht aus diesem Ende das Ende der ganzen Kette. Der Treffer ist
# da, das Urteil lautet trotzdem „fehlt". Ob es passiert, entscheidet allein,
# wer zuerst an die Reihe kommt: der Schreiber links oder der Leser rechts.
#
# GEMESSEN (16.09.2026, AL, bash 5.3.9): alte Form 4 von 5000 rot und 4 von
# 10000 rot (PIPESTATUS=(141 0)); Ersatzform 0 von 20000. Last macht es nicht
# verlaesslich haeufiger — der Zufall liegt in der Reihenfolge, nicht in der
# Menge. Bei etwa 1 von 1500 sind ein paar hundert gruene Laeufe genau das
# Erwartete und belegen NICHTS.
#
# IN DIESEM BAUM stand dieselbe Form am 16.09.2026 in 52 Zeilen in 21 Skripten,
# darunter der Deploy-Gate selbst, die Port-Wache, die Ablage-Wache und
# desktop/android-release.sh. Ob dort je eine davon umgefallen ist, ist NICHT
# gemessen — gemessen ist nur, dass die Form dastand. Genau darum diese Datei:
# nicht noch ein Riegel an der einen Stelle, die aufgefallen ist, sondern die
# Form fuer den ganzen Baum (A20).
#
# DIE REGEL: in keinem Shell-Skript steht rechts von einem `|` ein Leser, der
# vorzeitig aufhoert — `head`, `grep -q`, `grep -m`, `grep -l`/`-L` (und die
# langen Namen dazu). Stattdessen:
#   printf '%s\n' "$V" | grep -q x    ->  grep -q x <<<"$V"
#   befehl | grep -q x                ->  grep -q x <<<"$(befehl)"
#   befehl | head -1                  ->  befehl | sed -n 1p
#   befehl | head -20 | sed 's/^/  /' ->  befehl | sed -n '1,20s/^/  /p'
# `sed -n` liest bis zum Ende, also bekommt links niemand SIGPIPE. Der
# here-string wird von bash ganz geschrieben, BEVOR grep laeuft.
#
# EIN UNTERSCHIED, DEN MAN VOR JEDEM UMBAU PRUEFT: unter `pipefail` traegt
# `befehl | grep -q x` auch das Scheitern von `befehl`; `grep -q x <<<"$(befehl)"`
# traegt nur das Urteil von grep. Wo das Scheitern der linken Seite gemeint ist,
# bleibt es in einer eigenen Zeile stehen, statt still zu verschwinden.
#
# WAS DIESER LAUF NICHT FAENGT: ein `sed … q` oder `awk … exit` rechts vom Rohr,
# ein Leser hinter einem `#` in derselben Zeile, und Shell-Text, der in einer
# .ts-, .mjs- oder .yml-Datei steht. Im Baum gibt es davon heute keins.
#
# DREI TEILE:
#   1. der Mechanismus, gemessen auf DIESER Maschine — ohne Zufall: die linke
#      Seite schreibt mehr, als ein Rohr fasst, also MUSS sie nach dem Ausstieg
#      des Lesers noch schreiben. Faellt er einmal weg (bash ignoriert SIGPIPE),
#      wird die Regel hier rot und kann gelockert werden, statt blind
#      weiterzugelten.
#   2. das Muster gegen feste Beispiele, damit es nicht still nichts findet.
#   3. der Baum, mit Gegenprobe gegen eine leere Datei-Liste.
set -euo pipefail
WURZEL="$(cd "$(dirname "$0")/.." && pwd)"
cd "$WURZEL"

# ── 1. Der Mechanismus ───────────────────────────────────────────────────────
rc=0
seq 1 400000 | grep -q '^1$' || rc=$?
[ "$rc" = 141 ] || {
  echo "rohr-abbruch ROT: ein Rohr in grep -q endet hier mit $rc statt 141 — die Regel hat auf dieser Maschine keinen Grund mehr, pruefen und lockern"; exit 1; }
rc=0
grep -q '^1$' <<<"$(seq 1 400000)" || rc=$?
[ "$rc" = 0 ] || {
  echo "rohr-abbruch ROT: die Ersatzform (here-string) endet mit $rc statt 0"; exit 1; }
rc=0
seq 1 400000 | sed -n 1p >/dev/null || rc=$?
[ "$rc" = 0 ] || {
  echo "rohr-abbruch ROT: die Ersatzform (sed -n 1p) endet mit $rc statt 0"; exit 1; }

# ── 2. Das Muster ────────────────────────────────────────────────────────────
MUSTER='(^|[^|])\|[[:space:]]*(head([[:space:]]|$)|grep([[:space:]][^|]*)?[[:space:]](-[A-Za-z]*[qmlL]|--(quiet|silent|max-count|files-with)))'
# Rot: genau die Formen, die hier am 16.09.2026 wirklich standen.
ROT=(
  'if ! pveam list local | grep -q "$TEMPLATE"; then'
  "    sqlite3 \"\$ziel\" \"PRAGMA table_info(\$t);\" 2>/dev/null | cut -d'|' -f2 | grep -qx \"\$spalte\" || continue"
  '    if [ "$rc" -ne 0 ] || ! echo "$antwort" | grep -q "^OK "; then'
  "    if ! printf '%s' \"\$domain\" | grep -Eq \"\$NAME_OK\"; then fehler \"abgelehnt\"; continue; fi"
  '  echo "$BAD_PORT_LINES" | head -20'
  '    } | head -n 20 > "$tmp_log"'
  "                    | sed 's|build-tools/||' | sort -u | head -n2)\""
  'a | grep -E -q b'
  'a | grep --quiet b'
  'a | grep -m1 b'
  'a|head'
)
# Gruen: die Ersatzformen und Nachbarn, die NICHT vorzeitig aussteigen.
GRUEN=(
  'grep -q x <<<"$V"'
  'grep -qx "$spalte" <<<"$(sqlite3 "$ziel" "PRAGMA table_info($t);" | cut -d"|" -f2)"'
  '  sed -n 1,20p <<<"$BAD_PORT_LINES"'
  "    printf '%s\\n' \"\$ausserhalb\" | sed -n '1,20s/^/    /p'"
  'a | sed -n 1p'
  'a | grep -c b'
  "a | grep -oE 'x-q'"
  'a | grep -v "^x"'
  "grep -nE 'a|b' datei"
  'a || head -1 datei'
  'head -1 datei'
)
for z in "${ROT[@]}"; do
  grep -qE "$MUSTER" <<<"$z" || { echo "rohr-abbruch ROT: das Muster uebersieht: $z"; exit 1; }
done
for z in "${GRUEN[@]}"; do
  if grep -qE "$MUSTER" <<<"$z"; then echo "rohr-abbruch ROT: das Muster meldet faelschlich: $z"; exit 1; fi
done

# ── 3. Der Baum ──────────────────────────────────────────────────────────────
# Shell-Skripte: Endung .sh ODER eine sh/bash-Kopfzeile (fuer Skripte ohne
# Endung — heute gibt es hier keins, der Zweig kostet nichts und faengt das
# erste). Diese Datei selbst traegt das Muster absichtlich.
SKRIPTE=()
KOPF_MUSTER='^#!.*[/ ](ba)?sh([[:space:]]|$)'
while IFS= read -r -d '' f; do
  [ "$f" = tests/rohr-abbruch.sh ] && continue
  [ -f "$f" ] || continue
  case "${f##*/}" in
    *.sh) SKRIPTE+=("$f") ;;
    *.*) ;;
    *) kopf=""; IFS= read -r kopf <"$f" || true
       [[ "$kopf" =~ $KOPF_MUSTER ]] && SKRIPTE+=("$f") ;;
  esac
done < <(git ls-files -z)

# Gegenprobe: ein leerer oder falscher Pfad hiesse „nichts gefunden" und waere
# gruen. Die Skripte, in denen die Form am 16.09.2026 stand, muessen dabei sein
# — sonst misst diese Suche nicht den Baum, sondern ihren eigenen Irrtum.
liste="$(printf '%s\n' "${SKRIPTE[@]}")"
for pflicht in tests/core-flows-gate.sh tests/port-waechter.sh desktop/android-release.sh deploy/backup-secrets.sh; do
  grep -qxF "$pflicht" <<<"$liste" || {
    echo "rohr-abbruch ROT: $pflicht fehlt in der Skript-Liste (${#SKRIPTE[@]} Dateien) — die Suche misst nicht den Baum"; exit 1; }
done
[ "${#SKRIPTE[@]}" -ge 20 ] || {
  echo "rohr-abbruch ROT: nur ${#SKRIPTE[@]} Skripte gefunden — die Suche greift ins Leere"; exit 1; }

# ── Geduldete Stellen ────────────────────────────────────────────────────────
# tests/core-flows-gate.sh war am 16.09.2026 von drei anderen Plaetzen belegt
# (Deckblatt 1740, 1753, 1754) und durfte nicht angefasst werden. Geduldet wird
# darum der INHALT dieser sechs Zeilen, nicht ihre Nummer — eine NEUE Stelle in
# derselben Datei faellt weiter auf.
#
# Die Liste loest sich selbst auf: ist eine Zeile repariert oder verschwunden,
# geht dieser Lauf rot und verlangt, den Eintrag mitzuloeschen. Sonst bliebe
# hier eine Duldung stehen, die nichts mehr duldet, und die naechste Stelle
# rutscht unbemerkt darunter durch.
AUSNAHMEN=(
  "tests/core-flows-gate.sh	| head -1 | sed -E 's/.*:[[:space:]]*\"?//'; } || true)\""
  "tests/core-flows-gate.sh	( cd \"\$dir\" && node -e \"\$probe\" ) 2>&1 | sed 's/^/     /' | head -4 || true"
  "tests/core-flows-gate.sh	( cd \"\$dir\" && node -e \"\$probe\" ) 2>&1 | sed 's/^/      /' | head -6 || true"
  "tests/core-flows-gate.sh	echo \"   [platz] Phase 2: \$(sed -n 's/^min_kb=//p' \"\$GATE_PLATZ_DATEI\" | head -1) KB frei im Minimum\" \\"
  "tests/core-flows-gate.sh	\"(\$(sed -n 's/^proben=//p' \"\$GATE_PLATZ_DATEI\" | head -1) Proben,\" \\"
  "tests/core-flows-gate.sh	\"\$(sed -n 's/^min_zeit=//p' \"\$GATE_PLATZ_DATEI\" | head -1))\""
)

treffer="$(grep -nE "$MUSTER" "${SKRIPTE[@]}" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' || true)"

# Jede Duldung genau einmal abziehen — und merken, ob sie ueberhaupt gegriffen hat.
uebrig=""
verbraucht=()
while IFS= read -r zeile; do
  [ -n "$zeile" ] || continue
  datei="${zeile%%:*}"
  rest="${zeile#*:}"; inhalt="${rest#*:}"
  inhalt="${inhalt#"${inhalt%%[![:space:]]*}"}"   # fuehrende Leerzeichen weg
  i=0; gedeckt=""
  for a in "${AUSNAHMEN[@]}"; do
    if [ "$datei" = "${a%%$'\t'*}" ] && [ "$inhalt" = "${a#*$'\t'}" ] \
       && [ -z "${verbraucht[$i]:-}" ]; then
      verbraucht[$i]=1; gedeckt=1; break
    fi
    i=$((i + 1))
  done
  [ -n "$gedeckt" ] || uebrig="${uebrig}${zeile}"$'\n'
done <<<"$treffer"

i=0; schal=""
for a in "${AUSNAHMEN[@]}"; do
  [ -n "${verbraucht[$i]:-}" ] || schal="${schal}  ${a%%$'\t'*}: ${a#*$'\t'}"$'\n'
  i=$((i + 1))
done
[ -z "$schal" ] || {
  echo "rohr-abbruch ROT: eine geduldete Stelle gibt es nicht mehr — Eintrag aus AUSNAHMEN in tests/rohr-abbruch.sh loeschen:"
  printf '%s' "$schal"; exit 1; }

[ -z "$uebrig" ] || {
  echo "rohr-abbruch ROT: ein Leser, der vorzeitig aufhoert, steht rechts von einem Rohr."
  echo "Unter pipefail wird daraus ab und zu ein grundloses Rot (SIGPIPE, 141) — Ersatzformen im Kopf von tests/rohr-abbruch.sh:"
  printf '%s' "$uebrig"
  exit 1; }

echo "rohr-abbruch gruen: Mechanismus belegt, Muster geprueft, ${#SKRIPTE[@]} Skripte, ${#AUSNAHMEN[@]} geduldete Stellen (tests/core-flows-gate.sh, siehe Kopf)"
