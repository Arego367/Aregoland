#!/usr/bin/env bash
#
# Aufgabe 1481 — Selbsttest der Platz-Wache (tests/tmp-space-guard.sh).
#
# WARUM DIE WACHE GEPRUEFT WIRD: Sie tut im Normalfall NICHTS. Man sieht ihr also
# nicht an, ob sie noch richtig urteilt. Verrutscht ihr Vergleich, faellt das erst
# beim naechsten wirklich vollen /tmp auf — dann schweigt sie, und das Gate stirbt
# wieder mit der falschen Meldung, gegen die sie gebaut ist. Verrutscht er in die
# andere Richtung, haelt sie JEDEN Deploy auf, ohne dass etwas im Commit steht.
# Beide Richtungen sind hier festgenagelt. Dieselbe Klasse wie
# ssh-flut-waechter-selftest.py und deploy-watchdog-selftest.py.
#
# WIE OHNE ECHTES VOLLES /tmp GEPRUEFT WIRD — und warum das trotzdem etwas beweist:
# /tmp absichtlich vollzuschreiben ist auf der Bau-Maschine gefaehrlich: es liegt
# dort auf `/` (`/dev/sda1`, 38 GB, 11 GB frei — gemessen 06.09.2026), also auf
# derselben Platte wie Forgejo, Docker und die Protokolle. Genau so ist am
# 05.09.2026 die Maschine vollgelaufen (1677) und ein Actions-Lauf konnte seinen
# Container nicht mehr anlegen. Auf AL waere es das tmpfs, also der
# Arbeitsspeicher — so oder so reisst es jeden parallel laufenden Arbeitsplatz
# mit. Gebraucht wird es auch nicht: die Wache vergleicht "frei" gegen
# "noetig", und beide Seiten sind Eingaben. Der Bedarf ist ein normales Argument
# ihrer Befehlszeile — ein absurd hoher Bedarf stellt denselben Zustand her wie
# ein volles Dateisystem, ohne Backdoor und ohne Schalter, den nur der Test kennt.
#
# Der Fall, den das NICHT abdeckt, ist das Ablesen des freien Platzes auf dem
# echten Dateisystem. Der ist darum als eigener Fall drin (Fall 3): die Wache
# laeuft gegen das echte /tmp — auf dem Bau-Server eine ext4-Platte, auf AL ein
# tmpfs, in beiden Faellen mit echtem `df`-Ausgabeformat.
#
# GEMESSEN FUER DEN ZWEITEN ORT (Deckblatt 1792, 08.09.2026, gegen b543a6f5 +
# die Aenderung dieses Deckblatts; die Faelle 1–7 von 1481 laufen unveraendert
# mit):
#   · heiler Stand, 10 Laeufe -> 10x gruen, 0x falsch-rot
#   · 8 Mutanten der Wache, jeder 5x und jeder VOR dem Lesen des Ergebnisses als
#     im Baum stehend belegt -> 5/5 rot bei allen 8, jeder mit dem Fall, an dem
#     er STIRBT:
#       Dateisystem-Pruefung weg (holt immer) ........ 5f
#       Dateisystem-Pruefung umgedreht ............... 5e + 5f
#       zweiter Ort gar nicht angesehen .............. 5e
#       Namens-Bedingung weg ......................... 5g
#       zweiter Ort auch bei genug Platz ............. 5h
#       Ruecknahme nennt den Pfad nicht .............. 5e (Pfad-Zeile)
#       vergleicht Pfade statt Geraetenummern ........ 5e
#       erster Ort nicht mehr zurueckgeholt .......... Fall 5
#   · 1 Mutant, der gruen BLEIBEN muss (alle beteiligten Bezeichner durchgehend
#     umbenannt) -> 0/5 rot.
#   UND DORT, WO DAS GATE LAEUFT (Bau-Server, node v22.23.2, bash 5.2.21):
#     5/5 gruen, und der Mutant „Dateisystem-Pruefung weg" faellt auch dort
#     5/5 rot. Die Vorbedingung von 5f nennt dort `/` gegen `/dev/shm`, auf AL
#     `/tmp` gegen `/dev/shm` — beide Male zwei echte Dateisysteme.
#
#   EINE FASSUNG DER VORBEDINGUNG IST GEFALLEN, und der Fehler ist genau der,
#   vor dem der Kopf der Wache warnt: sie verglich den `df`-GERAETENAMEN, und
#   `df` nennt jedes tmpfs schlicht `tmpfs`. Auf AL (`/tmp` tmpfs, `/dev/shm`
#   tmpfs) war sie damit rot, obwohl beide Dateisysteme verschieden sind.
#   Verglichen wird jetzt der EINHAENGEPUNKT.
#
# EINMALIG VON HAND GEGENGEPRUEFT (Ergebnis im Abschluss-Schritt von 1481):
# gegen ein eigens angelegtes 8-MB-tmpfs, wirklich bis zum Rand vollgeschrieben,
# damit `df` dort echte 0 meldet. Das ist der Beweis, dass die Wache einen
# ECHTEN vollen Zustand faengt und nicht nur eine hohe Zahl im Argument.
# Nicht im Gate, weil es `mount` und damit root braucht — ein lokaler Lauf ohne
# root wuerde sonst falsch rot.
#
set -euo pipefail
cd "$(dirname "$0")/.."

