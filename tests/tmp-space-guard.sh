#!/usr/bin/env bash
#
# Aufgabe 1481 — Platz-Wache fuer /tmp, VOR dem Gate-Lauf.
#
# ANLASS: /tmp ist auf dem Bau-Server knapp. Es liegt dort auf `/` (`/dev/sda1`,
# 38 GB, davon 11 GB frei — gemessen 06.09.2026), waehrend `/root/Aregoland`
# daneben auf dem 99-GB-Datentraeger liegt. Bis 1677 stand hier "tmpfs, also
# Arbeitsspeicher"; das beschreibt AL, nicht den Bau-Server (beide Maschinen
# haben ein `/dev/sda1`, nur die Groesse verraet welche). Laeuft es
# voll, sterben Pruefungen daran, ohne es zu sagen: 124 der 130 Signaling-Smokes
# legen ihre SQLite-Datenbank FEST nach `/tmp/...db`, und ein volles Dateisystem
# meldet sich dort als `SqliteError: database or disk is full`. Diese Meldung
# zeigt auf die Datenbank und damit auf den Code. Wer sie liest, sucht im Test
# oder im Server und findet nichts — der Code ist heil, der Platz ist alle.
# Genau so gesehen bei 1461: im Sammellauf rot, derselbe Smoke einzeln 17/17
# gruen. Das Gate haelt waehrenddessen den Deploy auf.
#
# Das ist die "leise falsch"-Klasse: nicht ein Abbruch, der seine Ursache nennt,
# sondern eine Pruefung, die eine FALSCHE Antwort gibt. Dagegen ist dieses Netz
# gebaut — also sagt die Wache es vorher und im Klartext (P14: ein "geht nicht"
# nennt seinen Grund und sagt, wer ihn aufloesen kann).
#
# GLEICHE BRUCHART wie die node_modules- und Browser-Bloecke im Gate: eine
# Voraussetzung, die NICHT in Forgejo liegt, die keinem Checkout gehoert und
# deren Fehlen das Gate rot macht, bis sich jemand per SSH einloggt. Der
# Unterschied ist nur, dass dieser hier nicht nachinstalliert werden kann.
#
# Aufruf:  bash tests/tmp-space-guard.sh [verzeichnis] [noetige_MB]
# Rueckgabe: 0 = genug Platz, 1 = zu wenig (mit Klartext auf stderr).
#
set -euo pipefail

# BEWUSST fest /tmp und NICHT ${TMPDIR:-/tmp}: die Signaling-Smokes legen ihre
# Datenbank nach /tmp — seit 1558b in einen Ordner je Lauf
# (`signaling-server/test-db.mjs`), aber weiterhin fest dorthin und NICHT nach
# ${TMPDIR}; die Vergabe hat /tmp fest eingebaut. Ein gesetztes TMPDIR wuerde
# die Wache auf ein anderes Dateisystem schicken, waehrend der Schaden weiter in
# /tmp entsteht — sie waere dann leise falsch, also genau das, wogegen sie steht.
DIR="${1:-/tmp}"

