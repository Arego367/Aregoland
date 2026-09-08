#!/usr/bin/env bash
#
# Deckblatt 1792 — der freie Platz WAEHREND Phase 2, mitgeschrieben.
#
# ANLASS, gemessen am 08.09.2026 (Forgejo-Aufgabe 11675, Commit df96b4bd):
# Waehrend Phase 2 lief auf dem Bau-Server `/` (`/dev/sda1`, 38 G) von 09:03:21
# bis 09:07:49 UTC auf 100 %. Playwright schrieb daraufhin 157mal
#   Error: browserType.launch: ENOSPC: no space left on device,
#   mkdtemp '/tmp/playwright-artifacts-...'
# ins Protokoll, der Lauf endete mit 66 failed / 1 flaky / 744 passed — und das
# Urteil des Gates sagte: „reminder-plan-local.spec.ts:253 ist ohne
# Transport-Aussetzer rot → Befund ueber die App." An der App war nichts.
#
# WARUM DIE BESTEHENDE WACHE DAS NICHT FAENGT: `tests/tmp-space-guard.sh` blickt
# ZWEIMAL — ganz am Anfang und vor Phase 1b. Beide Blicke sind Momentaufnahmen.
# Genau die Luecke, die ihr eigener Kopf beschreibt („der Lauf beginnt auf
# gesunder Maschine und /tmp laeuft WAEHREND der Minuten voll"), ist hier
# aufgegangen: Phase 2 dauerte 17,4 Minuten und hatte keinen einzigen Blick.
#
# WAS DIESES SKRIPT IST: kein Wachhund, sondern ein Zeuge. Es bricht nichts ab
# und urteilt ueber nichts — es schreibt waehrend Phase 2 alle paar Sekunden den
# freien Platz mit und behaelt das MINIMUM. Wer danach ueber einen roten Lauf
# urteilt (tests/gate-transport-verdict.mjs), hat damit eine Zahl statt einer
# Vermutung. Abbrechen waere hier falsch: der Schaden ist beim Ablesen laengst
# geschehen, und ein Abbruch mitten in Phase 2 wuerde nur einen roten Lauf durch
# einen anderen ersetzen.
#
# WARUM DAS MINIMUM UND NICHT DER LETZTE WERT: die Stoerung heilt sich selbst.
# Im gemessenen Fall war `/` um 09:07:49 wieder frei — wer nach dem Lauf `df`
# aufruft, sieht 18 G frei und haelt die Maschine fuer gesund. Genau darum steht
# hier das Minimum: es ist die einzige Zahl, die den Zustand ueberlebt.
#
# WOHIN GESCHRIEBEN WIRD — das ist der Teil, der leicht danebengeht: ein voller
# Platz ist genau der Zustand, in dem sich der Merker nicht mehr anlegen laesst.
# Auf dem Bau-Server liegt `/tmp` auf `/dev/sda1` (38 G) und der Repo-Baum auf
# `/dev/sdb` (99 G, 41 G frei — beides nachgemessen 08.09.2026, siehe auch die
# tmpfs-Korrektur in tests/tmp-space-guard.sh). Das Ziel gehoert also in den
# Repo-Baum und NICHT nach /tmp. Nicht nach `test-results/`: das raeumt
# Playwright zu Lauf-Beginn selbst weg, und der Abtaster laeuft schon.
# Auf einer Maschine, auf der beides dasselbe Dateisystem ist, faellt der
# letzte Schreibversuch aus — dann bleibt der zuletzt geglueckte Stand stehen
# und `schreibfehler` sagt es. Der Bericht-Weg im Urteil (ENOSPC-Marker) traegt
# diesen Fall weiter; er ist der Grund, warum es zwei Quellen gibt und nicht eine.
#
# Aufruf:  bash tests/gate-space-sampler.sh <verzeichnis> <ausgabedatei> \
#                                           [intervall_s] [eltern_pid] [max_s]
# Ausgang: 0 (immer — ein Zeuge urteilt nicht)
set -uo pipefail