# Der Pfad ist ein Argument, damit die Mutanten-Messung eine KOPIE der Wache
# kaputtmachen kann statt das Original — beim Zurueckdrehen von Hand bleibt
# irgendwann etwas liegen (Deckblatt 1792, gleiche Bauart wie
# gate-transport-verdict-selftest.sh). Ohne Argument gilt die echte Wache.
WACHE="${1:-tests/tmp-space-guard.sh}"
fehler=0

pruefe() { # name, bedingung-erfuellt(0/1)
  if [ "$2" -eq 0 ]; then
    echo "   ok   — $1"
  else
    echo "   ROT  — $1"
    fehler=$((fehler + 1))
  fi
}

AUFRAEUMEN=()
trap 'for d in "${AUFRAEUMEN[@]:-}"; do [ -n "$d" ] && rm -rf "$d"; done' EXIT

streu() { local d; d="$(mktemp -d)"; AUFRAEUMEN+=("$d"); echo "$d"; }

echo "── Selbsttest Platz-Wache (Aufgabe 1481) ───────────────────────────"

# ── Fall 1: genug Platz -> still gruen, KEIN falsches Rot ──────────────────
# Die teuerste Fehlfunktion ueberhaupt: eine Wache, die grundlos rot wird, haelt
# jeden Deploy auf, und die Ursache steht nicht im Commit.
D1="$(streu)"
if AUSG="$(bash "$WACHE" "$D1" 1 2>&1)"; then rc1=0; else rc1=1; fi
pruefe "genug Platz -> Ausgang 0" "$rc1"
pruefe "genug Platz -> keine Ausgabe (still)" "$([ -z "$AUSG" ] && echo 0 || echo 1)"

# ── Fall 2: zu wenig Platz -> rot, und die Meldung sagt WAS und WER ────────
# P14: ein "geht nicht" nennt seinen Grund und sagt, wer ihn aufloesen kann.
# Ein blosser Ausgang 1 wuerde denselben Ratekrampf ausloesen wie der
# SqliteError, gegen den die Wache gebaut ist — der TEXT ist der Zweck.
D2="$(streu)"
if MELD="$(bash "$WACHE" "$D2" 999999999 2>&1)"; then rc2=0; else rc2=1; fi
pruefe "zu wenig Platz -> Ausgang 1" "$([ "$rc2" -eq 1 ] && echo 0 || echo 1)"
pruefe "Meldung nennt den Abbruch"       "$(grep -q "ABBRUCH"                     <<<"$MELD" && echo 0 || echo 1)"
pruefe "Meldung nennt frei UND gebraucht" "$(grep -q "frei:" <<<"$MELD" && grep -q "gebraucht:" <<<"$MELD" && echo 0 || echo 1)"
pruefe "Meldung zeigt die groessten Posten" "$(grep -q "groessten Posten"          <<<"$MELD" && echo 0 || echo 1)"
pruefe "Meldung entlastet den Commit"    "$(grep -q "NICHT schuld"                 <<<"$MELD" && echo 0 || echo 1)"
pruefe "Meldung sagt, WER aufloesen kann" "$(grep -q "AUFLOESEN KANN"              <<<"$MELD" && echo 0 || echo 1)"
pruefe "Meldung nennt den echten Fehlertext" "$(grep -q "disk is full"             <<<"$MELD" && echo 0 || echo 1)"

