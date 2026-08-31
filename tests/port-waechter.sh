#!/usr/bin/env bash
#
# Deckblatt 1269 — die drei Port-Wachen der Smokes.
#
# Aufruf:  bash tests/port-waechter.sh [WURZEL]
# WURZEL ist die Repo-Wurzel (Vorgabe: das Repo, in dem dieses Skript liegt).
# Das Argument gibt es fuer den Selbsttest (tests/port-waechter-selftest.sh),
# der die Wachen gegen einen kleinen kuenstlichen Baum laufen laesst.
#
# WAS DIE WACHEN HALTEN: Seit 1269 sucht sich KEIN Smoke seine Horch-Port-Nummer
# mehr selbst aus — alle holen sie bei `signaling-server/test-port.mjs` ab
# (`await smokePort()`). Diese drei Wachen halten fest, dass das so bleibt. Sie
# sind ab jetzt der NACHWEIS der Eigenschaft und nicht mehr die Fundstelle fuer
# den naechsten Zufallstreffer.
#
# WARUM UEBERHAUPT EINE VERGABE: Solange die Zahl im Kopf des Schreibenden
# entstand, war sie ein Ratespiel. Ueber hundert feste Ports kennt niemand
# auswendig, und die Wachen sagen es einem erst, wenn main schon steht — dann
# steht das Gate fuer ALLE. Genau so ging 1177b aus: ein neuer Smoke nahm einen
# Port, den ein anderer seit 963a hielt, 21 Minuten kam kein Deploy mehr durch,
# sechs unbeteiligte Commits blieben liegen. Zweimal an EINEM Tag noch einmal
# dasselbe — das war der Anlass fuer 1269. Ein Schutz, der davon lebt, dass
# niemand etwas vergisst, ist keiner (S12): darum wird die Nummer vergeben.
#
# NEBENBEI LOEST DAS DEN ZWEIT-ARBEITSPLATZ: Zwei Worktrees fahren ihre Gates
# gleichzeitig. Mit festen Zahlen kollidierten sie ZWANGSLAEUFIG — beide Laeufe
# fahren dieselben Smokes mit denselben Nummern. Mit der Vergabe streuen sie
# auseinander (der Wunsch-Port haengt am Dateipfad, der je Worktree anders ist)
# und jede Ausgabe ist ausserdem frisch auf "frei" geprueft.
set -euo pipefail

WURZEL="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$WURZEL"

# Die drei Ordner mit horchenden Smokes. tests/ ist dabei, weil dort drei Smokes
# wirklich horchen (der Signaling-Smoke `child-switches-signature` und die beiden
# Nest-Byte-Server) — sie laufen im selben Gate-Lauf nacheinander wie die anderen
# und teilen sich denselben Port-Vorrat. Einen Ordner auszulassen hiesse, die
# Eigenschaft nur zur Haelfte zu halten (P5).
ORDNER=(signaling-server daemon tests)

# Fehlt einer der Ordner, ist das ROT und nicht etwa "nichts gefunden".
# Ohne diese Zeile wuerde ein Umbenennen des Ordners die Wache still auf null
# Fundstellen setzen — sie waere ab da dauerhaft gruen und wertlos, ohne dass es
# jemandem auffiele. Ein Suchmuster ohne Treffer ist keine Messung.
for d in "${ORDNER[@]}"; do
  if [ ! -d "$d" ]; then
    echo "Port-Wache ROT — Ordner '$d' gibt es nicht (in $WURZEL)."
    echo "   Die Wache wuerde ihn sonst still ueberspringen und immer gruen bleiben."
    exit 1
  fi
done