DIR="${1:-/tmp}"
ZIEL="${2:-}"
INTERVALL="${3:-5}"
# Die PID des Laufs, dem der Abtaster dient. Stirbt der (Haenger-Bremse
# `timeout -k 60s 2700s` in deploy.yml schiesst mit SIGKILL, da laeuft kein
# trap mehr), endet auch der Abtaster — sonst bliebe er auf dem Bau-Server
# liegen und schriebe stundenlang weiter. 0 = niemanden beobachten.
ELTERN_PID="${4:-0}"
# Harte Obergrenze als zweites Netz, falls die PID wiederverwendet wird.
# 2700 s ist die Frist, die deploy.yml dem ganzen Gate gibt.
MAX_S="${5:-2700}"

if [ -z "$ZIEL" ]; then
  echo "gate-space-sampler: keine Ausgabedatei angegeben." >&2
  exit 0
fi

# `df -kP` — POSIX-Format und feste 1K-Bloecke, gleiche Begruendung wie in
# tests/tmp-space-guard.sh: ohne -P bricht df bei langen Geraetenamen die Zeile
# um und awk liest die falsche Spalte; ohne -k haengt die Einheit an der
# Umgebung.
freie_kb() { df -kP "$1" 2>/dev/null | awk 'NR==2 {print $4}'; }

jetzt() { date -u +%Y-%m-%dT%H:%M:%SZ; }

MIN_KB=""
MIN_ZEIT=""
START_KB=""
PROBEN=0
LESEFEHLER=0
SCHREIBFEHLER=0
GESTARTET="$(jetzt)"

schreiben() {
  # Atomar: erst daneben, dann umhaengen. Ein abgeschossener Abtaster
  # hinterlaesst so nie eine halbe Datei, die der Leser danach fuer eine
  # Messung haelt.
  local tmp="$ZIEL.neu"
  {
    printf 'verzeichnis=%s\n' "$DIR"
    printf 'gestartet=%s\n'   "$GESTARTET"
    printf 'start_kb=%s\n'    "${START_KB:-}"
    printf 'min_kb=%s\n'      "${MIN_KB:-}"
    printf 'min_zeit=%s\n'    "${MIN_ZEIT:-}"
    printf 'letzte_probe=%s\n' "$(jetzt)"
    printf 'proben=%s\n'      "$PROBEN"
    printf 'lesefehler=%s\n'  "$LESEFEHLER"
    printf 'schreibfehler=%s\n' "$SCHREIBFEHLER"
  } 2>/dev/null > "$tmp" && mv -f "$tmp" "$ZIEL" 2>/dev/null
  # shellcheck disable=SC2181
  if [ $? -ne 0 ]; then
    SCHREIBFEHLER=$((SCHREIBFEHLER + 1))
    rm -f "$tmp" 2>/dev/null || true
  fi
}

WEITER=1
# Bei SIGTERM/SIGINT noch einmal schreiben und sauber gehen. Das Gate schickt
# genau das, wenn Phase 2 durch ist.
trap 'WEITER=0' TERM INT

ABLAUF=$(( SECONDS + MAX_S ))
while [ "$WEITER" -eq 1 ]; do
  KB="$(freie_kb "$DIR")"
  if [ -n "$KB" ] && [ "$KB" -ge 0 ] 2>/dev/null; then
    PROBEN=$((PROBEN + 1))
    [ -n "$START_KB" ] || START_KB="$KB"
    if [ -z "$MIN_KB" ] || [ "$KB" -lt "$MIN_KB" ]; then
      MIN_KB="$KB"
      MIN_ZEIT="$(jetzt)"
    fi
  else
    # Ein einzelner Fehlschlag beendet den Abtaster NICHT — er wird gezaehlt.
    # Ein Zeuge, der beim ersten Stolpern den Raum verlaesst, ist keiner; und
    # genau in dem Moment, in dem das Dateisystem klemmt, will man ihn behalten.
    LESEFEHLER=$((LESEFEHLER + 1))
  fi
  schreiben
  [ "$WEITER" -eq 1 ] || break
  [ "$SECONDS" -lt "$ABLAUF" ] || break
  if [ "$ELTERN_PID" != "0" ] && ! kill -0 "$ELTERN_PID" 2>/dev/null; then
    break
  fi
  sleep "$INTERVALL"
done

schreiben
exit 0