# ── Fall 3: echtes tmpfs -> das Ablesen stimmt ─────────────────────────────
# Der einzige Fall, der das ECHTE Dateisystem braucht: `df -kP` gegen /tmp, also
# gegen ein tmpfs mit echtem Geraetenamen und echtem Ausgabeformat. Faellt hier
# das -P weg oder verrutscht die Spalte, liest die Wache eine falsche Zahl und
# urteilt ab da leise falsch. Bedarf 1 MB -> muss gruen sein, egal wie voll es
# gerade ist; der Test schreibt NICHTS nach /tmp.
if bash "$WACHE" /tmp 1 >/dev/null 2>&1; then rc3=0; else rc3=1; fi
pruefe "echtes tmpfs (/tmp) wird gelesen -> gruen bei 1 MB Bedarf" "$rc3"
FREI_KB="$(df -kP /tmp | awk 'NR==2 {print $4}')"
pruefe "abgelesener Wert ist eine Zahl > 0" "$([ -n "$FREI_KB" ] && [ "$FREI_KB" -gt 0 ] 2>/dev/null && echo 0 || echo 1)"

# ── Fall 3b: liest die Wache FREI — oder bloss irgendeine grosse Zahl? ─────
# Ohne diesen Fall war der Selbsttest an genau der Stelle blind, an der die
# Wache am gefaehrlichsten falsch werden kann: Wer statt der Spalte "frei" die
# Spalte "belegt" abliest, urteilt bei den Faellen oben IDENTISCH (Bedarf 1 MB
# vs. 999999999 MB — beide Spalten sind "irgendeine grosse Zahl"). Gemessen:
# Mutant "df-Spalte 4 -> 3" blieb gruen, obwohl er die Wache genau in die
# Richtung verdreht, gegen die sie gebaut ist: auf einem VOLLEN Dateisystem ist
# "belegt" hoch — die Wache meldete dann "reichlich Platz" ausgerechnet dann,
# wenn keiner mehr da ist. Leise falsch, nicht laut kaputt.
#
# Unterscheiden kann nur ein Bedarf, der ZWISCHEN beiden Zahlen liegt: dort
# faellt das Urteil je nach abgelesener Spalte verschieden aus. Der Mittelwert
# wird zur Laufzeit aus df selbst geholt, damit die Aussage nicht an einer fest
# eingetippten Zahl haengt, die beim naechsten Maschinen-Ausbau nichts mehr
# unterscheidet. Erwartet wird immer das Urteil, das sich aus FREI ergibt.
#
# Der Abstand zum Umschlagpunkt ist die halbe Differenz beider Spalten (hier
# mehrere GB) — ein paralleler Lauf muesste /tmp um genau diese Menge
# veraendern, um ein falsches Rot zu erzeugen.
BELEGT_KB="$(df -kP /tmp | awk 'NR==2 {print $3}')"
if [ "$BELEGT_KB" -eq "$FREI_KB" ]; then
  # Kann rechnerisch nicht unterscheiden — dann wird es GESAGT statt still
  # uebersprungen (ein stiller Ueberspringer ist genau die Deko, gegen die
  # dieser Selbsttest gebaut ist).
  echo "   HINWEIS — belegt == frei, dieser Fall kann heute nichts unterscheiden"