# ── Fundstellen einsammeln ──────────────────────────────────────────────────
#
# WAS ALS PORT-STELLE ZAEHLT: eine Zuweisung an einen Bezeichner, der auf „port"
# ENDET — als eigenes Wort. Also `TEST_PORT = '30754'`, `process.env.PORT = …`,
# `MOCK_PORT: 30890`, `bytePort: 18767`, dazu der Port als zweites Argument von
# `spawnServer`. Ein EINZELNES Anhaengsel hinter `PORT` zaehlt mit (`PORT_A`,
# `PORT2`): so nummeriert ein Smoke seine zwei Server durch, und ohne das waren
# die Wachen genau dort blind — turn-credentials kam mit 30822/30823 an beiden
# vorbei, ein Doppel-Port waere unbemerkt durchgelaufen.
#
# UND HIER DER PUNKT, an dem der Ordner-Umfang das Muster mitaendert: In
# `signaling-server/` ist „port" fast immer ein Port. In `tests/` ist es manchmal
# nur eine Silbe — dort stehen deutsche Beschriftungen. Den Geltungsbereich eines
# WORTMUSTERS zu erweitern heisst darum, seine Frage zu aendern, nicht bloss seine
# Menge (der Hinweis kam vom Platz an Deckblatt 1414, beim Umbau in 1269).
#
# NICHT MITZAEHLEN darf dagegen ein Wort, das bloss auf „port" endet: `Import:`,
# `Export:`, `Support:`, `Report:` — in tests/ steht genau so ein Fall
# (`gdpr-export.smoke.mjs`: `Import: 4`). Heute traegt er eine kleine Zahl und
# faellt schon durch die 1024er-Grenze; traege er eine grosse, waere er ein
# FALSCHES ROT — und ein falsches Rot hier haelt jeden Deploy auf, nicht nur den
# des Schreibenden. Darum muss vor dem „port" entweder ein Nicht-Buchstabe stehen
# (`_PORT`, `.PORT`, `{ PORT`) oder ein Kleinbuchstabe direkt vor grossem P
# (`bytePort`); „Import" hat weder das eine noch das andere.
# Ebenfalls nicht: eine Wartezeit wie `PORT_TIMEOUT_MS = 60000` — hinter `PORT`
# muesste dafuer direkt `=`/`:` stehen (oder ein einzelnes Zeichen davor), dort
# steht aber `_TIMEOUT_MS`; sonst gaebe die 60000 ein falsches Rot.
# GEMESSEN beim Umbau, auf dem letzten Stand vor der Umstellung (5698f5ff),
# Datei und Zeile verglichen — enger gegen Woerter, aber nicht blinder gegen
# Ports, und das in ZWEI Zuschnitten:
#   * signaling-server/ + daemon/, nur Zahlen ab 1024 (also das, worauf die
#     Wachen wirklich anspringen): altes und neues Muster finden dieselben
#     98 Stellen, kein Unterschied.
#   * signaling-server/ + daemon/ + tests/ und OHNE die 1024er-Grenze — der
#     schaerfste Zuschnitt, weil dort auch die Silben-Treffer mitzaehlen:
#     106 gegen 105 Stellen. Die EINE Differenz ist tests/gdpr-export.smoke.mjs
#     Zeile 215, also genau der Fehlalarm oben. Dazugekommen ist nichts.
#
# Eine Zahl ohne ihren Zuschnitt ist missverstaendlich, und das ist hier
# passiert: derselbe Vergleich ergibt 99 (nur signaling-server/) oder 100 (mit
# daemon/), wenn man die Schalter-Nullen mitzaehlt. Der Platz an Deckblatt 1414
# kam so auf andere Zahlen als ich; nachgerechnet stimmten beide Seiten, sie
# massen nur Verschiedenes. Darum steht der Zuschnitt hier jedes Mal dabei.
#
# `*smoke.mjs` statt `*.smoke.mjs`, weil der Haupt-Smoke des Daemons schlicht
# `smoke.mjs` heisst und sonst genau der Datei entginge, deren Port (33919) im
# fluechtigen Bereich lag. `--exclude-dir=node_modules`, damit die Wachen nicht
# durch die Abhaengigkeits-Baeume laufen und dort auf einen fremden Treffer fallen.
#
# Das `|| true` an jedem grep ist Absicht und darf nicht wegfallen: findet ein
# grep nichts, endet es mit 1 — unter `set -euo pipefail` risse das die Zuweisung
# und damit den ganzen Lauf mit. Und seit 1269 ist „findet nichts" der GUTFALL:
# es gibt keine feste Port-Nummer mehr. Ohne `|| true` waere die Wache
# ausgerechnet dann rot, wenn alles in Ordnung ist.
PORT_SITES=$( { \
  grep -rnoE "((^|[^A-Za-z0-9])([A-Za-z0-9_]*_)?PORT(_?[A-Za-z0-9])?|[a-z][A-Za-z0-9]*Port|(^|[^A-Za-z0-9])port)[[:space:]]*[:=][[:space:]]*['\"]?[0-9]+" \
    --include="*smoke.mjs" --exclude-dir=node_modules "${ORDNER[@]}" || true ; \
  grep -rnoE "spawnServer\([^,]*,[[:space:]]*[0-9]+" \
    --include="*smoke.mjs" --exclude-dir=node_modules "${ORDNER[@]}" || true ; \
  } 2>/dev/null | awk '
{
  # Die Fundstelle endet auf der Port-Zahl — also die LETZTE Zahl der Zeile nehmen
  # (der `datei:zeile:`-Vorspann von grep bringt eigene Zahlen mit).
  s = $0; n = -1;
  while (match(s, /[0-9]+/)) { n = substr(s, RSTART, RLENGTH) + 0; s = substr(s, RSTART + RLENGTH); }
  # Kleine Zahlen sind keine festen Horch-Ports — uebersprungen. ABER: unter 1024
  # stehen hier ZWEI verschiedene Schalter, und dass beide die 0 benutzen, ist eine
  # Falle (aufgefallen bei 1269 durch den Platz an Deckblatt 1414):
  #   * `process.env.PORT = '0'` heisst "der KERNEL waehlt" — Node horcht dann auf
  #     einem freien Port. So machen es auto-cleanup und retention-deadlines: sie
  #     importieren den Server nur fuers Schema und rufen ihn nie ueber HTTP.
  #   * `bytePort: 0` heisst "der Server laeuft GAR NICHT". Nachgesehen in
  #     daemon/nest/byte-server.js: `if (!cfg.bytePort) return { server: null }` —
  #     und als `NEST_BYTE_PORT=0` ist das ein echter Betriebs-Schalter, kein
  #     Test-Kniff. Gegenueber der ueblichen Bedeutung von Port 0 ist das UMGEDREHT.
  # Wer die zweite Sorte fuer die erste haelt und ihr `await smokePort()` gibt,
  # macht aus einem Aus-Fall einen An-Fall — und der Lauf wird davon nicht rot, er
  # misst nur etwas anderes. Beide Schreibweisen bleiben darum unangetastet; der
  # Selbsttest haelt beide fest.
  if (n >= 1024) { split($0, a, ":"); print n "\t" a[1] "\t" $0; }
}')

# ── Erste Wache: kein Horch-Port im fluechtigen Bereich (>= 32768) ──────────
#
# Ab 32768 beginnt `net.ipv4.ip_local_port_range` (32768-60999) — daraus zieht der
# Kernel die Absender-Ports AUSGEHENDER Verbindungen. Die Smokes bauen hunderte
# solcher Verbindungen zu localhost auf; ein noch offener Client-Socket kann dabei
# zufaellig genau auf dem festen Port sitzen, den der naechste Smoke zum Horchen
# braucht → `EADDRINUSE`, und der Smoke faellt ohne eigenes Verschulden um. Genau
# so ist das Gate zweimal grundlos rot geworden (auf 33754 und auf 34270 — zwei
# verschiedene Ports, weil der Treffer zufaellig ist). Unter 32768 vergibt der
# Kernel nie von selbst, dort kann das nicht passieren. Das Vergabe-Fenster
# (29000-29999) liegt darum ebenfalls darunter.
BAD_PORT_LINES=$(echo "$PORT_SITES" | awk -F'\t' '$1 >= 32768 && $1 <= 65535 { print $3 }')
if [ -n "$BAD_PORT_LINES" ]; then
  echo "Port-Wache ROT — fester Horch-Port im fluechtigen Bereich (32768-60999):"
  echo "$BAD_PORT_LINES" | head -20
  echo "   Feste Horch-Ports gehoeren UNTER 32768, sonst kollidieren sie zufaellig"
  echo "   mit den Absender-Ports ausgehender Verbindungen (EADDRINUSE)."
  echo "   Ein Smoke braucht gar keinen festen Port: await smokePort()"
  echo "   aus signaling-server/test-port.mjs vergibt einen freien."
  exit 1
fi

# ── Zweite Wache: kein Port zweimal vergeben ────────────────────────────────
#
# Die Smokes laufen nacheinander, aber ein Server ist nicht in derselben
# Millisekunde weg, in der sein Smoke endet (SIGTERM + Socket im TIME_WAIT).
# Teilen sich zwei Smokes einen Port, stirbt der naechste an EADDRINUSE — und
# zwar unzuverlaessig, je nach Laufzeit. Das ist keine Theorie: 16 Port-Paare
# waren doppelt vergeben, vier Smokes hingen allein auf 30758.
# Verglichen wird pro DATEI, nicht pro Fundstelle: ein Port darf mehrfach in
# derselben Datei stehen (`TEST_PORT` + daraus gebaute URL), nur nicht in zwei.
DUP_PORTS=$(echo "$PORT_SITES" | awk -F'\t' 'NF >= 2 { seen[$1 "\t" $2] = 1 }
  END { for (k in seen) { split(k, a, "\t"); n[a[1]]++; f[a[1]] = f[a[1]] " " a[2] }
        for (p in n) if (n[p] > 1) print "   Port " p ":" f[p] }' | sort)
if [ -n "$DUP_PORTS" ]; then
  echo "Port-Wache ROT — derselbe Horch-Port in mehreren Smokes:"
  echo "$DUP_PORTS" | head -20
  echo "   Jeder Smoke braucht einen eigenen Port, sonst faellt er zufaellig mit"
  echo "   EADDRINUSE um, wenn der Vorgaenger seinen Port noch haelt."
  echo "   Such dir keinen neuen aus — lass ihn dir geben:"
  echo "       import { smokePort } from './test-port.mjs';"
  echo "       const TEST_PORT = await smokePort();"
  exit 1
fi

# ── Dritte Wache: ueberhaupt keine von Hand gewaehlte Port-Nummer mehr ──────
#
# Diese Wache trug bis 1269 einen eingefrorenen BESTAND von 104 festen Ports und
# liess genau die durch — der Rest war noch nicht umgestellt. Ein halb
# umgestellter Bestand hat die Eigenschaft aber nicht (P5): solange irgendwo noch
# Zahlen von Hand dastehen, kann die naechste danebengreifen. Mit 1269 sind ALLE
# Smokes auf die Vergabe umgestellt — signaling-server/, daemon/ und die drei in
# tests/ —, also ist die Liste leer und damit weg. Jede feste Port-Zahl in einem
# Smoke ist ab hier rot, ohne Ausnahme.
#
# Die Wache steht damit VOR dem Schaden statt hinter ihm: die beiden Wachen
# darueber melden einen Irrtum erst, wenn er schon auf main ist — und weil alle
# drei VOR dem ersten Test laufen, kommt dann fuer NIEMANDEN mehr ein Deploy
# durch. Diese hier faellt schon beim ersten Zahlen-Schreiben auf, und der Ausweg
# steht in der Meldung.
#
# Der Dateiname MUSS in die Meldung: das Failure-Issue landet nicht zwangslaeufig
# bei dem, der den Port geschrieben hat (bei 1177b sah es jemand, der mit der
# Sache nichts zu tun hatte) — der braucht den Dateinamen, nicht die Auskunft,
# dass irgendwo eine Zahl dazugekommen ist.
FESTE_PORTS=$(echo "$PORT_SITES" | awk -F'\t' '
  NF >= 2 { fest[$1 "\t" $2] = 1 }
  END { for (k in fest) { split(k, a, "\t"); print "   Port " a[1] " in " a[2] } }' | sort)
if [ -n "$FESTE_PORTS" ]; then
  echo "Port-Wache ROT — hier ist ein fester Horch-Port von Hand gewaehlt worden:"
  echo "$FESTE_PORTS" | head -20
  echo "   Such dir keinen aus — lass ihn dir geben:"
  echo
  echo "       import { smokePort } from './test-port.mjs';"
  echo "       const TEST_PORT = await smokePort();"
  echo
  echo "   (aus daemon/ und tests/: '../signaling-server/test-port.mjs')"
  echo
  echo "   Die Vergabe kann keinen belegten Port herausgeben (eigenes Fenster,"
  echo "   vor der Ausgabe frei nachgesehen). Ein Smoke mit zwei Servern ruft"
  echo "   einfach zweimal auf."
  exit 1
fi