# NOETIG_MB — wieviel freien Platz ein Gate-Lauf in /tmp braucht.
#
# GEMESSEN, nicht geschaetzt: ein vollstaendiger Gate-Lauf (alle Phasen, Ausgang
# 0, 688 Playwright-Tests) wurde alle 2 s abgetastet — 1342 Messpunkte ueber
# 45 min. /tmp stieg von 137 MB auf 1469 MB, der Lauf selbst brauchte also
# **1332 MB** Spitze, erreicht nach 34 min. Der Verbrauch liegt fast vollstaendig
# in PHASE 2: bis zum Ende von Phase 1c waren es 12 MB, den Rest holen sich die
# Chromium-Profile (`/tmp/playwright_chromiumdev_profile-*`), die Playwright
# waehrend des Laufs anlegt und hinterher wieder abraeumt.
#
# Genau darum steht hier nicht die Zahl, die man erwartet haette: nach Phase 1
# sahen es 12 MB aus, und ein daraus geschaetzter Wert waere um Faktor 100
# danebengelegen. Die erste Fassung dieser Zeile stand auf 1200 MB — also UNTER
# dem echten Bedarf. Die Wache haette den Lauf durchgewunken und er waere
# mittendrin gestorben, mit genau der Meldung, gegen die sie gebaut ist.
#
# 2500 MB sind das rund 1,9-fache des gemessenen Bedarfs. Das Vielfache ist
# Absicht: der Messwert enthaelt bereits fremde Last (ein zweiter Arbeitsplatz
# lief daneben), und die Zahl der Browser-Tests waechst mit jedem Deckblatt.
# Nach oben begrenzt es die Gegenrichtung — ein falsches Rot blockiert JEDEN
# Deploy, und die Ursache staende nicht im Commit. Wer die Test-Zahl deutlich
# erhoeht, misst hier neu, statt die Zahl zu raten.
NEED_MB="${2:-${GATE_TMP_NEED_MB:-2500}}"

# `df -kP` — POSIX-Format, damit die Spalten auch bei langen Geraetenamen nicht
# umbrechen (ohne -P schiebt df einen Zeilenumbruch ein und `awk` liest die
# falsche Spalte). -k = feste 1K-Bloecke, sonst haengt die Einheit an der
# Umgebung (df -h waere "1,9G" und nicht rechenbar).
freie_kb() { df -kP "$1" | awk 'NR==2 {print $4}'; }

menschlich() {
  awk -v kb="$1" 'BEGIN {
    if (kb >= 1024*1024) printf "%.1f GB", kb/1024/1024; else printf "%.0f MB", kb/1024
  }'
}

# Erst das Ablesen selbst absichern. Ohne diesen Block starb die Wache unter
# `set -o pipefail` schon an der Zuweisung und hinterliess als einzige Spur
# `df: ... No such file or directory` — also genau die nackte Werkzeug-Meldung
# ohne Zusammenhang, gegen die sie gebaut ist. Sie faellt weiterhin auf die
# sichere Seite (rot), sagt jetzt aber, WAS sie nicht lesen konnte.
if [ ! -d "$DIR" ]; then
  echo "ABBRUCH: '$DIR' gibt es nicht — der freie Platz laesst sich nicht lesen." >&2
  echo "  Das ist keine Aussage ueber diesen Commit. Nachsehen, ob das" >&2
  echo "  Verzeichnis wirklich fehlt (dann ist die Maschine falsch aufgesetzt)." >&2
  exit 1
fi
FREI_KB="$(freie_kb "$DIR" || true)"
if ! [ "${FREI_KB:-x}" -ge 0 ] 2>/dev/null; then
  echo "ABBRUCH: freier Platz in '$DIR' nicht lesbar (df lieferte '${FREI_KB:-}')." >&2
  echo "  Das ist keine Aussage ueber diesen Commit — die Wache konnte nicht" >&2
  echo "  messen und urteilt darum NICHT gruen. Von Hand: df -kP '$DIR'" >&2
  exit 1
fi
if ! [ "${NEED_MB:-x}" -ge 0 ] 2>/dev/null; then
  echo "ABBRUCH: Bedarf ist keine Zahl ('${NEED_MB:-}')." >&2
  echo "  Aufruf: bash tests/tmp-space-guard.sh [verzeichnis] [noetige_MB]" >&2
  echo "  Das ist keine Aussage ueber diesen Commit." >&2
  exit 1
fi
NEED_KB=$(( NEED_MB * 1024 ))