else
  MITTE_MB=$(( (BELEGT_KB + FREI_KB) / 2 / 1024 ))
  if [ "$FREI_KB" -gt "$BELEGT_KB" ]; then ERWARTET=0; else ERWARTET=1; fi
  if bash "$WACHE" /tmp "$MITTE_MB" >/dev/null 2>&1; then IST=0; else IST=1; fi
  pruefe "Bedarf zwischen belegt und frei -> Urteil folgt FREI, nicht belegt (Bedarf ${MITTE_MB} MB)" \
    "$([ "$IST" -eq "$ERWARTET" ] && echo 0 || echo 1)"
fi

# ── Fall 4: bei genug Platz wird der Zwischenspeicher NICHT angefasst ──────
# Er ist der Grund, warum pnpm schnell startet. Ihn bei jedem Lauf zu leeren
# waere ein stiller Dauerschaden, den niemand mit dieser Wache in Verbindung
# braechte.
D4="$(streu)"; mkdir -p "$D4/node-compile-cache"; echo x > "$D4/node-compile-cache/f"
bash "$WACHE" "$D4" 1 >/dev/null 2>&1 || true
pruefe "genug Platz -> Zwischenspeicher bleibt stehen" \
  "$([ -f "$D4/node-compile-cache/f" ] && echo 0 || echo 1)"

# ── Fall 5: bei Platznot wird NUR der Zwischenspeicher zurueckgeholt ───────
# Die Grenze, an der diese Wache gefaehrlich werden koennte: Reste wie stage1414
# oder mainprobe3 gehoeren LAUFENDEN Arbeitsplaetzen. Wer die wegraeumt, baut den
# naechsten Fehler, den keiner erklaeren kann. Der Zwischenspeicher dagegen
# gehoert niemandem und ist aus dem Quelltext neu herstellbar.
D5="$(streu)"
mkdir -p "$D5/node-compile-cache"; echo x > "$D5/node-compile-cache/f"
mkdir -p "$D5/stage9999";          echo y > "$D5/stage9999/wichtig"
echo z > "$D5/mainprobe9"
bash "$WACHE" "$D5" 999999999 >/dev/null 2>&1 || true
pruefe "Platznot -> Zwischenspeicher ist weg" \
  "$([ ! -e "$D5/node-compile-cache" ] && echo 0 || echo 1)"
pruefe "Platznot -> fremder Lauf-Rest (stage9999) bleibt unangetastet" \
  "$([ -f "$D5/stage9999/wichtig" ] && echo 0 || echo 1)"
pruefe "Platznot -> fremde Datei (mainprobe9) bleibt unangetastet" \
  "$([ -f "$D5/mainprobe9" ] && echo 0 || echo 1)"

# ── Fall 5e–5h: der ZWEITE Ort des Zwischenspeichers (Deckblatt 1792) ─────
# Seit 1481 setzt das Gate `NODE_COMPILE_CACHE` selbst — und legt den groessten
# Posten damit NEBEN den Pfad, den die Wache absuchte. Auf dem Bau-Server liegt
# er trotzdem auf demselben Dateisystem wie /tmp (nachgemessen 08.09.2026:
# `stat -c %d` je 2049, `df -kP` je /dev/sda1 mit byte-identisch 18050904 kb
# frei), dort waren es 187664 kb, die die Wache vorher zurueckholen konnte und
# seit 1481 nicht mehr. Auf AL liegt er auf einem ANDEREN Dateisystem (/tmp ist
# dort tmpfs, dev 35, gegen dev 2049) — Loeschen wuerde fuer $DIR kein Byte
# freimachen und bloss 846264 kb Startzeit verbrennen.
# Beide Richtungen stehen hier, denn beide Fehlfunktionen sind still: zu wenig
# holen heisst, der Hebel fehlt genau dann, wenn er gebraucht wird; zu viel
# holen heisst, ein Ordner stirbt fuer nichts.

