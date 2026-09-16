#!/usr/bin/env bash
# Entscheidet, ob der FRONTEND-Bau im Deploy laufen muss (Aufgabe 1476).
#
# Laeuft auf dem APP-SERVER in /root/Aregoland, aus deploy.yml heraus per
# `ssh … 'cd /root/Aregoland && … && bash .forgejo/scripts/frontend-build-needed.sh <stand>'`
# — NACH `git fetch origin main && git reset --hard <stand>`. `<stand>` ist der
# Commit, den das Kern-Ablauf-Gate DIESES Laufs geprueft hat (Aufgabe 1909),
# nicht die Spitze von main: ausgeliefert wird nur, was geprueft ist.
#
# WARUM ES DAS GIBT
# Vorher hing der Frontend-Zweig am Datei-Diff EINES Commits (`git diff HEAD~1
# HEAD` im Job `detect-changes`): faellt fuer einen Frontend-Commit der Lauf aus
# (Kern-Ablauf-Gate rot, auch an fremdem Code), sieht KEIN spaeterer Lauf diese
# Dateien mehr — sein eigener Diff enthaelt sie nicht. Das Buendel bleibt dann
# stehen, waehrend jeder folgende Lauf `success` meldet, weil sein Bau-Schritt
# gar nicht erst anlief. Belegter Ablauf (Fehler #96, Aufgabe 1451):
#   1. 08dd8b1c aendert Frontend-Dateien, Gate-Lauf 10101 rot → kein Deploy,
#      Buendel bleibt auf fd9fc66f.
#   2. 070426dd aendert NUR signaling-server/ → frontend=false. Gate gruen,
#      Deploy 10107 meldet `success` in unter einer Minute, gebaut wurde nichts.
#      /version stand danach immer noch auf fd9fc66f, main war zwei Commits weiter.
#   3. Geheilt hat es erst a54c7566 — weil der ZUFAELLIG wieder Frontend-Dateien
#      anfasste.
# Fuer den Signaling-Zweig war dieselbe Falle in Aufgabe 950 dran; der entscheidet
# seitdem am wirklich ausgelieferten Stand (`restart-signaling.sh --if-changed`).
# Dieses Skript ist dasselbe fuer die Oberflaeche.
#
# DIE REGEL — unveraendert, nur ueber den richtigen Bereich
# Gebaut wird, sobald zwischen dem ausgelieferten Stand und dem Ziel-Commit
# IRGENDEINE Datei ausserhalb `signaling-server/` angefasst wurde. Genau die
# Regel wie vorher, aber ueber den ganzen NOCH NICHT AUSGELIEFERTEN Bereich
# statt ueber einen einzelnen Commit. Damit bleibt die Ersparnis erhalten (reine
# Signaling-Pushes bauen die Oberflaeche weiterhin nicht neu) und ein Rueckstand
# loest den Bau aus, auch wenn dieser eine Commit keine Frontend-Datei anfasst.
#
# Bewusst dieselbe Regel wie der Deploy-Waechter (`deploy-watchdog.py`,
# `beruehrt_oberflaeche`): der meldet nach 2 h einen Rueckstand, wenn ein NICHT
# ausgelieferter Commit etwas ausserhalb signaling-server/ anfasst. Liefen die
# beiden Regeln auseinander, meldete der Waechter Zustaende, die der Deploy
# absichtlich stehen laesst — oder umgekehrt. Darum wird hier ueber `git log`
# je Commit gefragt und nicht ueber `git diff` von Stand zu Stand: ein Diff
# hebt eine Aenderung und ihre Ruecknahme gegeneinander auf, der Waechter zaehlt
# beide Commits.
#
# IM ZWEIFEL WIRD GEBAUT. Nicht lesbar, nicht auffindbar, kein Bereich bildbar →
# `frontend-bau=ja`. Die sichere Richtung ist einmal zu viel bauen, nie zu wenig:
# ein Bau zu viel kostet ~90 s, ein Bau zu wenig laesst main unausgeliefert
# liegen, waehrend alles gruen meldet.
#
# AUSGABE: Diagnose-Zeilen, und als LETZTE Zeile genau eine von
#   frontend-bau=ja | frontend-bau=nein
# Der Ausgang ist immer 0 — das Urteil steht in der Zeile, nicht im Ausgang.
# deploy.yml ueberspringt den Bau NUR bei einem ausdruecklichen `nein`; fehlt die
# Zeile oder ist sie zerschossen, wird gebaut.
#
# Lokal pruefbar (kein Netz, kein Server):  bash tests/frontend-build-needed-selftest.sh

set -u