# Der V8-Kompilat-Zwischenspeicher ist der einzige Posten hier, der NIEMANDEM
# gehoert: Node legt ihn selbst an (pnpm ruft `enableCompileCache()` ohne
# Argument, Node nimmt dann `os.tmpdir()/node-compile-cache`), raeumt ihn nie
# auf, und jede Datei darin ist aus dem Quelltext neu herstellbar. Bei 1481 lag
# er mit 937 MB bei 3,8 GB Gesamtgroesse — ein Viertel des Dateisystems.
#
# Das Gate selbst legt ihn dort nicht mehr an (es setzt NODE_COMPILE_CACHE auf
# die Platte), aber jeder ANDERE node-Aufruf auf der Maschine tut es weiter.
# Darum wird er zurueckgeholt, wenn es eng wird — und NUR dann: im Normalfall
# fasst die Wache nichts an, denn ein geleerter Zwischenspeicher kostet den
# naechsten Lauf Startzeit.
#
# Warum ausgerechnet dieser geloescht werden DARF und die anderen nicht: Reste
# wie `stage1414` oder `mainprobe3` gehoeren einem LAUFENDEN Arbeitsplatz. Die
# werden unten nur GENANNT, nie angefasst — wer fremde Arbeit wegraeumt, baut
# den naechsten Fehler, den keiner erklaeren kann.
if [ "$FREI_KB" -lt "$NEED_KB" ] && [ -d "$DIR/node-compile-cache" ]; then
  CACHE_KB="$(du -sk "$DIR/node-compile-cache" 2>/dev/null | awk '{print $1}')"
  echo "→ Platz knapp in $DIR — hole den V8-Zwischenspeicher zurueck ($(menschlich "${CACHE_KB:-0}"), gehoert keinem Lauf, Anlass 1481) ..."
  rm -rf "$DIR/node-compile-cache" 2>/dev/null || true
  FREI_KB="$(freie_kb "$DIR")"
fi

if [ "$FREI_KB" -ge "$NEED_KB" ]; then
  exit 0
fi

# Ab hier ist wirklich zu wenig da. Klartext — und zwar so, dass niemand im Code
# zu suchen anfaengt.
{
  echo
  echo "==================================================================="
  echo " ABBRUCH: zu wenig Platz in $DIR — der Lauf wird gar nicht erst gestartet."
  echo "==================================================================="
  echo
  echo "  frei:      $(menschlich "$FREI_KB")"
  echo "  gebraucht: $(menschlich "$NEED_KB")  (geforderte Untergrenze)"
  echo
  echo "  So sieht das Dateisystem von $DIR gerade aus:"
  df -hP "$DIR" | sed 's/^/    /'
  echo
  echo "  Die groessten Posten darin:"
  du -skx "$DIR"/* 2>/dev/null | sort -rn | head -8 \
    | awk '{ $1 = sprintf("%8.1f MB", $1/1024); print "   " $0 }' || true
  echo
  echo "  WARUM DIESER ABBRUCH BESSER IST ALS DER LAUF: 124 der 130 Signaling-Smokes"
  echo "  legen ihre SQLite-Datenbank nach /tmp (seit 1558b in einen Ordner je"
  echo "  Lauf, aber weiter fest nach /tmp und nicht nach TMPDIR). Bei vollem"
  echo "  Dateisystem faellt"
  echo "  Phase 1b mit 'SqliteError: database or disk is full' um — eine Meldung,"
  echo "  die auf den Code zeigt, obwohl der Code heil ist (Anlass 1481/1461)."
  echo "  Dieser Commit ist NICHT schuld; suche nicht im Test und nicht im Server."
  echo
  echo "  AUFLOESEN KANN DAS NUR EIN MENSCH ODER AGENT MIT SSH AUF DIESER MASCHINE"
  echo "  — nicht das Gate und nicht ein neuer Commit. Die Reste oben gehoeren"
  echo "  teils LAUFENDEN Arbeitsplaetzen (stage*, t*, mainprobe*): erst nachsehen,"
  echo "  wem sie gehoeren, dann entfernen. Danach den Lauf neu anstossen."
  echo
} >&2
exit 1