# Die Vorbedingung fuer 5f: Kann diese Maschine die beiden Dateisysteme
# ueberhaupt unterscheiden? Ohne sie waere 5f trivial gruen, sobald beide Pfade
# zufaellig auf demselben Dateisystem liegen — und ein trivial gruener Fall ist
# von einem eindeutigen nicht zu unterscheiden. Faellt sie aus, wird es ROT
# gesagt und nicht still uebersprungen.
#
# Verglichen wird der EINHAENGEPUNKT und NICHT der Geraetename: `df` nennt fuer
# jedes tmpfs schlicht `tmpfs`. Auf AL (`/tmp` ist dort ein tmpfs, `/dev/shm`
# auch) melden beide denselben Namen bei verschiedenen Dateisystemen — die
# erste Fassung dieser Zeile war damit auf genau der Maschine rot, auf der die
# Faelle einwandfrei liefen. Dieselbe Falle, die im Kopf der Wache schon steht.
#
# WAS DER EINHAENGEPUNKT NICHT UNTERSCHEIDET: einen Bind-Mount desselben
# Dateisystems — der traegt zwei Einhaengepunkte bei EINER Geraetenummer. Das
# bleibt kein stiller Fall: die Wache raeumte dann zu Recht auf, und 5f wuerde
# ROT, statt heimlich durchzurutschen.
D5E="$(streu)"
FREMD_BASIS=""
if [ -d /dev/shm ] && [ -w /dev/shm ]; then
  FREMD_BASIS="$(mktemp -d -p /dev/shm tmp-space-guard-selftest-XXXXXX 2>/dev/null || true)"
  [ -n "$FREMD_BASIS" ] && AUFRAEUMEN+=("$FREMD_BASIS")
fi
ORT_DIR="$(df -P "$D5E" | awk 'NR==2 {print $NF}')"
ORT_FREMD="$([ -n "$FREMD_BASIS" ] && df -P "$FREMD_BASIS" | awk 'NR==2 {print $NF}' || echo "")"
pruefe "zwei Dateisysteme zum Vergleichen da (${ORT_DIR} gegen ${ORT_FREMD:-nichts})" \
  "$([ -n "$ORT_FREMD" ] && [ "$ORT_DIR" != "$ORT_FREMD" ] && echo 0 || echo 1)"

# ── Fall 5e: gleiches Dateisystem + Platznot -> wird zurueckgeholt ─────────
mkdir -p "$D5E/anderswo/node-compile-cache"; echo x > "$D5E/anderswo/node-compile-cache/f"
MELD5E="$(NODE_COMPILE_CACHE="$D5E/anderswo/node-compile-cache" bash "$WACHE" "$D5E" 999999999 2>&1 || true)"
pruefe "NODE_COMPILE_CACHE auf gleichem Dateisystem -> zurueckgeholt" \
  "$([ ! -e "$D5E/anderswo/node-compile-cache" ] && echo 0 || echo 1)"
pruefe "und die Ruecknahme nennt den Pfad, nicht bloss 'Zwischenspeicher'" \
  "$(grep -q "$D5E/anderswo/node-compile-cache" <<<"$MELD5E" && echo 0 || echo 1)"

# ── Fall 5f: anderes Dateisystem -> bleibt liegen, mit Grund ──────────────
# Der Fall, der ohne die Vorbedingung oben trivial gruen waere.
if [ -n "$FREMD_BASIS" ] && [ "$ORT_DIR" != "$ORT_FREMD" ]; then
  D5F="$(streu)"
  mkdir -p "$FREMD_BASIS/node-compile-cache"; echo x > "$FREMD_BASIS/node-compile-cache/f"
  MELD5F="$(NODE_COMPILE_CACHE="$FREMD_BASIS/node-compile-cache" bash "$WACHE" "$D5F" 999999999 2>&1 || true)"
  pruefe "NODE_COMPILE_CACHE auf anderem Dateisystem -> bleibt stehen" \
    "$([ -f "$FREMD_BASIS/node-compile-cache/f" ] && echo 0 || echo 1)"
  pruefe "und der Grund steht da (P14), statt still nichts zu tun" \
    "$(grep -q "ANDEREN Dateisystem" <<<"$MELD5F" && echo 0 || echo 1)"
fi