ZIEL="${1:-HEAD}"
# Ohne den Schraegstrich am Ende zaehlte eine Datei `signaling-server-notes.md`
# im Wurzelverzeichnis als Signaling-Datei — und ein Commit, der nur sie
# anfasst, liesse die Oberflaeche faelschlich stehen.
SIGNALING_PRAEFIX="signaling-server/"

bauen=""

T="$(git rev-parse --verify --quiet "${ZIEL}^{commit}" 2>/dev/null || true)"
if [ -z "$T" ]; then
  echo "grund: Ziel-Stand '$ZIEL' ist in diesem Checkout nicht lesbar"
  echo "frontend-bau=ja"
  exit 0
fi
echo "ziel: $T"

for kanal in app dev; do
  datei="dist-$kanal/build-commit.txt"

  # `tr -dc` wirft alles weg, was keine Commit-Kennung sein kann (Zeilenende,
  # Leerzeichen). Was uebrig bleibt, muss GENAU 40 Stellen haben — eine halb
  # geschriebene Datei ist damit kein gueltiger Stand, sondern ein Grund zu bauen.
  # Die Umleitung selbst muss MIT in die Unterschale: fehlt die Datei, meldet
  # sonst die Shell den Fehler an `tr` vorbei ins Log.
  geliefert="$( (tr -dc '0-9a-f' < "$datei") 2>/dev/null || true)"
  if [ "${#geliefert}" -ne 40 ]; then
    echo "grund: $datei nicht lesbar oder keine Commit-Kennung (${#geliefert} statt 40 Stellen)"
    bauen=1
    continue
  fi

  if ! git cat-file -e "${geliefert}^{commit}" 2>/dev/null; then
    echo "grund: $kanal liegt auf $geliefert — dieser Commit ist in diesem Checkout nicht (mehr) bekannt"
    bauen=1
    continue
  fi

  if [ "$geliefert" = "$T" ]; then
    echo "  $kanal: $geliefert — auf dem Ziel-Stand"
    continue
  fi

  # `A..B` = alle Commits, die von B aus erreichbar sind und von A aus nicht.
  # Ist der ausgelieferte Stand kein Vorfahre (Historie umgeschrieben, von Hand
  # gebaut), faellt hier der ganze Bereich an — auch das ist ein Rueckstand.
  #
  # `--diff-merges=first-parent` ist kein Beiwerk: OHNE den Schalter zeigt
  # `git log --name-only` fuer einen Zusammenfuehrungs-Commit GAR KEINE Dateien.
  # Bei einer gewoehnlichen Zusammenfuehrung faellt das nicht auf — die Commits
  # des Zweigs liegen selbst im Bereich und bringen ihre Dateien mit; beide
  # Fassungen liefern dann nachgemessen dieselbe Liste. Traegt der
  # Zusammenfuehrungs-Commit aber eine Aenderung, die in keinem Vorfahren steht
  # (von Hand aufgeloest), ist sie ohne den Schalter unsichtbar — und genau die
  # wuerde dann nie ausgeliefert, bei gruenem Lauf. Nachgestellt: eine Datei nur
  # im Zusammenfuehrungs-Commit taucht ohne den Schalter nicht auf, mit ihm
  # schon. Er zeigt die Aenderung gegen den ERSTEN Vorfahren, also genau das,
  # was die Zusammenfuehrung auf main gebracht hat — dieselbe Sicht, die auch
  # der Deploy-Waechter ueber die Forgejo-API bekommt.
  if ! roh="$(git log --pretty=format: --name-only --diff-merges=first-parent "${geliefert}..${T}" 2>/dev/null)"; then
    echo "grund: Bereich ${geliefert}..${T} nicht lesbar"
    bauen=1
    continue
  fi

  pfade="$(printf '%s\n' "$roh" | grep -v '^[[:space:]]*$' | sort -u || true)"
  if [ -z "$pfade" ]; then
    echo "  $kanal: $geliefert — dazwischen liegt kein Commit, der Dateien anfasst"
    continue
  fi

  ausserhalb="$(printf '%s\n' "$pfade" | grep -v "^${SIGNALING_PRAEFIX}" || true)"
  if [ -n "$ausserhalb" ]; then
    echo "grund: $kanal liegt auf $geliefert, dazwischen $(printf '%s\n' "$ausserhalb" | wc -l) Datei(en) ausserhalb ${SIGNALING_PRAEFIX}:"
    printf '%s\n' "$ausserhalb" | sed -n '1,20s/^/    /p'
    bauen=1
  else
    echo "  $kanal: $geliefert — dazwischen ausschliesslich ${SIGNALING_PRAEFIX}"
  fi
done

if [ -n "$bauen" ]; then
  echo "frontend-bau=ja"
else
  echo "frontend-bau=nein"
fi
exit 0
