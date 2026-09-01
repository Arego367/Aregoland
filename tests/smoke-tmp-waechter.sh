#!/usr/bin/env bash
#
# Deckblatt 1558b — die Wache ueber die Ablage-Pfade der Smokes.
#
# Aufruf:  bash tests/smoke-tmp-waechter.sh [WURZEL]
# WURZEL ist die Repo-Wurzel (Vorgabe: das Repo, in dem dieses Skript liegt).
# Das Argument gibt es fuer den Selbsttest (tests/smoke-tmp-waechter-selftest.sh),
# der die Wache gegen einen kleinen kuenstlichen Baum laufen laesst.
#
# WAS DIE WACHE HAELT: Seit 1558b schreibt KEIN Smoke mehr an einen festen
# absoluten Pfad — alle holen ihn bei `signaling-server/test-db.mjs`
# (`smokeDbPath('name.db')`), der ihn in einen Ordner nur fuer DIESEN Lauf legt.
# Diese Wache haelt fest, dass das so bleibt.
#
# WARUM UEBERHAUPT EINE VERGABE: Ein fester Pfad wie
# `/tmp/aregoland-<name>-smoke.db` ist innerhalb EINES Laufs eindeutig — jeder
# Smoke hat seinen eigenen Namen. Ueber zwei gleichzeitige Laeufe hinweg ist es
# dieselbe Datei: derselbe Name, dieselbe Maschine, dasselbe /tmp. Und weil der
# Name am Testfile haengt und nicht am Arbeitsordner, half auch der eigene
# Worktree je Deckblatt nichts. Jeder Smoke loescht seine Datenbank beim Start
# und noch einmal im `finally` — der Nachbar-Lauf raeumt also mitten im Betrieb
# weg, worunter der erste noch schreibt.
#
# GEMESSEN vor dem Umbau (01.09.2026), je zwei gleichzeitige Laeufe desselben
# Smokes aus zwei Pfaden: antrag-kennung 10 von 10 Paaren rot, al-id-profile
# 5 von 5, device-suspend 5 von 5 — allein gefahren war jeder gruen. Nach dem
# Umbau dieselbe Messung: 0 von 40 Paaren rot. Zu dritt an einem Bau-Server ist
# gleichzeitig der Normalfall, nicht die Ausnahme.
#
# Die Wache steht damit VOR dem Schaden: der Schaden selbst faellt naemlich nicht
# als "Wache rot" auf, sondern als roter Smoke im Lauf des NACHBARN — eine
# Meldung ueber Code, der heil ist. Wer sie sucht, sucht an der falschen Stelle.
set -euo pipefail

WURZEL="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$WURZEL"

# Dieselben drei Ordner wie bei den Port-Wachen (tests/port-waechter.sh) — dort
# steht auch, warum tests/ dazugehoert.
ORDNER=(signaling-server daemon tests)

# Fehlt einer der Ordner, ist das ROT und nicht etwa "nichts gefunden".
# Ohne diese Zeile wuerde ein Umbenennen des Ordners die Wache still auf null
# Fundstellen setzen — sie waere ab da dauerhaft gruen und wertlos, ohne dass es
# jemandem auffiele. Ein Suchmuster ohne Treffer ist keine Messung.
for d in "${ORDNER[@]}"; do
  if [ ! -d "$d" ]; then
    echo "Ablage-Wache ROT — Ordner '$d' gibt es nicht (in $WURZEL)."
    echo "   Die Wache wuerde ihn sonst still ueberspringen und immer gruen bleiben."
    exit 1
  fi
done

# WAS ALS FUNDSTELLE ZAEHLT: ein `/tmp/` direkt hinter einem Anfuehrungszeichen —
# also der Anfang eines Pfad-LITERALS. Alle drei Schreibweisen zaehlen, denn im
# Baum standen alle drei: einfach, doppelt und die Schablone mit ${...} darin.
#
# UND DIE ZWEITE HAELFTE DER REGEL: eine KOMMENTAR-Zeile zaehlt nicht mit. Das
# ist keine Bequemlichkeit, sondern noetig, sobald der Backtick als Begrenzer
# gilt: in diesen Dateien ist er zugleich das uebliche Zitat-Zeichen im
# Fliesstext (`` `/tmp/aregoland-…` ``), und die Kopfteile erklaeren reihenweise,
# warum frueher etwas dort lag. Ohne diese Haelfte war die Wache am eigenen Baum
# sofort rot — an den Kommentaren von `signaling-server/test-db.mjs`, also an der
# Datei, die den Fehler gerade abschafft. Ein falsches Rot haelt hier JEDEN
# Deploy auf, nicht nur den des Schreibenden.
#
# GELTUNGSBEREICH: alle `.mjs` der drei Ordner, nicht nur die Smokes. Der
# Anlass steht in Phase 0 des Gates: `account-export-scope-guard.mjs` bootet
# ebenfalls einen Server auf eine Wegwerf-Datenbank, heisst aber nicht
# `*smoke.mjs` — mit einem Smoke-Muster waere genau er durchgerutscht.
# `--exclude-dir=node_modules`, damit die Wache nicht durch die
# Abhaengigkeits-Baeume laeuft und dort auf einen fremden Treffer faellt.
#
# NICHT IM GELTUNGSBEREICH sind die Browser-Specs (`tests/*.spec.ts`): sie
# haengen ihre Datenbank an `${process.pid}` und sind damit schon je Lauf eigen.
# Das ist ein anderes Mittel mit derselben Wirkung — dass diese Wache sie nicht
# liest, ist eine Grenze und keine Deckung.
#
# Das `|| true` ist Absicht und darf nicht wegfallen: findet grep nichts, endet
# es mit 1 — unter `set -euo pipefail` risse das den ganzen Lauf. Und "findet
# nichts" ist hier der GUTFALL.
FUNDSTELLEN=$(grep -rnE "['\"\`]/tmp/" \
  --include="*.mjs" --exclude-dir=node_modules "${ORDNER[@]}" 2>/dev/null \
  | grep -vE "^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*)" || true)

if [ -n "$FUNDSTELLEN" ]; then
  echo "Ablage-Wache ROT — hier steht ein fester Pfad unter /tmp:"
  echo "$FUNDSTELLEN" | head -20 | sed 's/^/   /'
  echo "   Ein fester Pfad ist ueber zwei gleichzeitige Laeufe hinweg DIESELBE"
  echo "   Datei — und jeder Smoke loescht sie beim Start und am Ende. Der"
  echo "   Nachbar-Lauf wird dadurch rot, nicht dieser hier."
  echo "   Such dir keinen Pfad aus — lass ihn dir geben:"
  echo
  echo "       import { smokeDbPath } from './test-db.mjs';"
  echo "       const TEST_DB = smokeDbPath('mein-smoke.db');"
  echo
  echo "   (aus daemon/ und tests/: '../signaling-server/test-db.mjs')"
  echo
  echo "   Der Pfad landet dann in einem Ordner nur fuer diesen Lauf"
  echo "   (/tmp/aregoland-smoke-p<pid>/), und Reste toter Laeufe raeumt die"
  echo "   Vergabe selbst weg."
  exit 1
fi