# ── Fall 5g: fremder Name -> wird NICHT angefasst ─────────────────────────
# `NODE_COMPILE_CACHE` kommt aus der UMGEBUNG. Ein `rm -rf` auf einen Wert, den
# jeder Aufrufer setzen kann, ist die Sorte Fehler, die man nur einmal macht —
# darum die Namens-Bedingung, und darum steht sie hier fest.
D5G="$(streu)"; mkdir -p "$D5G/mein-eigener-cache"; echo x > "$D5G/mein-eigener-cache/f"
MELD5G="$(NODE_COMPILE_CACHE="$D5G/mein-eigener-cache" bash "$WACHE" "$D5G" 999999999 2>&1 || true)"
pruefe "NODE_COMPILE_CACHE mit fremdem Namen -> bleibt stehen" \
  "$([ -f "$D5G/mein-eigener-cache/f" ] && echo 0 || echo 1)"
pruefe "und sagt, dass er nicht angefasst wird" \
  "$(grep -q "endet nicht auf /node-compile-cache" <<<"$MELD5G" && echo 0 || echo 1)"

# ── Fall 5h: genug Platz -> auch der zweite Ort bleibt unberuehrt ─────────
D5H="$(streu)"; mkdir -p "$D5H/anderswo/node-compile-cache"; echo x > "$D5H/anderswo/node-compile-cache/f"
NODE_COMPILE_CACHE="$D5H/anderswo/node-compile-cache" bash "$WACHE" "$D5H" 1 >/dev/null 2>&1 || true
pruefe "genug Platz -> zweiter Ort bleibt stehen" \
  "$([ -f "$D5H/anderswo/node-compile-cache/f" ] && echo 0 || echo 1)"

# ── Fall 5b: unlesbarer Platz -> rot mit Klartext, nie still gruen ────────
# Die Wache darf bei einer Stoerung NICHT auf "genug Platz" fallen — dann waere
# sie schlimmer als keine. Frueher starb sie hier unter `set -o pipefail` schon
# an der Zuweisung und hinterliess als einzige Spur `df: No such file or
# directory`: die nackte Werkzeug-Meldung ohne Zusammenhang, also genau die
# Bruchart, gegen die sie gebaut ist.
if MELD5B="$(bash "$WACHE" /gibt-es-nicht-1481 100 2>&1)"; then rc5b=0; else rc5b=1; fi
pruefe "unlesbares Verzeichnis -> Ausgang 1 (nie still gruen)" \
  "$([ "$rc5b" -eq 1 ] && echo 0 || echo 1)"
pruefe "unlesbares Verzeichnis -> Klartext statt nackter df-Meldung" \
  "$(grep -q "ABBRUCH" <<<"$MELD5B" && grep -q "keine Aussage ueber diesen Commit" <<<"$MELD5B" && echo 0 || echo 1)"

# ── Fall 5c: vertippter Bedarf -> rot mit Klartext, nie stiller Rechenfehler ─
# Ohne diesen Fall war die Bedarfs-Pruefung ungeprueft: der Mutant "Pruefung
# entfernt" blieb gruen. Ein Bedarf, der keine Zahl ist (Tippfehler in
# GATE_TMP_NEED_MB), fiele dann als roher Bash-Rechenfehler an — wieder eine
# Werkzeug-Meldung ohne Zusammenhang.
if MELD5C="$(bash "$WACHE" /tmp abc 2>&1)"; then rc5c=0; else rc5c=1; fi
pruefe "Bedarf keine Zahl -> Ausgang 1" "$([ "$rc5c" -eq 1 ] && echo 0 || echo 1)"
pruefe "Bedarf keine Zahl -> Klartext statt Rechenfehler" \
  "$(grep -q "Bedarf ist keine Zahl" <<<"$MELD5C" && echo 0 || echo 1)"

# ── Fall 5d: bewacht wird /tmp — auch wenn TMPDIR woandershin zeigt ───────
# Die Smokes schreiben nach /tmp, und zwar fest — die Vergabe in
# `signaling-server/test-db.mjs` hat /tmp eingebaut, ein TMPDIR aendert daran
# nichts. Zeigte die Wache stattdessen auf
# ${TMPDIR}, pruefte sie ein anderes Dateisystem, waehrend der Schaden weiter in
# /tmp entsteht — sie waere leise falsch, also genau das, wogegen sie steht. Auf
# dem Bau-Server ist TMPDIR nicht gesetzt; ohne diesen Fall faellt ein Rueckbau
# auf ${TMPDIR:-/tmp} darum NICHT auf (gemessen: der Mutant blieb gruen).
D5D="$(streu)"
MELD5D="$(TMPDIR="$D5D" bash "$WACHE" "" 999999999 2>&1 || true)"
pruefe "gesetztes TMPDIR aendert nichts — geprueft wird /tmp" \
  "$(grep -q "zu wenig Platz in /tmp" <<<"$MELD5D" && ! grep -q "zu wenig Platz in $D5D" <<<"$MELD5D" && echo 0 || echo 1)"

# ── Fall 5e: die Schwelle liegt ueber dem GEMESSENEN Bedarf ───────────────
# Die Zahl selbst war ungeprueft, und genau daran ist die erste Fassung dieser
# Wache gescheitert: sie stand auf 1200 MB, weil nach Phase 1 erst 12 MB
# verbraucht waren. Gemessen ueber einen VOLLEN Lauf (1342 Messpunkte, 45 min)
# sind es 1332 MB — der Verbrauch steckt fast ganz in den Chromium-Profilen der
# Phase 2. Eine Wache mit zu niedriger Schwelle winkt den Lauf durch und er
# stirbt mittendrin: sie waere dann nicht bloss wirkungslos, sondern gaebe genau
# die falsche Antwort, gegen die sie steht.
#
# Darum ist der Messwert hier festgenagelt statt nur im Kommentar zu stehen. Wer
# die Schwelle senkt, muss diese Zahl mit anfassen — und wer sie anfasst, hat
# neu zu messen. Kein Urteil ueber die Zahl NACH oben; grosszuegig ist erlaubt.
GEMESSENER_BEDARF_MB=1332
SCHWELLE_MB="$(grep -oE 'GATE_TMP_NEED_MB:-[0-9]+' "$WACHE" | grep -oE '[0-9]+$')"
pruefe "Schwelle ist ablesbar (gefunden: ${SCHWELLE_MB:-nichts})" \
  "$([ -n "$SCHWELLE_MB" ] && echo 0 || echo 1)"
pruefe "Schwelle ${SCHWELLE_MB:-?} MB deckt den gemessenen Bedarf ${GEMESSENER_BEDARF_MB} MB" \
  "$([ -n "$SCHWELLE_MB" ] && [ "$SCHWELLE_MB" -ge "$GEMESSENER_BEDARF_MB" ] && echo 0 || echo 1)"

# ── Fall 6: das Gate ruft die Wache wirklich auf, und zwar VOR Phase 0 ─────
# Ohne diesen Fall koennte der Aufruf aus dem Gate fallen und alles andere hier
# bliebe gruen — eine Wache, die niemand scharf ruft, ist Deko (Developer.md).
GATE="tests/core-flows-gate.sh"
pruefe "Gate ruft die Wache auf" \
  "$(grep -q "bash tests/tmp-space-guard.sh" "$GATE" && echo 0 || echo 1)"
Z_WACHE="$(grep -n "^bash tests/tmp-space-guard.sh"      "$GATE" | head -1 | cut -d: -f1)"
Z_PHASE0="$(grep -n "^pnpm install --frozen-lockfile"    "$GATE" | head -1 | cut -d: -f1)"
pruefe "Aufruf steht VOR dem ersten pnpm install (Zeile ${Z_WACHE:-?} < ${Z_PHASE0:-?})" \
  "$([ -n "$Z_WACHE" ] && [ -n "$Z_PHASE0" ] && [ "$Z_WACHE" -lt "$Z_PHASE0" ] && echo 0 || echo 1)"

# Der ZWEITE Blick, vor Phase 1b. Er ist der wichtigere: der Start-Blick faengt
# nur ein /tmp, das schon beim Start zu voll war — bei 1461 lief es waehrend der
# 37 Minuten voll. Faellt dieser Aufruf weg oder rutscht er HINTER die Phase, die
# daran stirbt, ist genau der beobachtete Fall wieder ungeschuetzt, und alles
# andere hier bliebe gruen.
# Und dass das Gate DIESEN Selbsttest scharf ruft. Der Fall hat eine harte
# Grenze, die hier ausgesprochen gehoert statt verschwiegen zu werden: FAELLT der
# Aufruf weg, laeuft dieser Selbsttest im Gate gar nicht mehr — dann meldet auch
# diese Zeile nichts. Kein Pruefwerkzeug kann seine eigene Abschaltung im Lauf
# bemerken. Was sie leistet, ist der andere Fall: wer den Selbsttest von Hand
# oder aus einem anderen Netz aufruft, sieht sofort rot, statt eine Deko-Datei
# vor sich zu haben, die laengst niemand mehr scharf ruft (Developer.md).
pruefe "Gate ruft diesen Selbsttest auf" \
  "$(grep -q "^bash tests/tmp-space-guard-selftest.sh" "$GATE" && echo 0 || echo 1)"

ANZ_WACHE="$(grep -c "^bash tests/tmp-space-guard.sh" "$GATE")"
pruefe "Gate blickt zweimal auf /tmp (Start + vor Phase 1b), gefunden: $ANZ_WACHE" \
  "$([ "$ANZ_WACHE" -ge 2 ] && echo 0 || echo 1)"
Z_1B="$(grep -n 'echo "── Phase 1b' "$GATE" | head -1 | cut -d: -f1)"
Z_VOR1B="$(grep -n "^bash tests/tmp-space-guard.sh" "$GATE" | tail -1 | cut -d: -f1)"
pruefe "letzter Wache-Aufruf steht VOR Phase 1b (Zeile ${Z_VOR1B:-?} < ${Z_1B:-?})" \
  "$([ -n "$Z_VOR1B" ] && [ -n "$Z_1B" ] && [ "$Z_VOR1B" -lt "$Z_1B" ] && echo 0 || echo 1)"

# ── Fall 7: KEINE Bau-Stelle legt den Zwischenspeicher mehr ins tmpfs ─────
# Die WURZEL des Anlasses. Faellt eine dieser Zeilen weg, waechst /tmp wieder von
# selbst zu, und die Wache oben wuerde das nur noch verwalten statt verhindern.
#
# Warum ALLE vier und nicht nur das Gate: jede dieser Stellen ruft pnpm auf dem
# Bau-Server auf, und jede fuellt den Zwischenspeicher mit. Bliebe eine uebrig,
# waere der Anlass nicht weg, sondern nur langsamer — und niemand braechte das
# spaeter mit dieser Wache in Verbindung. Die Liste steht hier, damit eine neue
# Bau-Stelle auffaellt, statt still danebenzustehen.
for BAUSTELLE in "$GATE" restart-frontend.sh desktop/release.sh desktop/android-release.sh; do
  ZEILE="$(grep "^export NODE_COMPILE_CACHE=" "$BAUSTELLE" || true)"
  pruefe "$BAUSTELLE setzt NODE_COMPILE_CACHE" \
    "$([ -n "$ZEILE" ] && echo 0 || echo 1)"
  # Nicht bloss "gesetzt", sondern "nicht wieder ins tmpfs": ein Pfad unter /tmp
  # waere dieselbe Krankheit mit einem Zettel dran.
  pruefe "$BAUSTELLE: Pfad liegt NICHT in /tmp" \
    "$([ -n "$ZEILE" ] && ! grep -q "/tmp" <<<"$ZEILE" && echo 0 || echo 1)"
done

echo
if [ "$fehler" -eq 0 ]; then
  echo "Platz-Wache: alle Faelle gruen."
else
  echo "Platz-Wache: $fehler Fall/Faelle ROT."
  exit 1
fi
