#!/usr/bin/env bash
#
# Aufgabe 525 — Regressions-Netz fuer die KERN-ABLAEUFE als Deploy-Gate.
#
# Anlass (518i/518j): Szenario 1 (Anruf/Chat) war ~20x LEISE kaputt — keiner
# merkte es, bis jemand von Hand pruefte. Dieses Skript spielt die vier
# Kern-Ablaeufe — ANRUF, CHAT, GERAETE-ABGLEICH, ANMELDEN — bei JEDEM Push durch.
# In deploy.yml haengt der eigentliche Deploy per `needs` an diesem Lauf: ist hier
# etwas rot, wird NICHT deployt und der Developer bekommt eine KZ-Aufgabe. So
# faengt das Netz "leise kaputt" VOR der naechsten Handy-Version.
#
# Davor laeuft seit 774 Phase 0: Lint (eslint). Gleicher Anlass — der Linter war
# auf main unbemerkt rot, weil ihn kein Gate aufrief. Begruendung siehe dort.
#
# Dazu die EAA-Basics (eaa-basics.spec.ts) und das Tap-Ziel des Knopfes
# (button-tap-target.spec.ts): kein Kern-Ablauf, aber dieselbe Bruchart —
# Zusicherungen, die der Quelltext ausdruecklich gibt und deren Bruch niemand
# bemerkt, bis eine Handy-Version draussen ist, die sich nicht mehr bedienen
# laesst. Beim Tap-Ziel trifft dieser Bruch JEDEN Knopf der App auf einmal.
#
# KURATIERT, nicht "alles in tests/": die Liste unten enthaelt NUR Tests, die
# gegen den aktuellen Code verifiziert gruen sind. Veraltete Tests (Test-Rot aus
# alten Refactors — falsche Identity-Form, entfernte Funktionen, Quelltext-Regex
# auf umbenannte Konstanten) gehoeren bewusst NICHT ins Gate, sonst waere es
# dauerhaft rot und damit wertlos. Wer einen Test ergaenzt/entfernt: den neuen
# Eintrag erst gruen sehen, WO DAS GATE LAEUFT (Block darunter), dann hier
# eintragen.
#
# WHERE "SEEN GREEN" COUNTS: on the runtime the gate RUNS on — not on yours.
# This script does not run on the workstation but on the build server; the
# runner container only kicks it off and sshes into /root/Aregoland for it
# (deploy.yml, job core-flows-gate). An entry that is green on the workstation
# can be red there, and then the deploy stands still for EVERYONE. LOOKED UP, NOT
# REMEMBERED — which machine that is stands in the docs (Operations/Server.md ->
# Forgejo server); tomorrow it may be a different one.
#
# THE COUNT (A20) — every time a commit landed on main, this gate went red
# AFTERWARDS and delivery stranded for everyone. This header is the only place
# the count is kept. If you are about to add the THIRD entry: do not set another
# bolt. The gate runs after the push by design, and that building form is what
# the third time is meant to change (pre-merge gate, auto-revert of a red main —
# both with real costs, weighed at 2258c). Until then the last whole state holds.
#   1. Fehler #105/#106 — five gate runs red, five commits stranded, delivery
#      stood 2 h 23 min. Cause: an entry seen green on the workstation was red
#      on the build server (Node minor versions, undici; see below and 1577).
#   2. 23.09.2026, cover sheet 2258 — delivery stood about 3 h (last green
#      deploy de756964 at 08:37Z, first stranded commit 30e54f8c at 08:54Z,
#      repaired build 535e0398 at 11:57Z), four commits stranded behind red
#      gate runs 14018, 14025, 14029, 14035 (five went out with the repair).
#      Cause: a Junior round rewrote tests/menu-locked-entry.spec.ts into a stub
#      that did not parse, and its green criterion (`tsc --noEmit`) never looked
#      at the test file; Playwright counts one parse error as a global error.
#      The cause went to cover sheet 2263 (Junior publishing boundary).
#
# DIE HAUPTFASSUNG IST SEIT 1577 DIESELBE WIE IN PRODUKTION, und das ist keine
# Zusage, die hier im Kommentar verrottet: `tests/node-major-guard.sh` haelt in
# Phase 0 vier Stellen gegeneinander — signaling-server/Dockerfile (was wir
# ausliefern), toolchain.lock, .nvmrc und den laufenden `node -v`. Bis dahin lief
# der Bau-Server auf 24.18.0, ausgeliefert wurde 22, und der Arbeitsplatz stand
# auf 22.22.1 — DREI Fassungen an drei Stellen. So ist Fehler #105 entstanden:
# eine Zusicherung, auf dem Arbeitsplatz gruen gesehen, war dort rot.
# GEMESSEN NACH DER UMSTELLUNG (02.09.2026): Bau-Server v22.23.2, Arbeitsplatz
# v22.22.1, ausgeliefert v22.23.2 — auf die Produktions-Hauptfassung 22
# festgenagelt, die Nebenfassung kann trotzdem abweichen und tut es auch.
# ABGERAEUMT IST DAMIT NUR DIE HAUPTNUMMER. Die Unterfassungen duerfen weiter
# auseinanderlaufen (die Wache vergleicht bewusst nur die Hauptnummer, sonst
# haelt eine nachgeschobene 22.23.3 den Deploy fuer alle an) — und der ARBEITS-
# ORDNER ist ohnehin eine andere Maschine mit anderem Zwischenspeicher, anderer
# Last und anderem /tmp. Der Satz oben gilt unveraendert weiter.
#
# UND ER GILT SCHAERFER, ALS DIE HAUPTNUMMER VERMUTEN LAESST — der Bruch aus #105
# haengt naemlich gar nicht an ihr. Auf DERSELBEN Maschine gemessen (1577, je 5
# Laeufe) bricht Node 22.22.1 mit gebuendeltem undici 6.23.0 5/5, waehrend 22.23.2
# (undici 6.28.0) und 24.20.0 je 5/5 halten: der Riss laeuft INNERHALB von 22,
# zwischen zwei Nebenfassungen. Waere der Bau-Server damals schon auf 22 gewesen,
# waere #105 genauso passiert. Der Arbeitsplatz, auf dem diese Zeile entstand,
# steht auf 22.22.1 (nachgemessen) — also auf der Seite, die bricht; die Wache
# laesst ihn durch, weil sie nur die Hauptnummer vergleicht. "Gleiche Hauptnummer"
# ist damit kein Ersatz fuer "gruen gesehen, wo das Gate laeuft", nicht einmal ein
# Hinweis darauf. Zahlen und Gegenproben: Card 0.54 in `0 App Module.md`.
#
# WOHER DIE UNDICI-ZAHLEN KOMMEN — auf zwei unabhaengigen Wegen belegt, die
# dieselben Zahlen liefern. (1) `process.versions.undici` im OFFIZIELLEN Build:
# der nodejs.org-Tarball v22.22.1 meldet 6.23.0 (hier ausgefuehrt), das Abbild
# node:22.22.1-bookworm-slim dasselbe (1577), der laufende Bau-Server 22.23.2
# meldet 6.28.0. (2) deps/undici/src/package.json am Release-Tag: 22.22.1 ->
# 6.23.0, 22.23.2 -> 6.28.0, 24.20.0 -> 7.29.0. Weg (2) ist an Weg (1) geeicht,
# statt ihm zu vertrauen — fuer 22.23.2 liefern beide 6.28.0.
#
# ACHTUNG BEI DER GEGENPROBE, sonst haeltst du die richtige Zahl fuer falsch: auf
# einem Debian-/Ubuntu-Repack FEHLT `process.versions.undici` ganz. Debian
# entbuendelt mitgelieferte Abhaengigkeiten (`+dfsg` im Paketnamen) und liefert
# undici als eigenes Paket `node-undici` nach; AL steht so (nodejs
# 22.22.1+dfsg+~cs22.19.15-1ubuntu1, 0 undici-Dateien im Paket, node-undici 7.18.2
# daneben). Dort ist die Zahl NICHT ABLESBAR — das ist eine Eigenschaft UNSERER
# Paketierung, nicht der Fassung, und es macht die Zahl nicht falsch. Das
# danebenliegende `node-undici` ist dabei die falsche Faehrte: das ist das
# importierbare Modul, nicht das, was `fetch` benutzt.
#
# ABER NICHT DAS GANZE GATE VON HAND DORT LAUFEN LASSEN: /root/Aregoland ist der
# GETEILTE Checkout, den der Deploy per `git reset --hard` unter dir umsetzt, und
# den Bau-Lock nimmt deploy.yml, NICHT dieses Skript — ein Hand-Lauf dort ist
# ungeschuetzt gegen jeden gleichzeitigen Bau. Nimm dir den neuen Eintrag einzeln
# vor.
#
# UND: EINE ZUSICHERUNG UEBER DIE LAUFZEIT IST KEINE UEBER UNSEREN CODE. "Ohne
# den Helfer bricht die Anfrage" sagt etwas ueber Node, undici oder den Browser —
# so ein Satz wird rot, sobald jemand Node hebt, ohne dass sich eine Zeile von
# uns geaendert hat. Hart zugesichert wird nur, was ueber UNSEREN Code gilt; ob
# die Laufzeit den Schaden ueberhaupt noch herstellt, wird gemessen und
# hingeschrieben, nicht behauptet — und nur wo sie ihn herstellt, wird auch
# zugesichert, dass der Helfer ihn abstellt. Sonst hast du ein Gruen, das nichts
# belegt, und ein Rot, das nichts meint. Vorbild samt Zahlen: der Kopf von
# signaling-server/test-fetch.smoke.mjs (1571).
#
# Von Hand laufen lassen (gleiches SKRIPT wie die CI, ANDERE Laufzeit — siehe
# oben):  bash tests/core-flows-gate.sh
#
# Voraussetzung: Node. Einen Vite-Dienst braucht es NICHT — Playwright startet
# sich seinen selbst, auf einem aus dem Checkout-Pfad abgeleiteten Port. Den
# geteilten 5173 fasst ein Lauf seit Fehler #108 nicht mehr an (dev-server.ts):
# jede Repo-Kopie beansprucht diesen Port, und eine davon hat damit das Gate fuer
# alle gestoppt. Den Playwright-Browser muss
# NIEMAND mehr von Hand setzen — das Gate stellt ihn vor Phase 1 selbst sicher
# (Anlass 1459, Block dort mit voller Begruendung).

set -euo pipefail
cd "$(dirname "$0")/.."

# CI=1 aktiviert in playwright.config.ts die CI-Zweige (2 Worker gegen WebRTC-
# CPU-Stau + 2 Retries gegen Rest-Flaky). Ohne CI bleibt alles deterministisch
# (0 Retries) — strenger, gut zum Einkreisen von Flaky. Ueber DIESES Skript
# bekommst du das aber nicht: es setzt CI=1 gleich selbst (Zeile darunter), ein
# "Lauf ohne CI" waere ein direkter Playwright-Aufruf. Und die Vor-Eintrags-
# Pruefung ist es ohnehin nicht — die gehoert auf die Laufzeit des Gates
# (Block oben).
export CI=1

# Der V8-Kompilat-Zwischenspeicher gehoert neben den Repo-Baum, nicht nach /tmp.
#
# Anlass 1481: In `/tmp` lag `/tmp/node-compile-cache` mit 937 MB — Platz, der
# keinem Lauf gehoert und von selbst weiterwaechst, denn Node raeumt diesen
# Zwischenspeicher NIE auf, er hat keine Verfallsgrenze.
#
# HIER STAND BIS 1792 „/tmp ist auf dem Bau-Server ein tmpfs, also RAM". Das ist
# falsch und war es seit 1677: es beschreibt AL, nicht den Bau-Server. Beide
# Maschinen haben ein `/dev/sda1`, nur die Groesse verraet welche. Auf dem
# Bau-Server nachgemessen (08.09.2026): `mount` nennt kein `/tmp`,
# `systemctl status tmp.mount` sagt `Unit tmp.mount could not be found`, und
# `du -x -d1 /` zaehlt `/tmp` innerhalb von `/` mit — `/tmp` liegt dort auf
# `/dev/sda1` (38 G), der Repo-Baum daneben auf `/dev/sdb` (99 G). Die Korrektur
# war in tests/tmp-space-guard.sh laengst drin und in dieser Datei nie
# angekommen; zwei Dateien desselben Repos sagten damit Gegensaetzliches ueber
# dieselbe Maschine.
#
# Wer ihn dorthin legt, ist nicht dieses Repo, sondern pnpm: sein Starter
# (bin/pnpm.cjs) ruft `require('module').enableCompileCache()` OHNE Argument, und
# Node nimmt dann `os.tmpdir()/node-compile-cache`. Nachgemessen mit beiden Proben:
# ohne die Variable meldet Node `{"directory":"<TMPDIR>/node-compile-cache"}`,
# mit ihr den gesetzten Pfad. Die Variable ist der vorgesehene Schalter dafuer —
# Node liest sie beim Start selbst, noch vor fremdem Code, darum wirkt sie auch
# auf pnpms Aufruf (der meldet danach ALREADY_ENABLED und laesst seinen eigenen
# Pfad fallen).
#
# WARUM DAS WEH TUT und nicht bloss unordentlich ist: Die Signaling-Smokes legen
# ihre SQLite-Datenbank nach /tmp — seit 1558b in einen Ordner je Lauf
# (`signaling-server/test-db.mjs`), aber weiter fest dorthin und nicht nach
# ${TMPDIR}. Ist das Dateisystem voll, faellt Phase 1b mit
# `SqliteError: database or disk is full` um — eine Meldung, die auf die Datenbank
# und damit auf den CODE zeigt, obwohl der Code heil ist. Genau so gesehen bei
# 1461: im Sammellauf rot, einzeln 17/17 gruen. Die "leise falsch"-Klasse, gegen
# die dieses Netz gebaut ist — nicht ein Abbruch, der seine Ursache nennt, sondern
# eine Pruefung, die eine falsche Antwort gibt.
#
# Der Zwischenspeicher bleibt eingeschaltet (er ist der Grund, warum pnpm schnell
# startet) — er zieht nur um. `${HOME:-/root}/.cache` ist dieselbe Stelle, an der
# schon der Playwright-Browser wohnt (PW_CACHE weiter unten). Ohne feste Zahl im
# Skript, damit ein Lauf unter anderem Konto nicht in einen fremden Ordner
# schreibt.
#
# WAS DIESER UMZUG LEISTET — UND AUF WELCHER MASCHINE. Hier stand bis 1792
# „liegt auf /dev/sda1: 150 G statt 3,8 G, und vor allem kein RAM", und die
# erste Korrektur machte daraus „nimmt ihn aus dem VERZEICHNIS, das die Wache
# misst". Beides traegt nicht; nachgemessen am 08.09.2026 auf allen drei
# Maschinen, mit `stat -c %d` und `df -kP` nebeneinander:
#
#   * BAU-SERVER (hier laeuft dieses Skript): `/tmp` und `${HOME}/.cache` sind
#     DASSELBE Dateisystem — `stat -c %d` je 2049, `df -kP` je `/dev/sda1` mit
#     byte-identisch 18050904 kb frei. Gegenprobe, dass die Werkzeuge
#     unterscheiden: `/root/Aregoland` liefert 2064 und `/dev/sdb`.
#     Und die Wache misst kein Verzeichnis, sondern ein DATEISYSTEM
#     (`freie_kb()` ist `df -kP "$DIR"`). Die Zahl, die sie liest, hat der Umzug
#     also um NULL veraendert.
#   * APP-SERVER: dasselbe Bild (`/tmp` ohne eigenen Mount, dev 2049 wie
#     `${HOME}/.cache`). Dort liegen ausserdem noch 3232 kb unter
#     `/tmp/node-compile-cache` — irgendein node-Aufruf setzt die Variable dort
#     also nicht.
#   * AL: NUR dort ist `/tmp` wirklich ein tmpfs (dev 35, 16 G), waehrend
#     `${HOME}/.cache` auf `/dev/sda1` liegt (dev 2049, 150 G). Und dort liegen
#     gemessen 846264 kb (826 MB) im Zwischenspeicher. OHNE die Variable laegen
#     die im Arbeitsspeicher.
#
# Der Umzug ist also richtig, aber aus dem Grund, den der urspruengliche
# Wortlaut nannte — KEIN RAM —, und dieser Grund gilt fuer AL, wo Agenten diese
# Skripte in ihren Arbeitsordnern mitlaufen lassen. Auf Bau- und App-Server ist
# er ein Nulleffekt; ein volles `/tmp` IST dort die volle Platte, einen dritten
# Zustand gibt es nicht.
#
# EINEN messbaren Nebeneffekt hatte er doch, und der ist seit 1792 behoben: der
# groesste Posten lag danach neben dem PFAD, den die Wache absuchte, und ihr
# Hebel wurde damit still kleiner (auf dem Bau-Server 187664 kb). Sie sieht
# seitdem an BEIDEN Orten nach — und am zweiten nur, wenn er auf demselben
# Dateisystem liegt (Begruendung in tests/tmp-space-guard.sh).
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

echo "==================================================================="
echo " KERN-ABLAUF-GATE  (Anruf · Chat · Geraete-Abgleich · Anmelden)"
echo "==================================================================="

# ── Nur bis Phase 0: der Vorab-Lauf aus AL (Deckblatt 1804) ─────────────────
# `GATE_NUR_PHASE0=1` faehrt dieses Skript unveraendert bis zum Urteil von
# Phase 0 und endet dort. KEINE ZWEITE LISTE: was der Vorab-Lauf prueft, ist
# genau das, was hier oben bis `Phase 0 gruen.` steht — die Platz-Wache und die
# Node-Wache davor eingeschlossen. Wer hier einen Eintrag aufnimmt, nimmt ihn
# damit auch in den Vorab-Lauf auf, ohne dass er es wissen muss.
#
# Wer das faehrt: AL, gleich nach jedem Push eines Arbeitsordners, gegen einen
# sauberen Auszug genau des gepushten Commits — und bei Rot an das Deckblatt,
# das gepusht hat (server/phase0Waechter.ts im AL-Repo). Von Hand geht es
# genauso: `GATE_NUR_PHASE0=1 bash tests/core-flows-gate.sh`.
#
# ER SAGT, WAS ER AUSLAESST (P14). Ein gruener Vorab-Lauf ist kein gruenes
# Gate: Phase 1, 1b und 2 laufen nicht, und er laeuft auf einer anderen
# Maschine als das Tor (Kopf dieser Datei). Darum steht das am Anfang UND am
# Ende der Ausgabe, und die Schlusszeile ist zugleich die Marke, an der AL
# erkennt, dass der Schalter wirklich gegriffen hat — ohne sie laege ein Lauf
# vor, der das ganze Gate faehrt.
GATE_NUR_PHASE0="${GATE_NUR_PHASE0:-}"
if [ "$GATE_NUR_PHASE0" = 1 ]; then
  echo " VORAB-LAUF: nur bis zum Ende von Phase 0 (GATE_NUR_PHASE0=1)."
  echo " Phase 1, 1b und 2 laufen NICHT — gruen hier ist kein gruenes Gate."
  echo "==================================================================="
fi

# ── Platz-Wache: /tmp VOR allem anderen ─────────────────────────────────────
# Ganz vorne, noch vor Phase 0, und das ist der Punkt: Phase 0 beginnt mit
# `pnpm install`, das selbst nach /tmp schreibt. Eine Wache dahinter kaeme fuer
# den ersten Betroffenen zu spaet. Sie kostet Millisekunden (ein `df`) und ist
# damit die billigste Pruefung im ganzen Skript — dieselbe Fail-Fast-Logik, mit
# der Phase 0 vor Phase 1 steht.
#
# Volle Begruendung, Messverfahren und die Frage, warum der V8-Zwischenspeicher
# der einzige Posten ist, den die Wache anfassen darf, stehen im Kopf des
# Skripts. Kurz: die Signaling-Smokes legen ihre Datenbank nach /tmp, und ein
# volles Dateisystem meldet sich dort als Datenbank-Fehler
# — also als Aussage ueber den Code, der gar nicht schuld ist (1481/1461).
bash tests/tmp-space-guard.sh

# ── Node-Hauptfassung: laeuft das Gate auf dem, was wir ausliefern? ─────────
# Direkt hinter der Platz-Wache und vor allem anderen, aus demselben Grund:
# millisekundenschnell, vollstaendig deterministisch, und der Befund steht schon
# vor dem ersten Test fest. Er entwertet ausserdem JEDES Ergebnis dahinter —
# laeuft das Gate auf einer anderen Hauptfassung als die Auslieferung, ist jedes
# Gruen darunter eine Aussage ueber eine Laufzeit, die niemand ausliefert.
#
# Anlass 1577 (Fund unter Fehler #105), Entscheidung Laysha: "production". Volle
# Begruendung, die vier verglichenen Stellen und die Messwerte stehen im Kopf des
# Skripts.
bash tests/node-major-guard.sh

# ── Phase 0: Statische Pruefung (Lint + Typecheck, deterministisch, Sekunden) ─
# Anlass 774: `eslint .` lief nirgends scharf — kein Workflow, kein Gate, und
# `pnpm build` ist nur `tsc --noEmit && vite build`. Darum war der Linter auf main
# unbemerkt rot, und keinem fiel es auf. Ein Pruefwerkzeug, das nie scharf laeuft,
# ist Deko: es verrottet. Genau die "leise kaputt"-Klasse, gegen die dieses Netz
# gebaut ist — also laeuft Lint hier bei JEDEM Push mit.
#
# 775: Derselbe Befund beim Typcheck, nur besser getarnt. `pnpm build` ruft zwar
# `tsc --noEmit` — aber den Ruf gibt niemand ab: der Deploy baut ueber
# restart-frontend.sh mit `pnpm exec vite build` DIREKT, und vite streift die
# Typen per esbuild ab, ohne sie zu pruefen. `tsc` lief also nirgends scharf,
# sondern nur von Hand. Die Zeile unten ("Bugs, die der Typcheck NICHT sieht")
# setzte einen Typcheck voraus, den es scharf gar nicht gab. Jetzt gibt es ihn.
#
# Zuerst, weil am billigsten: Sekunden statt Minuten und 100% deterministisch
# (kein Browser, kein WebRTC) — dieselbe Fail-Fast-Logik wie Phase 1 vor Phase 2.
#
# ZWISCHEN den Phasen fail-fast, INNERHALB von Phase 0 nicht (1748). Das
# Argument oben handelt von der Reihenfolge der PHASEN und traegt innerhalb von
# Phase 0 nicht: dort ist jeder Eintrag deterministisch, keiner baut auf einem
# anderen auf, und die Obergrenze dessen, was Sammeln kostet, ist die Summe der
# Phase selbst. Anhalten beim ersten Rot kostet dagegen eine ganze zweite
# Gate-Runde samt Stillstand fuer alle: bei Fehler #116 stand im Log nur der
# Lint-Fehler, dahinter lag in derselben Phase noch der Export-Einordnungs-
# Waechter rot — wer nur das Gemeldete behob, pushte ins naechste rote Gate.
# Also sammelt Phase 0 und urteilt am Ende, genau wie
# `account-export-scope-guard.mjs` es in sich schon tut. Wie das gebaut ist und
# was ein neuer Eintrag dafuer tragen muss, steht beim Sammler direkt hinter
# `pnpm install`.
#
# WAS HIER AUFGENOMMEN WIRD: Pruefungen, deren Befund schon zu Beginn feststeht
# und die deterministisch in Sekunden fallen. Die Wachen und Selbsttests weiter
# unten nennen als Kriterium "weder Server noch Browser, unter einer Sekunde" —
# das ist die REGEL und bleibt es. Genau eine Pruefung bricht seit 1550b ihren
# Wortlaut und trifft ihren Zweck: die Einordnung jeder Server-Tabelle in die
# Art.-15-Auskunft (`account-export-scope-guard.mjs`, ganz am Ende der Phase)
# bootet den Signaling-Server auf eine leere Wegwerf-Datenbank, ~2 s. Sie steht
# hier, weil es fuer das Schema keine zweite Quelle gibt und weil ihr Befund
# dreimal in Phase 1b hinter ~117 Smokes lag und dabei den Deploy fuer alle
# angehalten hat (Begruendung samt Messung an der Aufrufstelle). Wer eine
# weitere Ausnahme erwaegt: der Wortlaut ist die Regel, nicht die Ausnahme.
#
# STRENGE — nur Fehler blockieren, Warnungen werden geduldet: eslint exitet bei
# Warnungen mit 0, ein --max-warnings bleibt BEWUSST weg. Der Bestand hat 152
# Warnungen; eine Obergrenze wuerde den Deploy an einem einzelnen `prefer-const`
# aufhalten und das Gate nach der Kuratierungs-Regel oben wertlos machen.
#
# Die Fehler-Ebene hat trotzdem echte Zaehne (58 Regeln), gerade fuer Bugs, die
# der Typcheck NICHT sieht: react-hooks/rules-of-hooks (ein Hook hinter einer
# Bedingung → Absturz zur Laufzeit), no-debugger (vergessenes `debugger` ginge
# sonst live), no-constant-binary-expression / no-dupe-else-if /
# no-unsafe-optional-chaining (echte Logik-Fehler) und no-undef in den
# Node-Skripten.
#
# --quiet zeigt nur Fehler. Nicht Kosmetik: das Failure-Issue haengt nur die
# LETZTEN 6000 Zeichen des Logs an (deploy.yml) — ungefiltert wuerden die 152
# Warnungen genau die Fehler aus dem Ausschnitt draengen, wegen derer das Gate
# rot ist. Am Urteil aendert --quiet nichts (Warnungen zaehlen ohnehin nicht).
#
# `pnpm lint`/`pnpm typecheck` statt `npx eslint`/`npx tsc`: eine einzige
# Definition beider Pruefungen (package.json), identisch zum Hand-Lauf. `npx`
# wuerde das Werkzeug bei fehlendem node_modules still aus dem Netz nachladen und
# mit einer FREMDEN Version pruefen.
#
# Der Typcheck deckt ab, was eslint prinzipiell nicht kann: tseslint schaltet die
# Regeln ab, die der Compiler uebernimmt (`no-dupe-keys`, `no-undef`,
# `no-redeclare` — fuer .ts alle auf "off"), im Vertrauen darauf, dass tsc sie
# faengt. Lief tsc nicht, pruefte sie NIEMAND: genau in dieser Luecke stand in
# einer Wurzel-Config ein doppelter `timeout`-Schluessel (der zweite gewinnt
# still), den weder eslint noch tsc je zu sehen bekamen. Beide Werkzeuge greifen
# ineinander — laeuft nur eines, meldet die Luecke dazwischen keiner (775).
#
# ABHAENGIGKEITEN ZUERST — sonst haengt sich das Gate selbst auf. Der Gate-Pfad
# installiert NICHT: deploy.yml macht `git fetch` → `git reset --hard <sha>` →
# dieses Skript. Das einzige `pnpm install` im Repo steht in restart-frontend.sh
# und laeuft im Job `deploy`, der per `needs` HINTER diesem Gate haengt. Zur
# Gate-Zeit stammt node_modules also immer vom VORIGEN Deploy.
#
# Bringt ein Commit eine neue Abhaengigkeit mit, pruefte tsc gegen ein veraltetes
# node_modules → "Cannot find module" → Phase 0 rot → Deploy blockiert → der
# einzige Installer laeuft nie → dauerhaft rot, bis jemand sich per SSH einloggt
# und von Hand installiert. Der Typcheck ist die erste Phase, die ein
# lockfile-konformes node_modules WIRKLICH braucht (eslint loest keine Importe
# auf, Phase 1/2 fassen nur an, was ihre Tests importieren) — darum faellt es
# jetzt auf. Gleiche Selbstheilung wie beim signaling-server weiter unten, nur
# unbedingt: ein reiner Existenz-Check (`[ -d node_modules ]`) wuerde genau den
# Fall verfehlen, um den es geht — der Ordner IST da, ihm fehlt nur das neue
# Paket. Ist alles schon da, kostet der Lauf ~1 s (pnpm prueft und macht nichts).
#
# BEWUSST ohne das `|| pnpm install`-Netz aus restart-frontend.sh: dort entschaerft
# es einen Lockfile-Drift still, hier soll er laut rot werden.
echo
echo "── Phase 0: Statische Pruefung (Lint + Typecheck) ──────────────────"
# ── Gehoert `node_modules` diesem Baum ueberhaupt? (1567) ────────────────────
#
# Der Install eine Zeile weiter unten ist harmlos, SOLANGE `node_modules` hier
# ein eigener Ordner ist. Ist es ein Symlink oder ein entfuehrter Baum, richtet
# genau dieser Install den Schaden an, gegen den weiter unten (Phase 1) nur ein
# Verbot im Kommentar stand — und ein Verbot ist kein Schutz (S12).
#
# WAS AM 02.09.2026 PASSIERT IST (1567): mehrere Arbeitsordner trugen statt
# eines eigenen Baums `ln -sfn /root/Aregoland/node_modules node_modules`. Ein
# `pnpm install` in so einem Ordner folgt dem Link, schreibt in den GETEILTEN
# Baum und haengt dessen Top-Level-Links in den eigenen Ordner um. Als der
# Verursacher-Ordner aufgeraeumt war, zeigten alle 35 Links des geteilten Baums
# ins Leere — fuer JEDEN Platz, waehrend der Verursacher selbst sauber
# durchlief.
#
# WAS DAS GATE DANN HEUTE SAEHE: `pnpm install --frozen-lockfile` will den
# fremden Ordner entfernen, fragt nach und findet kein TTY —
# `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`. Rot, aber auf die falsche
# Ursache zeigend: die Meldung redet vom Loeschen, nicht davon, dass hier ein
# fremder Baum liegt. Diese Wache sagt es im Klartext und nennt den Ordner, der
# es getan hat — er steht in `virtualStoreDir`.
#
# ZWEI FAELLE, ZWEI ANTWORTEN:
#   * SYMLINK -> abbrechen. Wohin er zeigt, wissen wir nicht; ein Install
#     schriebe in einen fremden Baum. Das ist der Fall, der NICHT still
#     repariert werden darf.
#   * ENTFUEHRTER EIGENER BAUM -> beiseite legen und neu bauen. Der Neubau
#     kostet Sekunden aus dem globalen Speicher, und der alte Baum kommt
#     zurueck, falls der Neubau schiefgeht. Stehenbleiben waere hier das
#     schlechtere Ende: das Gate blockiert den Deploy fuer ALLE, bis sich
#     jemand per SSH einloggt — genau der Zustand, gegen den der Block direkt
#     darueber unbedingt installiert.
if [ -L node_modules ]; then
  echo "FEHLER: node_modules ist ein SYMLINK auf $(readlink node_modules)."
  echo "        Ein Install wuerde in einen FREMDEN Baum schreiben und ihn fuer"
  echo "        alle anderen unbrauchbar machen (1567). Reparatur in $(pwd):"
  echo "            rm node_modules && pnpm install --frozen-lockfile"
  exit 1
fi
# Nur der Wert dieses einen Schluessels — der Nachbar `virtualStoreDirMaxLength`
# darf nicht mitgelesen werden, sonst gaelte "120" als Speicherpfad und jeder
# Baum als entfuehrt. Darum steht der Doppelpunkt unmittelbar hinter dem Namen.
# Das `|| true` ist nicht Kosmetik: ohne node_modules (frischer Auszug) oder
# ohne den Schluessel findet grep nichts, und `set -e` liesse das Gate GENAU
# HIER sterben — vor dem Install, der den Ordner erst anlegt. Beim Bauen einmal
# gemessen und rot gesehen (Fall 4 der Probe).
nm_speicher="$( { grep -oE '"?virtualStoreDir"?[[:space:]]*:[[:space:]]*"?[^",]+' node_modules/.modules.yaml 2>/dev/null \
                  | head -1 | sed -E 's/.*:[[:space:]]*"?//'; } || true)"
if [ -n "$nm_speicher" ] && [ "$nm_speicher" != ".pnpm" ]; then
  echo "node_modules ist ENTFUEHRT: sein Speicher liegt in $nm_speicher statt in .pnpm."
  echo "  Ein fremder Ordner hat hier installiert; verschwindet er, zeigt jeder"
  echo "  Top-Level-Link ins Leere (1567). Wird beiseite gelegt und neu gebaut."
  nm_geparkt="node_modules.entfuehrt.$$"
  mv node_modules "$nm_geparkt"
  if pnpm install --frozen-lockfile; then
    rm -rf "$nm_geparkt"
    echo "node_modules neu gebaut — Speicher wieder lokal."
  else
    # Der alte Baum war kaputt, aber er koennte noch funktioniert haben (solange
    # der fremde Ordner existiert). Ohne Neubau ist er das Bessere von zwei
    # Schlechten — also zurueck, statt mit gar keinem dazustehen.
    mv "$nm_geparkt" node_modules
    echo "FEHLER: Neubau fehlgeschlagen — der alte (entfuehrte) Baum steht wieder."
    exit 1
  fi
fi
pnpm install --frozen-lockfile

# ── Ab hier SAMMELT Phase 0 (1748) ──────────────────────────────────────────
# Begruendung im Kopf der Phase. Jeder Eintrag traegt `|| phase0_rot $? $LINENO`:
# ein rotes Ende wird gemerkt, die Phase laeuft weiter, und `phase0_urteil` vor
# Phase 1 nennt ALLE roten Eintraege in einem Block und endet dann rot. Der
# Block steht ganz unten im Log und damit sicher in den letzten 6000 Zeichen,
# die deploy.yml ans Failure-Issue haengt — die Meldungen der Eintraege selbst
# stehen weiter oben in ihrem Abschnitt und koennen herausfallen, die Namen nicht.
#
# DER NAME KOMMT AUS DER ZEILE, nicht aus einem zweiten Text daneben: der
# Sammler liest die Aufrufzeile an `$LINENO` aus dieser Datei. Ein Name, der
# neben dem Befehl steht, stimmt nur bis zur ersten Umbenennung.
#
# WAS DER ANHANG NICHT TRAEGT, BLEIBT FAIL-FAST — und zwar bewusst an zwei
# Stellen, weil dahinter nichts mehr etwas aussagt:
#   * alles VOR dieser Zeile: Symlink- und Entfuehrungs-Wache und `pnpm install`.
#     Ohne lockfile-konformes node_modules meldeten Lint und Typecheck "Cannot
#     find module" statt ihres eigentlichen Befunds.
#   * `ensure_native_dep` weiter unten: ohne benutzbares better-sqlite3 bootet
#     der Export-Waechter nicht.
# Bricht eine dieser Voraussetzungen ab, geht das bis dahin Gesammelte trotzdem
# nicht verloren: die EXIT-Falle gibt es aus. Dieselbe Falle faengt einen neuen
# Eintrag, der den Anhang vergisst — er haelt die Phase dann an wie vor 1748,
# aber nichts davor Gemerkte verschwindet still.
#
# WER EINEN EINTRAG AUFNIMMT: er haengt den Anhang an und baut auf keinem
# anderen Eintrag auf. Braucht er etwas, das ein anderer erst herstellt, ist das
# eine Voraussetzung und steht ohne Anhang davor.
#
# Keine Funktion und kein `( … )` als Eintrag: hinter `||` gilt `set -e` darin
# nicht mehr, und ein Fehler mitten im Rumpf gaebe gruen zurueck, sobald der
# letzte Befehl gelingt. Eigene Prozesse (`node`, `bash`, `python3`, `pnpm`)
# betrifft das nicht — ihr Ausgang ist ihr eigenes Urteil.
PHASE0_ROT=()
phase0_rot() {  # <ausgang> <zeile>
  local aufruf
  aufruf="$(sed -n "${2}p" tests/core-flows-gate.sh)"
  aufruf="${aufruf%% || phase0_rot*}"
  PHASE0_ROT+=("Ausgang $1 — $aufruf")
  echo "   ↳ Phase 0: '$aufruf' rot (Ausgang $1) — gemerkt, die Phase laeuft weiter."
}
phase0_urteil() {  # <ende|abbruch>
  [ "${#PHASE0_ROT[@]}" -gt 0 ] || return 0
  echo
  echo "==================================================================="
  if [ "$1" = abbruch ]; then
    echo " Phase 0 ABGEBROCHEN (Meldung direkt darueber)."
    echo " Davor schon rot — ${#PHASE0_ROT[@]} Eintrag/Eintraege:"
  else
    echo " Phase 0 ROT — ${#PHASE0_ROT[@]} Eintrag/Eintraege, alle gesammelt:"
  fi
  local e
  for e in "${PHASE0_ROT[@]}"; do
    echo "   • $e"
  done
  echo " Die Meldung jedes Eintrags steht oben in seinem Abschnitt. Alle beheben,"
  echo " bevor gepusht wird — jeder einzelne haelt den Deploy fuer alle an."
  echo "==================================================================="
}
trap 'phase0_urteil abbruch' EXIT

pnpm lint --quiet || phase0_rot $? $LINENO
pnpm typecheck || phase0_rot $? $LINENO

# Vorab-Wache: keine feste Wartezeit als letzte Schranke vor dem Setzen von
# Konto-Daten (Deckblatt 1069).
#
# Der App-Start legt die Identitaet still an und schreibt direkt danach
# `initFsk()` — Stufe 0, unbestaetigt. Ein Test, der seine eigene Stufe setzt und
# dafuer nur eine Frist abwartet, wettet darauf, dass die Maschine schnell genug
# war: Laeuft `initFsk()` erst danach, ist die Stufe wieder weg, der
# Erst-Start-Bildschirm bleibt oben und faengt jeden Klick ab. Der Test faellt im
# Sammellauf um und ist allein gruen — genau so ist `diary-narrow.spec.ts`
# aufgefallen (1056m), und genau so hingen acht Haus-Specs an derselben Uhr.
#
# Warum hier in Phase 0 und nicht als Vorab-Wache der Phase, die sie schuetzt
# (so wie die Port-Wache in Phase 1b): Das ist eine reine Textpruefung, sie
# braucht weder Server noch Browser und laeuft in unter einer Sekunde. In Phase 2
# haette sie erst nach dem gesamten Smoke-Block angeschlagen — eine halbe Stunde
# spaeter fuer eine Meldung, die schon zu Beginn feststeht.
#
# Die Wache traegt ihre eigene Begruendung, ihre Grenzen und die benannte
# Ausnahme (`// feste-wartezeit-ok: <Grund>`) im Kopf der Datei.
node tests/fixed-wait-guard.mjs || phase0_rot $? $LINENO

# ── Liegt jedes Modul, das der Signaling-Container braucht, auch IM Image? ────
#
# ANLASS, gemessen (Deckblatt 1796, 09.09.2026): `signaling-server/Dockerfile`
# zaehlt die Laufzeit-Module EINZELN in einer COPY-Zeile auf. `transfer-approval.js`
# war importiert, committet und getestet — stand aber nicht in der Zeile. Das
# Image baute sauber, der PROD-Container starb beim Start (ERR_MODULE_NOT_FOUND)
# und lief von 06:03:30 bis 13:35:19 UTC in einer Absturzschleife: 7 h 32 min,
# 14193 Fehlerzeilen im Journal, Neustart-Zaehler zuletzt 4726, Port 3001 nahm
# nichts mehr an. Das Gate
# hat ueber diesen Fehler die ganze Zeit KEIN Wort gesagt — es gab keine Wache.
#
# Ein Kommentar im Dockerfile warnte seit jeher genau davor. Er hat es nicht
# verhindert: ein Verbot ist kein Schutz (S12).
#
# Warum hier in Phase 0: reine Textpruefung, weder Server noch Browser, unter
# einer Sekunde — und ihr Befund macht den ganzen Deploy sinnlos, egal wie gruen
# alles danach ist. Es waere die teuerste aller Meldungen, sie erst nach 19
# Minuten Gate zu bekommen.
#
# Sechs Halte, je ein eigener Mutant, dazu ein Gruen-Mutant (alles umbenannt,
# nichts kaputt → bleibt gruen). Zahlen im Kopf der Datei.
node tests/signaling-image-vollstaendig.mjs || phase0_rot $? $LINENO

# Dieselbe Krankheit auf der Node-Seite (Deckblatt 1539): eine feste Wartezeit
# als letzte Schranke vor einer `expect`-Zeile in `tests/*.mjs`.
#
# Die Wache darueber sieht davon NICHTS — anderer Dateikreis (`*.spec.ts`),
# andere Schreibweise (`page.waitForTimeout`), andere Regel (Konto-Daten).
# Genau deshalb ist die Bauform hier vier Mal unbemerkt gewachsen und vier Mal
# einzeln als Deploy-Stopper aufgefallen (1502, 1539, 1539d, 1558), bevor
# jemand den gemeinsamen Nenner sah. Zwei davon in diesem Netz gemessen, gleiche
# Last, 8 Laeufe parallel: `desktop-cloud-relay` 8 von 8 rot,
# `space-cloud-cross-owner` 2 von 8 rot — nach dem Umbau je 0 von 16.
#
# Ein solcher Eintrag ist teurer als er aussieht: faellt er in Phase 1 um,
# bricht die Phase ab, der Rest des Gates laeuft gar nicht mehr, und der Deploy
# steht fuer ALLE — nicht nur fuer den, der ihn ausgeloest hat.
#
# Warum hier in Phase 0: reine Textpruefung wie die Wache darueber, kein Server,
# kein Browser, Bruchteil einer Sekunde. In Phase 1 haette sie erst nach dem
# ganzen Smoke-Block angeschlagen — fuer eine Meldung, die schon vorher feststeht.
#
# Begruendung, Grenzen und die benannte Ausnahme stehen im Kopf der Datei.
node tests/smoke-fixed-wait-guard.mjs || phase0_rot $? $LINENO

# Selbsttest des Deploy-Waechters (Aufgabe 1161). Gleiche Klasse wie die Wache
# darueber: reine Rechen-Pruefung mit erfundenen Commit-Listen, kein Netz, kein
# Server, kein Browser, Bruchteil einer Sekunde — darum hier und nicht spaeter.
#
# Warum ueberhaupt geprueft wird: Der Waechter meldet einen Zustand, den sonst
# NIEMAND meldet — dass der Stand von main gar nicht ausgeliefert ist. Im
# Normalfall tut er nichts, man sieht ihm also nicht an, ob er noch richtig
# urteilt. Verrutscht eine seiner Regeln, faellt das erst beim naechsten echten
# Stillstand auf (dann schweigt er) oder am naechsten betriebsamen Push-Tag
# (dann meldet er Unsinn). Genau die "leise kaputt"-Klasse, gegen die dieses
# Netz gebaut ist. `-B`, damit auf dem Bau-Server kein __pycache__ liegen
# bleibt.
#
# 1546 — dazugekommen ist die ENTWARNUNG: laeuft wieder alles, haengt der
# Waechter einmalig einen Kommentar mit dem Marker
# `<!-- deploy-wieder-ausgeliefert -->` an sein offenes Ticket. Bis 1558h nahm
# AL daran den zweiten Stern zurueck; das tut sie NICHT mehr — jede
# Deploy-Meldung behaelt ihre zwei Sterne, bis ihr Deckblatt zu ist, und der
# Kommentar ist seither reine Auskunft an den Leser des Tickets. Sie ist die
# einzige Stelle, an der der Waechter etwas BEHAUPTET statt zu schweigen, und
# sie laeuft fast nie (vier Stillstands-Tickets in vier Wochen) — man sieht
# ihr also nicht an, ob sie noch richtig urteilt. Der gefaehrlichste Fall ist
# dabei nicht der falsche Alarm, sondern die falsche Entwarnung: leere Befunde
# heissen auch „nichts gesehen", eine blinde Messung waere sonst die
# zuversichtlichste Entwarnung.
# Gemessen (01.09.2026): 70 Pruefpunkte, heil 0 von 4 Laeufen rot; dreizehn
# Mutationen je 4 von 4 rot — darunter die blinde Messung, die Marker-Sperre
# (ohne sie zweimal die Stunde ein Kommentar), die Entwarnung als NEUES Issue
# statt als Kommentar, und der weggelassene Aufruf in main(), bei dem die
# ganze Regel richtig bleibt und trotzdem niemand sie ruft.
python3 -B tests/deploy-watchdog-selftest.py || phase0_rot $? $LINENO

# Selbsttest der Deploy-SSH-Hilfe (Aufgabe 1360). Dieselbe Klasse wie die zwei
# darueber: reine Rechen-Pruefung mit einer ssh-Attrappe, kein Netz, kein Server,
# kein Browser.
#
# Anlass: Lauf 3179 starb an einer Verbindung, die sshd wegwarf, BEVOR sich
# jemand angemeldet hatte — Einbruchs-Flood auf Port 1612, MaxStartups. Gemessen
# am 2026-08-25 ueber 24 h auf dem App-Server: 1191 Throttle-Episoden, zusammen
# 15 % der Zeit. Gebaut und uebertragen war da schon alles; nur ausgeliefert
# wurde nichts. Die Hilfe faengt das mit Wiederholung ab.
#
# Warum das ins Netz gehoert: Das Empfindliche ist nicht, DASS sie wiederholt,
# sondern WANN. Wiederholte sie auch einen Abbruch MITTEN in der Sitzung, liefe
# der zweite Anlauf gegen den eigenen, drueben noch lebenden Waisen-Prozess —
# zwei Bauten unter demselben Lock. Dieser Fehler zeigt sich nur bei einem
# Abbruch zum richtigen Zeitpunkt, ist also genau "leise kaputt". Der Test
# prueft die Hilfe so, wie sie ausgeliefert wird: aus dem Workflow geloest,
# samt YAML-Einrueckung und samt der Frage, ob alle drei Job-Kopien gleich sind.
#
# Gemessen vor dem Eintragen: 30 Laeufe gegen den heilen Stand -> 30x gruen,
# 0x falsch-rot, langsamster Lauf 164 ms. Gegen kaputte Staende (jeweils alle
# drei Kopien mutiert, danach zurueckgedreht) -> rot bei: Wiederhol-Urteil
# entfernt; DSSH_TRIES ignoriert; Aufgeben-Grenze verschoben; stdout verschluckt;
# eine Aufrufstelle zurueck auf direktes ssh; Kopien auseinandergelaufen;
# Heredoc-Einrueckung kaputt. Nicht gefangen — und nachgewiesen gleichwertig,
# also keine Luecke: `-ne 255` zu `-eq 0` (die Zeile ist nur ein Schnellweg, das
# Urteil faellt am grep darunter; Fall-Matrix ueber fuenf Faelle identisch).
bash tests/deploy-ssh-retry-selftest.sh || phase0_rot $? $LINENO

# Selbsttest des SSH-Flut-Waechters (Aufgabe 1359e). Dieselbe Klasse wie die
# drei darueber: reine Rechen-Pruefung mit erfundenen Messwerten, kein Netz,
# kein Server, kein Browser.
#
# Anlass: Auf Port 1612 lief tagelang ein Einbruchs-Flood, und fail2ban sperrte
# dabei auf Port 22 statt 1612 — die Sperr-Liste sah voll aus, die Regel hat nie
# ein Paket beruehrt. Gemerkt hat es niemand, weil JEDE Statusabfrage gesund
# antwortete. Der Waechter meldet genau solche Zustaende (0 App Module.md 0.44).
#
# Warum das ins Netz gehoert: Der Waechter tut im Normalfall NICHTS — man sieht
# ihm nicht an, ob er noch richtig urteilt. Verrutscht eine Regel, faellt es erst
# bei der naechsten echten Flut auf (dann schweigt er) oder er meldet Unsinn und
# wird abgeschaltet. Besonders empfindlich ist die Gegenrichtung: eine sauber
# ABGEFANGENE Flut darf NICHT melden. Wer dort eine Schwelle verrutscht, baut
# genau den regelmaessigen "alles ruhig"-Bericht, den Aras ausdruecklich nicht
# will — nur mit grossen Zahlen davor. Der Test nagelt beide Richtungen fest.
#
# Gemessen vor dem Eintragen: 30 Laeufe gegen den heilen Stand -> 30x gruen,
# 0x falsch-rot, langsamster Lauf 30 ms. Gegen kaputte Staende (je eine Regel
# mutiert, danach zurueckgedreht) -> rot bei allen neun: eigene weggeworfene
# Verbindungen ignoriert; Drosselung ignoriert; fehlende nftables-Tabelle
# ignoriert; toter Dienst ignoriert; falscher fail2ban-Port ignoriert; leere
# Erlaubnis-Liste ignoriert; neu eskalierte Bereiche ignoriert; Messung ohne
# Hostnamen als gesund gewertet; Wurf-Zaehler loest faelschlich aus.
python3 -B tests/ssh-flut-waechter-selftest.py || phase0_rot $? $LINENO

# Report texts with real umlauts. Same class as the selftests above: pure
# computation, no network, no server, no browser.
#
# Every Forgejo ticket our CI and watchdogs open becomes an AL task that a human
# reads, so title and body are proper German. Transliteration ("Geraete",
# "ausgefuehrt") had crept into several report sites unnoticed — the posting
# path was never the cause (json.dumps escapes to \uXXXX, Forgejo decodes it;
# measured on Fehler #133). A word counts as transliterated only when its umlaut
# spelling is used elsewhere in the repo and the word itself is not in de.json,
# so "manuell", "neue", "Messwerte" stay quiet. Code comments, log lines and
# markdown code spans are not scanned. A new report site or a renamed text
# function turns it red instead of silently dropping out.
#
# Measured before adding: 10 runs on the healthy tree -> 10x green, ~1.6 s.
# Red on each of 26 mutants (every transliteration fixed here restored one at a
# time, plus one in each untouched payload: android, desktop title, both JSON and
# Python heredocs in the watchdog workflows, backup watchdog), on a renamed
# selector function, and on a new report site in a workflow and in a script.
# Green on three controls: legitimate ue/ss words in a payload, a transliterated
# log line, a transliterated YAML comment.
python3 -B tests/report-texts-umlaut-selftest.py || phase0_rot $? $LINENO

# Selbsttest der Platz-Wache (Aufgabe 1481). Dieselbe Klasse wie die vier
# darueber: reine Rechen-Pruefung, kein Netz, kein Server, kein Browser, und sie
# schreibt NICHTS nach /tmp.
#
# Warum das ins Netz gehoert: Die Wache ganz oben tut im Normalfall NICHTS — man
# sieht ihr nicht an, ob sie noch richtig urteilt. Verrutscht ihr Vergleich,
# faellt das erst beim naechsten wirklich vollen /tmp auf; dann schweigt sie, und
# das Gate stirbt wieder an `SqliteError: database or disk is full`, also an
# einer Meldung ueber den Code, der gar nicht schuld ist. Verrutscht er andersrum,
# haelt sie JEDEN Deploy auf, ohne dass etwas im Commit steht. Beide Richtungen
# sind festgenagelt, dazu die Grenze, an der die Wache gefaehrlich werden koennte
# (sie darf den V8-Zwischenspeicher zurueckholen, aber keinen fremden Lauf-Rest).
#
# Gemessen vor dem Eintragen (36 Faelle je Lauf): 30 Laeufe gegen den heilen
# Stand -> 30x gruen, 0x falsch-rot, langsamster Lauf 751 ms.
#
# Gegen kaputte Staende (je eine Regel mutiert, danach zurueckgedreht, jeder
# Mutant 5x, und jeder Mutant VOR dem Lesen des Ergebnisses als im Baum stehend
# belegt) -> 5/5 rot bei allen 21: Vergleich umgedreht; Abbruch entschaerft;
# Zwischenspeicher immer geleert; Aufraeumen greift auf fremde Reste ueber;
# belegt statt frei abgelesen; Meldung entlastet den Commit nicht mehr;
# Bedarfs-Pruefung entfernt; Wache bewacht wieder ${TMPDIR} statt /tmp; Schwelle
# unter den gemessenen Bedarf gesenkt (auf 1200 und auf 100); erster Blick
# (Start) entfernt; zweiter Blick (vor Phase 1b) entfernt; zweiter Blick hinter
# Phase 1b geschoben; Selbsttest faellt aus Phase 0; dazu je Bau-Stelle zwei
# (Zeile entfernt / Pfad zurueck nach /tmp) fuer core-flows-gate.sh,
# restart-frontend.sh, desktop/release.sh und desktop/android-release.sh.
#
# Und einmal von Hand gegen einen ECHTEN vollen Zustand, weil ein hoher Bedarf im
# Argument nur eine Rechnung nachstellt und nicht beweist, dass der Aufbau den
# Schaden ueberhaupt kennt: eigenes 8-MB-tmpfs, bis zum Rand vollgeschrieben
# (`df` meldet 0 KB, 100%) -> leer 10/10 gruen, voll 10/10 rot, und
# better-sqlite3 liefert darin Wort fuer Wort den `SqliteError: database or disk
# is full` aus 1461. Nicht im Gate, weil es `mount` und damit root braucht.
#
# Nicht gefangen — beide nachgemessen gleichwertig, also keine Luecke:
#   * `df -kP` zu `df -k`. Das -P schuetzt nur davor, dass df bei einem LANGEN
#     Geraetenamen eine Zeile umbricht; hier heisst das Geraet "tmpfs"
#     (5 Zeichen), beide Formen liefern nachgemessen dieselbe Spalte. Es bleibt
#     trotzdem stehen, fuer eine Maschine, auf der das nicht gilt.
#   * Die Verzeichnis-Pruefung entfernt. Gegengeprueft mit beiden Fassungen auf
#     einen fehlenden Pfad: auch ohne sie faengt die Lesbarkeits-Pruefung
#     darunter den Fall, Ausgang 1, und die Meldung entlastet den Commit. Sie
#     spart nur eine verirrte `df:`-Zeile davor.
#
# Eine Grenze bleibt und wird nicht verschwiegen: faellt der Aufruf unten weg,
# laeuft dieser Selbsttest im Gate nicht mehr und meldet darum auch nichts. Kein
# Pruefwerkzeug bemerkt seine eigene Abschaltung. Die Zeile, die den Aufruf
# prueft, hilft nur dem, der den Selbsttest von Hand startet.
bash tests/tmp-space-guard-selftest.sh || phase0_rot $? $LINENO

# Selbsttest der drei Port-Wachen (Deckblatt 1269). Dieselbe Klasse wie die sechs
# darueber: reine Textpruefung gegen einen kleinen Wegwerf-Baum in /tmp, kein
# Netz, kein Server, kein Browser, kein gebundener Port — Millisekunden.
#
# Anlass: Seit 1269 hat KEIN Smoke mehr eine von Hand gewaehlte Horch-Port-Zahl,
# und die Wachen (tests/port-waechter.sh, Aufruf vor Phase 1b) tragen diese
# Zusicherung seitdem ALLEIN — es gibt keinen eingefrorenen Bestand mehr, gegen
# den man ihr Urteil noch einmal von Hand pruefen koennte. Eine Wache, die im
# Gutfall nichts tut, sieht man aber nicht an, ob sie noch richtig urteilt:
# verrutscht ihr Muster, bleibt sie still gruen, und die naechste Handwahl haelt
# wieder den Deploy fuer alle auf (1177b: 21 Minuten, sechs fremde Commits).
# Verrutscht es andersherum, haelt sie JEDEN Deploy auf, ohne dass im Commit
# etwas steht. Beide Richtungen stehen in seinen Faellen — die Zahl steht nur
# dort, damit sie nicht an zwei Stellen auseinanderlaufen kann.
#
# Gemessen vor dem Eintragen (15 Faelle je Lauf): 30 Laeufe gegen den heilen
# Stand -> 30x gruen, 0x falsch-rot, langsamster Lauf 1843 ms.
#
# Gegen kaputte Staende (je eine Regel in tests/port-waechter.sh mutiert, danach
# zurueckgedreht, jeder Mutant 5x, und jeder Mutant VOR dem Lesen des Ergebnisses
# als im Baum stehend belegt) -> 5/5 rot bei allen 10: erste Wache entschaerft
# (Schwelle 32768 hochgesetzt); zweite Wache entschaerft (Doppel-Pruefung nie
# wahr); dritte Wache entschaerft (feste Zahl wird geduldet); Suchmuster zurueck
# auf die alte, lockere Fassung (Import/Export zaehlen wieder mit); camelCase-
# Zweig weg (bytePort unsichtbar); einzelnes Anhaengsel weg (PORT_A unsichtbar);
# tests/ faellt aus dem Geltungsbereich; fehlender Ordner wird geduldet;
# 1024er-Grenze weg (die zwei Schalter-Nullen zaehlen mit); spawnServer-Zweig weg.
#
# Ein elfter Versuch zaehlt NICHT mit und steht trotzdem hier, weil er die
# gefaehrlichste Sorte Fehlmessung zeigt: der Muster-Mutant liess sich in der
# ersten Fassung per sed gar nicht einsetzen. Ein Mutant, der nicht im Baum
# steht, laeuft gruen durch und sieht damit aus wie ein Prueflauf, der nichts
# taugt — der bequeme Schluss waere "raus damit" gewesen. Die Messung hat den
# Mutanten deshalb VOR dem Lesen belegt und lieber gar kein Ergebnis gemeldet.
bash tests/port-waechter-selftest.sh || phase0_rot $? $LINENO

# Selbsttest der Ablage-Wache (Deckblatt 1558b). Dieselbe Klasse wie die sechs
# darueber: reine Textpruefung gegen einen kleinen Wegwerf-Baum, kein Netz, kein
# Server, kein Browser, keine Datenbank.
#
# Anlass: Zwei GLEICHZEITIGE Gate-Laeufe auf einer Maschine zerstoerten sich
# gegenseitig. Jeder Smoke legte seine Datenbank unter einem FESTEN absoluten
# Pfad ab (`/tmp/aregoland-<name>-smoke.db`) — innerhalb eines Laufs eindeutig,
# ueber zwei Laeufe hinweg dieselbe Datei. Und jeder Smoke loescht sie beim Start
# UND im `finally`, raeumt dem Nachbarn also mitten im Betrieb weg, worunter der
# noch schreibt. Zu dritt an einem Bau-Server ist gleichzeitig der Normalfall.
#
# Warum das ins Netz gehoert: Der Schaden faellt NICHT bei dem auf, der ihn
# anrichtet, sondern als roter Smoke im Lauf des Nachbarn — also als Meldung
# ueber Code, der heil ist. Genau die "leise falsch"-Klasse. Die Wache selbst tut
# im Gutfall nichts; verrutscht ihr Muster, bleibt sie still gruen. Verrutscht es
# andersherum, haelt sie JEDEN Deploy auf. Beide Richtungen stehen in den Faellen.
#
# Gemessen vor dem Eintragen (14 Faelle je Lauf): 30 Laeufe gegen den heilen
# Stand -> 30x gruen, 0x falsch-rot, langsamster Lauf 1323 ms.
#
# Gegen kaputte Staende (je eine Regel in tests/smoke-tmp-waechter.sh mutiert,
# danach zurueckgedreht, jeder Mutant 5x, und jeder Mutant VOR dem Lesen des
# Ergebnisses als im Baum stehend belegt) -> 5/5 rot bei allen 10: Muster
# lockerer (Anfuehrungszeichen nicht mehr verlangt); Muster enger (nur einfache
# Anfuehrungszeichen); Kommentar-Ausnahme entfernt; Kommentar-Ausnahme zu breit
# (// irgendwo in der Zeile statt am Anfang); node_modules nicht mehr
# ausgeschlossen; Ordner-Pruefung entfernt; Geltungsbereich zurueck auf
# `*smoke.mjs`; Wache entschaerft (exit 1 -> exit 0); tests/ aus dem
# Geltungsbereich; daemon/ aus dem Geltungsbereich.
#
# DERSELBE Mutant war zweimal 0/5, und beide Male lag es NICHT an der Wache,
# sondern am Aufbau. Erst sagte der Fliesstext im Wegwerf-Baum `/tmp` ohne
# Schraegstrich danach — auch das gelockerte Muster konnte darauf nicht
# anspringen. Dann fing die Kommentar-Ausnahme genau diese Zeilen ab, und das
# Lockern aenderte an ihnen nichts mehr; die Forderung nach einem
# Anfuehrungszeichen traegt seitdem nur noch EINEN Fall (die Fortsetzungszeile
# eines Block-Kommentars, die weder mit // noch mit * beginnt), und genau der
# steht jetzt im Selbsttest. Steht hier, weil der bequeme Schluss beide Male
# "die Regel taugt nichts, raus damit" gewesen waere.
bash tests/smoke-tmp-waechter-selftest.sh || phase0_rot $? $LINENO

# Selbsttest der Frontend-Bau-Entscheidung (Aufgabe 1476). Dieselbe Klasse wie
# die fuenf darueber: reine Rechen-Pruefung mit kleinen Wegwerf-Git-Repos und
# einer ssh-Attrappe, kein Netz, kein Server, kein Browser.
#
# Anlass: Der Frontend-Zweig des Deploys entschied am Datei-Diff EINES Commits.
# Faellt fuer einen Frontend-Commit der Lauf aus (Kern-Ablauf-Gate rot, auch an
# fremdem Code), sieht KEIN spaeterer Lauf dessen Dateien mehr — sein eigener
# Diff enthaelt sie nicht. Belegt am 27./28.08.2026 (Fehler #96): Buendel blieb
# auf fd9fc66f, Deploy 10107 des reinen Signaling-Commits 070426dd meldete
# `success` in unter einer Minute, gebaut wurde nichts. Geheilt hat es erst ein
# spaeterer Commit, der ZUFAELLIG wieder Frontend-Dateien anfasste. Entschieden
# wird jetzt am wirklich ausgelieferten Stand
# (.forgejo/scripts/frontend-build-needed.sh) — dieselbe Haertung, die der
# Signaling-Zweig in Aufgabe 950 bekommen hat.
#
# Warum das ins Netz gehoert: Der Fehlerfall ist GRUEN. Kippt die Entscheidung
# zurueck — Regel umgedreht, `if` wieder an einen Datei-Diff gehaengt, „nein" zum
# Standard gemacht —, meldet nichts davon etwas; erst der Deploy-Waechter faellt
# es nach 2 h auf, und der repariert nichts. Die Gegenrichtung zaehlt genauso:
# entscheidet das Skript bei einem reinen Signaling-Push auf „bauen", laeuft ab
# dann bei jedem Signaling-Commit ein voller Oberflaechen-Bau mit.
#
# Gemessen vor dem Eintragen (39 Faelle je Lauf): 30 Laeufe gegen den heilen
# Stand -> 30x gruen, 0x falsch-rot, langsamster Lauf 4048 ms.
#
# Gegen kaputte Staende (je eine Regel mutiert, danach zurueckgedreht, jeder
# Mutant 5x, und jeder Mutant VOR dem Lesen des Ergebnisses als im Baum stehend
# belegt) -> 5/5 rot bei allen 18: `--diff-merges=first-parent` entfernt (ohne
# den Schalter ist eine Datei, die NUR in einem Zusammenfuehrungs-Commit steht,
# fuer `git log --name-only` unsichtbar und wuerde nie ausgeliefert — mit einer
# von Hand aufgeloesten Zusammenfuehrung nachgestellt); Regel umgedreht (grep -v
# weg); zurueck auf den
# Datei-Diff EINES Commits; Laengen-Pruefung der Commit-Kennung entschaerft;
# Urteil invertiert; Praefix ohne Schraegstrich; nur `app` geprueft und `dev`
# faellt raus; unlesbarer Ziel-Stand wird durchgewunken; Mess-Schritt bekommt
# eine Bedingung; `id` am Mess-Schritt entfernt; Bau-Schritt haengt an
# `always()`; Bau-Schritt haengt wieder an `frontend_changed`; Gleichheits-
# Pruefung des Urteils zu einem Suchmuster gelockert; letzte Zeile zu erster
# Zeile; ja/nein vertauscht; `pipefail` weg (ssh-Fehler wird verschluckt);
# Signaling-Abgleich bekommt eine Bedingung; `detect-changes`-Job wieder da.
#
# Und einmal gegen die ECHTE Historie, weil erfundene Repos nur eine Form
# nachstellen: Buendel auf fd9fc66f, Ziel der reine Signaling-Commit 070426dd
# -> `frontend-bau=ja` (292 offene Dateien ausserhalb signaling-server/), die
# alte Regel sagte an derselben Stelle `frontend=false`. Buendel auf 08dd8b1c
# (kein Rueckstand), gleicher Ziel-Commit -> `frontend-bau=nein`, die Ersparnis
# bleibt also. Nicht im Gate, weil es die Commits dieses Repos voraussetzt.
#
# Nicht gefangen — alle fuenf ueber acht Faelle nachgemessen URTEILS-GLEICH
# (heiler Stand gegen Mutant, Zeile fuer Zeile), sie formen nur die Meldung und
# sind deshalb kein Loch: `git cat-file`-Schnellweg entfernt (der `git log`
# darunter scheitert bei einer unbekannten Kennung genauso, auch wenn sie auf
# einen Blob zeigt); Gleichstands-Schnellweg entfernt (`git log X..X` ist leer);
# Leer-Bereich-Wache entfernt; Leerzeilen-Filter entfernt; `sort -u` entfernt.
# Bei den letzten drei faengt die Klammer `$( )` den Fall ab — sie schneidet die
# Zeilenenden weg, eine reine Leerzeile wird damit zur leeren Zeichenkette und
# `[ -n … ]` sagt korrekt „nichts ausserhalb". Sie bleiben trotzdem stehen: ohne
# sie zaehlt die Meldung eine Datei zu viel und benennt den Grund falsch (P14).
bash tests/frontend-build-needed-selftest.sh || phase0_rot $? $LINENO

# Selbsttest: Gate und Deploy arbeiten an EINEM Stand (Aufgabe 1909). Das Gate
# loest `origin/main` selbst auf und reicht ihn als Job-Ausgabe weiter; jeder
# Checkout im Job `deploy` setzt auf ihn. Kommt ein `git reset --hard
# origin/main` zurueck, ist das bei leerer Schlange GRUEN — Ungeprueftes geht
# erst unter Rueckstau wieder raus, und kein Lauf zeigt es an.
#
# Gemessen vor dem Eintragen: 20 Laeufe gegen den heilen Stand -> 20x gruen,
# ~0,7 s je Lauf. 15 Mutanten, jeder rot: jeder der drei Checkouts im Job
# `deploy` zurueck auf origin/main; das Mess-Argument zurueck auf origin/main;
# ein zusaetzliches `git pull origin main`; Gate-Checkout zurueck auf
# github.sha; Job-Ausgabe entfernt; TIP_COMMIT zurueck auf github.sha; gruenes
# Gate ohne Stand-Zeile nicht mehr rot; Stand-Muster ohne Zeilenende-Anker;
# `q` entfernt (mehrere Stand-Zeilen landen in der Ausgabe); Ausgabe doppelt
# geschrieben; `|| rc=$?` entfernt (Stand bei rotem Gate verloren); Uebernahme
# per grep je Zeile statt `[[ =~ ]]`; Uebernahme hinter einer Bedingung.
bash tests/deploy-gate-stand-selftest.sh || phase0_rot $? $LINENO

# ── Das Urteil ueber einen roten Phase-2-Bericht (1613) ────────────────────
# Es entscheidet ganz unten, ob ein rotes Gate einen zweiten, zeitlich
# getrennten Anlauf bekommt (Begruendung dort). Geprueft wird es HIER, weil es
# im Normalfall NIE laeuft — nur bei rotem Gate. Man sieht ihm also nicht an, ob
# es noch richtig urteilt, und beide Richtungen tun weh: zu weich wiederholt es
# eine echte Regression weg, zu hart ist es wirkungslos. Reines Textlesen gegen
# kuenstliche Berichte, kein Browser, kein Port. Zahlen (5 saubere Laeufe, 10
# rote Mutanten, 1 Umbenennungs-Mutant der gruen bleiben muss) stehen im Kopf
# des Selbsttests und nur dort.
bash tests/gate-transport-verdict-selftest.sh || phase0_rot $? $LINENO

# ── Der Platz-Abtaster (1792) ──────────────────────────────────────────────
# Aus demselben Grund hier: er laeuft in JEDEM Lauf, wird aber NIE rot — er ist
# ein Zeuge, kein Wachhund. Man sieht ihm also nicht an, ob er noch richtig
# misst. Der teuerste Fehler waere still: schriebe er den LETZTEN statt den
# KLEINSTEN Wert, saehe jeder Lauf gesund aus (die Stoerung von 11675 heilte
# sich nach vier Minuten selbst). Sein Selbsttest stellt jede Messfolge ueber
# ein `df` frueher im PATH her — reines Textlesen mit Wegwerf-Ordner, kein
# Browser, kein Port, und ohne dass irgendwo ein Dateisystem vollgeschrieben
# wird. Er haelt ausserdem Abtaster und Urteil gegeneinander: ein Merker in
# einer Form, die das Urteil nicht versteht, waere in beiden Selbsttests
# einzeln gruen und zusammen wertlos.
bash tests/gate-space-sampler-selftest.sh || phase0_rot $? $LINENO

# ── Signaling-Server-Abhaengigkeiten — der Lauf darunter braucht sie ────────
# (Der Block stand frueher vor Phase 2, dann vor Phase 1; seit 1550b steht er in
# Phase 0, weil der Lauf direkt darunter der erste ist, der ihn braucht.) Die
# echten Server-Tests brauchen signaling-server/node_modules (better-sqlite3,
# AWS-SDK) — liegt NICHT in Forgejo (git-ignoriert). Wird der Host-Ordner mal
# geleert (z.B. ein versehentliches `git clean -fdx`, Anlass 568t/572), schluege
# der Server-Start mit ERR_MODULE_NOT_FOUND fehl und das Gate bliebe dauerhaft
# rot, bis es jemand von Hand bemerkt. Darum selbst-heilend nachinstallieren,
# falls die Abhaengigkeiten fehlen. Vorhanden = Sekundenbruchteil (nur ein
# Datei-Check).
#
# Er MUSS mit umziehen und darf nicht als zweite Kopie hier stehen: eine
# Einordnungs-Pruefung vor dem Block bekaeme genau das ERR_MODULE_NOT_FOUND, das
# der Block beschreibt — und zwei Fassungen derselben Selbstheilung laufen
# auseinander (gleiche Begruendung wie bei `pnpm lint` oben: eine einzige
# Definition).
#
# Geprueft wird auf better-sqlite3, NICHT mehr auf `ws` (1052): 991c hat `ws`
# durch Nodes eingebauten WebSocket ersetzt und aus Manifest und Lock geworfen.
# Seitdem konnte der Ordner `node_modules/ws` nach einem `npm ci` gar nicht mehr
# entstehen — die Bedingung war dauerhaft wahr und das Gate installierte bei
# JEDEM Lauf neu. Die Sonde muss auf etwas zeigen, das im Manifest steht;
# better-sqlite3 ist zusaetzlich das native Modul, das hier wirklich weh tut.
#
# GEFRAGT WIRD SEIT 1577, OB ES BENUTZBAR IST — nicht, ob der Ordner dasteht.
# Dieselbe Korrektur wie damals bei `ws`, nur andersherum: die Bedingung war
# nicht dauerhaft wahr, sondern dauerhaft blind.
#
# WARUM DAS NOETIG WURDE. `better_sqlite3.node` ist V8-ABI-gebunden und nicht
# ueber N-API gebaut (an der Datei auf dem Bau-Server nachgezaehlt, `nm` und
# `nm -D` sagen dasselbe: 0 Symbole `napi_*`, 49 Symbole `_ZN2v8*`). Es traegt
# damit die NODE_MODULE_VERSION der Fassung, mit der es gebaut wurde, und ist
# unter einer anderen Node-HAUPTFASSUNG unbrauchbar.
#
# Gemessen mit DERSELBEN Datei unter zwei Hauptfassungen — die Datei aus
# signaling-server/node_modules in einen Sandkasten kopiert und dort einmal
# unter node:22-bookworm-slim (v22.23.2, ABI 127) und einmal unter
# node:24-bookworm-slim (v24.20.0, ABI 137) geoeffnet. Unter 22 laedt sie
# ("laedt sauber" als Gegenprobe, damit ein stilles Nichts nicht als Erfolg
# durchgeht), unter 24 bricht sie mit "The module … was compiled against a
# different Node.js version … NODE_MODULE_VERSION 127. This version of Node.js
# requires NODE_MODULE_VERSION 137". Der ORDNER ist dabei unveraendert da —
# `[ -d … ]` haette "alles gut" gesagt, und das Gate waere dauerhaft rot
# gewesen, bis sich jemand per SSH einloggt. Genau der Zustand, gegen den dieser
# Block ueberhaupt gebaut wurde.
#
# WER DAS NACHSTELLT, NEHME EIN glibc-ABBILD, KEIN alpine. Mit node:22-alpine /
# node:24-alpine bricht die Datei unter BEIDEN Fassungen, aber aus einem anderen
# Grund ("Error relocating … fcntl64: symbol not found") — alpine ist musl, der
# Bau-Server glibc. Das sieht wie der ABI-Befund aus, ist aber die libc, und
# beide Fassungen rot beweist gar nichts. (Produktion baut das Modul IM
# alpine-Abbild, also gegen musl; dieser Sandkasten misst die Datei des
# Bau-Servers.)
#
# UND WARUM DIE PROBE EINE DATENBANK OEFFNET UND NICHT NUR `require` RUFT — das
# ist die eigentliche Lehre, und sie ist teuer bezahlt: beim Umstieg 24 -> 22 in
# 1577 stand hier als erste Fassung ein blosses `node -e "require('…')"`. Die
# Probe war GRUEN, waehrend das Modul fuer die falsche ABI gebaut war.
# Nachgemessen mit einem Haken an `process.dlopen`: nach `require()` sind es
# **0** dlopen-Aufrufe, erst `new Database(":memory:")` laedt die Binaerdatei
# (dann 1). better-sqlite3 zieht sie also erst beim ersten Oeffnen. Eine
# `require`-Probe haette denselben blinden Fleck gehabt wie `[ -d … ]`, nur
# besser getarnt — sie SIEHT aus wie eine Ladeprobe. Der Ausdruck unten macht
# das, was die Laeufe darunter auch tun.
#
# Die Probe kostet 38-52 ms (5 Messungen auf dem Bau-Server) und beantwortet
# die Frage, um die es wirklich geht:
# koennen die Laeufe darunter dieses Modul benutzen? Sie deckt "fehlt",
# "falsche ABI", "Binaerdatei kaputt" und jeden vierten Grund ab, den heute noch
# niemand kennt.
#
# ALLE DREI SONDEN NEBENEINANDER GEMESSEN, auf dem Bau-Server (02.09.2026,
# Node 22.23.2), jeder Mutant vor dem Ablesen als im Baum stehend belegt
# (Dateigroesse bzw. Existenz). GEMESSEN WURDE AN EINER KOPIE unter /tmp, NICHT
# im geteilten Checkout /root/Aregoland: die Mutanten zerstoeren die
# Binaerdatei, und dort haetten sie jeden anderen Platz mitgerissen. Wer das
# nachstellt, kopiere den node_modules-Baum ebenfalls erst weg.
#
#   Zustand                          [ -d ] (alt)  require() (Entwurf)  diese Probe
#   heil                    (5x)     GRUEN         GRUEN                GRUEN
#   Binaerdatei zerstoert   (3x)     GRUEN         GRUEN                ROT
#   Binaerdatei ganz weg    (3x)     GRUEN         GRUEN                ROT
#   zurueckgelegt           (3x)     GRUEN         GRUEN                GRUEN
#
# `[ -d … ]` sagt selbst dann "alles gut", wenn die Binaerdatei GAR NICHT MEHR DA
# ist — der Ordner steht ja. Und `require()` sagt dasselbe. Nur die Probe, die
# eine Datenbank oeffnet, sieht es.
#
# DIE FUNKTION SELBST, alle drei Wege einzeln durchgefahren (Bau-Server,
# Sandkasten-Kopie): heil -> kommt nach 40 ms zurueck, OHNE npm ci (der Weg, den
# jeder Gate-Lauf nimmt; ein Block, der jedes Mal neu installiert, ist der Fehler
# von damals bei `ws`). Binaerdatei zerstoert -> meldet, installiert neu, Modul
# laedt danach wieder. Nicht heilbar (Probe auf ein Paket, das npm ci nicht
# hinlegt) -> Meldung mit ✗ und exit 1, kein stilles Weiterlaufen.
#
# Der Probe-Ausdruck steht ABSICHTLICH an der Aufrufstelle und nicht als Vorgabe
# in der Funktion: wer ein drittes natives Paket hinzunimmt, muss sich dann
# ueberlegen, welcher Ausdruck es WIRKLICH laedt — statt eine Vorgabe zu erben,
# die fuer sein Paket nichts anfasst.
ensure_native_dep() {  # <ordner> <paket> <js-ausdruck, der das Modul WIRKLICH laedt>
  local dir="$1" pkg="$2" probe="$3"
  if ( cd "$dir" && node -e "$probe" ) >/dev/null 2>&1; then
    return 0
  fi
  echo "→ $dir/node_modules: '$pkg' ist nicht benutzbar — installiere neu (npm ci) ..."
  ( cd "$dir" && node -e "$probe" ) 2>&1 | sed 's/^/     /' | head -4 || true
  ( cd "$dir" && rm -rf node_modules && npm ci )
  # Nach dem Heilen noch einmal fragen. Ohne diese zweite Probe liefe ein
  # `npm ci`, das zwar durchlaeuft, aber wieder eine unpassende Binaerdatei
  # hinlegt, still weiter — und der Befund kaeme erst Minuten spaeter als
  # Fehlermeldung aus einem Test, der mit der Ursache nichts zu tun hat.
  ( cd "$dir" && node -e "$probe" ) >/dev/null 2>&1 || {
    echo ""
    echo "  ✗ $dir/node_modules: '$pkg' ist auch nach 'npm ci' nicht benutzbar."
    echo "    Meldung:"
    ( cd "$dir" && node -e "$probe" ) 2>&1 | sed 's/^/      /' | head -6 || true
    echo "    Steht dort NODE_MODULE_VERSION, passt die gebaute Binaerdatei nicht zur"
    echo "    laufenden Node-Fassung — dann ist die Ursache oben in Phase 0 zu sehen"
    echo "    (tests/node-major-guard.sh)."
    exit 1
  }
}

ensure_native_dep signaling-server better-sqlite3 'new (require("better-sqlite3"))(":memory:")'

# Einordnung jeder Server-Tabelle und -Spalte in die Art.-15-Auskunft
# (Deckblatt 1550b), dazu die Anwesenheit einer Fixture je exportierender
# Tabelle (1550d).
#
# Anlass A20: Dreimal hat EIN vergessener Eintrag in `EXPORT_TABELLEN`
# (signaling-server/account-export.js) den GANZEN Deploy angehalten — Fehler #82
# (`device_suspension`), #98 (`al_id_swap_orders`, der Befund blieb 14 Commits
# unsichtbar), #102 (`space_domains` + `public_space_urls.art`, drei Commits
# standen hintereinander). Der Waechter selbst ist richtig und bleibt: er ist der
# Ersatz fuer `SELECT *`, mit dem frueher jede neue Spalte ungeprueft den Server
# verliess (S12 — unmoeglich machen statt verbieten). Falsch war, WO er stand.
#
# Er lag als Punkt 1 in `account-export-scope.smoke.mjs` und damit in Phase 1b,
# hinter ~117 Server-Smokes: der Befund stand nach Sekunden fest und kam nach
# Minuten heraus, und bis dahin hielt er die Arbeit ALLER anderen Deckblaetter
# auf. Nach der dritten Reparatur an derselben Stelle wird die Bauform geaendert
# statt noch ein Riegel gesetzt — der Lauf steht jetzt hier, und die Punkte 1a-1d
# sind aus dem Smoke heraus (eine einzige Definition, keine zwei Fassungen, die
# auseinanderlaufen).
#
# Dazu die zweite Schaerfe aus 1538: der Smoke brach beim ERSTEN Fund ab
# (`assertEq` wirft), also sah niemand die fehlende SPALTE hinter der fehlenden
# TABELLE — wer nur den gemeldeten Namen eintrug, pushte in dasselbe rote Gate
# zurueck. Dieser Lauf sammelt alle Luecken und nennt zu jeder fehlenden Tabelle
# ihre echten Spalten samt der drei Eintragsformen zum Einsetzen. Aus einem
# stehenden Deploy wird ein Einfuegen.
#
# WARUM ER TROTZ DES AUFNAHME-KRITERIUMS OBEN HIER STEHT: Phase 0 sagt von sich
# "weder Server noch Browser, unter einer Sekunde". Dieser Lauf bootet den
# Signaling-Server auf eine leere Wegwerf-Datenbank (~2 s) und bricht damit den
# WORTLAUT. Er trifft den ZWECK — Sekunden statt Minuten, deterministisch,
# fail-fast — und es gibt keine zweite Quelle fuer das Schema: es entsteht in
# `initDb()` (49 CREATE-TABLE-Bloecke plus Migrationen). Eine Muster-Suche im
# Quelltext waere die Sorte Pruefung, die beim naechsten Umbau still falsch wird.
# Steht hier ausdruecklich, statt still unterlaufen zu werden — sonst liest der
# Naechste oben eine Regel, die nicht mehr stimmt.
#
# ZWEI FRAGEN IN EINEM LAUF (1550d). Seit es je exportierender Tabelle eine
# Fixture gibt (`signaling-server/account-export-fixtures.mjs`), heisst "neue
# Tabelle" zweierlei: einordnen UND Fixture schreiben. Die ANWESENHEIT der
# Fixture ist eine statische Frage — kein Seed, keine Sekunde extra —, also
# gehoert sie hierhin und nicht in Phase 1b: sonst faellt das eine nach Sekunden
# auf und das andere erst hinter ~117 Smokes, und der Stau waere derselbe, nur
# an einer neuen Stelle. OB die Fixture-Zeile dann wirklich herauskommt, misst
# der langsame Lauf `signaling-server/account-export-wo.smoke.mjs` (Phase 1b per
# Glob): die eigene Zeile muss in der Auskunft stehen, die eines FREMDEN Kontos
# nicht. Ein Ort fuer "was fehlt noch", ein Ort fuer "stimmt es auch".
#
# Gemessen vor dem Eintragen (01.09.2026): 10 Laeufe gegen den heilen Stand ->
# 10x gruen, 0x falsch-rot, langsamster Lauf 2188 ms.
#
# Gegen kaputte Staende (je eine Mutation in account-export.js, danach
# zurueckgedreht, jeder Mutant 10x, und jeder Mutant VOR dem Lesen des
# Ergebnisses als im Baum stehend belegt) -> 10/10 rot bei allen sechs, jedes Mal
# mit der erwarteten Meldung: Tabelle aus EXPORT_TABELLEN entfernt; erfundene
# Tabelle eingetragen; Spalte aus `spalten` entfernt; erfundene Spalte
# eingetragen; `weggelassen`-Grund geleert; und der 1538-Fall selbst — fehlende
# Tabelle UND fehlende Spalte zugleich, gemeldet als "2 Lücken" in EINEM Block.
#
# Drei Gegenproben eigens dafuer, dass ein leeres Ergebnis nie als Entwarnung
# durchgeht (0 Funde koennen auch heissen: nichts gemessen):
#   * Server startet gar nicht -> rot, "Server beim Start beendet".
#   * Datenbank gelesen, aber leer -> rot, "es wurde nichts gemessen".
#   * `initDb()` hinter `server.listen` geschoben (der Lauf haengt sonst an einer
#     Reihenfolge, die hier niemand erzwingt) -> 3/3 gruen, weil er auf zwei
#     gleiche, nicht leere Schema-Lesungen wartet. Ohne diese Wartezeit 3/3
#     Abbruch an einer Datenbank-Datei, die es noch gar nicht gab.
#
# Der Fixture-Teil (1550d), gleiche Methode, jeder Mutant 5x und vorher als im
# Baum stehend belegt: eine Fixture aus `account-export-fixtures.mjs` entfernt
# -> 5/5 rot hier in Phase 0 ("keine brauchbare Fixture", mit fertigem
# Eintrags-Geruest), und 5/5 rot im wo-Smoke, der dann abbricht statt die
# Tabelle still zu ueberspringen. Eine uebersprungene Tabelle saehe aus wie eine
# gepruefte.
node signaling-server/account-export-scope-guard.mjs || phase0_rot $? $LINENO

trap - EXIT
if [ "${#PHASE0_ROT[@]}" -gt 0 ]; then
  phase0_urteil ende
  exit 1
fi
echo "Phase 0 gruen."
if [ "$GATE_NUR_PHASE0" = 1 ]; then
  echo "[gate-nur-phase0] ende — Phase 0 gruen; Phase 1, 1b und 2 NICHT gefahren."
  exit 0
fi

# ── Phase 1: Smoke-Tests (Node/tsx, deterministisch, schnell) ────────────────
# Logik-Ebene der vier Ablaeufe ohne Browser. Laeuft vor dem Browser-Lauf →
# bricht der billige, 100% verlaessliche Teil, sparen wir uns den teuren
# Browser-Lauf (fail-fast).
#
# VORAUSSETZUNG, seit die Spiegel-Tests umgestellt sind (Deckblatt 1257): diese
# Tests importieren ECHTE Module aus `src/` — sie brauchen darum `node_modules`.
# Hier laeuft das Gate im Haupt-Checkout, wo es liegt. Ein ARBEITSORDNER bringt
# seines seit 1567 selbst mit (AL installiert beim Anlegen, siehe
# server/arbeitsordnerPakete.ts im AL-Repo) — von Hand installieren muss nur
# noch, wer sich SELBST eine Buehne baut:
#     pnpm install --frozen-lockfile      # 5,2 s frisch, 3,2 s wenn alles liegt
#
# NICHT `ln -sfn /root/Aregoland/node_modules node_modules`. Der Link
# funktioniert zunaechst, aber Phase 0 dieses Skripts beginnt mit
# `pnpm install --frozen-lockfile` (s.o.) — und pnpm folgt dem Link und schreibt
# die Pakete des GETEILTEN Checkouts neu, in dem der Bau-Server unter dem
# Build-Lock arbeitet. Gemessen an Deckblatt 1253: im Protokoll stand
# `Recreating /root/Aregoland/node_modules`. Am 02.09.2026 ist es trotzdem
# wieder passiert (1567) — ein Verbot im Kommentar ist kein Schutz (S12).
# Deshalb steht der Satz jetzt nicht mehr allein da: die Wache in Phase 0 bricht
# ab, bevor durch einen Symlink hindurch installiert wird. (`node_modules` ist
# gitignored, wandert also so oder so nicht in den Commit.)
#
# WO DIE BUEHNE LIEGEN SOLL — und warum `/tmp` die schlechtere Wahl ist
# (gemessen 02.09.2026 auf der AL-Maschine, ganzer Aregoland-Baum):
#   * Unter `/root`, also auf demselben Dateisystem wie der pnpm-Speicher
#     (/root/.local/share/pnpm/store/v10): pnpm verlinkt hart. Der Speicher
#     allein 440 MB, mit einer Buehne 460 MB, mit zweien 481 MB — jede Buehne
#     kostet also rund 20 MB.
#   * Unter `/tmp`: ein anderes Dateisystem als der Speicher. Ueber die Grenze
#     gibt es keine Hardlinks, also legt pnpm dort einen ZWEITEN Speicher an
#     (`/tmp/.pnpm-store`, 422 MB) und verlinkt aus dem. Jede weitere Buehne
#     kostet dann auch nur ~4 MB — der Preis ist nicht die Buehne, sondern die
#     einmalige Kopie eines Speichers, der schon woanders liegt.
#   * Tempo ist KEIN Unterschied: 5,0 s hier wie dort.
# Kurz: eine Buehne neben dem Speicher kostet 20 MB, dieselbe Buehne in `/tmp`
# kostet 422 MB. Der Symlink spart gegenueber der ersten Variante nichts, was den
# Ausfall aller Plaetze wert waere.
#
# HIER STAND BIS 1792 „das ist tmpfs, also RAM" und daraus „422 MB RAM". Auf der
# AL-Maschine, an der 2026-09-02 gemessen wurde, stimmt das; auf dem BAU-SERVER,
# von dem dieses Skript handelt, kosten dieselben 422 MB PLATTE — also genau die
# Ressource, die am 08.09.2026 ausgegangen ist (1792, Forgejo-Aufgabe 11675).
# Die Zahlen bleiben, das Etikett war falsch.
#
# ZWEI VERSCHIEDENE Abbrueche, beide `ERR_MODULE_NOT_FOUND` — der Specifier in
# der Meldung sagt, welcher:
#   * ein PAKETNAME (`Cannot find package 'lucide-react' imported from
#     src/app/lib/spaces-domain.ts`) → `node_modules` fehlt, s.o.
#   * `@/app/...` → der Alias geht, aber seine ZIEL-Datei fehlt; fast immer ein
#     gemischter Baum (Modul-Fassung von `main` in einen aelteren Stand kopiert).
#     `tsx` loest den Alias sauber auf; zeigt die Zuordnung ins Leere, faellt
#     Node auf die Paket-Aufloesung zurueck und `@/app` steht als vermeintlicher
#     Paketname in der Meldung.
# Vorher liefen diese Tests in jedem leeren Ordner — weil sie NULL Zeilen
# App-Code importierten und darum auch nichts belegten (S7).
SMOKE_TESTS=(
  # ZUERST, weil eine Sekunde und die Ursache im Klartext: laesst sich das
  # Push-/Signaling-Fundament ueberhaupt OHNE Fenster laden? Faellt das um, stirbt
  # nicht dieser Test, sondern irgendein voellig unbeteiligter Smoke-Test tief in
  # seiner Import-Kette mit `window is not defined` — die Phase bricht ab, bevor
  # eine Testzeile lief, und die rote Meldung zeigt auf die falsche Datei. Genau so
  # lag der Deploy fest, als `spaces-domain` neu auf `app-helpers`/`crypto` zeigte
  # und damit die Push-Module in `space-access-notify.smoke.mjs` zog.
  tests/module-load-no-window.smoke.mjs
  # GLEICH DANACH, aus demselben Grund eine Ebene tiefer: misst dieser Lauf
  #        ueberhaupt den EIGENEN Code? Ein Playwright-Lauf darf nie auf dem
  #        geteilten Port 5173 messen. Jeder Checkout, der kein verknuepfter
  #        Worktree ist, beansprucht diesen Port — und das ist von innen nicht
  #        reparierbar: eine Hand-Kopie des Repos ist vom Original nicht zu
  #        unterscheiden. Genau so ging Fehler #108 aus: auf dem Bau-Server lag
  #        `/root/buehne-1292` mit einem Dev-Server auf 5173, das Gate nahm ihn,
  #        assert-own-dev-server.ts brach richtig ab — Deploy fuer ALLE gestoppt,
  #        ein Commit blieb liegen, und an der App war nichts. Seitdem leitet ein
  #        Lauf seinen Port ab wie ein Worktree (dev-server.ts).
  #        Geprueft wird die BEZIEHUNG zwischen den Vergaben gegen echte Ordner,
  #        nicht eine feste Zahl und kein Bezeichner — ein durchgehendes
  #        Umbenennen laesst den Waechter gruen (nachgemessen).
  #        GEMESSEN gegen b311c21f, auf dem Bau-Server (Node v22.23.2, wo das
  #        Gate laeuft) und hier: je 5 von 5 gruen am heilen Stand. Faengt er den
  #        Rueckfall? 5 Mutanten, alle rot: Test-Port wieder 5173; webServer.env
  #        entfernt; env ersetzt statt ergaenzt (PATH weg); dem Kind den
  #        Menschen-Port gesagt; baseURL zurueck auf den Menschen-Port. Der
  #        sechste — alles durchgehend umbenannt — blieb absichtlich gruen.
  tests/dev-server-port.smoke.mjs
  # KATALOG-REGEL 1 (FSK-Stufen): wer die Stufe nicht hat, sieht die Funktion GAR
  #        NICHT — kein gesperrter Knopf, kein ausgegrautes Feld, kein Hinweistext.
  #        Anlass: dieselbe Bauform blieb in DREI Durchlaeufen dreimal uebrig
  #        („Mein Code", „Kontakt hinzufuegen", abgespaltene Profile), jedes Mal
  #        erst beim Nachschauen gefunden. Ein vierter Durchlauf von Hand bringt
  #        nichts — der naechste muss beim Bauen anschlagen. Positiv-Liste statt
  #        Muster-Alarm: jeder Treffer steht mit Grund im Test, also null
  #        Fehlalarme. Rein rechnerisch, kein Browser (<1 s). Gegenprobe vor dem
  #        Eintragen (beide rot, danach zurueckgedreht): Text „erst ab 18 Jahren"
  #        in de.json eingeschleust -> A rot; `disabled={!canCreateProfile}`
  #        wiederhergestellt -> B rot.
  tests/fsk-no-age-hints.smoke.mjs
  # VERWALTER-BESTAETIGUNG beim Verknuepfen (1353d): Die Bitte eines Kindes reist
  #        ueber den BLINDEN Inbox-Relay — in `inbox:<id>` kann jeder schreiben,
  #        der Server prueft dort nichts. Was auf dem Verwalter-Geraet als „Kind
  #        moechte sich verknuepfen" erscheint, entscheidet darum allein das
  #        Empfangs-Gate; ein „Bestaetigen"-Knopf unter einer erfundenen Kennung
  #        waere genau die Falle, die 1353d schliessen soll. Der Server-Riegel
  #        (zwei Unterschriften) haengt in Phase 1b (`child-link-auth.smoke.mjs`),
  #        hier steht die Empfangsseite. Reine Rechnung, kein Browser, kein Netz
  #        (<1 s). Gemessen vor dem Eintragen: 10 Laeufe gegen den heilen Stand ->
  #        10x gruen, 0x falsch-rot. Gegen kaputte Staende (je eine Zeile aus
  #        `acceptIncomingChildLinkRequest` entfernt, danach zurueckgedreht): ohne
  #        `isKeySelfCertifying` -> rot (fremder Schluessel unter fremder
  #        Kennung); ohne `parentId !== myDeviceId` -> rot (mitgehoerte Bitte an
  #        einen anderen Verwalter).
  #        1357 kommt der EINMAL-TEIL dazu: Die Bestaetigung allein verlegte den
  #        Schutz auf die Aufmerksamkeit eines Menschen, der beliebig oft „moechte
  #        dein Kind werden" wegtippen muss — die Verwalter-Kennung ist kein
  #        Geheimnis, jeder Kontakt hat sie liegen. Jetzt kommt nur durch, wer den
  #        gezeigten Code wirklich vor sich hatte, und nur einmal. Erneut gemessen
  #        vor dem Eintragen: 10 Laeufe gegen den heilen Stand -> 10x gruen, 0x
  #        falsch-rot. Gegen kaputte Staende: `claimChildLinkTicket`-Zeile
  #        entfernt -> genau 2 Faelle rot (erfundener Teil, verbrauchter Teil bei
  #        einem anderen Kind); Einmal-Teil aus `childLinkSignedData` genommen ->
  #        8 Faelle rot (die Bindung an die Unterschrift).
  #        1357j haengt die SCHREIBWEISE dazu: Beide Haelften des Codes sind Hex,
  #        also derselbe Wert in Gross wie in Klein — die App las ihn aber
  #        buchstabengetreu weiter und schickte die Bitte an `inbox:<GROSS>`, wo
  #        niemand zuhoert. Angenommen, abgeschickt, nie angekommen. Trifft jedes
  #        Kind mit Feststelltaste, und das ist der Weg fuer Kinder ohne Kamera
  #        (Support #84). Gemessen: 10 Laeufe heil -> 10x gruen. Die drei Teile des
  #        Fixes haengen nicht aneinander, jeder wird einzeln rot — je 2 Faelle,
  #        wenn `withCanonicalStamp`, `canonicalDeviceId` oder das Kleinschreiben
  #        des Einmal-Teils herausgenommen wird.
  #        1357i haelt dazu fest, welche Server-Absagen ENDGUELTIG sind und die
  #        wartende Bitte wegraeumen (`link_ticket_required`, `link_request_spent`,
  #        `timestamp_expired`, `child_is_adult`) — und dass jede davon ihren
  #        eigenen Text bekommt statt des generischen „versuche es noch einmal".
  #        Eine liegengebliebene endgueltige Absage ist ein Knopf, der bis zu 24 h
  #        dasteht und jedes Mal scheitert. Gemessen: die Zeile aus der
  #        Endgueltig-Liste genommen -> 1 rot; den `case` aus
  #        `childLinkErrorMessage` genommen -> 1 rot.
  #        1357p haelt die zwei Zeitstempel-Codes auseinander: `timestamp_expired`
  #        meint das ALTER der Bitte, `guardian_timestamp_expired` die UHR des
  #        bestaetigenden Geraets. Ein gemeinsamer Text schickte den Verwalter mit
  #        falscher Uhr im Kreis (neuer Code, gleiche Uhr, gleiche Meldung) — und
  #        der Uhr-Fall ist als einziger NICHT endgueltig, die Bitte bleibt stehen.
  #        Gemessen: beide wieder zusammengelegt -> 1 rot.
  tests/child-link-request-gate.smoke.mjs
  # DER EINMAL-TEIL AM VOLLEN SPEICHER (1589) — die Schwester des Eintrags
  #        darueber, und der Fall, den Aras als „Nun versuche ich es zu scannen
  #        und passiert nichts" gemeldet hat (Support #122). `issueChildLinkTicket`
  #        legt den Teil ab und gab ihn bis 1589 auch dann zurueck, wenn der
  #        Speicher das ABGELEHNT hatte — das Ergebnis des Schreibens fiel auf den
  #        Boden. Der Verwalter zeigte dann einen QR, den sein eigenes Geraet nie
  #        wiedererkennt: das Kind scannt, unterschreibt, sieht „warte auf
  #        Bestaetigung", und beim Verwalter faellt die Bitte stumm durch
  #        (`claimChildLinkTicket`) — stumm ist dort ABSICHT (**S12**). Kein
  #        Hinweis auf keiner der beiden Seiten, und das fuer immer. Ein „Ja" der
  #        App, das nicht wahr ist (**P16**).
  #        Dazu die zweite Haelfte: `readAll` las am Nachhol-Brett vorbei
  #        (`localStorage.getItem` statt `readLocal`), also half auch das
  #        Wiederholen aus `local-store.ts` (1445) nicht — der Teil war weg,
  #        obwohl der Mensch laengst Platz geschaffen hatte.
  #        Reine Rechnung, kein Browser, kein Netz, kein fetch (<1 s).
  #        GEMESSEN vor dem Eintragen, und zwar DORT, WO DAS GATE LAEUFT
  #        (/root/Aregoland auf dem App-Server, node v24.14.1, Stand 0ebf9073):
  #        5 Laeufe heil -> 5x gruen, 0x falsch rot; Mutant `readLocal` ->
  #        `localStorage.getItem` dort -> rot (Fall C2). Lokal zusaetzlich je 10
  #        Laeufe: heil 10x gruen; Mutant `readLocal` -> 10x rot, GENAU C2;
  #        Mutant `stored: true` fest -> 10x rot, GENAU B1+C1. Zwei Mutanten,
  #        drei verschiedene Halte.
  tests/child-link-ticket-speicher.smoke.mjs
  # AUSWAHL-LISTEN, die der Nutzer selbst fuellt (0 App Module.md 0.1.32,
  #        "Waehlen und Verwalten trennen"): die Dauer-Vorschlaege am Termin sind
  #        die erste Umsetzung der Regel. Die Liste haengt seither an ZWEI Stellen
  #        — der Termin-Editor liest sie, die Kalender-Einstellungen pflegen sie.
  #        Genau dort geht es leise kaputt: legt die eine Seite etwas an, das die
  #        andere nicht sieht, faellt das beim Klicken nie auf. Reine Kern-Logik,
  #        kein Browser -> unter 1 s. Gegenprobe vor dem Eintragen: try/catch beim
  #        Lesen entfernt -> Test wirft, zurueckgedreht -> gruen.
  tests/duration-presets.smoke.mjs
  # VIDEO PICKEN (2067): Gruppen-Chat und Momente. Der Chat bot kein video/*
  #        an, und ein Video mit leerem MIME (Android-Picker) fiel in den Foto-
  #        Zweig. Kein Browser -> unter 1 s. Gegenprobe: video/* aus accept
  #        entfernt -> rot; Endungs-Rueckfall abgeschaltet -> rot.
  tests/picked-file-type.smoke.mjs
  # UEBERTRAGUNGS-SCHLEUSE (894, 0 App Module.md 0.21): die EINE Stelle, die
  #        entscheidet, welche laufende Uebertragung als Naechstes ein Stueck
  #        senden darf und wie schnell. Bricht der Vorrang, kommt das Chat-Foto
  #        trotzdem an — nur eben erst nach der Sicherung; bricht die Drossel,
  #        belegt die Wolke wieder die ganze Leitung. Beides sieht man einer
  #        Datei nicht an. Geprueft wird die Schleuse selbst (mit gestellter Uhr,
  #        also ohne echtes Warten) UND die Verdrahtung: ein echter Upload des
  #        Wolke-Motors weicht einem Haus-Anhang zurueck. Kein Browser, kein
  #        Netz -> unter 1 s. Gegenprobe vor dem Eintragen: `pass.bytes()` im
  #        Motor entfernt -> der Verdrahtungs-Teil rot, zurueckgedreht -> gruen.
  tests/transfer-gate.smoke.mjs
  # ERINNERUNGEN OHNE SERVER (5.7): Die Erinnerung wird auf dem Geraet geplant
  #        und ausgeloest — sie muss im Flugmodus kommen, und beim Server darf
  #        dafuer nichts liegen. Beides haengt an zwei stillen Entscheidungen:
  #        WAS in die eigene App-Huelle gespiegelt wird (daraus stellt sie ihre
  #        Wecker — spiegelt sie nichts, klingelt nichts) und OB dieses Geraet
  #        seine Zeitpunkte noch beim Server hinterlegt. Beide Fehler sind
  #        unsichtbar: nichts stuerzt ab, es kommt nur nie eine Erinnerung, bzw.
  #        beim Server bleibt eine Spur liegen. Rein rechnerisch, kein Browser
  #        (~1 s). Gegenprobe vor dem Eintragen (jedes Mal rot): Spiegel bei
  #        ausgeschaltetem Titel-Schalter wieder auf leere Liste -> "Plan wird
  #        TROTZDEM gespiegelt" rot; nativeLocal in needsServerSchedule ignoriert
  #        -> "Huelle weckt selbst -> NICHTS beim Server" rot.
  tests/reminder-local.smoke.mjs
  # ERINNERUNGS-ABGLEICH OHNE STURM (5.7, Deckblatt 1243): Jeder Wechsel auf
  #        `hidden` gleicht mit Absicht SOFORT ab (kein Debounce, der Tab kann
  #        gleich weg sein). Ohne Untergrenze wurde daraus ein Sturm, sobald die
  #        Sichtbarkeit flattert (Berechtigungs-Dialog, Teilen-Blatt, Bildschirm
  #        an/aus): im Mitschnitt zu Support #108 dutzende POST /push/reminders
  #        in 35 s, fast alle mit 429 — unser Server sperrte unsere eigene App
  #        aus, und das trifft dann den EINEN Abgleich, der wirklich etwas Neues
  #        zu sagen hat. Zwei Bremsen, beide still regressierbar: das Gedaechtnis
  #        fuer den zuletzt gesendeten Satz und die Mindestpause des sofortigen
  #        Weges. Die Gegen-Falle steckt im Gedaechtnis: Der ERSTE leere
  #        Raeum-Satz („Push aus") muss durch, sonst weckt der Server weiter.
  #        Rein rechnerisch, kein Browser (~1 s). Gegenprobe vor dem Eintragen
  #        (jedes Mal rot, zurueckgedreht gruen): erster Satz nicht mehr
  #        bedingungslos -> „ERSTE leere Raeum-Satz" + Verdrahtung rot;
  #        Gedaechtnis nach Fehlschlag nicht geloescht -> „nach einer Abweisung
  #        wird erneut versucht" rot; Nachlauf bei jedem Wechsel neu aufgezogen
  #        -> „Nachlauf steht schon" rot; Unterdrueckung ganz weg (alter Zustand)
  #        -> „derselbe Satz kurz danach" + „20 weitere Wechsel" rot.
  tests/reminder-sync-storm.smoke.mjs
  # ERSATZ-BLOCK: DIE RECHNUNG DAHINTER (5.10.3, Deckblatt 1064) — an EINER
  #        Stelle wird entschieden, ob an einem Urlaubs-Tag ein Loch klafft oder
  #        ein anderer Block im Fenster steht (block-substitute.ts). An ihr
  #        haengen fuenf Teile: Tagesraster, Nicht-stoeren, Slot-Auswahl,
  #        Erinnerungen und der .ics-Export. Jeder Rueckfall dort ist unsichtbar
  #        — nichts stuerzt ab, es steht nur wieder nichts da, das Handy bleibt
  #        bei der falschen Klingel-Regel, oder im ausgelieferten Kalender fehlt
  #        genau die Woche, die die App zeigt (die Serie des Originals laesst
  #        diese Tage per EXDATE aus). Geprueft: Fenster vom Original + Regeln
  #        vom Ersatz, kein Durchgriff eigener Wochentage/Zeiten, keine Ketten,
  #        keine Selbst-Vertretung, toter Verweis (Block geloescht) faellt sauber
  #        auf "Loch" zurueck, das Aufraeumen beim Loeschen laesst unbeteiligte
  #        Bloecke unangetastet (sonst stempelt der Sync sie grundlos neu), plus
  #        .ics und Nicht-stoeren am echten Ergebnis. Rein rechnerisch, kein
  #        Browser (~1 s). Gegenprobe vor dem Eintragen (jedes Mal rot,
  #        zurueckgedreht gruen): Uhrzeit-Uebernahme vom Original entfernt ->
  #        "Uhrzeit kommt vom Original" rot; die Ersatz-Eintraege aus dem
  #        .ics-Export genommen -> vier Punkte rot; Nicht-stoeren wieder vom
  #        Original statt vom Ersatz gelesen -> drei Punkte rot.
  tests/block-substitute.smoke.mjs
  # RAUSWURF: UNTERSCHRIFT UND RAEUMEN (6.98/6.99, Deckblatt 1197) — nach einem
  #        Rauswurf raeumt das Geraet des Betroffenen die Haus-Daten selbst weg.
  #        Traegt zwei Sachen, die still regressieren koennen: (1) die
  #        Rauswurf-Mitteilung ist UNTERSCHRIEBEN — gefaelscht, fuer ein fremdes
  #        Haus, ueber ein fremdes Geraet, von einem Nicht-Berechtigten oder
  #        vorausdatiert darf sie NICHTS loeschen (Aras hat den Fern-Loeschbefehl
  #        in 1131q verworfen; tragbar ist die Sache nur wegen der Unterschrift).
  #        (2) das Raeumen erwischt jeden Haus-Topf einzeln, waehrend ein zweites
  #        Haus unangetastet bleibt. Rein rechnerisch, kein Browser (~10 s).
  #        Gegenprobe vor dem Eintragen (jedes Mal rot, zurueckgedreht gruen):
  #        Warteschlange der Raum-Aufgaben aus dem Raeumen genommen -> drei
  #        Punkte rot; sie schluesselweise statt eintragsweise geloescht (der
  #        naive Fix) -> "die des anderen Hauses im SELBEN Paar-Raum" rot.
  tests/space-removal.smoke.mjs
  # GRUENDER-ANKER SCHLUCKT NICHTS MEHR (6.112, Deckblatt 1525 Schritt B) — der
  #        Anker (`POST /spaces/:id/subscription`) ist der EINE Aufruf, mit dem
  #        der Server festhaelt, wem ein Haus gehoert; auch ein Haus, das nie im
  #        Verzeichnis steht, geht ihn. Er lief in
  #        `initSpaceSubscription(...).catch(() => {})`: scheiterte er, stand das
  #        Haus fertig auf dem Schirm, waehrend es auf dem Server keinem oder
  #        jemand anderem gehoerte — der Bestohlene merkte nichts (Befund 1273,
  #        gemessen 1267: 20 fremde Kennungen in 64 ms besetzt, keine abgelehnt).
  #        Das ist die leise Sorte: nichts stuerzt ab, nichts wird rot, und der
  #        Gruender erfaehrt es erst, wenn eine Einladung nicht traegt.
  #        Festgenagelt wird: (1) JEDER Ausgang wird unterschieden und abgelegt —
  #        ohne die Trennung kann P14 nicht erfuellt sein, denn wer nicht weiss
  #        WARUM, kann nicht sagen wer es aufloest (der Mensch bei Uhr/Stufe, wir
  #        bei „gehoert einem anderen"). `fremd` wird dabei POSITIV erkannt: es
  #        ist der einzige Grund ohne Knopf und der einzige, der einen Diebstahl
  #        behauptet, also darf es nicht der Rest-Topf fuer jedes 403 sein (A17).
  #        (2) Der Hinweis ist ein ZUSTAND: `firstAt` bleibt stehen, `attempts`
  #        zaehlt, ein Erfolg raeumt weg — aber auch nur dann (P16). (3) Er
  #        ueberlebt das Haus nicht; er laesst sich mit Absicht nicht wegtippen,
  #        also muss ihn der Raeum-Weg mitnehmen, sonst steht ein Haus fuer immer
  #        in der Liste, das es nicht mehr gibt. (4) Ein Erfolg glaubt dem 200
  #        nicht blind, sondern liest die `gruender_id` der Antwort — sonst haenge
  #        die ganze Zusicherung an EINEM Riegel, dem 403 am Server.
  #        Rein rechnerisch, kein Browser, kein Netz, kein Server.
  #        WAS ER NICHT MISST (steht auch im Kopf der Datei): die ANZEIGE-Haelfte.
  #        Karte, Listen-Zeichen, Gruender-Schranke, `RETRY_HELPS` und die fuenf
  #        Wiederhol-Anlaesse in `SpacesScreen` sind NICHT gedeckt — wer eine
  #        davon entfernt, bleibt hier gruen. Gedeckt ist der Topf und der eine
  #        Aufruf.
  #        Gemessen vor dem Eintragen: 30 Laeufe gegen den heilen Stand -> 30x
  #        gruen (30 Pruefpunkte), 0x falsch-rot, 4,1 s im Leerlauf / bis 9,9 s
  #        unter Last.
  #        Gegenprobe vor dem Eintragen — 14 Mutanten, jeder einzeln
  #        zurueckgedreht, jeder mit Beleg dass er im Baum stand, jeder 3 von 3
  #        Laeufen rot mit gleicher Zahl, danach byte-gleich wiederhergestellt:
  #        `catch` gibt wieder stumm auf -> 2 rot; `!res.ok` legt nichts ab -> 9;
  #        Erfolg prueft den genannten Gruender nicht -> 1; 403-Rest wieder auf
  #        `fremd` -> 2; 403 `fsk_zu_niedrig` nicht erkannt -> 1; alle 401 auf
  #        `abgelehnt` -> 1; Erfolg raeumt nicht weg -> 1; nicht-Objekt-Antwort
  #        gilt als Erfolg -> 1; `firstAt` jedes Mal neu -> 1; `attempts` zaehlt
  #        nicht -> 2; Topf haelt nur EINEN Eintrag -> 5; `read()` liest roh am
  #        `localStorage` -> 1; `clearSpaceAnchorFailure` aus `space-purge.ts`
  #        raus -> 1; `melden()` schweigt -> 2. Kein toter Mutant.
  tests/haus-anker-gescheitert.smoke.mjs
  # HAUS-KENNUNG BINDET AN IHREN GRUENDER (6.113, Deckblatt 1525 Schritt C) — fuer
  #        ein Haus, von dem der Server noch nie gehoert hatte, wurde der ERSTE
  #        Anrufer zum Gruender, auch fuer eine Kennung, zu der es noch gar kein
  #        Haus gab. Die Kennung war `space-<Zeitstempel in Basis 36>`, also im
  #        Voraus ausrechenbar: 20 Kennungen in 64 ms besetzt, keine abgelehnt
  #        (Tester 1267); der echte Gruender stand danach mit 403 vor seinem
  #        eigenen Haus. Aus derselben Eigenschaft kam ein zweiter Zugriff: 2435
  #        geratene Kennungen je Sekunde, 0 abgewiesen — ein sauberer
  #        Existenz-Melder fuer PRIVATE Haeuser (1535). Seither traegt die Kennung
  #        ihren Gruender (`space-<32 Hex Zufall>-<24 Hex Marker>`); kennt der
  #        Server ein Haus nicht, muss sie zum NACHGEWIESENEN Anrufer passen
  #        (S12: unmoeglich statt verboten, S17: Behauptungen zaehlen nicht).
  #        WARUM DIESER LAUF IN `tests/` STEHT und nicht bei den Server-Smokes:
  #        die kanonische Zeichenkette wird auf BEIDEN Seiten getrennt
  #        zusammengesetzt (`src/app/lib/space-id.ts` und `server.js`). Ein
  #        Zeichen Unterschied, und kein einziges neu gegruendetes Haus kaeme mehr
  #        durch den Anker, waehrend beide Dateien fuer sich gelesen richtig
  #        aussehen — genau das war fast passiert, weil die zwei gleichnamigen
  #        `deviceIdHex`-Helfer verschiedene Schreibweisen liefern (Client klein,
  #        Server GROSS). Ein Lauf mit eigenem Test-Helfer merkte davon nichts;
  #        dieser nimmt die ECHTE App-Funktion gegen einen ECHTEN Server (Muster
  #        von `space-socket-auth.smoke.mjs`, darum kuratiert und nicht im
  #        Phase-1b-Glob).
  #        Gemessen vor dem Eintragen: 30 Laeufe gegen den heilen Stand -> 30x
  #        gruen (19 Pruefpunkte), 0x falsch-rot, langsamster Lauf 4,8 s.
  #        Gegenprobe — 8 Mutanten, jeder einzeln zurueckgedreht, jeder 3 von 3
  #        Laeufen rot mit gleicher Zahl, danach byte-gleich wiederhergestellt:
  #        Anker-Riegel raus -> 8 rot; Verzeichnis-Riegel raus -> 1; `spaceIdBindsTo`
  #        sagt immer ja -> 7; Server hasht GROSS statt klein -> 7; Marker auf 20
  #        statt 24 Hex -> 7; Server-Form nimmt auch die Bestands-Form -> 1;
  #        Client hasht ohne Namensraum -> 7; Client nimmt 4 statt 16 Byte Zufall
  #        -> 9. Kein toter Mutant — der sechste war beim ersten Anlauf einer und
  #        hat eine echte Luecke gezeigt: es fehlte die Pruefung, dass der Server
  #        die volle BREITE verlangt (eine Kennung mit kurzem Zufall und richtigem
  #        Marker zeigt auf ihren Gruender und ist trotzdem aufzaehlbar).
  tests/haus-kennung-bindung.smoke.mjs
  # GRUPPE ENTFERNEN LAESST NICHTS LIEGEN (11.26, Deckblatt 1188) — eine Gruppe
  #        zu entfernen heisst: sie geht bei MIR weg, auf allen meinen Geraeten.
  #        Daran haengen dreizehn Toepfe (Meta, Mitglieder, Chat-Eintrag,
  #        Verlauf, Momente, Pinnwand, Abstimmungen, Kosten, Budget,
  #        Wer-bringt-was, Bereichs-Schalter, Gruppen-Einstellung, Entwuerfe)
  #        plus sechs Leitungs-Outboxen. Jeder vergessene Topf ist unsichtbar:
  #        die Karte ist weg, die Daten liegen weiter da (R6) — und ein
  #        vergessener Outbox-Eintrag schickt beim naechsten Reconnect Inhalte
  #        einer Gruppe nach, die es hier nicht mehr gibt. Der umgekehrte Fehler
  #        ist genauso still: ein zu breiter Filter nimmt eine ANDERE Gruppe mit,
  #        darum liegen im Test zwei Gruppen im selben Speicher und in derselben
  #        Leitung. Ein neuer Pro-Gruppen-Topf, den niemand in die Raeumung
  #        eintraegt, faellt hier NICHT auf — er muss beim Bauen mitgedacht
  #        werden; was der Test haelt, ist der Bestand. Geprueft wird zusaetzlich
  #        die Reihenfolge (das `left`-Event sieht die Mitglieder-Liste noch) und
  #        der Zweitgeraet-Weg (Raeumung ohne Stammdaten). Rein rechnerisch, kein
  #        Browser (~0,5 s). Gegenprobe vor dem Eintragen: den Pinnwand-Griff aus
  #        purgeGroupContentLocal entfernt -> drei Punkte rot, zurueckgedreht
  #        gruen.
  tests/group-teardown.smoke.mjs
  # KREIS-AUSTRITT RAEUMT DIE PAAR-RAUM-WARTESCHLANGEN (1875f) — eine
  # Warteschlange endet mit der Beziehung, der sie dient. Ein Kreis-Beitrag
  # wartet unter der Geraete-Kennung JEDES Mitglieds (Paar-Raum), nicht unter der
  # Kreis-Kennung; `clearChatLocal(groupId)` kam dort nie hin. Gemessen blieben
  # nach dem Austritt Kreis-Text im Topf, Kreis-Datei und ein Momente-Rueckzug
  # liegen, ueber die Loesch-Notiz eines Schwestergeraets dazu die
  # Kreis-Ereignisse — ohne jede Frist (R6). Jetzt geraeumt ueber beide Wege, mit
  # GEGENRICHTUNG: zweiter Kreis mit derselben Person ganz, 1:1-Text und direkte
  # Datei an sie bleiben, das eigene `left` bleibt, wo nichts wartete entsteht
  # nichts; der Umzug-Pfad (`purgeGroupContentLocal`) raeumt sie nicht.
  # Rein rechnerisch, kein Browser, kein Netz (<5 s).
  # Gegenproben vor dem Eintragen (jeder Mutant erst im Baum belegt, danach
  # zurueckgedreht und wieder gruen gesehen): Austritt ohne Paar-Raum-Raeumung
  # -> 3 rot; Haken zurueck auf purgeGroupContentLocal -> 5 rot; Kreis-Text aller
  # Kreise geraeumt -> 3 rot; Ereignisse nach dem Einreihen des left geraeumt ->
  # 1 rot; jeder Momente-Rueckzug geraeumt -> 3 rot.
  tests/circle-exit-queues.smoke.mjs
  # DER AUSTRITT VERLAESST DAS GERAET (11.26/11.38, Deckblatt 1484) — „Gruppe
  #        entfernen" raeumte sauber auf und schickte NICHTS. Niemand in der
  #        Gruppe erfuhr, dass jemand gegangen ist; der Ausgetretene stand bei
  #        allen weiter drin, bekam weiter alles, und seine App tat so, als sei
  #        es geschehen (**P16**, **P14**). Ursache war eine Reihenfolge:
  #        `removeGroupForMe` raeumt die Mitglieder-Liste in der Zeile nach dem
  #        Versand ab, und der Versand las seine Empfaenger erst NACH seinem
  #        ersten `await` — also aus der schon geleerten Liste. Dieselbe Wurzel
  #        traf den Rauswurf: „du bist raus" ging an eine Liste, in der der
  #        Betroffene nicht mehr stand, und genau er ging leer aus.
  #
  #        WARUM DAS INS NETZ GEHOERT: der Bruch ist beim Klicken UNSICHTBAR.
  #        Die Karte verschwindet, alles fuehlt sich erledigt an — falsch wird
  #        es erst auf dem Geraet des ANDEREN, und das sieht niemand beim
  #        Testen. Der alte Prueflauf (`group-teardown.smoke.mjs`) blieb dabei
  #        gruen: sein Rueckruf liest synchron, der echte hinter einem `await`
  #        — er hat sich die guenstige Reihenfolge selbst hingelegt. Darum misst
  #        dieser Lauf den ECHTEN Fanout (`group-fanout.ts`, seit 1484 aus
  #        `App.tsx` herausgezogen, damit er importierbar ist), echten Speicher
  #        und die echte Outbox; nachgestellt ist nur die Leitung.
  #
  #        Zwei Richtungen, die zusammen gehoeren und einzeln in die Irre
  #        fuehren: das `left` muss NACH dem Aufraeumen in der Outbox landen
  #        (wer den Versand „sauberer" abwartet, parkt es davor und
  #        `removeGroupEventPendingForGroup` loescht es gleich wieder), und das
  #        Aufraeumen selbst muss weiter wirken (sonst bleiben die
  #        Geister-Einladungen aus 541a liegen). Gemessen wird darum beides am
  #        selben Speicher: aelteres Wartendes weg, frisches `left` da.
  #        Rein rechnerisch, kein Browser (~4 s, davon das meiste tsx-Start).
  #
  #        NICHT gefangen und darum als Anker gehalten: dass jemand die
  #        Fanout-Funktion `async` macht und die Lese-Zeile oben stehen laesst.
  #        Das ist heute gleichwertig (ein `async`-Rumpf laeuft bis zum ersten
  #        `await` synchron) und morgen die offene Tuer — Verhalten kann das
  #        nicht unterscheiden. Ebenso die Huelle in `App.tsx`, die dieser Lauf
  #        nicht ausfuehren kann. Jeder Anker hat eine Gegenprobe daneben, damit
  #        „kein Treffer" nicht bloss ein Tippfehler ist.
  #
  #        Verlaesslichkeit gemessen (nicht geschaetzt): heiler Stand 24 von 24
  #        Laeufen gruen, 0 falsch-rot, langsamster Lauf 3925 ms; dazu 12 Laeufe
  #        unter Last (8 Rechen-Schleifen auf 4 Kernen, load average 5 bis 12)
  #        -> ebenfalls 12 von 12 gruen, langsamster 7979 ms. Im heilen Zustand
  #        38 ok, 0 fail.
  #        Gegen kaputte Staende (jeder Mutant zuerst als im Baum stehend
  #        belegt, danach zurueckgedreht): Stand vor 1484 (Empfaenger erst nach
  #        dem await) -> 13 rot; `removeGroupForMe` wartet auf den Fanout (der
  #        „saubere" Weg) -> 6 rot; `leaveGroup` raeumt nicht mehr -> 1 rot;
  #        nicht Erreichte werden nicht geparkt -> 1 rot; Einladung ohne
  #        Mitgliederliste -> 1 rot; Fanout-Funktion `async` -> 3 rot; Huelle in
  #        `App.tsx` wieder `async` mit `await` davor -> 1 rot.
  tests/group-leave-fanout.smoke.mjs
  # BEREICHS-SCHALTER + MEINE REIHENFOLGE (11.17 / 1325): der Speicher-Kern
  #        hinter der Gruppen-Karte — welche Bereiche sie zeigt (an ODER mit
  #        Inhalt, UND nicht persoenlich ausgeblendet), die LWW-Uebernahme des
  #        geteilten Schalter-Stands, die Pending-Outbox und seit 1325 MEINE
  #        Reihenfolge. Lief bisher nur als npm-Skript (`test:group-areas`) und
  #        damit in keinem Workflow — genau die Sorte Prueflauf, die unbemerkt
  #        verrottet. Rein rechnerisch, kein Browser (~1 s).
  #
  #        Was er haelt und von Hand nicht zu sehen ist: eine Reihenfolge, die
  #        vor einem neuen Bereich gespeichert wurde, darf ihn nicht aus der
  #        Liste kippen (er haengt kanonisch hinten an) — sonst verschwindet ein
  #        spaeter gebauter Bereich bei jedem, der einmal sortiert hat, und
  #        niemand findet den Grund. Dazu: der Standard wird NICHT gespeichert
  #        (ein Zug hin und zurueck laesst keinen toten Stand liegen, gemessen
  #        am WERT, nicht an der Schluessel-Existenz), unbekannte Schluessel
  #        fliegen raus statt die Liste zu vergiften, und der eigene Austritt
  #        raeumt die Reihenfolge mit (R6, dieselbe Stelle wie group-teardown).
  #
  #        Verlaesslichkeit gemessen: 20 von 20 Laeufen gruen (deterministisch,
  #        keine Zeitfenster, kein Browser). Gegenprobe vor dem Eintragen (jede
  #        Mutation einzeln, Rest heil, danach zurueckgedreht): das kanonische
  #        Anhaengen in `groupAreaOrder` entfernt -> 5 Punkte rot;
  #        `visibleGroupAreas` wieder auf `GROUP_AREA_KEYS` -> 2 rot; den
  #        Standard doch speichern -> 1 rot; `removeGroupAreaState` raeumt die
  #        Reihenfolge nicht mehr -> 2 rot. Im heilen Zustand 42 ok, 0 fail.
  tests/group-areas.smoke.mjs
  # STUNDENPLAN JE GRUPPE (11.28): Ein Plan je Kind, geteilt mit der Gruppe —
  #        Zeitraster + Eintraege in EINEM P2P-Paket, gemerged pro Feld, pro
  #        Raster-Zeile und pro Eintrag per LWW. Warum das ins Gate gehoert:
  #        der Merge ist die einzige Stelle, an der zwei Geraete denselben Plan
  #        gleichzeitig aendern, und ein Fehler dort faellt beim Klicken NIE
  #        auf — er zeigt sich erst, wenn Oma und Vater am selben Tag etwas
  #        eintragen und einer davon still verschwindet. Dazu die Raeumung beim
  #        Gruppen-Austritt (R6): ein liegengebliebener Stundenplan ist genau
  #        das, was am meisten ueber ein Kind erzaehlt. Rein rechnerisch, ohne
  #        Browser (~1 s).
  #
  #        Verlaesslichkeit gemessen: heiler Stand 0 von 24 Laeufen rot
  #        (55 ok). Gegenprobe vor dem Eintragen, 20 Mutationen einzeln, Rest
  #        heil, danach zurueckgedreht — ALLE 20 rot. Die schaerfsten:
  #        Eintrag-LWW ausgehebelt -> 1 rot; Raster-LWW ausgehebelt -> 1 rot;
  #        Wochentag-Pruefung im Struktur-Schutz entfernt -> 1 rot; geaenderte
  #        Raster-Zeile ohne neuen Stempel -> 1 rot; weggenommene Raster-Zeile
  #        hart geloescht statt markiert -> 1 rot; `applyToSubject` greift auf
  #        FREMDE Faecher -> 1 rot; dieselbe Zelle wird nicht wiedergefunden
  #        (Doppel-Eintrag) -> 4 rot; Teardown raeumt ALLE Gruppen weg -> 3 rot;
  #        Teardown laesst die Outboxen stehen -> 2 rot.
  #
  #        Eine Stelle im Test wartet 2 ms: die Stempel kommen aus `new Date()`,
  #        und ohne die Wartezeit laege das Anlegen in DERSELBEN Millisekunde
  #        wie das Aendern — die Pruefung „bekommt einen neuen Stempel" ginge
  #        dann auch dann durch, wenn der Code gar keinen setzte. Genau diese
  #        Mutation ist damit gefangen (ohne die Wartezeit war sie gruen).
  #
  #        DREI QUELLEN (Schritt I): 22 weitere Mutationen einzeln, alle 22 rot
  #        — Wochentag-Umrechnung Haus(1=Mo) -> hier(0=Mo) weg; Lehrkraft/Raum
  #        reisen ohne Schalter mit (R6); Ausfall nicht uebernommen; Kennungen
  #        gewuerfelt statt aus Haus+Stunde abgeleitet (je Zeile und Stunde);
  #        Neu-Holen stempelt alles neu; Gestrichenes hart geloescht; die
  #        Zeitraster-Maske fasst fremde Zeilen an (2); eine Haus-Stunde ist von
  #        hier aus aenderbar bzw. streichbar; `wirksameQuelle` ohne Rueckfall;
  #        `bringForDay` ignoriert den Tag; Bild-Stempel am Plan fehlt;
  #        `sanitizeDays`/`sanitizeImage` ohne Pruefung; Tage als Block statt je
  #        Tag gemergt; Herkunfts-Filter im Leser weg; `eigeneSlots` = alle
  #        Zeilen; `zeigtRaster` immer wahr.
  #
  #        Auch hier eine 2-ms-Stelle, und sie ist NICHT dieselbe: zwischen
  #        Holen und Nachholen. Ohne sie fielen beide in dieselbe Millisekunde,
  #        und die Mutation „stempelt beim Neu-Holen alles neu" war gruen — sie
  #        ist es nachweislich gewesen, bevor die Wartezeit dazukam.
  #
  #        PACK-LISTE (Schritt J): 125 Pruefungen gesamt, 0 von 24 Laeufen rot.
  #        9 weitere Mutationen einzeln, alle 9 rot — Tag beim Lesen bzw. beim
  #        Schreiben ignoriert; Abhaken legt doppelt an; Haekchen nicht
  #        wegnehmbar; Haekchen gelten planuebergreifend; Austritt laesst sie
  #        liegen bzw. raeumt ALLE weg (auch fremde Gruppen); kaputter Speicher
  #        wirft; Haekchen landet IM Plan.
  #
  #        Die wichtigste ist die letzte: das Haekchen darf NIE im Plan stehen
  #        und nie im Fanout (**P9**) — es gehoert dem, der es setzt, und
  #        niemandem sonst. Geprueft wird beides einzeln, der gespeicherte Plan
  #        UND was `announceTimetablePlan` traegt.
  tests/group-timetable.smoke.mjs
  # PC-APP IM HINTERGRUND (5.7 / 0.13): Die zwei Schalter („mit dem PC starten",
  #        „X schiebt in den Hintergrund") leben an ZWEI Stellen — Oberflaeche
  #        (TypeScript) und Huelle (Rust, die sie speichert und beim
  #        Betriebssystem durchsetzt). Laufen die auseinander, faellt es beim
  #        Klicken NIE auf: andere Feldnamen -> die gespeicherte Datei passt
  #        nicht mehr, beide Schalter fallen bei jedem Start still auf die
  #        Vorgabe zurueck und der Autostart-Wunsch ist weg; andere Vorgabe ->
  #        die Seite zeigt etwas anderes, als die App vor dem ersten Speichern
  #        tut. Rein rechnerisch, ohne Browser und ohne Rust-Bau (~1 s).
  #        Gegenprobe vor dem Eintragen (jedes Mal rot): serde-camelCase am
  #        Behavior-Typ entfernt -> „Huelle speichert die Felder in camelCase"
  #        rot; apply_autostart aus dem Start entfernt -> „Autostart wird beim
  #        Start nachgezogen" rot.
  tests/desktop-background-parity.smoke.mjs
  # ERINNERUNGEN, FAELLIG-LOGIK (5.7) — HIER RAUS, mit Absicht (1257au).
  #        Hier stand `tests/reminder-due-logic.smoke.mjs`. Der Test hat die
  #        Kotlin-Rechnung NACHGEBAUT und damit nur seine eigene Kopie geprueft:
  #        keine Aenderung an `RemindersStore.kt` konnte ihn rot machen. Im Gate
  #        sah er trotzdem wie Deckung aus — schlimmer als kein Test (S7).
  #        Den ECHTEN Pruefer gibt es jetzt, und er laeuft dort, wo dieser Code
  #        einen Menschen erreicht: im Release-Bau. `desktop/android-release.sh`
  #        Schritt 5b ruft `./gradlew :tauri-plugin-aregolandnative:pruefeFaellig\
  #        Rechnung` gegen das echte `ReminderDueLogic` (16 Pruefungen; Gegenproben
  #        siehe dort). Ins Gate kann er nicht: Gradle und Kotlin lagen hier nur
  #        als Bau-Abfall in ~/.gradle/caches, und ein Pruefer, der mit dem
  #        naechsten Aufraeumen verschwindet, waere derselbe Fehler eine Ebene
  #        hoeher.
  # HILFE-VERWEIS (0 App Module.md 0.1.34): loest die dauersichtbaren Erklaer-Boxen
  #        ab — die Erklaerung steht nur noch in der Anleitung, die Seite zeigt
  #        bloss hin. Damit haengt jede Erklaerung an einem Ziel, das leise
  #        wegbrechen kann: wird eine Ueberschrift in Bedienung/ umbenannt oder
  #        eine Datei nicht in public/bedienung gespiegelt, landet der Nutzer
  #        stumm am Dateianfang statt im Kapitel — beim Klicken faellt das nie
  #        auf. Der Test prueft jeden gebauten Verweis gegen die echte Anleitung.
  #        Gegenprobe vor dem Eintragen: erfundenes Kapitel im Verweis -> rot,
  #        Touch-Ziel entfernt -> rot, zurueckgedreht -> gruen.
  tests/help-link.smoke.mjs
  # QR-LESER (992b) — seit 992b lesen wir QR-Codes selbst (qr-detect.ts findet
  #        den Code im Kamerabild, qr-decode.ts macht Text daraus, qr-scanner.ts
  #        haelt die Kamera). Benutzt wird das beim Kontakt-Koppeln und beim
  #        Kind-Verknuepfen — also da, wo eine falsch gelesene Kennung den
  #        FALSCHEN Menschen ins Adressbuch holt. Der Lauf zeichnet die Codes
  #        selbst als Bildpunkte (Rauschen, schwacher Kontrast, ungleiches
  #        Licht, gedreht, schraeg gehalten) und prueft neben "wird gelesen, was
  #        dasteht" vor allem die Gegenrichtung: bei schwerem Schaden MUSS
  #        nichts herauskommen statt etwas Falsches (300 Durchgaenge). Ein
  #        Fehlschlag kostet nur ein Kamerabild, eine Falschlesung nicht.
  #        Gegenprobe vor dem Eintragen (je einzeln gebrochen, jedes Mal rot) —
  #        das sind genau die drei Fehler, die beim Bauen wirklich drin waren:
  #        (a) Vorzeichen im Kreuzprodukt der Ecken-Zuordnung gedreht, dann wird
  #        das Raster an der Diagonalen gespiegelt gelesen; (b) Modulgroesse aus
  #        den Bildzeilen statt entlang der Verbindungslinie, dann ist ein
  #        gedrehter Code um das Wurzel-Zwei-fache falsch vermessen; (c) die
  #        Form-Pruefung der Ausricht-Marke ausgehaengt, dann verbiegt ein
  #        zufaelliges Datenmuster die Entzerrung.
  tests/qr-decode.smoke.mjs
  # KALENDER-DATEIEN (992c) — seit 992c zerlegen wir .ics-Dateien selbst
  #        (ics-parse.ts). So eine Datei kommt von AUSSEN, aus Google, Outlook,
  #        Apple oder irgendeinem Server: ungepruefte Eingabe. Der Lauf deckt
  #        beide Seiten ab — wird richtig gelesen, was drinsteht (umgebrochene
  #        Zeilen, maskierte Zeichen, Ganztags, Dauer statt Ende, Wecker im
  #        Termin, Zeitzonen-Bloecke), UND bleibt der Leser an kaputten Dateien
  #        heil (keine Ausnahme, kein Haengenbleiben, 3000 Termine in
  #        Millisekunden).
  #        Gegenprobe vor dem Eintragen (je einzeln gebrochen, jedes Mal rot):
  #        umgebrochene Zeilen nicht mehr zusammengesetzt (jeder laengere Titel
  #        zerfaellt); Verschachtelung ignoriert (die DESCRIPTION des Weckers
  #        ueberschreibt die des Termins); Maskierung nicht aufgeloest ("Schule\,
  #        Aula" bleibt mit Rueckstrich stehen).
  tests/ics-parse.smoke.mjs
  # BEDIENUNG IN DER APP AKTUELL (888e) — die Kapitel liegen als Markdown in
  #        public/bedienung, gelesen wird aber der beim Bauen erzeugte,
  #        git-getrackte Index (src/app/data/bedienung-index.generated.ts). Wer
  #        ein Kapitel spiegelt und NICHT baut, committet eine App, die weiter
  #        den alten Text ausliefert — und es sieht niemand, weil beide
  #        Markdown-Dateien ja stimmen. Genau die Bruchart, wegen der das
  #        Tagebuch-Kapitel die App monatelang nie erreicht hat (780). Der
  #        Schritt davor (KZ-Doku → public/bedienung) haengt an
  #        bedienung-tagebuch.spec.ts, der nur auf der KZ-Box laufen kann;
  #        dieser hier deckt den zweiten Schritt und laeuft ueberall.
  #        Gegenprobe: Kapitel-Text geaendert, nicht gebaut -> rot.
  tests/bedienung-index-aktuell.smoke.mjs
  # ERZEUGTE DATEIEN VOLLZAEHLIG REGISTRIERT (1737) — `scripts/erzeugte-dateien.json`
  #        ist die Liste, aus der von AUSSEN gerechnet wird: nach einem Rebase
  #        bessert AL genau die Erzeugnisse nach, deren Eingaben von der anderen
  #        Seite hereingekommen sind. Der Fall dahinter: aendern ZWEI Deckblaetter
  #        dieselbe Eingabe, bauen beide und committen beide ihr Erzeugnis, nimmt
  #        der Rebase EINE der beiden Fassungen — ohne Konflikt und ohne ein Wort,
  #        weil aus git-Sicht nur eine Seite die Datei angefasst hat (gemessen
  #        07.09.2026: 11 von 27 Sprachen um 255/256 Byte daneben). Eine von Hand
  #        gepflegte Liste ist beim dritten Mal unvollstaendig, und die Luecke ist
  #        still: das nicht eingetragene Erzeugnis wird einfach nie nachgebessert.
  #        Der Riegel sitzt DARUM hier, wo die Dateien entstehen — AL kann diese
  #        Frage nicht stellen, es sieht die Datei erst, wenn sie schon falsch auf
  #        main liegt (S12).
  #        Er prueft NUR die Vollzaehligkeit, nicht die Aktualitaet — die messen
  #        die beiden Wachen darueber, und dass jede davon hier im Gate haengt,
  #        prueft er mit.
  #        Gegenprobe: eine getrackte *.generated.* ohne Eintrag -> rot (auf dem
  #        Bau-Server gemessen, Node v22.23.2).
  tests/erzeugte-dateien-registriert.smoke.mjs
  # AL-ID-REGELN, DIE OEFFENTLICHE SEITE (1342fb) — `aregoland.eu/al-id-regeln`.
  #        Der Link, der bei Startnext unter jedem der fuenf Dankeschoens steht:
  #        wer dort klickt, hat noch kein Konto, die Hilfe IN der App erreicht
  #        ihn also nicht. Die Seite ist ERZEUGT, aus dem Bedienungs-Kapitel —
  #        sie kann darum nicht wegdriften, aber sie kann an vier Stellen
  #        auseinanderfallen, und jede davon ist still: Abschnitt umbenannt
  #        (Seite leer), nginx-Block weg (der Pfad faellt in den
  #        Kuerzel-Rueckfall und liefert „Diese Seite existiert nicht" mit HTTP
  #        200 — genau der Impressum-Fehler aus 1420), Kuerzel nicht gesperrt
  #        (ein Haus `al-id-regeln` bekaeme eine tote Adresse), Plugin nicht
  #        registriert oder zu spaet in der Liste.
  #        Netzlos, datenbankfrei, unter einer Sekunde.
  #        Gemessen, je Rueckfall einzeln eingebaut: Plugin raus 5 von 5 rot;
  #        Plugin hinter oeffentlicheSeiteDevPlugin 5 von 5; nginx-Block weg
  #        5 von 5; aus RESERVED_URL_SLUGS raus 5 von 5; aus SHADOWED_URL_SLUGS
  #        raus 5 von 5; Abschnitt umbenannt 5 von 5; Escaping raus 5 von 5;
  #        Waechter gegen unbekannte Markdown-Formen raus 5 von 5. Heiler Stand
  #        10 von 10 gruen, kein Flackern.
  #        Der zweite davon fing ZUERST NICHT (0 von 5): die Pruefung suchte
  #        `alIdRegelnSeitePlugin()` in der ganzen Datei und traf die
  #        Funktionsdefinition statt den Listen-Eintrag — der Vergleich war
  #        immer wahr. Sie sieht jetzt nur die Plugin-Liste an.
  tests/al-id-regeln-seite.smoke.mjs
  # NUTZUNGSBEDINGUNGEN (1718, DSA Art. 14) — in der Hilfe der App UND
  #        erzeugt unter `aregoland.eu/nutzungsbedingungen`. Beide Fassungen
  #        lesen EINEN Aufbau (src/app/lib/terms-of-service.ts) und die Texte
  #        spaces.officialTerms* — still kaputt geht es darum an den Naehten:
  #        ein Schluessel fehlt in de.json (roher Name in der App), ein neuer
  #        Absatz steht in de.json, aber in keinem Aufbau (in keiner Fassung zu
  #        sehen), eine Auszeichnung, die die Seite nicht kennt, nginx-Block
  #        weg, Kuerzel nicht gesperrt, Plugin nicht registriert.
  #        Netzlos, datenbankfrei, unter einer Sekunde.
  #        Gegenprobe, je einzeln eingebaut: Absatz aus dem Aufbau gestrichen
  #        -> rot; try_files in aregoland.conf verbogen -> rot; aus
  #        SHADOWED_URL_SLUGS raus -> rot; <i> statt <b> in de.json -> rot.
  #        Heiler Stand 29 von 29 gruen.
  tests/nutzungsbedingungen-seite.smoke.mjs
  # PREIS-AUSSAGEN (Grundsatz P15, seit 1290): Aregoland wird VERKAUFT — ein
  #        Preis in Euro ist richtig und wird nicht mehr beanstandet. Der Test
  #        haelt die drei Saetze fest, die P15 zieht: keine Zusage in die
  #        Zukunft ("bleibt kostenlos"), keine pauschale Gratis-Behauptung ueber
  #        Aregoland, kein Betrag in einer ausgedachten Einheit. Das ist genau
  #        die Sorte, die im Alltag zurueckkriecht: ein freundlicher Halbsatz
  #        rutscht in einen neuen Text, faellt keinem auf und steht dann als
  #        Versprechen in der App, das spaeter zurueckgenommen werden muesste.
  #        Bis 1290 bewachte er den entfallenen P8 und verbot JEDE
  #        Preis-Wendung; Ausnahme-Praefixe und die Pruefung auf
  #        PAY_ENFORCEMENT_ENABLED === false sind damit weg — die Haus-Abo-Texte
  #        laufen jetzt durch den normalen Scan, egal ob die Durchsetzung an
  #        oder aus ist. Das ist strenger, nicht lockerer: der Waechter wirkt
  #        durchgehend statt nur im Umschalt-Moment.
  #        Der Quell-Scan hat KEINE feste Datei-Liste mehr (vorher zwei
  #        Bildschirme, ein neuer Kauf-Schirm waere ungeprueft dazugekommen);
  #        dazu Schluessel-Paritaet und Euro-Kopplung ueber alle 27 Sprachen —
  #        so traegt die Regel in jede Sprache, ohne 27 Wortlisten zu raten.
  #        Gegenprobe vor dem Eintragen (1290c, 11 Mutanten je 5 Laeufe, gegen
  #        f5a317a6): je ein Mutant pro Halt 5 von 5 rot, jeder an SEINEM Halt
  #        (die drei Regeln einzeln, damit das ODER nicht die Zuordnung
  #        verwischt). Dazu zwei Mutanten, die GRUEN bleiben MUESSEN: ein
  #        i18n-Schluessel durchgaengig umbenannt (der Test zeigt auf
  #        Zusicherungen, nicht auf Namen) und sechs erlaubte Saetze
  #        ("Menschen und Geld kosten nichts", "Ein Monat kostet 1 EUR",
  #        "1 Punkt pro Aufgabe") — beide 0 von 5 rot.
  tests/no-price-claims.smoke.mjs
  # LIVE-REGION (1745d, Card 0.1.13 / 0.1.64, **R5**) — an announcement that
  #        would stay silent when it appears does not get through. A live
  #        region is only read out if it stands in the tree BEFORE its text.
  #        On the syntax tree (TypeScript compiler, not grep) the silent forms
  #        driven in the browser are sought: A mounted conditionally (also the
  #        clean building block via `&&` at the call site), C branches with a
  #        different root, E role on an expression, F `return null` beside the
  #        announcement. Announcement building blocks are found by the run
  #        ITSELF (root = LiveRegion or a fixed live role) — a new one is in
  #        without list upkeep. Exceptions stand at the place:
  #        `live-region-ok: <reason>`.
  #        CALIBRATION before it speaks about the stock: 16 rebuilt cases
  #        (B/D green, A/C/E/F red, dialog/screen not red, exception without
  #        reason red), 4 counting cases, and the ledger key must not hang on
  #        the line — otherwise it aborts. Measured once on real states:
  #        GuardianCertBanner before 1657g → C; SpaceAnchorFailureNotice
  #        (hand-built) → green; whole state f5a317a6 (before the rebuild) →
  #        175 red, among them every break driven in 1745f.
  #        WHAT IS NOT IN HERE (2238): the roleless boxes (NoticeBox/StatusCard
  #        mounted conditionally without an announcement above). Their count
  #        measures no defect, and as a cap here it stopped delivery for a
  #        ledger entry — once because the number FELL. They stand in
  #        tests/live-region-roleless.ledger.json and are checked with
  #        `--ledger` in the maintenance loop; this run only prints the count.
  tests/live-region-guard.smoke.mjs
  # ZAHLFORMEN (1023) — deutscher Einschub im fremdsprachigen Satz. i18next
  #        sucht je nach Zahl eine bestimmte Form (_one/_few/_many/_other).
  #        Unsere Texte geben nur zwei her; Deutsch und Englisch brauchen genau
  #        die zwei, Rumaenisch eine dritte fuer 2-19, Russisch/Polnisch drei,
  #        Arabisch sechs. Fehlt die gesuchte Form, faellt i18next auf Deutsch
  #        zurueck: "2 Mitglieder" mitten im rumaenischen Satz, bei den
  #        haeufigsten Texten ueberhaupt. Die leise Sorte: unsere Sprach-Tests
  #        zaehlen, ob ein Text FEHLT — hier fehlt nichts, er wird nur bei
  #        bestimmten Zahlen nicht gefunden. Der Test misst darum nicht die
  #        Dateien, sondern was t() liefert, gegen eine zweite i18next-Instanz
  #        mit den rohen Sprachdateien (= Stand vor der Reparatur).
  #        Haelt seit 1032 zusaetzlich die LETTISCHE Null-Form fest: `_zero`
  #        gilt dort als einziger der 27 Sprachen nicht nur fuer 0, sondern fuer
  #        jede Zehnerzahl plus 11-19 und 111-119 — "Nav zinu" (keine
  #        Nachrichten) stand darum bei 13 Nachrichten da. Der Eintrag ist nur
  #        aus lv.json gestrichen; dass danach der lettische endungslose Eintrag
  #        greift und NICHT die deutsche Null-Form, ist die Stelle, an der die
  #        Reparatur kippen koennte, und steht deshalb als Prueflauf drin.
  #        Gegenprobe vor dem Eintragen: Auffuellen in src/i18n/i18n.ts
  #        abgeschaltet -> rot (12 gefallen); lettische Null-Form wieder
  #        eingesetzt -> rot; lettischen endungslosen Eintrag entfernt -> rot
  #        mit deutschem Text ("13 Nachrichten"); jeweils zurueck -> gruen.
  # SPRACHE — das Nachschlagewerk selbst (src/i18n/lookup.ts + react.tsx,
  #        Eigenbau seit 991a). JEDER Text der App laeuft da durch; bricht
  #        etwas darin, steht auf irgendeiner Seite ein Kuerzel statt eines
  #        Satzes — und zwar auf genau der Seite, die gerade niemand aufhat.
  #        Die Prueflaeufe daneben messen die DATEIEN (fehlt ein Text? passt
  #        die Zahlform?), dieser misst das WERK: was `t()` liefert, gefuettert
  #        mit genau den Aufruf-Formen, die im App-Code vorkommen.
  #        Gegenprobe vor dem Eintragen (je einzeln gebrochen, jedes Mal rot):
  #        eigene Null-Form nicht mehr bevorzugt; ein nicht uebergebener Wert
  #        still geloescht statt stehengelassen; ein Zweig statt eines Textes
  #        durchgereicht; Nachschlagen rueckt den Stand vor (das haette jeden
  #        Effekt mit `t` in der Abhaengigkeits-Liste endlos laufen lassen).
  tests/i18n-lookup.smoke.mjs
  tests/plural-forms.smoke.mjs
  # FESTE ZAHL IN EINER ZAHLFORM (1032) — dasselbe Thema, anderer Fehler: in der
  #        Einzahl-Form stand die Ziffer fest im Text statt im Platzhalter
  #        ("1 Eintrag" statt "{{count}} Eintrag"). Auf Deutsch faellt das nie
  #        auf, weil die Einzahl-Form dort GENAU die 1 meint. In sechs Sprachen
  #        meint sie mehr: hr/lt/lv/ru/uk nehmen sie fuer jede Zahl auf 1 ausser
  #        11 (21, 31, 41 ...), sl fuer 1, 101, 201 — dort stand bei 21
  #        Eintraegen woertlich "1 zapis" auf dem Schirm. Auch das die leise
  #        Sorte: es fehlt nichts, der Satz ist uebersetzt und grammatisch
  #        richtig, nur die Zahl darin ist falsch. Und es waechst nach, weil die
  #        Ziffer in der deutschen Quelle steht und mit abgeschrieben wird.
  #        Der Test prueft darum dreimal: Regel 1 auf den Dateien (keine feste
  #        Ziffer in einer Zahlform, alle 27 Sprachen — faengt die Quelle, bevor
  #        sie sich verteilt), Regel 2 auf der Laufzeit (was t() liefert, zeigt
  #        keine andere Zahl als die eingegebene, 118422 Proben in ~1,5 s) und
  #        Regel 3 auf die Zahl, die GAR NICHT dasteht: eine Form, die auch fuer
  #        eine Zahl groesser 1 gilt, MUSS die Zahl nennen. Welche Formen weit
  #        sind, leitet der Test aus den CLDR-Regeln selbst ab (Intl.PluralRules)
  #        statt aus einer Sprach-Liste von Hand — und fand damit mehr als die
  #        sechs bekannten: Lettisch hat als einzige der 27 eine weite NULL-Form
  #        (_zero gilt dort fuer jede Zehnerzahl plus 11-19 und 111-119), darum
  #        sagte die App dort bei 13 Nachrichten "keine Nachrichten". Behoben,
  #        indem die Null-Form NUR aus lv.json gestrichen wurde; festgehalten in
  #        plural-forms.smoke.mjs (siehe dort). Zwei Ausnahme-Listen, je Eintrag
  #        mit Grund und je mit zwei Prueflaeufen gesichert (Begruendung da;
  #        Ausnahme nicht verwaist).
  #        Gegenprobe vor dem Eintragen (jedes Mal rot, zurueckgedreht gruen):
  #        "1 zapis" in hr.json zurueck -> Regel 1+2 rot (9 Proben:
  #        21/31/41/51/101/121/201/1001/1021); "1 Eintrag" in de.json zurueck ->
  #        Regel 1 rot, Regel 2 gruen (dort ist die Ziffer unsichtbar — genau
  #        darum braucht es die Datei-Regel); "1 Tag" in de.json zurueck ->
  #        Regel 1 rot (die Zahl steht dort im endungslosen Eintrag); Ausnahme
  #        auf einen erfundenen Schluessel gedreht -> die 7 rot UND Ausnahme als
  #        verwaist gemeldet; Begruendung geleert/gekuerzt, Zahlen-Liste geleert
  #        -> rot; beide Regel-3-Ausnahmen einzeln entfernt -> 6 bzw. 1 Verstoss;
  #        CLDR-Ableitung auf n=2 beschnitten -> die drei Selbstpruefungen rot;
  #        Platzhalter aus ru kreis.memberCount_one entfernt -> Regel 3 rot.
  tests/plural-hardcoded-number.smoke.mjs
  # DIE ZWEI PFLICHT-SEITEN (1420, Card 6.10). Impressum (Paragraf 5 DDG) und
  #       Datenschutzerklaerung (Art. 13 DSGVO) muessen ihre Angaben tragen —
  #       und die Erklaerung liegt in ZWEI unabhaengigen Fassungen, die dasselbe
  #       sagen muessen: public/datenschutz.html fuer aregoland.eu/datenschutz
  #       und der Wortschatz der App (spaces.officialPrivacy*). Bis 1420 stand
  #       an der Stelle des Verantwortlichen in BEIDEN ein Platzhalter, und ein
  #       Impressum gab es ueberhaupt nicht. Wer kuenftig nur eine Fassung
  #       anfasst, laesst die andere falsch stehen — das faellt niemandem auf,
  #       und es ist eine Rechtspflicht, kein Schoenheitsfehler.
  #       Der Deploy-Health-Check prueft, dass die Seiten LIVE ausgeliefert
  #       werden; die App-Fassung sieht er nicht. Genau die steht hier.
  #       Geprueft: beide statischen Seiten tragen Ueberschrift, Anschrift und
  #       Kontakt und keinen Platzhalter mehr; das Impressum sperrt sich nicht
  #       selbst vor Suchmaschinen aus; die Anschrift steht in ALLEN 27 Sprachen
  #       (sie wird nicht uebersetzt) und der alte Schluessel
  #       ...S1P3Placeholder ist ueberall weg; und beide Fassungen nennen
  #       dieselbe Anschrift.
  #       ACHTUNG beim Aendern: die Platzhalter-Suche laeuft Wert fuer Wert ueber
  #       das geparste JSON, NICHT ueber die Rohdatei — `[...]` steht in JSON
  #       auch um jede Liste, und ein Muster ueber den Rohtext spannt vom
  #       Listen-Anfang bis zur schliessenden Klammer. Die erste Fassung schlug
  #       genau so bei securityFaqItems an, wo gar kein Platzhalter steht.
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Platzhalter kehrt
  #       in die statische Seite zurueck -> 3 rot; Platzhalter kehrt in die
  #       App-Fassung zurueck (nur de) -> 3 rot; Kontakt-Adresse laeuft
  #       auseinander -> 1 rot; Impressum stellt sich auf noindex -> 1 rot; die
  #       zwei Fassungen nennen verschiedene Anschriften -> 2 rot. 5 von 5
  #       gefangen. Gegen den heilen Stand 22 Zusicherungen gruen, <1 s, kein
  #       Server, kein Browser, deterministisch.
  tests/rechts-seiten.smoke.mjs
  # FEHLENDER TEXT (1048) — die Gegenrichtung zu deadkeys.mjs: der Code ruft
  #        einen Schluessel, den es in de.json nicht gibt. i18next hat dafuer
  #        KEINEN Rueckfall — es zeigt den Schluesselnamen selbst. Auf dem
  #        Knopf an der Kosten-Abrechnung stand woertlich "common.undo", und die
  #        Sprachausgabe las einer blinden Nutzerin "spaces.chatSend" vor (R5).
  #        Wieder die leise Sorte: nichts stuerzt ab, nichts wird rot, kein Test
  #        schlaegt an — es faellt erst auf, wenn ein Mensch genau diesen
  #        Bildschirm anschaut. Sechs Stellen waren so ausgeliefert, drei davon,
  #        weil beim Schreiben die Sektion vertippt war (cloud.* statt
  #        spaceCloud.*): unter cloud.* rief sie nie jemand ab, darum hat die
  #        Tote-Schluessel-Messung sie sogar geloescht. Geprueft wird nur der
  #        FESTE Text — der einzelne und die Auswahl zwischen festen
  #        (t(offen ? 'a.b' : 'a.c'), 17 Stellen). GERECHNETE Schluessel bleiben
  #        draussen (t(`spaces.role_${r}`), t(meta.nameKey)): was dahinter
  #        steckt, weiss nur die Laufzeit, und ein Fehlalarm haelt hier den
  #        ganzen Deploy an. Aufrufe mit defaultValue sind ausgenommen
  #        (spaces.channelMls macht das bewusst). Laeuft in 0,4 s und liest
  #        6399 Schluessel in 591 Dateien.
  #        Gegenprobe vor dem Eintragen (jedes Mal rot, zurueckgedreht gruen):
  #        common.undo aus de.json entfernt -> rot mit Fundstelle
  #        KreisScreen.tsx:2392; Aufruf auf space.chatSend vertippt -> rot;
  #        erfundener Schluessel ohne defaultValue -> rot; EIN Zweig eines
  #        Ternaers vertippt -> rot (FamilyTab.tsx:2373). Und gruen geblieben,
  #        wo es soll: derselbe erfundene Schluessel MIT defaultValue, dessen
  #        Text eine Klammer enthaelt (":-)") -> gruen, damit ist auch das
  #        Zeichenketten-ueberspringende Klammer-Zaehlen belegt. Zuletzt die
  #        Selbstpruefung: Such-Regex verstellt -> rot ("0 Aufrufe"), sonst
  #        waere der Punkt fuer immer still gruen.
  tests/i18n-missing-keys.smoke.mjs
  # WEGWEISER ZEIGT AUF EINEN ABSCHNITT, DEN ES GIBT (1714co): Ein Satz, der den
  #        Menschen woandershin schickt ("in den Haus-Einstellungen unter X"),
  #        wird still falsch, sobald X umbenannt wird. Deckblatt 1714 hat genau
  #        das DREIMAL erzeugt — Erstellen-Assistent (1714bn), Haus-Hilfe
  #        (1714cf), zwei weitere Bedienungs-Kapitel (1714cs) — und jedes Mal hat
  #        es ein MENSCH beim Lesen gefunden, nie ein Lauf. Nichts wird rot,
  #        nichts stuerzt ab; nur gibt es die Stelle unter dem genannten Namen
  #        nicht mehr (P14, P16).
  #        Geprueft wird eine BEZIEHUNG, kein Wortlaut: der Hinweis-Text enthaelt
  #        den Abschnitts-Titel. Beide Seiten duerfen umformuliert werden, solange
  #        sie zueinander passen — sonst zeigte der Lauf auf einen Text und wuerde
  #        beim naechsten Feilen des Designers rot, ohne dass etwas kaputt ist.
  #        Reine Rechnung ueber de.json: kein Server, kein Browser, kein Netz.
  #        GEMESSEN VOR DEM EINTRAGEN, auf dem Bau-Server (Node v22.23.2, WO DAS
  #        GATE LAEUFT) und hier (v22.22.1): je gruen am heilen Stand.
  #        Faengt er den Rueckfall? Vier Mutanten, je 3 Laeufe, gegen 1e1815c6:
  #        Abschnitt auf "Schutz-Schalter beantragen" zurueckbenannt und der
  #        Wegweiser stehen gelassen (GENAU der Bruch von 1714bn) -> 3/3 rot;
  #        Wegweiser umformuliert und der Verweis dabei verloren -> 3/3 rot
  #        (beide sterben am selben Halt, der zweite ist die Gegenrichtung des
  #        ersten); Ziel-Schluessel geloescht -> 3/3 rot an der VORBEDINGUNG,
  #        ohne die alles darunter trivial waere. Der vierte musste GRUEN
  #        bleiben und blieb: beide Seiten stimmig auf "Alter & Schutz"
  #        umformuliert -> 0/3 rot.
  #        Was er NICHT misst: dass der Hinweis am Schirm erscheint und der
  #        Abschnitt dort so heisst — das hat der Pruefer in 1714ce bedient.
  tests/wegweiser-abschnitt.smoke.mjs
  # SPRACHEN NACHLADEN (888c, Card 0.30) — die App buendelt nicht mehr alle 27
  #        Sprachen vorab, sondern laedt genau die eingestellte. Drei Dinge
  #        koennen dabei still zurueckfallen, ohne dass etwas rot wird: EIN
  #        statischer `import de from './locales/de.json'` zieht die Sprache
  #        wieder ins Haupt-Stueck (die App laeuft ja, sie ist nur wieder
  #        Hunderte Kilobyte schwerer); die beim Bauen erzeugte Sprach-Liste
  #        veraltet, wenn jemand eine Datei hinzufuegt ohne zu bauen (die
  #        Sprache waere in der App schlicht nicht da); und faellt die
  #        Vervollstaendigung aus, stehen rund 800 rohe Schluesselnamen je
  #        Sprache auf dem Schirm, weil es keine Rueckfall-Sprache mehr gibt
  #        (R5 — die Sprachausgabe liest sie vor). Dazu die Ausnahme, die
  #        die Sprach-Stuecke aus dem Vorrat des Service Workers haelt.
  #        Gegenprobe vor dem Eintragen (jedes Mal rot, dann zurueckgedreht):
  #        Plugin aus vite.config.ts entfernt, Zahlform-Gruppen stumpf gefuellt
  #        (die bewusst gestrichene lettische Null-Form kaeme zurueck, Card
  #        0.26), Vorrats-Ausnahme verstellt, statischer Sprach-Import
  #        eingebaut, erzeugte Liste veraltet, Groessenangabe verfaelscht.
  tests/i18n-lazy-locales.smoke.mjs
  # AUFTEILUNG — die App laedt beim Start nicht mehr alles auf einmal (Card 0.32,
  #        Deckblatt 1059). Vorher lag alles in EINEM Stueck von 4,13 MB; jetzt
  #        haengt jeder Bildschirm an einem eigenen, dazu die Anruf-Bibliothek
  #        und der Emoji-Waehler. Faellt zurueck durch: einen statischen Import
  #        (`import SpacesScreen from …` statt lazy — holt 450 KB zurueck, und
  #        man sieht es nicht, die App laeuft ja), einen statischen livekit-/
  #        emoji-mart-Import, ein Nachladen an SCREEN_CHUNKS vorbei (dann kann
  #        der Lande-Bildschirm nicht mehr vorab geholt werden), einen
  #        ausgehaengten Bau-Waechter oder eine verdrehte Reihenfolge beim
  #        Bestimmen des Lande-Bildschirms.
  #        Die eigentliche Schranke ist der Waechter IM BAU
  #        (startPayloadGuardPlugin, vite.config.ts): nur der sieht das fertige
  #        Buendel. Diese Phase laeuft vor dem Bauen, `dist/` gibt es hier noch
  #        nicht — darum prueft der Test die Quelle plus, dass der Waechter noch
  #        eingehaengt ist.
  tests/bundle-split.smoke.mjs
  # HINTERGRUND-STUECK — Empfang, Verbindungen und Geraete-Abgleich laden nach dem
  #        ersten Bildschirm (Deckblatt 1966, Card 0.35). Was hier bricht, bricht
  #        STILL: ein Empfaenger, der sich nach dem Aufgehen der Leitung anmeldet,
  #        verliert Rahmen, die niemand vermisst; ein Ereignis vor dem Stueck ist
  #        einfach weg. Geprueft wird, dass App.tsx den Riegel spannt, bevor es das
  #        Stueck nachlaedt, dass die Reihenfolge im Stueck steht (Handler →
  #        Verbindungen → Inbox → Outbox → Geraete-Abgleich → Riegel auf), dass die
  #        Leitung den Riegel fragt, bevor sie einen Socket baut, und dass jeder
  #        fruehe Hoerer in EARLY_EVENTS steht. Gegenproben je rot: Riegel-Pruefung
  #        in der Leitung entfernt, Riegel vor dem Abgleich geoeffnet, ein Typ aus
  #        der Liste gestrichen, ein Empfangs-Hook wieder in App.tsx importiert.
  #        1966aj: der Grund eines Anrufs kommt aus den drei Stellen, an denen ein
  #        Anruf beginnt UND wartet (1:1 im Chat, Gruppe in App.tsx, Haus im
  #        Haus-Bildschirm) — keine Aufrufstelle prueft selbst, keine verwirft ihn.
  tests/background-piece.smoke.mjs
  # HINWEIS BEI ZUGEM RIEGEL — nichts liegt darueber, nichts rollt ihn weg
  #        (1966af/1966aj, Card 0.35). Aus der Quelle, nicht aus einer Liste:
  #        jede am Fenster festgemachte Flaeche (`fixed`, `inset-visible`,
  #        `inset-gate`, `position: "fixed"`) hat eine Form, die unter dem
  #        Hinweis beginnt; `inset-gate` nur an den Sperren und Update-Zwaengen,
  #        die ausserhalb von LockShield stehen; `#root`/`body` schneiden ab statt
  #        zu rollen. Gegenproben je rot: ein Anruf-Fenster zurueck auf
  #        `fixed inset-0`, `#root` zurueck auf nur `hidden`, `inset-gate` an
  #        einem Dialog.
  #        1966an: dazu die Banner-Zeile selbst — jedes app-weite Banner steht
  #        darin und keins darunter im Bildschirm-Bereich, und die Zeile traegt
  #        ihre Grenze, ihr Rollen und ihre Unterkante.
  tests/listen-notice-cover.smoke.mjs
  # DEMO-SPRACHE — der Demo-Modus stellt den laufenden Wortschatz UM, statt ihn
  #        nur in den Speicher zu schreiben. Der alte Weg (`writeLocal
  #        ("aregoland_language","de")` als Erstes im Demo-Einstieg) kam im
  #        GEBAUTEN Buendel immer zu spaet: i18n.ts legt seine Sprache beim
  #        Modul-Import fest und liegt im Stueck `unterbau`, das der Einstieg
  #        STATISCH zieht — es laeuft, ehe main.tsx seine erste eigene Zeile
  #        ausfuehrt. Auf dem Schirm standen eingedeutschte Schluessel
  #        („Weather teaser title" statt „Wetter"), `lang="en"`, kein einziges
  #        Sprach-Stueck geladen. Live gemessen und lokal am selben Stand
  #        nachgebaut; im Dev-Server tritt es NICHT auf.
  #        DARUM DIE QUELLE UND NICHT DAS VERHALTEN: Phase 2 misst den
  #        Dev-Server, und `dist/` gibt es zur Gate-Zeit noch nicht — dieselbe
  #        Lage wie beim Nachbarn darueber. Am Buendel von Hand gemessen: heil
  #        5 von 5 gruen; Umstellung ausgebaut 3 von 3 rot; zurueck auf den
  #        alten Schreibvorgang 3 von 3 rot; alles umbenannt 3 von 3 gruen.
  #        Der Quell-Lauf selbst: heil 5 von 5 gruen, VIER Mutanten rot an drei
  #        verschiedenen Halten (Modul nicht geholt, geholt aber nicht gerufen,
  #        vor der Trennung angefasst), einer muss GRUEN bleiben (Umbenennung
  #        samt `as`-Alias) — und der hat beim ersten Anlauf einen Fehler im
  #        Pruefstand selbst gefunden. Zahlen im Kopf von tests/demo-sprache.smoke.mjs.
  tests/demo-sprache.smoke.mjs
  # SELBST-UPDATER — die Schranke "nur Desktop-Huelle". `isDesktopShell()` war
  #        schlicht `isTauri()`; seit die ANDROID-Huelle auch auf Tauri laeuft,
  #        erschien die Karte "App-Aktualisierung" am Handy, wo das
  #        Updater-Plugin gar nicht eingebaut ist (#[cfg(desktop)]). Der Knopf
  #        konnte dort nur scheitern und meldete "Pruefe deine
  #        Internetverbindung" — bei bestem Netz; Aras kam so nicht an ein
  #        Update. Genau die leise Sorte: nichts wird rot, der Nutzer haengt.
  #        Gegenprobe vor dem Eintragen: Rueckfall auf reines isTauri() -> rot,
  #        zurueckgedreht -> gruen.
  tests/desktop-update-gate.smoke.mjs
  # FASSUNG IM UEBER-BILDSCHIRM (1003d): Neben der Fassungs-Zahl steht das
  #        System ("Windows v0.0.48"). Es kommt aus der Webview-Kennung — und
  #        dort meldet ANDROID ebenfalls "Linux" (Android IST Linux). Wer nur
  #        auf "Linux" prueft, beschriftet jedes Handy als Linux-Fassung, still
  #        und ohne dass etwas rot wird. Eine falsche Auskunft, der man in der
  #        Fehlersuche glaubt, ist schlimmer als gar keine.
  #        Gegenprobe vor dem Eintragen: Android-Abfangzeile raus -> rot,
  #        zurueckgedreht -> gruen.
  tests/edition-version.smoke.mjs
  # ANRUF != BENACHRICHTIGUNG (905x, Aras): Die Anruf-Anzeige hing zusaetzlich
  #        am Master-Schalter "Benachrichtigungen". Bei Kind-Konten ist der ab
  #        Werk aus -> ein gesperrtes Kind-Handy klingelte NIE, auch nicht fuer
  #        den Verwalter, und nichts wurde rot. Prueft die Trennung auf beiden
  #        Wegen (native Huelle + Service Worker) und dass Nachrichten weiter
  #        am Master haengen. Gegenprobe: pushEnabled zurueck ins Anruf-Gate
  #        -> rot.
  tests/call-not-notification.smoke.mjs
  # ANRUF-FREMDER — auf dem BROWSER-Weg klingelte jeder, der die Arego-ID kannte.
  #        Wer anrufen darf, entscheidet das Empfaenger-Geraet; der Vermittler
  #        gatet bewusst nicht nach Beziehung (er kennt keine Kontakte, S2). Am
  #        Handy hielt das seit 550q, im Browser hielt es NIEMAND: der
  #        `_t:'call'`-Zweig in sw.ts las nur `data.room` und den Anruf-Schalter.
  #        Gemessen (Tester 1652c/1654d, echter Service Worker, echte
  #        RFC-8291-Nutzlast): ein Unbeteiligter erreichte OHNE jede Behauptung
  #        "Eingehender Anruf" mit requireInteraction auf dem GESPERRTEN
  #        Bildschirm (S16) — Zeichen fuer Zeichen wie beim echten Kontakt, beim
  #        Kind mit FSK 0 ebenso — und die App zog die Leitung hoch.
  #        Der Wachter zeigt auf den VERTRAG, nicht auf Namen: er findet das Gate
  #        als "die Funktion, die das gespiegelte allowStrangers liest und die der
  #        Anruf-Zweig ruft", die Riegel in der App als "was aus native-call-gate
  #        importiert ist". Zwei konsequente Umbenennungen halten ihn gruen —
  #        sonst wuerde er bei fremden, harmlosen Umbauten rot und irgendwann
  #        weggeklickt.
  #        Gemessen gegen 9be6da92, 22 Mutanten: 20 rot, 2 absichtlich gruen,
  #        keine Luecke; 29 Pruefungen. Jede Pruefung hat einen Mutanten, der an
  #        IHR stirbt — bis auf zwei Paare, die sich einen Halt teilen (M1/M19 am
  #        "Unbeteiligter darf NICHT klingeln"). Zwei Fassungen
  #        sind an eigenen Mutanten gescheitert und wurden geschaerft — "das Gate
  #        liest rooms" ueberlebte, weil das Feld auch in der Form-Pruefung steht;
  #        gefragt wird jetzt die BEZIEHUNG (Mitgliedschaft), nicht das Vorkommen.
  #        Gruen gesehen auf v22.23.2 (Bau-Server), nicht nur auf AL.
  #        Abschnitt 6 (1785): das GRUPPEN-Klingeln fragt dasselbe Gate wie der
  #        1:1-Anruf und nicht mehr den Gruppen-Spiegel, den der Absender selbst
  #        fuellt. Gegenproben: alte Zeile zurueck -> rot, Gate raus -> rot,
  #        Gate hinter setIncomingCall -> rot.
  tests/call-stranger-gate.smoke.mjs
  # MELDUNG — eine angetippte Meldung fuehrt an ihr Ziel und meldet sich nur
  #        einmal. Zwei Regeln haengen dran, die man beide leicht wieder
  #        verliert: das grobe Nachrichten-Ziel wird REIN LOKAL zum genauen Chat
  #        geschaerft (der Weckruf ist inhaltsfrei und kann ihn nicht mitbringen),
  #        und ein schon auf dem Handy angetippter Tap wird EINMALIG eingeloest,
  #        statt in der App ein zweites Mal anzusagen. Gegenproben stehen im
  #        Kopf der Datei.
  tests/notification-open.smoke.mjs
  # MELDUNG/NATIV — dasselbe Ziel gibt es ZWEIMAL (TypeScript + Kotlin), weil der
  #        FCM-Dienst melden koennen muss, wenn die WebView gar nicht laeuft, und
  #        das Ziel nie ueber den Push kommen darf. Der Waechter haelt beide
  #        Tabellen zusammen UND prueft, dass der Tap-Intent eine EIGENE Action
  #        traegt: ohne die ist er fuer Android buchstabengleich mit "App-Symbol
  #        angetippt", es liefert den Intent nie aus und wirft das Ziel-Extra
  #        still weg (1336 — Aras landete auf der Startseite). Lief bis 1336 NUR
  #        von Hand ueber `npm run test:notification-target-parity` und damit
  #        faktisch nie; genau deshalb blieb der Fall unbemerkt. Gegenprobe:
  #        die Action-Zeile raus -> 5/5 rot, heil 5/5 gruen.
  tests/notification-target-native-parity.smoke.mjs
  # MELDUNG/GERAET — was das Geraet ueberhaupt kann, und WER es aufloesen kann
  #        (**P14**). Auf Aras' PC standen sechs Schalter auf "an", waehrend das
  #        System alles abwies; der Mitschnitt meldete obendrein einen Weck-Kanal
  #        "Web-Push/PWA", den es dort nie gab. Eine Stelle beantwortet das jetzt
  #        fuer den sichtbaren Hinweis UND die Diagnose — laufen die auseinander,
  #        sagt die App etwas anderes als der Mitschnitt. Gegenprobe: den
  #        "no-wake-channel"-Zweig raus -> 5/5 rot, heil 5/5 gruen.
  tests/notif-capability.smoke.mjs
  # ANRUF — das Aufbau-Fenster nach "Annehmen". Waechter am Quelltext, weil der
  #        Zustand zwischen React-Effekten, nativen Ereignissen und dem
  #        CallManager lebt und sich nicht als Verhalten pruefen laesst. Er
  #        sichert die stillen Faelle: ein Vollbild-Fenster, das niemand mehr
  #        wegraeumt (sperrt die GANZE App), und eine Annahme, die niemand
  #        abbricht (holt den Anruf nach dem Auflegen doch noch herein, mit
  #        offenem Mikrofon). Gegenproben stehen im Kopf der Datei.
  tests/call-accept-window.smoke.mjs
  # CHAT — die Zustellung am GESPERRTEN Handy (956). Eine Nachricht liegt immer
  #        beim Absender und fliesst nur P2P; der Weckruf weckt aber nur EINE
  #        Seite. Wacht der Empfaenger auf, schlaeft der Absender laengst — die
  #        Meldung stand da, die Nachricht kam erst "irgendwann". Seit 956 sagt
  #        der Weckruf (verschleiert) WER erreichen will, und der Geweckte weckt
  #        den Absender zurueck. Die Kette laeuft ueber vier Stellen (Vermittler,
  #        App, Service Worker, native Huelle) — faellt eine aus, ist der Fehler
  #        zurueck, ohne dass etwas rot wuerde. Gegenproben im Kopf der Datei.
  tests/delivery-wake.smoke.mjs
  # CHAT — die Akku-Ausnahme (956). Legt Android die App schlafen, geht eine
  #        wartende Nachricht nicht raus; die App fragt darum EINMAL, ob sie
  #        ausgenommen werden darf. Zwei Eigenschaften muessen halten, sonst
  #        wird aus dem Hebel eine Plage: einmal heisst einmal (sonst erzieht
  #        der Dialog den Nutzer zum Wegtippen), und wer schon ausgenommen ist,
  #        wird nicht gefragt. Dazu die Kette ueber sechs Dateien (Kotlin,
  #        Manifest, Rust, Befehlsliste, Berechtigungen, Oberflaeche) — faellt
  #        eine aus, tippt der Nutzer ins Leere. Gegenproben im Kopf der Datei.
  tests/battery-exemption.smoke.mjs
  # KONTO — kein Kopier-Weg vom Android-Geraet (1841e). allowBackup="false"
  #        schliesst ab Android 12 den Geraete-Umzug NICHT; erst die
  #        dataExtractionRules tun es, und nur, wenn beide Abschnitte jede
  #        Domaene ausschliessen (ein leerer Abschnitt kopiert alles).
  tests/android-no-copy-path.smoke.mjs
  # KONTO — der Geraete-Tresor (1841a, Card 0.88). Zwei Laeufe, weil sie
  #        Verschiedenes beweisen:
  #        vault-crypto: die synchronen Primitive SIND die Standards — RFC-
  #        Vektoren (8439 inkl. der Poly1305-Kantenfaelle aus A.3, 4231, 5869),
  #        Vergleich mit OpenSSL ueber Zufallseingaben an jeder Blockgrenze, und
  #        Poly1305 gegen eine BigInt-Referenz mit Eingaben aus lauter Einsen
  #        (die Uebertraege der Limb-Arithmetik sind genau dort, wo ein
  #        handgeschriebener MAC bricht, und Zufall erreicht sie selten).
  #        vault-local: der echte Tresor gegen einen Storage-Nachbau mit
  #        Kontingent — Uebernahme ohne lesbaren Rest, untergeschobener Klartext
  #        wird nicht geglaubt, vertauschte Eintraege und ein veraenderter Kopf
  #        oeffnen nichts, ein voller Speicher wirft beim Aufrufer, und was sich
  #        nicht umziehen laesst, bleibt lesbar liegen. Gegen einen kaputten
  #        Stand gefahren: fehlende Zwischenablage meldete "gesichert" -> rot.
  tests/vault-crypto.smoke.mjs
  tests/vault-local.smoke.mjs
  # CHAT — Ende-zu-Ende-Verschluesselung der Nachrichten (Signal/MLS-Fundament)
  tests/mls.smoke.mjs
  tests/mls.fullimpl.smoke.mjs
  # CHAT — the MLS glue itself (1321). The two above test ts-mls; these five run
  #        the REAL src/app/lib/mls/group-manager.ts (harness:
  #        tests/mls-group-manager-harness.mjs, in-memory IndexedDB, watchdog).
  #        Before 1321 they rebuilt our code on the library, so taking a bolt
  #        out of group-manager.ts left them green. Each now goes red on its
  #        counter-check, recorded in its file head:
  #        clientconfig-reload — loadState re-attaches clientConfig (381g);
  #        self-removal-resync — a device removed during a gap does not come
  #          back via resync (596d; without the gate ts-mls spins, the watchdog
  #          makes that a red after 20 s);
  #        self-removal-teardown — a live self-removal is torn down, not
  #          persisted, not thrown (596c);
  #        remove-forward-secrecy — commitRemoveMembers removes the RIGHT leaf,
  #          the removed device no longer reads (586be);
  #        resync-epoch — a device behind catches up as the same leaf (596b).
  tests/mls.clientconfig-reload.smoke.mjs
  tests/mls.self-removal-resync.smoke.mjs
  tests/mls.self-removal-teardown.smoke.mjs
  tests/mls.remove-forward-secrecy.smoke.mjs
  tests/mls.resync-epoch.smoke.mjs
  # CHAT — fail-closed-Riegel auf ALLEN Inhalts-Sends (886): Nutzer-Inhalt geht nie
  # ueber die ungepruefte (reine ECDH-) Leitung raus. Der Waechter darin ordnet JEDE
  # send*-Methode des P2PManagers ein (Inhalt = Riegel Pflicht, Steuer-Signal = kein
  # Riegel) und wird rot, sobald eine NEUE send*-Methode ohne Einordnung dazukommt —
  # genau so rutschte der Container-Diskussions-Kommentar (5.51) jahrelang ungeriegelt
  # raus. Zweiter Teil: der zurueckgehaltene Kommentar wartet in der Chat-Outbox und
  # geht nach dem Hochstufen auf Signal MIT Container-Bezug nach (fail-closed darf nie
  # zum stillen Verlust werden).
  tests/content-send-fail-closed.smoke.mjs
  # CHAT — Bearbeiten-Nachlieferung (937): der neue Text einer bearbeiteten
  # Nachricht ist ein Einweg-Ruf. Geht er gerade nicht raus (Gegenseite offline
  # ODER Leitung noch ungepruft), war er vorher ERSATZLOS weg und die Gegenseite
  # behielt fuer immer den alten Text. Der Test haelt fest, dass die Korrektur
  # lokal wartet, mit dem NEUESTEN Text nachgeht und danach aus der Outbox ist —
  # die Voraussetzung dafuer, dass sendEdit ueberhaupt geriegelt werden DARF.
  tests/edit-pending-outbox.smoke.mjs
  # MENSCHEN — traege Konto-Pruefung (999): Es wird NICHT auf Vorrat geprueft, ob
  # ein Kontakt-Konto noch existiert; ein vergessener Kontakt darf liegen bleiben.
  # Gefragt wird nur beim Zustell-Stau (etwas liegt seit MEHREREN TAGEN in der
  # Outbox) und im Rundgang, der hoechstens alle 7 TAGE laeuft. Genau daran sieht
  # man am fertigen Verhalten nichts: eine zurueckgedrehte Drossel faellt erst
  # Wochen spaeter als Server-Last auf, und ein zu scharfes "geloescht" haengt an
  # der Unterscheidung 410 (Grabstein) vs. 404 (Grabstein abgelaufen) — die eine
  # markiert, die andere nie. Der Test stellt die Uhr statt zu warten.
  tests/lazy-account-check.smoke.mjs
  # Haus-Chat: fail-closed + was den Klartext-Rahmen verlaesst. Die
  # Allowlist-Pruefung darin faengt jedes NEUE Feld, das jemand versehentlich
  # am Ciphertext vorbei ins Wire haengt — genau so ist `mediaId` reingeraten.
  # Deshalb muss sie auch laufen und nicht nur dastehen.
  tests/space-chat-e2e-strict.smoke.mjs
  # HAUS-CHAT — grosse Dateien (870). Der Nachbar-Test oben prueft die
  # NACHRICHT (Backfill laesst sie nicht mehr aus, die Signatur deckt den
  # Finger-Abdruck), dieser den WEG: ausliefern → empfangen → Abdruck pruefen →
  # ablegen, ueber eine nachgebaute Leitung mit zwei Enden. Er haelt drei Dinge
  # fest, die man dem fertigen Verhalten nicht ansieht: dass KEIN Stueck-Frame
  # lesbare Bytes traegt (eiserne Regel), dass vertauschte Bytes am Abdruck
  # scheitern (nur das erlaubt „jedes Mitglied darf ausliefern") und dass ein
  # zweiter Anlauf am letzten abgelegten Teil aufsetzt statt bei 0. Ohne den
  # Test faellt eine gerissene Wiederaufnahme erst bei einer 100-GB-Datei auf.
  tests/space-chat-large-file.smoke.mjs
  # HAUS-CHAT — luecken-faehiges Nachholen (gossip.ts, 1646be). Das Nachholen
  # hing an EINER Hochwasser-Marke: der Digest sagte „mein juengstes ist X", die
  # Mitglieder antworteten mit `filter(t > X).slice(0, 50)`. Gemessen (1641u):
  # bei 500 Verpassten kamen die AELTESTEN 50; es heilte ueber wiederholtes
  # Oeffnen, bis EINE Live-Nachricht dazwischenkam — dann stand es fuer immer
  # (1..200 und 601, eine Zahl kann keine Luecke ausdruecken), waehrend der
  # Ungelesen-Punkt ausging (**P16**). Gefragt wird jetzt nach KENNUNG
  # (Abdruecke ueber die `id`) statt nach Stand. Der Test faehrt die ECHTEN
  # Funktionen ueber die drei gemessenen Verfassungen, und jede davon ZWEIMAL:
  # einmal neu, einmal mit der alten Marke — die alte MUSS scheitern, sonst
  # misst der Test sich selbst. Dazu S15 (der Bestand traegt kein neues Feld und
  # nimmt trotzdem teil), der Warte-Puffer, die Nutzer-Grenze als „will ich
  # nicht" statt „habe ich schon", der lokale Verlaufs-Deckel ohne Kreislauf und
  # die Grenzen der Liste von draussen.
  #
  # DAZU DER AUSLOESER (1646bf), und der ist der zweite Teil derselben Maschine:
  # eine Marke, die eine Luecke ausdruecken kann, nuetzt nichts, solange sie
  # niemand hoert. Der Digest ging genau einmal hinaus, `peer_joined` wurde
  # verworfen — wer den Kanal oeffnet, waehrend sonst niemand drin ist, ruft in
  # einen leeren Raum und fragt auf dieser Leitung nie wieder. Die Entscheidung
  # („fragen? und wann?") ist darum ein Wert in `gossip.ts` (`DigestTrigger`) und
  # wird hier ECHT gefahren statt nachgebaut — genau daran ist 1646ah einmal
  # gescheitert. Mitgemessen ist, WARUM nicht bei jedem Zugang gefragt wird: das
  # waere quadratisch (ein Beitritt in einen Raum mit P Mitgliedern -> P
  # Nachfragen x P Zustellungen = 40 000 Rahmen bei P=200), und der Test zaehlt
  # beide Fassungen gegeneinander.
  #
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal rot,
  # Ruecksetzung je Mutant mit `diff` geprueft) — Marke: Auswahl aelteste-zuerst
  # -> 7 rot; Abdruckliste ignoriert -> 11 rot; Untergrenze ignoriert -> 3 rot;
  # Verlaufs-Deckel in `gapWantFrom` weg -> „kommt zum Stillstand" rot;
  # Nutzer-Grenze weg -> 4 rot; Abdruck-Bau behaelt die aeltesten -> 2 rot;
  # Laengen-Deckel der Liste weg -> „ueber dem Deckel" rot; Laengen-Deckel der
  # Untergrenze weg -> 1 rot. Ausloeser: Uebergangs-Frage weg (= Sturm) -> 2 rot;
  # erste-Nachfrage-Wache weg -> 1 rot; Doppel-Vormerkung erlaubt -> 1 rot; in den
  # leeren Raum rufen -> 1 rot; Grundstand ignoriert -> 4 rot; kaputte
  # Anwesenheitszahl durchgelassen -> 1 rot; Mindestabstand weg -> 1 rot. Der
  # Doppel-Vormerkungs-Mutant war beim ersten Anlauf GRUEN — der Check lief ueber
  # einen Zugang in einen besetzten Raum und fiel schon an der Uebergangs-Frage,
  # bevor er die Vormerkung erreichte; er laeuft jetzt ueber ein zweites
  # Leeren-und-Fuellen.
  #
  # UND DER EHRLICHE UNGELESEN-PUNKT (1646bg), die dritte Haelfte: der Punkt ging
  # in genau dem Moment aus, in dem der Verlust endgueltig wurde — 400 Beitraege
  # weg, Oberflaeche meldet Ruhe (**P16**). Er beantwortete „ist etwas NEUER als
  # meine Marke?", und darauf war die Antwort ehrlich nein; die Frage war die
  # falsche. Gefahren sind die drei Entscheidungen dahinter: `computeGapAnswer`
  # (zaehlt EINEN MEHR als es schickt — „der Schub war voll" waere eine Vermutung,
  # und der zusaetzliche Kandidat faellt vorn weg, sonst verschiebt er die
  # Auswahl), `mergeGapReport` (ein `true` gewinnt, ein Schweigen ist keine
  # Entwarnung, **S10**) und `channelHasUnseen` mit dem Luecken-Merker, samt der
  # Gegenprobe in der gemessenen Verfassung (1..200 und 601: alt meldet Ruhe).
  # Gegenprobe vor dem Eintragen: „Schub war voll" statt einen mehr zaehlen -> 2
  # rot; Zusatz-Kandidat hinten statt vorn weggenommen -> 3 rot; Schweigen als
  # Entwarnung -> 4 rot; `false` gewinnt gegen `true` -> 1 rot; Luecke im Punkt
  # ignoriert -> 3 rot.
  #
  # UND DER VERLAUFS-DECKEL (1646bm): die Nachfass-Kette fragte „ist mein Bestand
  # LAENGER geworden?". Am 500er-Deckel kann er das nicht — 50 rein, 50 vorn
  # raus —, also brach die Kette ab, waehrend der Antwortende im selben Rahmen
  # `more: true` sagte. Derselbe Fehler wie der des ganzen Deckblatts, eine Etage
  # tiefer: eine Zahl, wo eine Menge gebraucht wird. Gefragt wird jetzt nach
  # ANKUNFT (`somethingArrivedSince`). Der Test baut dafuer den Deckel des echten
  # Speicherwegs nach (`push` ans Ende, dann `slice(-500)`) — der Rauchtest tat
  # das vorher NICHT und konnte den Befund darum gar nicht sehen. Die Gegenprobe
  # faehrt die alte Fassung daneben und reproduziert die Zahlen des Pruefers:
  # eine Runde je Besuch, 50 je Besuch, zehn Besuche, und zwei Besuche fuer
  # „1..200 und 601". Mutanten: wieder nach der Laenge fragen -> 4 rot; immer
  # Fortschritt behaupten -> 3 rot; Marke leer lassen -> 4 rot.
  #
  # UND WAS DIE AUSKUNFT BEDEUTET (1646bp): `more` entstand VOR dem Versiegeln.
  # `computeGapAnswer` rechnet ueber die AUSWAHL — „habe ich noch etwas, das ich
  # auswaehlen koennte" —, der Aufrufer liest „fehlt dir noch etwas", und
  # dazwischen laesst der Sendeweg aus, was er nicht versiegeln kann. Gemessen
  # (Pruefer, echtes Versiegeln): Runde 2 meldet „nichts fehlt mehr", waehrend 20
  # Beitraege ausgelassen werden — der Anfragende loescht seinen Luecken-Merker,
  # die App meldet Ruhe. Derselbe P16-Bruch wie 1641u, durch die andere Tuer.
  # Repariert ist die BEDEUTUNG, nicht der Punkt (**A20** — der waere die dritte
  # Reparatur am selben Ort): das Feld heisst `beyond` und sagt nur noch, was es
  # weiss; die ehrliche Auskunft entsteht nach der Schleife (`gapStillMissing`,
  # beide Haelften) und reist in einem eigenen Abschluss-Rahmen. Der Test faehrt
  # die drei Runden des Befunds mit einem Versiegel-Praedikat und haelt beide
  # Gegenproben: R2 alt entwarnt bei 20 Fehlenden, R3 alt schickt gar keine
  # Auskunft. Mutanten: das Ausgelassene wieder vergessen -> 4 rot; die
  # Auswahl-Seite vergessen -> 2 rot; immer „es fehlt etwas" -> 3 rot.
  # Ohne Browser, Millisekunden, deterministisch.
  tests/gap-backfill.smoke.mjs
  # HAUS-CHAT — Digest-Bremse (BackfillThrottle, gossip.ts, 831): ein
  # `space-chat-digest` stoesst einen vollen Backfill-Bau an (bis 50 IndexedDB-
  # Lesevorgaenge + AES-GCM je Medien-Nachricht, seit die Bytes wieder mitreisen).
  # Ohne Bremse konnte ein Peer das im Burst wiederholen und den Tab festrechnen;
  # `requesterId` ist dabei ein ungeprueftes Payload-Feld (der Relay reicht roh
  # durch), also je Frame faelschbar. Der Test spielt die ECHTE Klasse mit
  # virtueller Uhr durch: Sperrzeit je Peer, globaler In-Flight-Deckel, und der
  # Map-Deckel gegen gefaelschte IDs. Gegenprobe vor dem Eintragen (jede Grenze
  # einzeln entschaerft, jedes Mal rot): Cooldown-Check aus → „Wiederholung kurz
  # danach verworfen" + „juengster Peer noch gesperrt" rot; In-Flight-Deckel aus
  # → die drei „deckel"-Checks rot; Map-Verdraengung aus → „Map bleibt gedeckelt"
  # + „aeltester Peer verdraengt" rot. Ohne Browser → Millisekunden, deterministisch.
  tests/backfill-throttle.smoke.mjs
  # HAUS-CHAT — Backfill-EMPFANGS-Bremse (BackfillReceiveLimiter, gossip.ts, 861):
  # Spiegel zur 831-Sende-Bremse. Der `space-chat-backfill`-Handler lief roh
  # fire-and-forget ueber `data.messages` (voll angreifer-kontrolliert, der Relay
  # reicht roh durch, kein pruefbarer Absender). `acceptIncomingWire` deckelt nur
  # die Groesse EINER Nachricht — ein ~100-MiB-Frame fasst ~1600 x 64 KB, also
  # ~1600 nebenlaeufige Decrypts + ~100 MB synchrone base64-Arbeit aus EINEM Frame,
  # mit variierender msg.id (SeenSet blind) beliebig wiederholbar. Der Test spielt
  # die ECHTE Klasse mit steuerbaren Promises durch: Serialisierung (eine nach der
  # anderen), Warteschlangen-Deckel, Nachruecken, Fehler bricht die Kette nicht.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal rot):
  # `await` weg -> die seriell-Checks rot; Deckel-Check aus -> die anzahl-/bytes-
  # Checks rot. Ohne Browser -> Millisekunden, deterministisch.
  tests/backfill-receive-limiter.smoke.mjs
  # HAUS-CHAT — Gossip-WEITERLEITUNG (GossipForwardGate, gossip.ts, 883): der
  # Re-Broadcast lief synchron VOR der asynchronen Zugangs-Pruefung, gegated nur
  # durch Shape-Check, SeenSet und hopCount. Der Relay faechert jeden Frame an
  # alle Raum-Peers, jeder Peer leitet weiter → O(Peers^Hops) aus EINEM Frame,
  # und die SeenSet-Daempfung haengt an `msg.id`, die NICHT signatur-gedeckt ist
  # (Replay einer echten Nachricht mit frischer id umgeht jeden SeenSet). Der
  # Test faehrt die ECHTE Klasse mit virtueller Uhr: gepruefter Hop-Wert,
  # Gedaechtnis auf der Signatur, Token-Eimer je Verbindung, Uhr-Ruecksprung,
  # gedeckeltes Gedaechtnis — plus die Gegenprobe, dass ein lebhafter Kanal
  # ungebremst durchlaeuft. Gegenprobe vor dem Eintragen (jede Grenze einzeln
  # entschaerft, jedes Mal rot): Hop-Pruefung roh -> die hop-Checks rot;
  # Schluessel = msg.id -> die replay-Checks rot; Eimer aus -> die eimer-Checks
  # rot; Gedaechtnis-Deckel aus -> die gedaechtnis-Checks rot; originPeerId
  # ungeprueft -> die origin-Checks rot. Ohne Browser -> Millisekunden.
  tests/gossip-forward-gate.smoke.mjs
  # HAUS-CHAT — Replay-Riegel im VERLAUF (space-chats.ts, 936): Gegenstueck zu
  # 883. Dort ging es um die Netz-Verstaerkung, hier um den Verlauf des Opfers.
  # `msg.id` ist von KEINER Signatur gedeckt (signaturePayload deckt
  # senderDeviceId/channelId/timestamp/contentHash) — ein Nur-Lese-Mitglied darf
  # den WS-Raum betreten, sieht jeden Frame und kann eine FREMDE, echt signierte
  # Nachricht mit frischer `id` zurueckwerfen. Beim Opfer lief sie durch den
  # GANZEN Empfangspfad: SeenSet blind (id ist neu), Autor schreibberechtigt (es
  # ist ja seine Nachricht), Signatur gueltig (sie deckt die id nicht) — und
  # `saveSpaceChatMessage` schob sie ohne jeden Vergleich in den Verlauf.
  # Beliebig oft wiederholbar; der Kanal haelt 500 Nachrichten, ein Replay-Lauf
  # schob also den echten Verlauf hinaus. Der Riegel erkennt eine Nachricht an
  # ihren SIGNATUR-BYTES wieder (`spaceChatMessageKey`, gleicher Gedanke wie
  # `gossipForwardKey`): kopieren kann ein Weiterleiter sie, neu erzeugen nicht.
  # Der Test faehrt die ECHTE Logik mit echtem ECDSA-Paar und echtem
  # Speicher-Weg (saveSpaceChatMessage -> externalizeMedia): der Angriff selbst,
  # der unveraenderte Normalbetrieb (andere Nachricht, gleicher Text zweimal,
  # Nachlieferung), unsignierte Bestands-Nachrichten, die Gegenrichtung (ein
  # vorgeschobenes `sig` ohne Public-Key darf die echte Nachricht NICHT
  # aussperren) und zwei gleichzeitige Laeufe. Gegenprobe vor dem Eintragen
  # (jede Sicherung einzeln entschaerft): Schluessel = msg.id -> 9 Checks rot;
  # Vor-Blick weg -> der Waisen-Check rot; Blick im Schreib-Zug weg -> der
  # Gleichzeitig-Check rot; `sig` zaehlt ohne Public-Key -> die drei
  # Sperr-Checks rot. Ohne Browser -> Millisekunden, deterministisch.
  tests/space-chat-replay.smoke.mjs
  # HAUS-CHAT — KANAL-BINDUNG beim Empfang (space-chats.ts, 976): Schwester von
  # 936. Dort ging es um dieselbe Nachricht ZWEIMAL im Verlauf, hier um eine
  # Nachricht im FALSCHEN Verlauf. Der Empfangspfad speicherte unter dem Kanal
  # des WS-Raums, arbeitete aber sonst ueberall mit `msg.channelId`
  # (Sender-Key-Lookup, Signatur-Nutzlast, Warte-Puffer) — verglichen hat die
  # beiden niemand. Wer im Kanal Y lesen darf, konnte damit eine ECHTE, in Y
  # gueltig signierte Nachricht in den WS-Raum von X werfen: beim Empfaenger, der
  # in BEIDEN Kanaelen ist, lief sie glatt durch (Key ueber Y gefunden, Signatur
  # deckt channelId: Y und ist gueltig) und stand danach im Verlauf von X, mit
  # dem Namen des echten Absenders. Kein Leck, aber ein Fremd-Kanal-Eintrag, der
  # die KANAL-INVARIANTE bricht und danach still kaputt ist — `buildBackfillWire`
  # laesst ihn AUSgehend aus (830), er ist also nie mehr nachlieferbar. Der
  # Riegel sitzt in der Eingangstuer (`acceptIncomingWire`), durch die alle vier
  # Empfangswege gehen, und der Ziel-Kanal ist dort PFLICHT-Parameter: vergessen
  # kann ihn niemand mehr. Der Test faehrt die ECHTE Logik mit echtem ECDSA-Paar,
  # echten Sender-Keys und echtem Speicher-Weg: der Angriff, der Schaden als
  # Anker (Fremd-Eintrag + nicht mehr nachlieferbar), der unveraenderte
  # Normalbetrieb in BEIDEN Kanaelen, fehlende/leere channelId (und der Beleg,
  # dass die ohnehin unzustellbar waere — kein Zustell-Verlust), Typ-Verwechslung
  # (Liste/Zahl/Objekt/__proto__) und MLS (dort ist die Bindung die EINZIGE
  # Trennung, weil der Gruppen-Key am Raum haengt, nicht am Kanal). Dazu der
  # Quelltext des Bildschirms: alle drei Aufrufe binden an `channel.id`, keiner
  # an das `channelId`-FELD des Frames. Gegenprobe vor dem Eintragen (jede
  # Sicherung einzeln entschaerft): Bindung aus -> 10 Checks rot; ein Aufruf auf
  # `data.channelId` umgestellt -> die zwei Quelltext-Checks rot. Ohne Browser ->
  # Millisekunden, deterministisch.
  tests/space-chat-channel-binding.smoke.mjs
  # WER RAUS IST, SCHREIBT NICHT MEHR HINEIN (1262). Ein Rauswurf lief nur P2P:
  # der EHRLICHE Client des Entfernten hoerte danach von selbst auf, weil das Haus
  # bei ihm weggeraeumt wurde (1197) — ein umgebauter nicht. Genau das ist der
  # Unterschied zwischen einem Schalter und einem Riegel (S12), und Hausrecht, das
  # nur fuer die Ehrlichen gilt, ist keins (P11). Bei den Verbliebenen fragte
  # niemand nach: im Kanal-Empfang stand das Schreibrecht auf einer
  # Mitglieder-Liste, die beim OEFFNEN des Kanals eingefroren wurde und sich nicht
  # auffrischt; bei den Raum-Aufgaben prueft `acceptedForSpace`, ob ICH Mitglied
  # bin, nie ob der ABSENDER es ist; und den Sender-Schluessel des Entfernten
  # behielten alle (der eigene wurde laengst rotiert, die Gegenrichtung fehlte —
  # `dropReceivedSenderKeysOf` gab es, aufgerufen hat sie niemand).
  #
  # WARUM INS GATE: Der Riegel ist unsichtbar, wenn er haelt. Faellt er weg, sieht
  # der Kanal genauso aus wie vorher — nur schreibt jemand mit, der nicht mehr
  # dazugehoert, und das faellt erst auf, wenn es jemandem auffaellt. Die
  # Mitglieds-Frage steht deshalb an EINER Stelle (`space-member-gate.ts`), durch
  # die alle Wege muessen; dieser Lauf haelt fest, dass sie dort noch steht und
  # noch stimmt — samt der Wege, die ein Riegel „je Kanal-Art" als erstes vergisst
  # (Raum-Kanal, Zweitgeraet, Gruender ohne Eintrag in der Mitglieder-Liste).
  #
  # Geprueft wird die ECHTE Logik: echter Speicher-Weg, echte AES-GCM-Sender-Keys,
  # echte Modul-Funktionen. Der Rauswurf im Test aendert NUR den Haus-Stand — kein
  # Ereignis, kein Aufraeum-Aufruf: genau der Fall, der bisher durchrutschte.
  #
  # ZWEI RIEGEL, ZWEI BRUCHARTEN, beide gemessen: der Schluessel-Riegel macht die
  # verschluesselte Nachricht UNLESBAR, das Empfangs-Gate haelt die
  # UNVERSCHLUESSELTE auf (die laeuft am Schluessel vorbei — genau die schickt ein
  # umgebauter Client). Der Beleg, dass der Schluessel WEGGEWORFEN und nicht nur
  # abgelehnt wird, misst den rohen Speicher, nicht `loadReceivedSenderKey`: sonst
  # deckt der Lese-Riegel den Ausfall des Annahme-Riegels zu (beim ersten Versuch
  # genau passiert — der Mutant lief gruen durch).
  #
  # VERWEIGERN UND WEGWERFEN SIND ZWEI FRAGEN, und der Lauf misst beide getrennt.
  # Verweigert wird jedem, der nicht Mitglied ist — auch dem, den dieses Geraet
  # bloss noch nicht kennt (S10). Weggeworfen wird nur, was ein Entfernungs-
  # Grabstein BELEGT. Wer auch auf blosses Nicht-Wissen hin wegwirft, verliert den
  # Schluessel eines gerade erst beigetretenen Mitglieds dauerhaft (nachgereicht
  # wuerde er erst beim naechsten Kanal-Oeffnen des Absenders) — darum steht der
  # Wettlauf als eigener Fall im Lauf, mit beiden Mutanten dagegen.
  #
  # Gegenprobe vor dem Eintragen, gemessen — nicht geschaetzt; 14 Mutanten, jeder
  # vorher als wirklich angewendet belegt, je 3 Laeufe: Absender-Pruefung bei den
  # Raum-Aufgaben zurueckgedreht -> 5 rot; Mitglieds-Stufe aus dem Empfangs-Gate
  # -> 4 rot; Lese-Riegel raus -> 6 rot; Annahme-Riegel raus -> 2 rot; Aufraeumen
  # zum No-Op -> 2 rot; unbekanntes/unlesbares Haus fail-open -> 13 rot; Gruender
  # faellt aus dem Verzeichnis -> 4 rot; Raum-Kanaele fehlen im Verzeichnis -> 4
  # rot; Geschwister-Geraete fehlen -> 1 rot; Zwischenspeicher veraltet nie -> 20
  # rot; Absender an der P2P-Anbindung nicht uebergeben -> 1 rot; auch `unknown`
  # wird weggeworfen (uebereifrig) -> 2 rot; `unknown` gilt als Mitglied
  # (fail-open auf Nicht-Wissen) -> 2 rot; Grabstein-Verzeichnis leer -> 5 rot.
  # Alle 14 in 3 von 3 Laeufen rot, jedes Mal mit derselben Zahl. Gegen den heilen
  # Stand 24 von 24 Laeufen gruen, 0 falsch rot. Ohne Browser, ~1 s,
  # deterministisch: kein Timer, kein Netz, keine Uhr.
  tests/space-member-gate.smoke.mjs
  # HAUS-LEITUNG: die App meldet sich an, BEVOR sie einem Haus-Raum beitritt
  # (Deckblatt 1273 Schritt A). Der Server verlangt seit 1273 eine nachgewiesene
  # Sitzung fuer `space-chat:`/`space-meta:` — vorher liefen Haus-Bann und
  # Kanal-Erlaubnisliste ins Leere, weil beide hinter der Sitzung haengen und die
  # App gar keine anlegte.
  #
  # WARUM DIESER LAUF ZUSAETZLICH ZUM SERVER-SMOKE: die kanonische Zeichenkette
  # `<deviceId>auth<ts>` wird auf BEIDEN Seiten getrennt zusammengesetzt — in
  # `space-socket-auth.ts` und in `server.js`. Ein Zeichen Unterschied, und jeder
  # Haus-Chat laeuft in `auth_error`, waehrend beide Dateien fuer sich gelesen
  # richtig aussehen. Der Server-Smoke merkt davon nichts: er signiert mit seinem
  # eigenen Test-Helfer, nicht mit App-Code. Dieser Lauf nimmt die ECHTE
  # App-Funktion gegen einen ECHTEN Server.
  #
  # Und er faengt eine Bruchart, die sonst voellig still ist: geht der
  # `auth`-Rahmen raus, BEVOR die Leitung offen ist, passiert gar nichts — kein
  # Fehler, keine Meldung, der Haus-Chat verbindet nur nie mehr. Genau so stand
  # es im ersten Entwurf des Moduls.
  #
  # Er deckt dieselbe Frage fuer ZWEI weitere Zeichenketten mit ab, die in
  # derselben Aenderung entstanden sind: den Haus-Abgleich (`spaces-api.ts`) und
  # den Sender-Schluessel-Umschlag (`sender-key-distribution.ts`). Beide werden
  # ebenfalls getrennt von der Server-Seite zusammengesetzt.
  #
  # Gegenprobe vor dem Eintragen, gemessen — nicht geschaetzt, 7 Mutanten, jeder
  # vor dem Lauf im Baum nachgewiesen: kanonische Zeichenkette der Anmeldung
  # verdreht -> 5 von 13 Pruefungen rot; `auth`-Rahmen vor dem Verbindungsaufbau
  # -> 5; das Feld `proven` ignoriert -> 1; gemerkter Nachweis nicht
  # wiederverwendet -> 1; Zeichenkette am Haus-Abgleich verdreht -> 1; Absender
  # und Ziel im Schluessel-Umschlag vertauscht -> 1; der Client unterschreibt gar
  # nicht mehr -> 2. Gegen den heilen Stand 12 von 12 Laeufen gruen, 0 falsch rot.
  # Ohne Browser, ~3 s, echter Server auf einem freien Port (smokePort).
  #
  # ZWEI DAVON WAREN BEIM ERSTEN ANLAUF GRUEN, und das gehoert hierher, damit es
  # niemand wieder einbaut: der Haus-Abgleich muss OHNE Sitzungs-Marke geprueft
  # werden (mit Marke schaut der Server die Unterschrift gar nicht erst an), und
  # Absender und Ziel des Umschlags muessen VERSCHIEDEN sein (sonst ist ihre
  # Reihenfolge unbeobachtbar).
  tests/space-socket-auth.smoke.mjs
  # DIE ERBFOLGE IST AUSGEBAUT — UND SIE KOMMT NICHT ZURUECK (Deckblatt 1617).
  # Aras hat das ganze Erben-System ersatzlos abbestellt: „nieder damit komplett
  # und ein Button Gruender Uebertragung beantragen. Das wars dann. Keine
  # Automatisierung, keine Erbfolge, nichts der gleichen."
  #
  # WARUM DAS INS GATE GEHOERT — nicht wegen des Ausbaus, sondern wegen der zwei
  # WEGE ZURUECK, und beide sind still:
  #   (1) DER BESTAND. Auf jedem Geraet, das die App vorher benutzt hat, liegen
  #       `heirOrder`, `heirEligibility`, `inactivitySuccessionDays` und ein
  #       laufender `founderDeletion`-Stand im Haus-Speicher. Kein Code liest sie
  #       mehr, also faellt niemandem auf, dass sie noch da sind (S15: ein Umbau
  #       bringt den Weg fuer die alten Daten mit). `heirOrder` traegt
  #       Geraete-Kennungen von Mitgliedern.
  #   (2) DER EINGEHENDE SYNC. Ein Alt-Client schickt die Felder weiter. Der
  #       Empfaenger baut seinen Stand als `{ ...bisheriger, ...neuer }` — ein
  #       Feld, das niemand mehr UEBERNIMMT, ueberlebt trotzdem, wenn es niemand
  #       ENTFERNT. Dann haette (1) es genau einmal weggeraeumt.
  # Dazu der ANKER in jedem Block: was bleiben MUSS (Haus-Name, Roster,
  # Gruender-Heartbeat, die Wahl weitergeben/aufloesen). Ohne ihn waere jede
  # Zeile auch dann gruen, wenn der Aufraeumer den ganzen Haus-Stand leerte.
  #
  # Der letzte Block fragt die FORM statt des Namens: gesucht wird der Aufruf
  # unter dem Namen, den die Funktion zur LAUFZEIT traegt (`.name`). Wer sie
  # durchgaengig umbenennt, bleibt gruen; wer den Aufruf aus dem Sync-Empfaenger
  # nimmt, wird rot. Ein Namens-Vergleich waere bei jeder Umbenennung falsch rot
  # geworden — und ein Eintrag, der bei fremden Umbauten rot wird, wird
  # weggeklickt (1575c).
  #
  # Gegenprobe vor dem Eintragen, gemessen — nicht geschaetzt; 6 Mutanten, jeder
  # vorher als wirklich im Baum belegt, je 3 Laeufe mit derselben Zahl, und zu
  # jedem der Halt, an dem er stirbt:
  #   * das Aufraeumen tut nichts (`return false` vorn)      -> 13 rot (alle vier Bloecke)
  #   * Bestands-Aufraeumung laeuft nicht beim Modul-Load    ->  5 rot (nur „Bestand")
  #   * `loadSpaces` raeumt nicht auf                        ->  4 rot (nur „Lese-Pfad")
  #   * `buildSyncPayload` traegt `heirOrder` wieder mit     ->  1 rot (Sende-Pfad)
  #   * der Sync-Empfaenger ruft das Aufraeumen nicht mehr   ->  1 rot (Empfangs-Pfad, Form)
  #   * der tote Anker-Merker bleibt liegen                  ->  1 rot (Bestand)
  # Kein Mutant stirbt an demselben Halt wie ein anderer. Dazu der siebte, der
  # GRUEN BLEIBEN MUSS: die Funktion durchgaengig umbenannt (Modul, Empfaenger,
  # Test) -> 3 von 3 Laeufen gruen. Gegen den heilen Stand 3 von 3 gruen, 0
  # falsch rot. Ohne Server, ohne Netz, ohne Timer, ~2 s: deterministisch.
  tests/erbfolge-raus.smoke.mjs
  # DIE EIGENE SICHERUNG DER SERVER — wie lange sie liegen darf (R6). Zwei
  # Skripte, dasselbe Versprechen an zwei Orten: `backup-secrets.sh` sichert die
  # Signier-Geheimnisse des Bau-Servers, `backup-annehmen.sh` nimmt die taegliche
  # Lieferung des App-Servers an. Beide raeumen nach sieben Tagen weg — und beide
  # pruefen selbst nach, ob das auch wirklich passiert ist.
  #
  # WARUM INS GATE, obwohl der Waechter taeglich meldet: der Waechter sieht nur
  # das Ergebnis, Tage nach der Ursache, und sagt nicht WARUM. Beim Fehler aus
  # 1335 benutzten beide Seiten der Frist — Wegraeumen und Nachpruefen —
  # dieselbe falsche Rechnung: die eine raeumte zu spaet weg, die andere meldete
  # das jeden Tag, und abstellen liess es sich nicht. Gemessen lagen neun statt
  # sieben Staende auf dem Bau-Server und acht statt sieben im Eingang.
  #
  # DIE ZUSICHERUNG IN EINEM SATZ: ein Aufraeumen im Tagestakt haelt „hoechstens
  # sieben Tage" nur ein, wenn es schon wegraeumt, was vor seinem NAECHSTEN Lauf
  # sieben Tage erreicht. Der Vorlauf ist darum genau ein Aufraeum-Takt und keine
  # gewaehlte Marge; geprueft wird gegen die Frist SELBST, sonst waere „repariert"
  # von „Alarm leiser gestellt" nicht zu unterscheiden (dafuer steht die
  # Gegenprobe im Test: laeuft das Aufraeumen nicht, MUSS `pruefen` anschlagen).
  #
  # Gegenprobe vor dem Eintragen, gemessen — nicht geschaetzt: zurueck auf
  # `find -mtime +N` (der Original-Fehler) -> 12 Checks rot, 3 von 3 Laeufen;
  # Vorlauf auf 60 min (faengt nur die Anniversar-Sekunde, nicht die Taktluecke)
  # -> 4 rot, 3 von 3; Vorlauf ganz raus -> 10 rot, 2 von 2. Gegen den heilen
  # Stand 12 von 12 Laeufen gruen, 0 falsch rot. Ohne Browser, ~0,6 s,
  # deterministisch: die Testdateien tragen ihr Alter im Zeitstempel, es wird
  # nichts abgewartet und keine Uhr gestellt.
  tests/backup-aufbewahrung.smoke.mjs
  # GERAETE-ABGLEICH — eigene Cloud, Haus-Wolke, Sync-Logik (LWW/Tombstone)
  tests/cloud-backup-engine.smoke.mjs
  # RUeCKSPIEL AUS DER WOLKE (1629): Wer EIN Paket ins Cloud-Schliessfach des
  # Nutzers legen konnte, setzte damit fast jeden lokalen Zustand seines Geraets
  # — Verwalter-Anker, App-Sperre, Freigabe-Merker. Drei Verengungen sind hier
  # festgenagelt: die Erlaubnis-Liste (zurueck kommt nur, was dieses Geraet selbst
  # sichert), das Ende des 662-Uebergangsschluessels (der ist aus dem eudi_hash
  # ableitbar, den der Server im Klartext kennt) und die Frische (ein altes, echt
  # verschluesseltes Paket neu abzulegen machte es zum neuesten — ohne Schluessel).
  #
  # Gegenprobe vor dem Eintragen, gemessen — nicht geschaetzt (8 Mutanten, je ein
  # Lauf, jeder stirbt an einem ANDEREN Halt): Erlaubnis-Liste immer true -> 6 rot;
  # `dropped` nicht mehr gemeldet -> 3 rot; Legacy-Rueckfall wieder unbedingt ->
  # 1 rot; Uebergangs-Fenster immer offen -> 3 rot; Pfad-Bindung raus -> 2 rot;
  # Hoechststand-Pruefung raus -> 2 rot; Erlaubnis am `decrypt`-Aufruf weggelassen
  # -> 1 rot. Der achte ist der wichtige: NUR umbenannt (interne Namen, Werte
  # unveraendert) -> 0 rot. Der Lauf zeigt also auf die Zusicherung, nicht auf
  # Namen, und haelt den Deploy bei einem sauberen Umbau nicht auf.
  #
  # 1629u nachgelegt (Befund des Pruefers): ein Paket OHNE Beipackzettel uebergeht
  # Bindung UND Hoechststand — beide haengen ja an ihm —, und dorthin kommt ein
  # Angreifer OHNE JEDEN SCHLUESSEL, indem er alte Bytes kopiert und spaeter
  # zuruecklegt. Gemessen fiel `aregoland_fsk` damit von 6 auf 16 zurueck.
  #
  # 1629x: der Riegel dagegen stand zweimal auf einer Beobachtung, die der
  # Angreifer selbst steuert — zuletzt „ist hier schon ein Zettel angekommen?",
  # abgeleitet aus dem Hoechststand-Merker. Der fuellt sich nur bei einem
  # ANGENOMMENEN Zettel-Paket, und genau das verhindert der gelungene Angriff:
  # vier Runden gemessen, `fsk` blieb beim Wert des Angreifers. Nach A20 wechselt
  # an dieser Stelle darum die Bauform statt dass der dritte Riegel dazukommt —
  # die Frage haengt jetzt am ANBIETER-Zeitstempel wie schon der 662-Uebergang,
  # die abgeleitete Menge faellt ersatzlos weg (S12). Mutanten je 1 Lauf, jeder an
  # einem anderen Halt: Fenster immer offen -> 11 rot; Zettel-Pflicht raus -> 6;
  # Fenster immer zu -> 5; Riegel wird still -> 1; nur umbenannt -> 0.
  #
  # 1629ab: die Abweisung war nur im EIN-GERAETE-Haushalt laut. Die Gruende gingen
  # allein ueber `failed`, und das fuellt sich nur, wenn am Ende gar nichts sass —
  # kam ein zweites eigenes Geraet zum Zug, fiel der Sammler weg und der Nutzer
  # bekam still einen anderen Stand. Jeder abgewiesene Kandidat steht jetzt mit
  # Grund in `unusedCandidates` (P16). Zwei weitere Mutanten, je 1 rot und an
  # verschiedenen Halten: nicht mehr melden; immer melden.
  #
  # 1629ai: `unusedCandidates` meldet richtig, hat aber im ganzen src/-Baum keinen
  # Leser — der Rettungs-Knopf zeigt in dieser Lage gruenes Fertig. Die Halte hier
  # messen das ERGEBNIS-OBJEKT, nicht die Oberflaeche; ob dort etwas hingehoert,
  # entscheidet der CEO. Dazu drei Restflaechen-Halte mehr (Angreifer raeumt das
  # ehrliche Objekt weg; auch ohne `force`).
  #
  # 1629am: der Hoechststand aus 1629j stand auf `<=` und hat damit nicht nur das
  # ZURUECKDREHEN verhindert, sondern auch das ERNEUTE ANWENDEN desselben Stands —
  # also die Rettung selbst. Gemessen: Ein-Geraete-Konto, erste Rettung holt, der
  # Nutzer verliert lokal, zweite Rettung bringt NICHTS und der Knopf zeigt gruenes
  # Fertig. Gegen die Fassung VOR 1629j gemessen kam der Stand dort zurueck, es war
  # also ein Rueckschritt und keine alte Grenze (A16). Jetzt `<`: strikt aelter
  # bleibt abgewiesen, gleich kommt wieder durch.
  #
  # ALLE Mutanten-Zahlen sind am 07.09.2026 NEU gemessen statt fortgeschrieben —
  # drei standen ueberholt da, weil neue Halte alte Mutanten mittreffen. Die zwei
  # neuen (20/21) sind das Paar, auf das es hier ankommt: sie sterben an DISJUNKTEN
  # Halten, 20 nur an den Rettungs-, 21 nur an den Rueckdreh-Halten. Damit ist
  # gemessen, dass die wiederhergestellte Rettung nicht durch einen zahnlosen
  # Riegel erkauft ist.
  #
  # Gegen den heilen Stand gruen, hier UND auf der Maschine, auf der dieses Gate
  # laeuft (Bau-Server, Node v22.23.2 — hier v22.22.1). Ohne Browser, ~2 s,
  # deterministisch: echte WebCrypto fuer die Krypto-Haelfte, eingesetzte Ports
  # fuer den Lauf, keine Uhr und kein Netz.
  tests/cloud-rueckspiel-verengung.smoke.mjs
  # Antwort des Rettungs-Knopfes (1754): ein Lauf, der weniger gab als dalag, zeigt
  # kein Fertig mehr — und ein glatter Lauf (auch der zweite Druck) meldet nichts.
  tests/cloud-restore-answer.smoke.mjs
  tests/cloud-backup-chunks.smoke.mjs
  tests/cloud-backup-transfer.smoke.mjs
  # „Auch im Mobilfunk hochladen": Standard WLAN, aber unbekanntes Netz darf NIE
  # bremsen und Warten ist kein Fehlschlag. Gegenprobe vor dem Eintragen (jede
  # Sicherung einzeln entschaerft): Bremse auch bei „Jetzt sichern" -> 2 Checks
  # rot; Wartendes in `failed` -> 2 Checks rot; unbekanntes Netz gilt als
  # Mobilfunk -> 2 Checks rot. Ohne Browser -> Millisekunden, deterministisch.
  tests/auto-upload-cellular.smoke.mjs
  # FRISCHE DER GROSSEN ELEMENTE (1753): welche Fassung eines Fotos, einer
  # Sprachnotiz, einer Datei gewinnt, entschied der Zeitstempel IM PFAD — und den
  # setzt der Schreiber. Aufgehobene alte Bytes unter einem Pfad, der 2030
  # behauptet, ueberschrieben den neueren Stand: ohne Schluessel, ohne den Knopf,
  # `failed: []` (gefahren, 1629aa). Jetzt geht jedes Element im Stueck-Format hoch,
  # das den Pfad versiegelt; ein unversiegeltes `.bbv1` gilt nur noch, wenn der
  # ANBIETER es vor der Grenze abgelegt hat. Festgenagelt: der Angriff in vier
  # Formen (mit und ohne `force`), die ehrliche Gegenrichtung (lange aus, frisch,
  # Bestand, zuletzt geaendert), die Meldung (P16), der Preis fuer Geraete mit
  # alter App-Fassung samt Selbstheilung, „Original laden" und die Spiegelbild-
  # Vorbedingung. ECHTE WebCrypto — das Siegel ist die Frage.
  #
  # Kanarienvogel und 13 Mutanten (12 sterben, der Umbenennungs-Mutant bleibt
  # gruen) stehen gemessen im Kopf der Datei — dort, wo sie beim Hinzufuegen eines
  # Halts gelesen werden. Gegen den heilen Stand gruen, hier UND auf dem Bau-Server
  # (Node v22.23.2, belegt mit einem Kanarienvogel dort: Grenze immer offen -> 15
  # rot). Ohne Browser, ~2 s, deterministisch: feste Anbieter-Uhr, kein Netz.
  tests/cloud-element-frische.smoke.mjs
  # GALERIE-BERECHTIGUNG (945a): Die App fragte sie NIE an — der Anstoss aus dem
  # Web fehlte, obwohl Plugin, Rust-Weg und Kotlin-Callback komplett dastanden.
  # Genau die "leise kaputt"-Klasse: der Schalter "Automatisch ins Nest
  # aufnehmen" sprang sichtbar auf AN, es passierte nichts, und der Nutzer
  # erfuhr nichts. Der Test faehrt den echten Modul-Code ueber die Test-Naht
  # (kein Android noetig): wird gefragt, kommt die Zugriffs-Stufe (Teil-Zugriff!)
  # bis oben an, ist ein Nein ein Nein und "hier gibt es keine Galerie" (PC)
  # ausdruecklich keins, und stellt das Einschalten den Schalter bei einem Nein
  # zurueck. Gegenprobe vor dem Eintragen (jede Sicherung einzeln entschaerft):
  # `unavailable` als Ablehnung -> 2 Checks rot; alte Stufe nach Nein behalten ->
  # 1 rot; Stufe ungeprueft durchreichen -> 2 rot (__proto__/constructor);
  # Ruecknahme des Schalters aus -> 1 rot; parallele Fragen nicht zusammenfassen
  # -> 1 rot; abgelaufene Frist pauschal als Nein -> 2 rot. Ohne Browser
  # (~0,3 s), deterministisch.
  tests/media-permission.smoke.mjs
  # ERLAUBNIS ZUM VORSCHAU-ERSATZ (Aras: „nicht eigenstaendig aufraeumen"): Ohne
  # den Schalter je Geraet darf KEIN Weg im Code ein vorhandenes Original durch
  # sein Vorschaubild ersetzen. Der Riegel sitzt am Ersetzer selbst, nicht nur
  # beim Aufrufer — sonst kaeme ein kuenftiger Aufrufer daran vorbei. Gegenprobe
  # vor dem Eintragen (Riegel in `reduceChatMediaToPreview` entschaerft): 3 Checks
  # rot. Ohne Browser -> Millisekunden, deterministisch.
  tests/chat-media-mirror.smoke.mjs
  # RUECKHOLWEG OHNE NEST (1830): ein eigenes Geraet, dem die Bytes eines
  # Chat-Anhangs fehlen, holt sie von einem eigenen Geraet, das sie hat — ohne
  # eingetragene Nest-Adresse. Der echte Byte-Transport laeuft zweimal, ueber eine
  # Leitung im Speicher, jedes Geraet mit eigenem Speicher. Geprueft: Halter-Topf
  # (nie ein fremdes Geraet, nie ein zurueckgereichter eigener Eimer), Holen bei
  # erreichbarem / nicht erreichbarem Halter, Absage statt Frist, ungefragte und
  # verfaelschte Angebote, Nachsenden fuellt bytelose Eintraege (1830c), Voll-Stand
  # traegt Medien-Eintraege, keine Blase zeigt mehr endlos „Wird geladen".
  # Gegenproben vor dem Eintragen (je einzeln, zurueckgedreht): Voll-Stand wieder
  # ohne Medien -> 1 rot; eigener Eimer von fern uebernommen -> 1 rot; Angebot
  # ungefragter Geraete angenommen -> 1 rot; Absage `mnone` gestrichen -> 1 rot
  # (30 s Frist statt 6 ms). Ohne Browser, ~3 s.
  tests/media-retrieval.smoke.mjs
  # WOLKE AUF DEM EIGENEN PC (Anbieter `aregoland-desktop`): Der Speicher ist ein
  # Ordner auf der Platte, angesprochen ueber die Datei-Schicht der Desktop-Huelle
  # — kein Server, kein Protokoll, also faellt eine Regression hier NICHT durch
  # einen Netz-Fehler auf, sondern still (Datei landet nirgends). Genau so lag der
  # Anbieter seit dem Server-Abbau tot da, ohne dass es jemandem auffiel. Der Test
  # faehrt den echten Modul-Code gegen eine gefaelschte Datei-Schicht: Schreiben/
  # Lesen/Teil-Lesen/Loeschen byte-genau, 404 fuer eine fehlende Datei, ehrlicher
  # Fehler ohne Huelle — plus die Geraete-Bindung (nur DER PC mit dem Ordner darf
  # schreiben; ein zweiter PC wuerde sonst in seinen eigenen Ordner schreiben und
  # die Dateien ueber zwei Platten verstreuen). Gegenprobe vor dem Eintragen:
  # `putWhole` als No-Op -> Roundtrip faellt beim ersten Byte-Vergleich um und der
  # Test bricht mit 404 ab; `isDesktopSlotForDevice` immer true -> Check „fremde
  # Bindung" rot. Ohne Browser (~2 s), deterministisch.
  tests/cloud-storage-adapter.smoke.mjs
  # WOLKE AUF DEM EIGENEN PC — der Weg vom Handy/Browser dorthin (958c). Er laeuft
  # ueber den Kanal der eigenen Geraete (WebRTC direkt), also ohne Server: faellt er
  # um, meldet KEIN Server-Log etwas, der Nutzer sieht nur „PC offline". Der Test
  # haelt die Regeln fest, an denen der Weg haengt: Stueckelung + Zusammensetzen
  # (auch verdreht, mit Luecke, leere Datei), erste Zusage gewinnt, KEINE Zusage =
  # offline statt Warteschlange, und das Tor auf der PC-Seite — nur der PC mit dem
  # gebundenen Ordner sagt zu (ein zweiter PC schriebe sonst in seinen eigenen).
  # Gegenprobe vor dem Eintragen: Bindungspruefung entschaerft -> 1 Check rot
  # („ein zweiter PC lehnt ab"); Vollstaendigkeits-Pruefung beim Zusammensetzen
  # entschaerft -> 2 Checks rot. Ohne Browser (~0,2 s), deterministisch.
  # PC-WOLKE: DAS TOR AUF DER PC-SEITE (958c) — ein Handy schiebt eine Datei in
  # den Wolke-Ordner auf dem eigenen PC. Der PC beantwortet die Anfrage seiner
  # Geschwister; drei Riegel sitzen dort, und alle drei brechen LEISE:
  # (1) Geraete-Bindung — zusagt NUR der PC, auf dem der Ordner wirklich liegt.
  # Faellt sie, sagt ein zweiter PC desselben Kontos auch zu, schreibt in SEINEN
  # Ordner, und die Dateien liegen verstreut, ohne dass irgendwo ein Fehler
  # erscheint. (2) Absender-Bindung — Stuecke zaehlen nur vom Geraet, dem zugesagt
  # wurde. (3) Vollstaendigkeit — geschrieben wird erst, wenn ALLE Stuecke 0..last
  # da sind; ohne den Riegel landet eine halbe Datei auf der Platte und sieht aus
  # wie eine ganze.
  # Der Test faehrt seit 1257q das ECHTE Modul: er stellt die PC-Huelle
  # (`isDesktopShell`) und faengt den Versand des Geraete-Kanals ab (Singleton),
  # trifft die Entscheidungen aber nirgends selbst. Vorher baute er Stueck-Planung,
  # Gewinner-Auswahl und Geraete-Bindung im Testfile nach und konnte gar nicht rot
  # werden.
  # Gegenproben vor dem Eintragen: Geraete-Bindung raus -> rot; Absender-Bindung
  # am Stueck raus -> rot; Vollstaendigkeits-Riegel raus -> rot; Anbieter-Filter
  # raus -> rot; Selbst-Nachricht-Riegel raus -> rot; `isDesktopSlotForDevice`
  # immer true -> rot.
  tests/desktop-cloud-relay.smoke.mjs
  # HAUS-WOLKE BRUECKEN-RELAY (524ca) — ein Mitglied ohne eigenen Speicher-Zugang
  # schickt seine Bytes ueber ein BRUECKEN-Geraet (der Gruender oder ein
  # Bevollmaechtigter, der das Anbieter-Geheimnis haelt) in die Haus-Wolke. Die
  # Bruecke handelt dabei fuer jemand anderen — sie MUSS also selbst pruefen, ob
  # der Auftraggeber im Ziel-Ordner hochladen darf. Der Sicherheits-Kern ist
  # subtiler als er klingt: gegatet wird nicht nur der vom Mitglied BEHAUPTETE
  # Ordner, sondern auch die ECHTEN Ordner, zu denen der Ziel-Schluessel schon
  # gehoert (Datei UND archivierte Version). Ohne das nennt ein Mitglied mit Recht
  # in Ordner A einen Schluessel aus Ordner B und ueberschreibt dort eine Datei,
  # in der es nie schreiben durfte — und die Bruecke tut es in seinem Namen.
  # Beobachtet wird am SPEICHER-Zugriff: die Bruecke ist im Test mit einem
  # S3-Slot bestueckt, ein durchgelassener Transfer erreicht also den HTTP-Aufruf
  # zum Anbieter. Die Relay-Antworten selbst reisen libsignal-verschluesselt und
  # sind nicht lesbar — die Wirkung ist die haertere Beobachtung.
  # Seit 1257y faehrt der Test das ECHTE Modul; vorher baute er Chunk-Planung,
  # Gewinner-Auswahl und Rechte-Gate im Testfile nach und lief in KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Sicherheits-Kern raus (nur der behauptete
  # Ordner gegatet) -> rot; Rechte-Gate ganz raus -> rot; Absender-Bindung am
  # Stueck raus -> rot; Vollstaendigkeits-Riegel raus -> rot (lief zunaechst
  # gruen durch — es fehlte der Fall, in dem das LETZTE Stueck zuerst ankommt).
  # NICHT festgenagelt: der Zweig „kein Bruecken-Slot fuer diesen Ordner".
  # Entfernt man ihn, bleibt die Wirkung dieselbe (nichts erreicht den Speicher),
  # nur die Absage faellt weg — und die ist verschluesselt, also nicht messbar.
  tests/space-cloud-relay.smoke.mjs
  tests/space-cloud-crypto.smoke.mjs
  # HAUS-WOLKE ORDNER-SCHLUESSEL (418e/1215a, S1) — der Schluessel, mit dem die
  # Dateien eines eingeschraenkten Ordners liegen. Drei Aussagen haengen daran:
  # der gewrappte Schluessel geht NUR beim gemeinten Empfaenger auf (fremdes
  # Keypair und falsche Geraete-ID scheitern beide), der Server sieht nur
  # SFv1-Ciphertext, und ein ENTZOGENES Recht bleibt entzogen — der neue
  # Schluessel oeffnet die alte Datei nicht, der alte die neue nicht. Dazu die
  # mitgedeckten Zusatz-Bytes (1215a): ein Stueck ist an seinen Platz gebunden,
  # ein vertauschtes geht nicht auf. Bricht davon etwas, faellt es NICHT auf —
  # Ver- und Entschluesseln stimmen ja weiter miteinander ueberein.
  # Seit 1257i faehrt der Test das ECHTE Modul; vorher baute er PWv1 und SFv1 im
  # Testfile nach und konnte gar nicht rot werden.
  # Gegenproben vor dem Eintragen: `aad` beim Entschluesseln ignoriert -> 2 rot;
  # SFv1-Magic-Pruefung in `decryptFolderKeyBytes` entfernt -> 1 rot. Die zweite
  # lief zunaechst gruen durch: es gab keinen Fall mit fremdem Magic (SCv1, der
  # MLS-Pfad). Der fehlt jetzt nicht mehr.
  tests/space-cloud-folder-key.smoke.mjs
  # HAUS-WOLKE ORDNER-SCHLUESSEL VERTEILEN (418f) — der Gruender wrappt den
  # Ordner-Schluessel pro Empfaenger einzeln und pusht ihn ueber die Haus-Sync;
  # der Empfaenger entpackt und cached ihn. Drei Aussagen haengen daran: ein
  # Empfaenger OHNE gelernten P-256-Schluessel wird ZURUECKGEHALTEN (sonst reiste
  # roher Schluessel an ein ungeprueftes Geraet), ein Geraet oeffnet nur seine
  # EIGENE Nachricht, und nach einer Rotation gewinnt die JUENGSTE Generation —
  # unabhaengig von der Ankunfts-Reihenfolge, die in der App niemand steuert.
  # Seit 1257j faehrt der Test das ECHTE Modul samt echtem Cache; vorher
  # importierte er NULL Zeilen App-Code (PWv1-Wrap und Generations-Wahl im
  # Testfile nachgebaut) und konnte gar nicht rot werden. IndexedDB kommt als
  # UMGEBUNG aus tests/indexeddb-shim.mjs — ohne eines faellt der Cache in seinen
  # "gibt es hier nicht"-Zweig und der Test liefe an der Sache vorbei.
  # ACHTUNG beim Erweitern: Adressierungs- und Krypto-Riegel liefern BEIDE
  # `false`. Am Ergebnis allein ist der Adressierungs-Riegel nicht messbar — er
  # wurde ausgebaut und der Test blieb gruen, weil die Krypto dahinter dasselbe
  # `false` lieferte. Gemessen wird darum der ZWISCHENSTAND (wurde ueberhaupt
  # entpackt, Warn-Log), nicht nur der Ausgang.
  # Gegenproben vor dem Eintragen, je 1 Lauf gegen den heilen Stand (gruen) und
  # gegen den Mutanten: Adressierungs-Riegel raus -> 1 rot; unwrap liefert
  # Fremd-Bytes -> 4 rot; Diskriminator akzeptiert alles -> 1 rot; Verteiler
  # wrappt auch fuer Ungelernte -> 2 rot; Generations-Sortierung umgedreht ->
  # 1 rot.
  tests/space-cloud-folder-key-sync.smoke.mjs
  # SENDER KEY ASK (2114d) — a member missing an author's chat sender key asks
  # the author's device, and the author answers with the ordinary push. Before,
  # nothing the reader did fetched the key (2114b: 0 of 3 across five reopens and
  # an app restart). Measured here on the REAL module: who gets an answer (only a
  # current member that may read the channel, room visibility included — S17),
  # what is dropped at the entry (S13), the bounds against an amplifier, and that
  # the asker writes only to members and paces its asks.
  # Counter-mutants before entering, one run each against the healthy state
  # (green) and the mutant: reader rule out -> 3 red; stranger mapped to a member
  # -> 2 red; extra-field check out -> 2 red; room visibility out -> 2 red;
  # per-pair answer gap out -> 1 red; global answer cap out -> 1 red; envelope
  # house check out -> 2 red; asker member filter out -> 3 red; no-own-key check
  # out -> 2 red; pacer gap out -> 3 red.
  tests/sender-key-ask.smoke.mjs
  # HAUS-WOLKE DELEGATION (418v) — der Gruender stellt einen selbst-tragenden
  # Grant aus ("Geraet G darf in Haus S verwalten, gueltig bis T"). Geprueft wird
  # der Sign-String (`grantCanonical` — jedes Feld muss ihn veraendern, sonst
  # deckt eine Signatur darueber das Feld nicht ab), das Ausstellen und
  # `isGrantUsable`: Haus-, Geraete- und Capability-Bindung plus Ablauf und
  # Uhr-Toleranz. Faellt eine dieser Bindungen, waehlt der Client einen fremden
  # oder abgelaufenen Grant fuer eine Verwalter-Aktion aus.
  # Seit 1257g faehrt der Test das ECHTE Modul; vorher baute er die Primitive im
  # Testfile nach und blieb gruen, als der Ablauf-Riegel und die Haus-Bindung aus
  # `isGrantUsable` entfernt wurden.
  # ACHTUNG, bewusste Luecke: Der alte Nachbau enthielt ein
  # `verifyDelegationGrant` (angeblich `signaling-server/server.js`) — diese
  # Funktion ist mit 418x/A6b AUSGEBAUT. Die Grant-Signatur wird im
  # ausgelieferten Code nirgends geprueft. Wer sie pruefen soll, entscheidet
  # Deckblatt 1320; bis dahin behauptet dieser Test KEINE Echtheitspruefung.
  # Gegenproben vor dem Eintragen: Ablauf-Riegel raus -> 2 rot; Haus-Bindung raus
  # -> 1 rot; Geraete-Bindung raus -> 1 rot; Zukunfts-Riegel raus -> 1 rot;
  # Capability-Riegel raus -> 2 rot; Capability-Sortierung im Canonical raus ->
  # 1 rot. (Die ersten beiden blieben mit dem alten Nachbau gruen.)
  tests/space-cloud-delegation.smoke.mjs
  # HAUS-WOLKE DELEGATION VERTEILEN (418w) — der Gruender stellt pro Mitglied
  # einen eigenen Grant aus, wrappt ihn einzeln und pusht ihn ueber die Haus-Sync;
  # der Empfaenger entpackt und cached. Der tragende Riegel ist der ABGLEICH
  # ZWISCHEN INNEN UND AUSSEN: die Umschlag-Felder (`space_id`,
  # `grantee_device_id`) sind ungedeckt — wer die Nachricht in der Hand hat,
  # schreibt sie um. Der Grant im Umschlag ist es nicht. Ohne den Abgleich cachte
  # ein Geraet einen Grant fuer ein FREMDES Haus als seinen eigenen. Dazu der
  # LWW-Riegel im Cache: ein verspaetet eintreffender AELTERER Grant darf eine
  # Erneuerung nicht zurueckdrehen.
  # ACHTUNG, bewusste Luecke (Befund aus 1257b, Deckblatt 1320): Dieser Test
  # behauptet KEINE Echtheitspruefung des Grants. Die Signatur wird im
  # ausgelieferten Code NIRGENDS geprueft — `applyIncomingCloudDelegation`
  # verweist auf „die Pruefung bei der Aktion", `isGrantUsable` auf „die
  # Server-Seite", und die Server-Seite (`verifyDelegationGrant`) ist mit
  # 418x/A6b ausgebaut. Beide Verweise zeigen ins Leere. Das hier Geprueffte ist
  # Defense-in-Depth, nicht die Durchsetzung.
  # Seit 1257m faehrt der Test das ECHTE Modul samt echtem Cache; vorher
  # importierte er NULL Zeilen App-Code (Diskriminator, Grant-Ausstellung und
  # PWv1-Wrap im Testfile nachgebaut) und konnte gar nicht rot werden. IndexedDB
  # kommt als UMGEBUNG aus tests/indexeddb-shim.mjs.
  # Gegenproben vor dem Eintragen, je 1 Lauf gegen den heilen Stand (gruen) und
  # gegen den Mutanten: Innen-Abgleich ganz raus -> 3 rot; nur Haus-Teil raus ->
  # 2 rot; nur Geraete-Teil raus -> 1 rot; Diskriminator akzeptiert alles ->
  # 2 rot; skippedNoKey-Riegel raus -> 1 rot; LWW-Riegel im Cache raus -> 1 rot.
  tests/space-cloud-delegation-sync.smoke.mjs
  # HAUS-WOLKE NAMEN KLEINER RAEUME (418m, S1) — Raeume unter der MLS-Schwelle
  # hatten keinen Gruppen-Schluessel; Datei- und Ordner-NAMEN liefen darum
  # Klartext, der Server las sie mit. Seit 418m tragen sie das Format
  # `enc:fn1:<keyId>:…`. Zwei Dinge muessen halten: der Diskriminator (ein fn1-Name
  # darf nie mit dem MLS-Namen `enc:sn1:` verwechselt werden, sonst laeuft der
  # Name durch den falschen Schluessel-Pfad), und der frische IV — zweimal
  # derselbe Name muss verschieden aussehen, sonst erkennt der Server gleiche
  # Namen an gleichen Bytes wieder, ohne sie zu entschluesseln.
  # Seit 1257l faehrt der Test das ECHTE Modul; vorher baute er das Format im
  # Testfile nach und konnte gar nicht rot werden.
  # Gegenproben vor dem Eintragen: Namens-IV fest statt zufaellig -> 1 rot; leere
  # keyId im Praefix zugelassen -> 1 rot; fn1-Diskriminator auf `enc:`
  # aufgeweicht (sn1 gilt dann als fn1) -> rot.
  tests/space-cloud-name-key.smoke.mjs
  # HAUS-WOLKE SCHLUESSEL BEI BEITRITT (418n) — tritt jemand einem kleinen Raum
  # bei, reicht der Annehmende ihm die geltenden raum-weiten Ordner-Schluessel
  # nach, damit er die schon abgelegten Dateien lesen kann. Der tragende Riegel
  # ist die AUSNAHME davon (418h): ein EINGESCHRAENKTER Ordner geht NICHT mit —
  # ein Beitritt gewaehrt ihn nicht, das bleibt die ausdrueckliche Freigabe des
  # Gruenders. Faellt der Riegel, oeffnet jeder Beitritt still jeden
  # eingeschraenkten Ordner, und niemand sieht es: der Neue kann einfach lesen.
  # Die Gegen-Ausnahme zaehlt mit: der Namens-Schluessel ist NIE eingeschraenkt
  # und geht immer mit, sonst saehe der Neue keine Raum-Namen.
  # Seit 1257k faehrt der Test das ECHTE Modul samt echtem Cache und echtem
  # Freigabe-Merker; vorher importierte er NULL Zeilen App-Code (Auswahl-Logik im
  # Testfile nachgebaut) und konnte gar nicht rot werden. IndexedDB kommt als
  # UMGEBUNG aus tests/indexeddb-shim.mjs.
  # Gegenproben vor dem Eintragen, je 1 Lauf gegen den heilen Stand (gruen) und
  # gegen den Mutanten: restricted-Riegel raus -> 2 rot; Namens-Ausnahme raus ->
  # 2 rot; Selbst-Riegel raus -> 1 rot; juengste-Generation-Wahl umgedreht ->
  # 1 rot; Beitritt rotiert den Schluessel statt ihn zu reichen -> 1 rot.
  tests/space-cloud-rejoin-key.smoke.mjs
  # HAUS-WOLKE, WAHL DES VERSCHLUESSELUNGS-PFADS (418g) — die REIHENFOLGE ist die
  # Aussage: (1) Ordner-Schluessel im Cache, (2) sonst MLS-Gruppe, (3) sonst
  # frischen Ordner-Schluessel minten und verteilen. Verschoebe sich (1) hinter
  # (2), liefe ein EINGESCHRAENKTER Ordner ueber den raum-weiten MLS-Schluessel
  # und waere fuer jeden im Raum lesbar, obwohl er eingeschraenkt ist. Fiele (3)
  # weg, laege die Datei im kleinen Raum wieder im Klartext beim Anbieter. Einen
  # vierten Zweig gibt es nicht: faellt einer aus, wird geworfen.
  # ACHTUNG beim Erweitern: die Reihenfolge ist NUR an einem Haus messbar, das
  # BEIDES hat — MLS-Gruppe UND einen Ordner-Schluessel fuer den Ziel-Ordner. An
  # einem Haus ohne MLS bleibt ein Vertauschen von (1) und (2) folgenlos, weil
  # (2) ohnehin durchfaellt; der Test saehe gruen aus und pruefte die tragende
  # Aussage nicht. Der MLS-Zustand wird darum eigens gestellt (Group-Record +
  # Epoch-Secret ueber tests/indexeddb-shim.mjs).
  # 1257ae: Vorher importierte dieser Test NULL Zeilen App-Code und KONNTE den
  # echten Code nicht fahren — die Entscheidung sass als `useCallback` IN
  # `SpaceCloudTab.tsx`, und die Komponente laesst sich ohne DOM nicht laden. Ein
  # DOM-Shim waere das falsche Mittel gewesen (geprueft wird Rechnerei, keine
  # Oberflaeche); die Entscheidung ist darum nach `space-cloud-crypto.ts` gezogen
  # (`resolveUploadEncryption`, `decryptSpaceFileBlob`), die Komponente ruft sie
  # nur noch auf. Der TRANSPORT (direkt / ueber die Bruecke) blieb dort.
  # Gegenproben vor dem Eintragen, je gegen den heilen Stand (3 Laeufe gruen) und
  # gegen den Mutanten: Reihenfolge (1)<->(2) vertauscht -> 2 rot; Pfad 3 legt
  # Klartext ab -> 4 rot; fehlender Ordner-Schluessel faellt auf Klartext durch
  # -> 1 rot; signing_key-Riegel raus -> 2 rot. Und der Download-Diskriminator
  # umgedreht (mls schlaegt folder_key) -> kein sauberes Rot, sondern Absturz
  # (exit 7): die MLS-Entschluesselung faellt ueber einen SFv1-Blob. Nicht-null
  # ist dem Gate genug, aber wer die Zahl sucht, findet hier keine.
  # Laufzeit ~4 s.
  tests/space-cloud-upload-path.smoke.mjs
  # HAUS-WOLKE INDEX (524a A5 / 1051a) — die Metadaten-Ablage der Haus-Wolke
  # (Ordner, Dateien, Versionen, Marken, Loesch-Antraege). Sie ist
  # HAUSUEBERGREIFEND nach `id` geschluesselt, und darum haengt hier ein Riegel,
  # der nicht wie ein Sicherheits-Riegel aussieht: ein Record aus Haus A darf
  # NIE einen gleichnamigen aus Haus B ueberschreiben. Faellt er, biegt ein
  # Mitglied von Haus A Name und Speicher-Ort einer Datei aus Haus B um, ohne je
  # in B gewesen zu sein — die Id allein genuegt. Dazu LWW (kein
  # Stale-Overwrite), der Wiederbelebungs-Riegel (eine Loeschung ueberlebt einen
  # gleich alten Schnappschuss) und der Diskriminator, der den Index-Payload von
  # Ordner-Schluessel und Delegation trennt: verwechselt er sie, laeuft ein
  # Schluessel durch den Index-Merge.
  # Seit 1257n faehrt der Test das ECHTE Modul; vorher baute er einen eigenen
  # Mini-Store mit eigener LWW-Rechnung und konnte gar nicht rot werden.
  # Gegenproben vor dem Eintragen: Haus-Grenze beim Speichern raus -> rot;
  # Haus-Grenze beim Loeschen raus -> rot; LWW-Riegel raus -> rot;
  # Wiederbelebungs-Riegel raus -> rot; Diskriminator auf „irgendein kind"
  # aufgeweicht -> rot.
  tests/space-cloud-index-sync.smoke.mjs
  # HAUS-WOLKE-INDEX — LOESCHEN (944). Eine Loeschung im Wolke-Index reiste als
  # blosse Loesch-Notiz: eine Zahl in einem Buendel, das jeder frei erfinden
  # kann. Der Empfaenger uebernahm sie ungeprueft und raeumte danach auf. Zwei
  # Loecher in einem — das Buendel ist nach TOEPFEN gegliedert, ein
  # Wolke-Schnappschuss konnte also auch in Kalender/Aufgaben loeschen lassen
  # (944a), und im eigenen Topf prueft niemand, ob der Absender dort ueberhaupt
  # loeschen darf (944b). Beides faellt still aus: beim Betroffenen fehlen
  # Dateien/Termine ohne jede Meldung, und nichts sieht danach kaputt aus.
  # Der Test faehrt den ECHTEN Modul-Code mit echter Krypto
  # (space-cloud-index-sync.ts, space-cloud-index-delete-signature.ts,
  # space-room-cloud.ts, device-sync-tombstones.ts): Fremd-Topf-Notizen nie
  # uebernommen; eine unsignierte Notiz loescht NICHTS mehr; mit Nachweis
  # greifen Gruender, Bevollmaechtigter und ein Mitglied MIT dem Haekchen
  # „loeschen", ein Mitglied OHNE es und ein Nicht-Mitglied nicht; Schlagwort/
  # Ordner/Haus-Einstellung erben den richtigen Bereich; abgeschriebener,
  # untergeschobener, vorausdatierter und raum-gewaschener Nachweis fallen weg;
  # ein alter Schnappschuss belebt eine berechtigte Loeschung nicht wieder und
  # ein alter Nachweis raeumt eine neuere Wieder-Anlage nicht ab; der Nachweis
  # landet im Archiv (nur so erreicht die Loeschung ein lange offline gewesenes
  # Mitglied), ein verworfener NICHT; der Abgleich zwischen den EIGENEN
  # Geraeten bleibt ungefiltert (sonst braeche der Geraete-Sync mit).
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): Berechtigungs-Pruefung raus -> 9 rot; Unterschrift ungeprueft -> 3
  # rot; unsignierte Notizen wieder uebernehmen -> 6 rot; remove in
  # Bestands-Form wieder anwenden -> 15 rot; Replay-Schutz raus -> 1 rot;
  # behaupteter Raum schlaegt die lokale Aufloesung -> 1 rot;
  # Mitgliedschafts-Pruefung raus -> 1 rot; Zukunfts-Grenze raus -> 1 rot;
  # settings-Sperre raus -> 1 rot; Topf-Filter raus -> 5 rot;
  # `isKnownKind`-Pruefung raus -> 3 rot; Array-/Objekt-Pruefung der Nutzlast
  # raus -> 1 bzw. 3 rot; Datei-Id nicht mehr aus dem Schlagwort-Schluessel
  # gelesen -> 1 rot. Ohne Browser (~0,6 s), deterministisch.
  #
  # ZEIT-ANKER (1203): `T0` ist relativ zur echten Uhr (`Date.now() - 3 h`) und muss
  # es bleiben — festes Kalender-Datum verboten. Zwei Fristen laufen hier gegen
  # `Date.now()` und nehmen kein "Jetzt" von aussen: die Loesch-Notizen verfallen
  # nach 180 Tagen (device-sync-tombstones.ts), die Vollmacht nach 30. Auf einem
  # festen Datum wird die Pruefung darum von selbst rot — dieselbe Klasse wie
  # Fehler #81. Ein Waechter-Check direkt unter T0 faengt einen Rueckfall mit
  # klarem Namen ab.
  tests/space-cloud-index-tombstones.smoke.mjs
  # HAUS-WOLKE-INDEX — HAUS-GRENZE beim SCHREIBEN (1051a). Der Index ALLER
  # Haeuser liegt in denselben Toepfen und ist dort nach `id` geschluesselt. Eine
  # eingehende Index-Nachricht war an nichts gebunden: nicht an das Haus, aus dem
  # sie kam, und nicht an ihren Absender. Wer ueberhaupt eine Haus-Nachricht
  # schicken konnte, legte damit in JEDEM Haus des Empfaengers Eintraege an oder
  # ueberschrieb bestehende (LWW, neuerer Zeitstempel gewinnt) — Name und
  # Speicher-Ort einer fremden Datei umbiegen, ohne je in dem Haus gewesen zu
  # sein. Faellt still aus: nichts sieht danach kaputt aus, die Datei zeigt nur
  # woandershin. Der Test faehrt den ECHTEN Modul-Code mit echter Krypto:
  # Datensatz mit fremdem `spaceId` verworfen (Push + Schnappschuss); Datensatz
  # mit eigenem Haus, aber der Id eines Eintrags aus einem ANDEREN Haus
  # ueberschreibt diesen nicht; ein Nicht-Mitglied aendert nichts (auch nicht mit
  # einer echt unterschriebenen Loeschung im Gepaeck); ein echtes Mitglied kommt
  # weiterhin durch (Schreiben UND Loeschen); Umschlag != Nachricht -> nichts;
  # `settings` mit fremder Haus-Id verworfen (gelesen wird nach Id, nicht nach
  # Haus); eine Loeschung in Haus A fasst weder einen Eintrag aus Haus B an noch
  # verdeckt ihre Loesch-Notiz einen spaeter eintreffenden aus B; der
  # Schnappschuss geht an den AUTHENTIFIZIERTEN Absender, nicht an die im Paket
  # genannte Rueckadresse.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): Mitglieds-Pruefung raus -> 4 rot; Haus aus der Nachricht statt aus dem
  # Umschlag -> 2 rot; Haus-Pruefung am Datensatz raus -> 3 rot;
  # settings-Id-Regel raus -> 1 rot; Ueberschreib-Schutz raus -> 3 rot;
  # Haus-Grenze im Loesch-Nachweis raus -> 1 rot; Haus im Lösch-Notiz-Schluessel
  # raus -> 1 rot (+2 im 944er Smoke); Schnappschuss an die genannte
  # Rueckadresse -> 2 rot. Die Haus-Grenze in `internalRemoveSpaceRecord` ist
  # die zweite Sicherung derselben Stelle (allein 0 rot, zusammen mit der ersten
  # entschaerft 3 rot). Ohne Browser (~1 s), deterministisch.
  tests/space-cloud-index-space-boundary.smoke.mjs
  # HAUS-WOLKE-INDEX — SCHREIB-RECHTE (1051b). 944b hat das LOESCHEN im
  # Wolke-Index an einen unterschriebenen Nachweis gebunden, das SCHREIBEN blieb
  # ungeprueft: `add`/`update` und jede Zeile eines Schnappschusses wurden per
  # Last-Write-Wins uebernommen, ohne zu fragen, WER den Datensatz gemacht hat.
  # Jedes Mitglied konnte damit Eintraege anlegen oder fremde ueberschreiben —
  # Name und Speicher-Ort einer fremden Datei umbiegen genuegte ein neuerer
  # Zeitstempel. Faellt still aus: der Eintrag sieht heil aus, er zeigt nur
  # woandershin. Der Test faehrt den ECHTEN Modul-Code mit echter Krypto: ohne
  # Nachweis passiert nichts; Mitglied OHNE „hochladen" im Raum abgewiesen,
  # Gruender/Bevollmaechtigter/Mitglied MIT Haekchen kommen durch; der Nachweis
  # haengt am URHEBER (weitergereichter Schnappschuss mit fremden, korrekt
  # unterschriebenen Datensaetzen kommt durch — sonst braeche jeder Catch-up);
  # der Nachweis deckt den GANZEN Datensatz (abgeschrieben oder ein Feld
  # nachtraeglich veraendert -> weg); vorausdatiert -> weg; Bestand bleibt
  # liegen; ein Schreiben belebt eine berechtigte Loeschung nicht wieder;
  # Haus-Einstellungen nur Verwaltung, Loesch-Antrag (DSGVO) vom Mitglied selbst
  # aber die ENTSCHEIDUNG nur Verwaltung; Verschieben braucht BEIDE Bereiche;
  # ein noch unbekannter Ordner laesst den Datensatz zuruecklegen und nachziehen,
  # ohne das Raum-Gate zu umgehen.
  #
  # 1534 — DIE ENTSCHEIDUNG UEBER EINEN LOESCH-ANTRAG HAELT. Das Gate las bis
  # dahin `status` aus dem EINGEHENDEN Datensatz: der Absender sagte also selbst,
  # ob er noch schreiben darf (S17). Der Antragsteller schickte seinen Antrag mit
  # neuerem Stempel und `pending` erneut, gewann den LWW-Vergleich, und die
  # Entscheidung des Verwalters war weg — samt `decidedByDeviceId`/`decidedAt`/
  # `decidedReason`, beliebig oft wiederholbar (gemessen 1505d). Faellt still
  # aus: der Antrag steht danach wieder in der offenen Liste und sieht normal
  # aus. Geprueft wird jetzt beides, Status UND Nachweis, nach `accepted` wie
  # nach `rejected` — und die Gegenrichtung gleich mit, denn ein zu scharfer
  # Riegel waere schlimmer als der Befund: ein NEUER Antrag (neue UUID) muss
  # nach der Ablehnung durchkommen (DSGVO), und der eigene noch offene Antrag
  # muss erneut verteilbar bleiben (Offline-Nachlauf).
  # Dazu der zweite Weg an dieselbe Stelle: WEGRAEUMEN. Ein Schreib-Riegel
  # laeuft ins Leere, wenn der Antragsteller den entschiedenen Datensatz
  # stattdessen loeschen darf. Zwei Wege standen offen und sind gemessen — die
  # Datei im raumlosen Bereich (kein Raum-Gate) und eine hier unbekannte
  # Antrag-Id (loest keinen Raum auf; die eigene kennt der Antragsteller, das
  # genuegte als Vorsperre). ACHTUNG beim Erweitern: die Vorsperre-Pruefung
  # braucht eine Loesch-Notiz, die NEUER ist als der Datensatz, den sie verdeckt
  # — mit einer aelteren bleibt sie auch ohne Riegel gruen (eine nachweislich
  # neuere Anlage gewinnt ohnehin, s. Abschnitt 5). Genau so lag sie erst hier.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): Unterschrift ungeprueft -> 4 rot; Berechtigung ungeprueft -> 12 rot;
  # settings-Sperre raus -> 1 rot; Loesch-Antrag ohne Grenze -> 4 rot; alter
  # Bereich beim Verschieben ungeprueft -> 1 rot; unaufloesbarer Bereich gilt als
  # erlaubt -> 2 rot; Zuruecklegen ohne Nachziehen -> 1 rot; fehlender Ordner
  # gilt als bekannt -> 2 rot; Zukunfts-Grenze raus -> 1 rot; Nachweis deckt den
  # Inhalt nicht -> 2 rot; Raum-Ordner-Sonderfall raus -> 2 rot. Ein Rundlauf-Abschnitt faehrt zusaetzlich den ECHTEN
  # Schreibweg (`saveAndBroadcastSpaceRecord`) und schickt seinen Datensatz per
  # JSON hin und zurueck durch den Empfang — sonst pruefte der Test nur seine
  # eigenen Nachweise, und ein Auseinanderlaufen von Ausstellen und Pruefen
  # fiele erst im Betrieb auf.
  # Derselbe Test deckt 1051e mit ab — den ALT-BESTAND. Was vor 1051b entstand,
  # hat keinen Nachweis und bekaeme von allein auch keinen; fuer jeden
  # Beitretenden saehe das Haus leer aus, obwohl die Bytes beim Anbieter liegen.
  # Jedes Geraet zeichnet darum seine EIGENEN Alt-Datensaetze nach. Das ist die
  # heikelste Stelle des ganzen Deckblatts, weil ein zu weiter Nachzeichner die
  # Grenze aus 1051b wieder aufmachte: geprueft wird, dass NUR eigene
  # (`createdByDeviceId` = eigene Id, Loesch-Antrag nur der eigene noch offene)
  # gezeichnet werden, ein fremder beim Weiterreichen NIE, ein vorhandener
  # Nachweis nie ersetzt wird, `updatedAt` stehen bleibt, ein berechtigt
  # geloeschter Eintrag unbeglaubigt bleibt und nicht zurueckkommt, und dass
  # nachgezeichnet NICHT berechtigt heisst (ein Geraet ohne „hochladen" kommt
  # auch gezeichnet nicht durch).
  # Gegenprobe dazu: nur-eigene-Filter raus -> 4 rot; schon belegte Datensaetze
  # mit-auswaehlen -> 2 rot; Loesch-Notiz beim Nachzeichnen ignoriert -> 2 rot;
  # Zeitstempel beim Nachzeichnen neu setzen -> 1 rot; entschiedener
  # Loesch-Antrag gilt als eigener -> 2 rot. Der Schirm in `attachWriteProof`
  # (vorhandenen Nachweis nie ersetzen) ist die zweite Sicherung derselben Stelle
  # (allein 0 rot, zusammen mit dem Filter entschaerft 3 rot).
  # Gegenproben zu 1534, je 20 Laeufe gegen den Mutanten und 20 gegen den heilen
  # Stand (heil: 20 von 20 gruen; jeder Mutant: 20 von 20 rot, kein Flackern):
  # Erlaubnis wieder aus dem eingehenden `status` -> 4 rot; Loesch-Riegel fuer
  # `fileDeleteRequest` raus -> 2 rot. Und in der Gegenrichtung, damit ein zu
  # scharfer Riegel nicht als richtig durchgeht: kein neuer Antrag mehr moeglich
  # -> 4 rot; eigener offener Antrag nicht mehr erneut verteilbar -> 1 rot.
  # Gegenproben zu 1600 (Zeit-Anker der Vollmacht), je 5 Laeufe gegen jeden
  # Mutanten und 5 gegen den heilen Stand, gemessen gegen 94a9de2f (heil: 5 von 5
  # gruen; jeder Mutant: 5 von 5 rot, kein Flackern): den zweiten Zeitpunkt
  # wieder heraus (Stand vor 1600) -> 8 rot. Und in der Gegenrichtung, damit ein
  # zu scharfer Riegel nicht als richtig durchgeht: an der Vollmacht-Stufe hart
  # abweisen statt durchfallen -> 2 rot (die beiden verspaeteten Nachzuegler).
  # Zusaetzlich auf der Laufzeit gemessen, auf der DIESES Gate laeuft (Node
  # v24.18.0 auf dem Bau-Server, hier v22.22.1): 3 von 3 gruen, 93 Pruefungen.
  # Ohne Browser (~6 s), deterministisch.
  #
  # ZEIT-ANKER (1203): `T0` ist relativ zur echten Uhr (`Date.now() - 11 Tage`) und
  # muss es bleiben — festes Kalender-Datum verboten. Elf Tage, weil der spaeteste
  # Stempel hier `T0 + 10 Tage` ist: der bleibt damit Vergangenheit (Zukunfts-Grenze
  # 5 min), und die bei `T0 - 48 h` ausgestellte Vollmacht ist erst 13 ihrer 30 Tage
  # alt. Die Loesch-Notizen verfallen zusaetzlich nach 180 Tagen — beide Fristen
  # messen gegen `Date.now()`. Auf einem festen Datum wird die Pruefung von selbst
  # rot (Klasse Fehler #81); ein Waechter-Check direkt unter T0 faengt das ab.
  tests/space-cloud-index-write-rights.smoke.mjs
  # HAUS — DOWNLOAD-BEREICH, Datenmodell und Ablage (Card 6.94). Ein Haus stellt
  # Dateien bereit; drei Achsen entscheiden GETRENNT, und genau ihre Trennung ist
  # das, was still kaputtgehen kann:
  #   (1) WO der Eintrag steht — an einem Raum. Sichtbarkeit ist die vorhandene
  #       Raum-Maske (6.68), das Duerfen sind die vorhandenen Raum-Rechte (6.4).
  #       Rutscht das je in eine eigene Datei-Rechte-Liste, ist die spaetere
  #       automatische Raum-Zuteilung (Idee 1147) nicht mehr anschliessbar.
  #   (2) WIE er liegt — offen (Klartext, frei weitergebbar) oder gebunden
  #       (verschluesselt, an ein KONTO gebunden, nicht an ein Geraet).
  #   (3) OB er auf die oeffentliche Seite geht — allein der Gruender, Datei fuer
  #       Datei. Ein gebundener Eintrag kann NIE oeffentlich sein, und ein
  #       oeffentlicher traegt immer das Siegel des Hauses.
  # Die drei koennen einzeln aufweichen, ohne dass irgendwo etwas rot wird: ein
  # Eintrag ohne Raum saehe wie „raumlos, also fuer alle" aus; ein Mitglied mit
  # „hochladen" koennte etwas unter die Adresse des Hauses schieben; ein Siegel
  # ohne Inhalts-Bindung liesse sich von einem echten Eintrag abschreiben und mit
  # anderer Datei weiterreichen. Der Test faehrt darum den ECHTEN Empfangsweg mit
  # echter Krypto und deckt zusaetzlich ab, dass die Berechtigung am KONTO haengt
  # (sie gilt auf dem zweiten Geraet derselben Person, und ein fremdes Konto legt
  # dieselbe Nachricht gar nicht erst ab).
  # Die heikelste Stelle ist dabei, WIE der Aussteller lernt, welches Konto hinter
  # einem Geraet steht: aus der Anfrage des Mitglieds. Glaubte er dabei die
  # mitgeschickte Konto-Kennung, statt sie gegen den mitgeschickten Schluessel zu
  # rechnen, koennte ein anderes Mitglied die Kennung des Berechtigten mit dem
  # EIGENEN Schluessel vorlegen — und bekaeme ab dann dessen Berechtigungen.
  # Gegenprobe (gemessen): Gruender-Vorbehalt raus -> 3 rot; Siegel-Pflicht fuer
  # oeffentlich raus -> 2 rot; gebunden+oeffentlich erlaubt -> 1 rot; Raum-Gate
  # raus -> 2 rot; Konto-Kennung der Anfrage ungeprueft -> 2 rot; Merker des
  # Ausstellers ignoriert (nach Behauptung antworten) -> 1 rot; Konto-Bindung
  # beim Ablegen einer eingehenden Berechtigung raus -> 1 rot.
  # Ohne Browser (~9 s), deterministisch.
  tests/space-downloads.smoke.mjs
  # HAUS — GEBUNDENE ABLAGE auf dem Geraet (Card 6.95, 1081b). Was ein Haus
  # GEBUNDEN bereitstellt, liegt auf dem Geraet verschluesselt und ist nur ueber
  # die App nutzbar, nie ueber den Dateimanager (S16). Vier Zusagen, die alle
  # still brechen koennen:
  #   (1) Abgelegt wird der SFv1-GEHEIMTEXT. Legte hier je jemand den Klartext
  #       hin, saehe die App gleich aus — und der Inhalt laege offen im
  #       Geraetespeicher, wo jede Sicherung ihn mitnimmt.
  #   (2) Der Schluessel haengt an der BERECHTIGUNG (Konto), nicht am Geraet.
  #       Ohne sie darf gar nichts erst geholt werden.
  #   (3) Ohne ENTSPERREN gibt es nichts — und was offen war, faellt beim
  #       Zugehen. Der Sperr-Schirm legt sich nur DARUEBER; eine offene
  #       Objekt-Adresse ueberlebte ihn sonst und waere von jeder Stelle der App
  #       ladbar. Auch der enge Fall zaehlt: geht die Auto-Sperre WAEHREND des
  #       Oeffnens zu (bei einer grossen Datei liegt dazwischen ein ganzer
  #       Download), kennt das Fallenlassen die Adresse noch nicht.
  #   (4) Was die App nicht selbst anzeigen kann, wird NICHT an eine fremde App
  #       weitergereicht (PDF, Installer) — das waere der Weg aus dem Schutz
  #       heraus. SVG laeuft aus demselben Grund nicht durch ein Bild-Element.
  #   (5) IN STUECKEN (1215a): Ein grosser Eintrag liegt als Reihe von Stuecken
  #       hier, je Stueck eine Zeile. Dazu kommen zwei Zusagen, die still
  #       brechen: was ANGEFANGEN, aber nicht fertig ist, gilt als NICHT
  #       vorhanden (sonst stuende „Auf diesem Geraet" an einer halben Datei,
  #       die sich nie oeffnen laesst), und ein Raeumen laesst KEIN Stueck
  #       zurueck (sonst bleibt Geheimtext ohne Eintrag daneben liegen, R6).
  #       Und weiter gilt: was VOR dem Umbau am Stueck abgelegt wurde, geht
  #       danach weiter auf (S15) — das fahren die Abschnitte 1-11 unveraendert.
  #   (6) WEITERMACHEN STATT VON VORN (1215b): Ein abgebrochener Abruf laesst
  #       liegen, was er schon geholt hat — sonst finge jeder Netz-Aussetzer bei
  #       einer grossen Datei wieder bei null an. Zwei Seiten davon brechen
  #       still: ein Abbruch darf NICHT raeumen (nur falsche Bytes duerfen das),
  #       und eine Kopf-Zeile, der ein Stueck fehlt, darf NICHT weiter
  #       „Auf diesem Geraet" behaupten (S7) — sie faellt auf „angefangen"
  #       zurueck, waehrend die vorhandenen Stuecke liegen bleiben.
  #   (7) GRENZEN UND WAHRHEIT (1215c): Was das Geraet nicht traegt, steht VOR
  #       dem Versuch da — frueher lief die App in die 2-GiB-Blob-Wand und die
  #       Anzeige-Einheit starb ohne Fehler, es gab also gar keine Stelle mehr,
  #       die etwas haette sagen koennen. Konnte ein Inhalt nicht liegen
  #       bleiben, wird der Grund gemeldet statt verschluckt. Und war er vom
  #       System GERAEUMT, heisst es „geraeumt" und nicht „nicht erreichbar" —
  #       dafuer merkt sich die Ablage (nur) die Kennungen dessen, was hier
  #       einmal vollstaendig lag, und liest den Merker BEVOR sie neu anfaengt.
  #       Dazu die Dauerhaft-Zusage: erbeten wird sie dort, wo sie zaehlt; wo
  #       sie fehlt, sagt die Oberflaeche das, statt „Auf diesem Geraet" ueber
  #       ihre Deckung hinaus zu behaupten (S7, S15).
  #   (8) DIE GRENZE FRAGT DAS GERAET (1215n): Eine feste Zahl geht daran
  #       vorbei — gemessen starb der Blob-Weg schon ab ~1,7 GB in einer
  #       2-GB-Schranke, waehrend die Warnung erst bei 2 GiB griff. Dazwischen
  #       starb die App weiter STILL, also genau der Zustand, gegen den 1215
  #       gebaut ist. Und: ein fertig abgelegter Eintrag darf beim Oeffnen NICHT
  #       noch einmal ganz durchgerechnet werden (gemessen 12,5 s je GB, bei
  #       jedem Oeffnen) — die Kopf-Zeile gilt erst, wenn der Hash stimmt, also
  #       ist beim zweiten Mal nichts mehr zu sagen.
  # Gegenprobe (gemessen): Sperr-Tor beim Oeffnen raus -> 1 rot; Fallenlassen
  # beim Zugehen raus -> 1 rot; Nachpruefung nach dem Ausgeben raus -> 2 rot;
  # Berechtigungs-Pruefung raus -> 1 rot; Besitzer-Bindung raus -> 1 rot;
  # Generations-Pruefung raus -> 2 rot; Ablage-Raeumung beim Entfernen raus ->
  # 1 rot; Hash-Gegenrechnung raus -> 2 rot; angefangene Ablage gilt als
  # vorhanden -> 1 rot; Raeumen nimmt nur die Kopf-Zeile -> 1 rot; Liste zaehlt
  # Stueck-Zeilen mit -> 2 rot; Hash ueber das Ganze beim Stueck-Lesen raus ->
  # 3 rot; kein Fortsetzen (jeder Anlauf faengt neu an) -> 7 rot; Abbruch
  # raeumt das Geholte weg -> 3 rot; Abzeichen bleibt trotz fehlendem Stueck
  # -> 2 rot; Grenze wird nicht vorher gesagt -> 3 rot; Speicher-Not wieder
  # verschluckt -> 2 rot; Merker beim Fertigwerden nicht gesetzt -> 2 rot;
  # Merker bleibt nach dem Hergeben stehen -> 1 rot; Merker erst NACH dem
  # Neuanfang gelesen -> 1 rot; Zusage nie erneut erbeten -> 4 rot; Grenze
  # wieder als feste Zahl -> 3 rot; Geraete-Speicher ignoriert -> 3 rot;
  # fertiger Eintrag wird doch neu durchgerechnet -> 1 rot.
  # Ohne Browser, deterministisch.
  tests/space-download-vault.smoke.mjs
  # REGAL ALS STROM — Bereichs-Anfragen auf einen gestueckelten Eintrag
  # (Card 6.95, 1215b). Ein Film soll SOFORT an jede Stelle springen, statt erst
  # ganz geladen zu werden. Der Service Worker beantwortet dafuer eine
  # gewoehnliche Adresse wie ein Datei-Server; gerechnet wird alles in der Seite,
  # und genau das prueft diese Sorte (der Worker selbst bleibt dumm). Vier
  # Zusagen, die alle STILL brechen — es sieht identisch aus, wenn im
  # Hintergrund doch die ganze Datei durchlaeuft:
  #   (1) Ein Sprung holt NUR die Stuecke, in denen die gefragten Bytes liegen.
  #   (2) Der Vorrat aufgemachter Stuecke bleibt klein, egal wie lang gelesen
  #       wird — sonst stapelt sich der Klartext waehrend des Films.
  #   (3) `bytes=0-` („den ganzen Rest") wird BEGRENZT beantwortet. Woertlich
  #       genommen laege die Datei wieder am Stueck im Speicher, also genau die
  #       Grenze, gegen die 1215 gebaut ist.
  #   (4) Die Koepfe stimmen (200/206/416, Content-Range): daran haengt, ob ein
  #       Abspieler ueberhaupt springt und ob der Balken die Wahrheit zeigt.
  #   (5) In der HUELLE (1215p) beantwortet nicht der Service Worker, sondern
  #       ein eigenes Protokoll — und dort geht eine Antwort als GANZES heraus,
  #       der Rumpf laesst sich nicht nachziehen. Kopf und Rumpf muessen darum
  #       dasselbe sagen: `Content-Range` endet am GELIEFERTEN Haeppchen. Ein
  #       Kopf, der mehr verspricht, laesst den Abspieler auf Bytes warten, die
  #       nie kommen — und das sieht wie ein haengendes Video aus, nicht wie ein
  #       Fehler.
  # Gegenprobe (gemessen): Ausschnitt im Stueck ignoriert -> 3 rot;
  # Haeppchen-Grenze raus -> 3 rot; Vorrat waechst unbegrenzt -> 1 rot; 416 wird
  # stillgebogen -> 1 rot; Schluss-Bereich (bytes=-N) falsch gelesen -> 1 rot;
  # Huellen-Antwort verspricht die volle Spanne statt des Haeppchens -> 2 rot.
  # Ohne Browser (~2 s), deterministisch.
  tests/space-download-stream.smoke.mjs
  # REGAL IN STUECKEN — das Stueck-Format des Download-Bereichs (Card 6.94/6.95,
  # 1215a). Eine grosse Datei laeuft nicht mehr am Stueck durch den
  # Arbeitsspeicher: sie wird geschnitten, jedes Stueck einzeln verschluesselt
  # und einzeln abgelegt. Vier Zusagen haengen daran, alle still brechbar:
  #   (1) Der Inhalt-Hash ueber das GANZE bleibt DERSELBE Wert. Er steht im
  #       Datensatz und im Siegel des Hauses; aenderte ihn das Stueckeln, waere
  #       jede gesiegelte Datei auf einen Schlag ungueltig — und das faellt erst
  #       beim Pruefen des Siegels auf, nicht beim Bauen.
  #   (2) Jedes Stueck traegt seine eigene Pruefsumme, damit ein falsches Stueck
  #       dort auffaellt, wo es ankommt — nicht Gigabytes spaeter.
  #   (3) Beim GEBUNDENEN Eintrag ist der Kopf des Stuecks mitgedeckt (aad):
  #       vertauscht, umnummeriert oder aus einem anderen Eintrag
  #       untergeschoben geht gar nicht erst auf. Beim OFFENEN gibt es keinen
  #       Schluessel — dort ist der Kopf ein Fehler-Pruefer, kein
  #       Echtheits-Beweis, und genau so steht es auch dran (S7).
  #   (4) Ein OFFENER Eintrag bleibt am Stueck, solange er kann: an seinem einen
  #       Objekt haengt die oeffentliche Adresse. Wer ihn frueher stueckelt,
  #       nimmt jeder oeffentlich gestellten Datei ihren direkten Link.
  # Gegenprobe (gemessen): Pruefsumme je Stueck raus -> 1 rot; Kopf nicht
  # mitgedeckt (kein aad, beide Seiten) -> 1 rot; Nummern-Pruefung raus -> 1 rot;
  # Anzahl-Pruefung raus -> 1 rot; Laengen-Pruefung raus -> 1 rot; offener
  # Eintrag wie gebunden gestueckelt -> 1 rot.
  # Ohne Browser (~2 s), deterministisch.
  tests/space-download-chunks.smoke.mjs
  # MITLAUFENDES SHA-256 (1215a). `crypto.subtle.digest` kann nur alles auf
  # einmal — die Bytes muessten dafuer am Stueck im Speicher liegen, also genau
  # das, was im Regal fallen soll. Der mitlaufende Rechner (Eigenbau, FIPS 180-4)
  # muss darum BIT FUER BIT dasselbe liefern wie der eingebaute: an diesem Wert
  # haengen der Datensatz, das Siegel des Hauses und jeder schon abgelegte
  # Eintrag. Ein Fehler hier faellt nirgends auf — er macht nur irgendwann ein
  # Siegel ungueltig. Geprueft wird gegen `crypto.subtle.digest` bei jeder Laenge
  # rund um die 64-Byte-Bloecke und mit beliebig zerschnittener Eingabe.
  # Gegenprobe (gemessen): Laengenfeld im Abschluss weggelassen -> 4 rot; eine
  # Runden-Konstante verdreht -> 5 rot; Rest-Puffer zwischen den Aufrufen
  # ignoriert -> 3 rot.
  # Ohne Browser (~2 s), deterministisch.
  tests/sha256-stream.smoke.mjs
  # HAUS — DIE BIBLIOTHEK, das Regal des Kontos (Card 6.96, 1081c). Was ein Konto
  # laden darf, gehoert dem KONTO — nicht dem Geraet und nicht dem einen Haus.
  # Drei Sachen koennen hier still falsch werden:
  #   (1) Die Quelle muss die BERECHTIGUNG sein, nicht der Index. Der Index kommt
  #       als Schnappschuss des ganzen Hauses und enthaelt auch Fremdes — waere er
  #       die Quelle, staende im Regal, was mir gar nicht gehoert.
  #   (2) Ein Inhalt, dessen Angaben noch nicht da sind, muss TROTZDEM drinstehen.
  #       Das ist der Zustand kurz nach einem Geraete-Wechsel; ihn wegzulassen
  #       saehe fuer den Menschen wie Verlust aus.
  #   (3) Eine abgelaufene Berechtigung wird AUSGEWIESEN, nicht still entfernt —
  #       und sie zaehlt fuer den Einstieg mit, sonst ist der Weg zur Erklaerung
  #       genau dann weg, wenn jemand sie braucht.
  # Gegenprobe (gemessen): offener Eintrag zaehlt als Bibliotheks-Inhalt -> 1 rot;
  # Eintrag ohne Angaben uebersprungen -> 1 rot; Ablauf nicht ausgewiesen -> 1 rot;
  # Zaehler ueberspringt Abgelaufenes -> 1 rot; nur das erste Haus -> 2 rot;
  # Ablage je Eintrag statt einmal -> 1 rot.
  # Ohne Browser, deterministisch.
  tests/space-library.smoke.mjs
  # HAUS — WAS DRANGESCHRIEBEN STEHT (Card 6.95/6.96, 1081d). Aras' Wunsch war
  # „kann nicht geklaut werden oder kopiert, also keine Piraterie". Genau das
  # koennen wir nicht halten: eine Kopiersperre muesste den Schluessel auf dem
  # Geraet des Nutzers verstecken, und bei offenem Quellcode (R9) steht
  # nachlesbar, wo er liegt. Der Waechter haelt beide Haelften der Regel fest:
  #   (1) Die verbotene Zusage steht NIRGENDS — in keiner der 27 Sprachen, in
  #       keinem Bedienungs-Kapitel, in keinem fest eingebauten Text. Eine
  #       Uebersetzung, die mehr verspricht als das Original, ist genau der Fall
  #       aus Deckblatt 920.
  #   (2) Was wirklich haelt, steht sehr wohl da — sonst waere die stillste Art,
  #       den Waechter zufriedenzustellen, gar nichts mehr zu schreiben.
  # Gegenprobe (gemessen): verbotene Zusage in `de` -> 1 rot; dieselbe in `en`
  # -> 1 rot; Grenze am Betrachter weggelassen -> 1 rot; Grenze in der
  # Bibliothek durch eine Beschwichtigung ersetzt -> 1 rot.
  # Ohne Browser, deterministisch.
  tests/no-uncopyable-claims.smoke.mjs
  tests/space-access-notify.smoke.mjs
  # HOUSE — HOW TWO MEMBERS GET A SESSION AT ALL (1291). Everything a house
  # sends from one device to another runs through `sendSpaceSync` ->
  # `encryptSpaceSync` -> `establishSession`, and that chain needs the other
  # side's pre-key bundle. A bundle was learned at exactly two places: the P2P id
  # handshake and contact pairing. Joining a house taught none — so two people
  # who are only fellow house members had NO session and no way to one, and
  # `sendSpaceSync` answered `no_session` BEFORE any `fetch`. Not a single
  # `POST /space-sync` ever left the founder, which is what the tester measured
  # (1197ad/1197ah). One cause, three symptoms: role change, removal notice and
  # house death all came into being correctly signed at the sender and could
  # never be posted. The bundle now rides on the house meta line, verified
  # self-certifying (device id derived from the enclosed key, account signature
  # against that key) — whoever carries it can substitute nothing, the server
  # included, so this is a relay and not a server key stock (S2, 379e).
  # Counter-probes before entering it (10 mutants, each reverted afterwards and
  # the reset checked by `diff`): 1291 reverted, nothing learned on the meta line
  # -> 8 red; bundle stored unverified -> 5 red; house check removed -> 1 red;
  # own echo no longer recognised -> 1 red; an answer answered again (ping-pong)
  # -> 1 red; every bundle counts as new (probe storm) -> 1 red; a foreign bundle
  # may be announced -> 1 red; the line no longer announces its bundle -> 1 red;
  # the line no longer answers an announcement -> 1 red; no re-probe after a
  # newly learned bundle -> 1 red. Against the healthy state 5 runs, 0 times red
  # (28 checks, ~3.6 s). The session in check 3 is a REAL X3DH session
  # (libsignal `processPreKey` on generated key material), and check 1 measures
  # the wall before it — without that line the rest would prove nothing.
  # No browser, deterministic.
  tests/space-bundle-exchange.smoke.mjs
  # HOUSE — THE BUNDLE THAT TRAVELS WITHOUT ANYBODY BEING ONLINE (1291 step F).
  # The run above closes the finding for two members who have the house OPEN at
  # the same time; the meta line exists only while the detail view stands. This
  # one takes the simultaneity out. The requester's bundle rides in the join
  # request, the founder's in the answer, and BOTH lie in the row until they are
  # collected (1220) — so the third case of the cover sheet (the founder accepts
  # while the member is closed) no longer waits on a coincidence the member
  # cannot see (P14). From there the founder holds a bundle of every member and
  # can seal to each, so it hands them on in the roster it already signs, and
  # member-to-member needs no coincidence either.
  # The expected device id ALWAYS comes from the caller's own record — the
  # founder's join-request row, the joiner's own pending mark, the roster entry —
  # never out of the offer beside it (S17); `learnPeerBundleOffer` is the one
  # gate. The incoming roster is stripped in the merge exactly like the device
  # proof (1221) and written back only verified.
  # Also measured, because it was asked instead of assumed: a CONSUMED PRE-KEY.
  # A bundle learned at join time lies in IndexedDB for good while the signed
  # pre-key rotates every 7 days — the run encrypts with the OLD bundle, decrypts
  # on the other side, and shows the same message failing once the old signed
  # pre-key is pruned (nothing in the app prunes one; `removeSignedPreKey` has no
  # caller).
  # Counter-probes before entering it (10 mutants on this run, each reverted and
  # the reset checked by `diff`): expected id taken out of the bundle -> 5 red;
  # roster bundle stored unverified -> 2 red; verified bundle not written back
  # -> 1 red; `rememberMemberBundle` writes onto the first entry it finds
  # -> 1 red; merge no longer strips -> 2 red; own entry sends the stored copy
  # instead of the live mirror -> 2 red; payload carries no bundle -> 4 red; join
  # request no longer carries it -> 1 red; the joiner takes the founder id out of
  # the FRAME -> 1 red; the child sends none to its guardian -> 1 red. Against the
  # healthy state 46 checks, 0 red. No browser, deterministic.
  # The wire itself is measured by `signaling-server/join-bundle.smoke.mjs`
  # (phase 1b glob, 6 checks, 6 further mutants, all red).
  tests/space-join-bundle.smoke.mjs
  # HOUSE — THE THREE THINGS BEHIND THE CASE THAT NOW WORKS (1291 k/l/m). All
  # three are the same failure in three places: the screen says something other
  # than what is true, and nothing marks it as the stale or the half one.
  #   k  A house that arrives while nobody else is online stood there as a stub
  #      called „Space" — a hard-coded English word on a German screen, outside
  #      the language files, so not even translatable in the other 26. And a name
  #      that is not the house's name is worse than none: the joiner HAS the real
  #      one in its own pending mark. Now: sealed answer -> own mark -> a
  #      translated placeholder, plus a state on the tile and a banner inside
  #      that say what is missing, who resolves it, and that the person
  #      themselves does not have to (P14). `spaceAwaitsFounder` is the ONE rule
  #      both read (A22) and it is read off the roster, not off a stored marker,
  #      so it clears itself with the first house state — no marker that can be
  #      set and forgotten, no cut-off date for existing houses (S15).
  #   l  The founder was told „noch nicht abgeholt" about a member who had
  #      collected the house minutes ago — measured at almost THREE minutes, with
  #      the heading beside it already saying (0). That is the one place the
  #      founder looks to answer „did my decision arrive?", the question this
  #      whole cover sheet is about, and a false no there is the expensive
  #      direction of P16. The members tab now reads again on a tick while it is
  #      open AND visible, and at once when the screen comes back.
  #   m  A removal cleared the device but not the screen: whoever had the house
  #      OPEN kept seeing it — name, members, channels, „Einstellungen ·
  #      Verwalten" — for the 90 s the tester watched, with the tiles still
  #      buttons. The bolt sits where „is not there any more" becomes a screen
  #      and watches the house list itself, so it carries EVERY way a house
  #      disappears (removal, purge after a death, deletion on a second device),
  #      not just the one that was measured (S12).
  # Counter-probes before entering it (17 mutants, each reverted and the reset
  # checked by `diff`): roster not consulted -> 2 red; founder told to wait for
  # themself -> 2; claims without an identity -> 1; the English word back -> 2;
  # own mark skipped -> 1; chip turned into a quiet line -> 1; tile state gone
  # -> 1; banner gone -> 1; „closed" no longer wins -> 1; list read once again
  # -> 1; tick asks while nobody looks -> 1; no read on coming back -> 1; tick
  # far too slow -> 1; open house no longer closed -> 1; screen goes back but the
  # lines stay open -> 2; bolt no longer watches the list -> 1; banner stops
  # saying who resolves it -> 1. An 18th mutant stayed GREEN and was the finding:
  # an `isSameSpacePerson` call in `spaceAwaitsFounder` could never change the
  # verdict — dead line, removed instead of covered.
  # Against the healthy state 43 checks, 0 red. No browser, deterministic.
  # The new tile state is measured for contrast by the UI standard audit, which
  # walks every kind in `SPACE_TILE_STATES` on every tone by itself
  # (`tests/ui-standard-audit.haus.spec.ts`, green light and dark).
  tests/space-stub-state.smoke.mjs
  tests/space-sync-roster.smoke.mjs
  # HAUSSTAND AN FREMDE (1274) — die zweite Haelfte davon. Der Test darueber
  #        deckt den ROSTER ab; alles daneben fuhr ungeprueft mit, weil es keinen
  #        eigenen Filter hatte: der Stundenplan samt Klarnamen der Lehrkraft,
  #        die Kind-Konfigs mit OGS-Zeiten und BUS-ANKUNFT, Ferien, die damalige
  #        Erbfolge, Rechte-Matrix, Vollmachten, Zahlungslage — und `visibility`,
  #        also die Auskunft "ich bin privat". Wer eine Haus-Kennung erriet oder
  #        noch kannte, bekam das auf Anfrage zugestellt, versiegelt an ihn
  #        selbst. Damit reicht der Befund vom Datenschutz in den Kinderschutz.
  #        Der Schutz ist eine POSITIVLISTE (`GUEST_SYNC_FIELDS`): was nicht
  #        drinsteht, geht nicht hinaus, auch wenn es erst morgen erfunden wird.
  #        Genau diese Eigenschaft bricht leise — es genuegt, ein Feld in die
  #        Liste zu schreiben statt es zu begruenden, und die Antwort sieht beim
  #        Empfaenger danach aus wie vorher. Der Test misst BEIDE Richtungen:
  #        auch dass ein Mitglied und sein Zweitgeraet weiter ALLES bekommen (ein
  #        zu schmaler Sync verliert echte Daten und ist der teurere Fehler).
  #        Gegenprobe vor dem Eintragen (gemessen, jede Mutante danach
  #        zurueckgedreht): Filter aus `buildSyncPayload` ausgebaut -> 48 rot;
  #        Mitglieder bekommen auch nur die Gast-Sicht -> 12 rot; Stundenplan und
  #        Kind-Konfigs in die Positivliste geschmuggelt -> 12 rot;
  #        Mitglieds-Frage auf rohen ID-Vergleich (Geschwister-Geraet faellt
  #        raus) -> 3 rot; Inbox-Responder wieder ungefiltert -> 2 rot;
  #        visibility-Guard beim Empfang zurueckgedreht -> 1 rot; else-Leeren der
  #        Aufgaben-Vorlagen zurueck -> 1 rot; Stundenplan-Ersetzung wieder
  #        bedingungslos -> 1 rot. Gegen den heilen Stand 11 Laeufe, 0-mal rot
  #        (102 Pruefungen, ~3,6 s). Ohne Browser, deterministisch.
  #        1274 Schritt J: Die Positivliste gilt nur noch fuer ein GELISTETES
  #        Haus. Steht das Haus nicht im Verzeichnis, bekommt ein Nicht-Mitglied
  #        gar nichts mehr (`null`, geschwiegen) — vorher hing die Auslieferung
  #        an "kennt die Kennung und hat eine Leitung", einem Zustand, den der
  #        Gruender nicht zuruecknehmen kann. Wer freiwillig ging, bekam damit
  #        dauerhaft den AKTUELLEN Stand des Schaufensters. Der Test misst jetzt
  #        auch das, samt der teureren Gegenrichtung: Mitglied, Zweitgeraet und
  #        Gruender behalten ihren vollen Stand AUCH bei einem privaten Haus.
  #        Gegenprobe vor dem Eintragen (9 Mutanten, jeder vorher als "im Baum"
  #        belegt, jeder danach zurueckgedreht): Listungs-Riegel ausgebaut
  #        -> 7 rot; `spaceIsListed` immer true -> 9 rot; Vorgabe auf public
  #        gedreht -> 2 rot; Inbox-Responder mit fest verdrahtetem 'public'
  #        -> 1 rot; Inbox-Responder sendet trotz `null` -> 1 rot; der eine
  #        Ausgang sendet trotz `null` -> 1 rot; Mitglieds-Frage aus
  #        -> 23 rot; Geschwister-Geraet faellt raus -> 6 rot; Direktversand
  #        `sendSpaceSync(x, buildSyncPayload(...))` wieder eingebaut -> 1 rot.
  #        Gegen den heilen Stand 12 Laeufe, 0-mal rot (131 Pruefungen).
  tests/space-sync-stranger.smoke.mjs
  # ROSTER AUS FREMDER HAND (1536) — die Gegenrichtung zu 1274: dort geht es
  #        darum, was HINAUS geht, hier darum, was HEREIN darf. Ein ankommender
  #        `space_sync` wurde angewendet, ohne dass irgendwo gefragt wurde, ob
  #        der Absender ueberhaupt zum Haus gehoert: die vom Umschlag
  #        BEGLAUBIGTE Kennung wurde eine Zeile vor dem Merge fallen gelassen,
  #        geglaubt wurde dem Rumpf (S17). Gemessen (Schritt C, echte
  #        Browser-Geraete): ein Fremder mit einer EINSEITIGEN libsignal-Leitung
  #        schrieb sich als `guest` in den Roster des Ziels — und bekam damit
  #        genau das, was 1274 zugemacht hat, durch die andere Tuer: 29 Felder
  #        statt der Gast-Antwort, mit Klarname der Lehrkraft, Bus-Ankunft und
  #        Kind-Kennung (R1/R2). Zweite, groessere Wirkung: ohne
  #        `removedMembers` ersetzt der Alt-Sender-Pfad die Mitgliederliste —
  #        EINE Nachricht warf den Gruender aus seinem eigenen Haus, das hielt
  #        ueber den Neustart, und danach bekamen die echten Mitglieder nur noch
  #        die Gast-Antwort (28 -> 19 Felder).
  #        Warum es ein Netz braucht: der Riegel ist eine Eingangs-Pruefung an
  #        EINER Stelle (`space-sync-admission.ts`) und bricht lautlos in BEIDE
  #        Richtungen — zu offen (der Befund kommt zurueck) oder zu dicht (kein
  #        Haus synct mehr, und DAS ist der teurere Fehler: Erstbezug und
  #        Zweitgeraet stehen deshalb als eigene Pruefungen drin).
  #        Gegenprobe vor dem Eintragen (11 Mutanten, jeder einzeln gesetzt und
  #        abgelesen, jeder danach zurueckgedreht; dahinter der Halt, an dem er
  #        stirbt): Absender gar nicht pruefen -> 11 rot; Erstbezug
  #        bedingungslos -> 7 rot; Roster-Pruefung bei bekanntem Haus weg
  #        -> 3 rot (Gruender/Mitglied/Geschwister); nur die Mitglieds-ID
  #        vergleichen -> 1 rot (Geschwister-Geraet); Gruender-Anker weg
  #        -> 1 rot; `verifyMemberDevices` ueberspringen -> 4 rot;
  #        `guarded`-Rettung im Alt-Sender-Pfad ausbauen -> 2 rot;
  #        Alt-Pfad vereinigt statt zu ersetzen -> 1 rot; Alt-Pfad uebernimmt
  #        gar nichts -> 2 rot. Zwei ABSICHTLICH gruene: die Vorsortierung auf
  #        den Konto-Schluessel weglassen -> 0 rot (sie spart Rechenzeit, sie
  #        ist kein Riegel), und alle Bezeichner durchgaengig umbenennen
  #        -> 0 rot (der Lauf haengt an der Zusicherung, nicht an Namen).
  #        Jeder der 18 Halte wird von mindestens einem Mutanten rot gemacht.
  #        Gegen den heilen Stand 12 Laeufe, 0-mal rot (18 Pruefungen, ~3,7 s
  #        je Lauf). Zusaetzlich dort gruen gesehen, WO das Gate laeuft
  #        (Bau-Server, Node v22.23.2), gemessen gegen origin/main 696cd32f.
  #        Echte WebCrypto, kein Browser, kein Netz, deterministisch.
  tests/space-sync-admission.smoke.mjs
  # KONTO-SCHLUESSEL-NACHFOLGE (1843, Card 4.118): Ein entferntes Geraet behaelt
  # den privaten Konto-Schluessel und bestand damit jede Kette „gehoert das zum
  # Konto?" — jetzt datiert, beliebig oft. Der Wechsel beim Entfernen macht den
  # alten Schluessel zum ABGELOESTEN, und ein abgeloester weist niemanden mehr
  # aus. Leise Brueche: die Abloesungs-Frage faellt aus der Kette (alles gruen,
  # und das entfernte Geraet ist wieder drin), „aeltester gewinnt" holt den
  # alten Schluessel zurueck, oder eine Gabelung zaehlt doch. Echte WebCrypto,
  # ohne Browser. Gegenproben vor dem Eintragen (jedes Mal rot, danach
  # zurueckgedreht): Abloesungs-Frage aus Kette + Beglaubigung -> 3 rot;
  # Abloesungs-Frage im Topf-Merge -> 1 rot; 14-Tage-Grenze des Zusammenlaufens
  # -> 1 rot; Gabelungs-Regel auf „mind. ein Ende" -> 2 rot; nextSig nicht
  # geprueft -> 1 rot; Wache „schon gewechselt" im Merge -> 1 rot.
  tests/account-key-lineage.smoke.mjs
  # KEIN ROHES NUL-BYTE IM QUELLTEXT (1843w): ein einziges macht die Datei fuer
  # ripgrep zur Binaerdatei, und jede baumweite Suche liefert fuer sie NICHTS —
  # lesbar wie ein sauberes Ergebnis. So stand `account-key-lineage.ts` unsichtbar
  # im Baum. Gegenprobe vor dem Eintragen: rohes NUL an eine Datei gehaengt -> rot.
  tests/source-no-nul.smoke.mjs
  # …UND WO DIE NACHFOLGE GREIFEN MUSS (1843g–j). Vier Laeufe, je einer je Weg,
  # auf dem ein entferntes Geraet mit dem alten Schluessel zurueckkam oder ein
  # ehrlicher Kaeufer etwas verloeren haette. Jeder baut die Lage mit echten
  # Schluesseln und getrenntem Speicher je Geraet nach.
  # Handschlag (offer/request/deliver/ack traegt K2, R als Aussteller ohne
  # Wirkung): mitgeschickten Schluessel nicht uebernehmen -> 5 rot; Schluessel-
  # Frage beim Quittieren raus -> 2 rot; `deliver` ohne Schluessel -> 5 rot.
  tests/account-key-rotation-handshake.smoke.mjs
  # Kontakte (Weg 2 aus 1843b): Pruefung gegen den gebundenen Schluessel raus
  # -> 3 rot; Aufnahme der Kette im Empfangs-Weg des p2p-manager raus -> 4 rot;
  # Nachrechnen bei bekannt gewordener Abloesung raus -> 1 rot; der Riegel
  # gegen das Ueberschreiben eines neueren Belegs raus -> 1 rot (3 von 3
  # Laeufen); Neu-Koppeln bindet nicht um -> 3 rot. (Die Aufnahme DIREKT in
  # `verifyRosterAttestation`/`handleIncomingDeviceRoster` blieb als Mutant
  # gruen: sie ordnet nur, die tragende Aufnahme sitzt im p2p-manager.)
  tests/account-key-contacts.smoke.mjs
  # Haeuser und Gruppen (Weg 1 aus 1843b, Rennen ueber mehrere Knoten,
  # Gruppen-Beleg, Gruender-Anker): Abloesungs-Frage vor dem Merker raus -> 8
  # rot; Ketten-Aufnahme in `computeBestMemberDevices` raus -> 10 rot; sofortiges
  # Herauswerfen bei bekannt gewordener Abloesung raus -> 2 rot; gemerkte
  # Zugehoerigkeit bleibt stehen -> 1 rot; Gruender-Anker wieder nur
  # Fingerabdruck -> 3 rot; Kette nicht an den alten Beweis geheftet -> 2 rot.
  tests/account-key-spaces.smoke.mjs
  # Download-Freigaben (P15): abgeloesten privaten Teil nicht aufheben -> 1 rot;
  # auf abgeloesten Schluessel verpacken -> 3 rot; Merker folgt dem Nachfolger
  # nicht -> 3 rot; umstrittener Schluessel zaehlt -> 2 rot; Mitglieds-Geraet
  # holt den Merker nicht zurueck -> 1 rot.
  tests/account-key-downloads.smoke.mjs
  # HAUS AUF ALLEN EIGENEN GERAETEN (1221): Ein Mitglied traegt eine
  # KONTO-SIGNIERTE Geraete-Liste; darueber faechern Haus-Sync, Sender-Keys und
  # Kanal-ACL auf alle Geraete derselben Person auf. Zwei Bruch-Arten, beide
  # leise: die Kette laesst ploetzlich mehr durch (ein Sync-Partner schreibt
  # fremde Geraete in ein Haus — S17), oder sie laesst zu wenig durch (das
  # eigene Zweitgeraet gilt wieder als Fremder und das Haus verschwindet dort,
  # genau Aras' Symptom aus 1213). Beides sieht man keiner Datei an und beides
  # faellt erst auf einem ZWEITEN Geraet auf. Der Test baut die Schluessel
  # selbst ueber die echte WebCrypto-Kette, laeuft rein rechnerisch ohne
  # Browser (~1 s). Gegenprobe vor dem Eintragen (jedes Mal rot, danach
  # zurueckgedreht): Beweis-Schnitt in `sanitizeIncomingMember` entfernt -> 2
  # rot; `filterMembersForRecipient` wieder auf den rohen ID-Vergleich -> 3 rot.
  tests/space-member-devices.smoke.mjs
  # …UND DIE ANDERE HAELFTE: entsteht der Beweis ueberhaupt und geht er hinaus?
  # Der Test darueber deckt das PRUEFEN ab (Empfangsseite). Die Veroeffentlichung
  # war von nichts gedeckt — und genau dort sass Aras' Befund: sein Handy stellte
  # lautlos keinen Beweis aus, weil ein Fingerabdruck-Konto seine
  # Konto-Beglaubigung nicht im Hintergrund erzeugen kann. Diese Seite hat viele
  # stille Ausgaenge (kein Konto-Schluessel, Cluster-Antwort taugt nicht,
  # Geschwister ohne Beglaubigung); jeder endet in einem `return false`, das
  # niemand sieht. Geprueft wird darum: im Normalfall entsteht der Beweis WIRKLICH,
  # jeder stille Ausgang greift genau dann, wenn er soll, und ein Beweis der
  # Alt-Fassung wird ersetzt statt ewig liegen zu bleiben. Ohne Browser (~2 s).
  # Gegenprobe vor dem Eintragen (gemessen, jedes Mal rot, danach zurueckgedreht):
  # den Ersatz eines nicht mehr aufgehenden Beweises aus dem Abgleich nehmen
  # (nur noch „hat sich die Menge geaendert") -> 2 rot; die Cluster-Wache
  # `self === 'listed'` entfernen -> 2 rot.
  tests/space-member-devices-publish.smoke.mjs
  # …UND WOFUER DAS ALLES DA IST (1253): Der MLS-Fanout loest die Geraete eines
  # Mitglieds seitdem aus GENAU DIESEM Beweis auf, nicht mehr ueber den Server
  # (`POST /mls/account-devices` ist weg — die Frage „welche Kennungen gehoeren
  # derselben Person" beantwortet er nicht mehr, S12). Damit haengt an der
  # Auflösung etwas, das vorher an einem Netz-Aufruf hing, und sie hat einen
  # neuen Zustand: unvollstaendig. Zwei leise Brueche:
  #   (1) Ein Mitglied, dessen Geraete-Liste noch unterwegs ist, sieht aus wie
  #       eines, das allein ist. Dann wuerde der Abgleich sein Zweitgeraet als
  #       „ausgetreten" aus der MLS-Gruppe werfen (586be) und einen echten
  #       Menschen lautlos vom Haus-Chat abschneiden.
  #   (2) Faellt die Vollstaendigkeits-Wache weg, passiert dasselbe direkt.
  # Beides sieht man keiner Datei an und beides faellt erst auf einem ZWEITEN
  # Geraet auf. Rein rechnerisch, kein Browser, kein Netz, kein MLS (~1 s).
  # Gegenprobe vor dem Eintragen (gemessen, danach zurueckgedreht): fehlenden
  # Beweis als „ist eben allein" behandeln -> 7 rot; `resolution.complete` in
  # `planMlsMembership` ueberbruecken -> 1 rot (genau der Remove-Punkt).
  tests/mls-member-device-resolution.smoke.mjs
  # HAUS — Lebenszeichen "zuletzt hier" (903): Jedes Mitglied stempelt beim
  # Oeffnen seinen eigenen Roster-Eintrag, der Gruender sieht daran, wer seit
  # Monaten nicht mehr da war. Drei Sachen koennen hier still kaputtgehen und
  # tun es lautlos:
  #   (1) Der Stempel darf NICHT am `updatedAt`-LWW haengen und muss MONOTON
  #       gemergt werden — sonst dreht jeder Rollenwechsel von einem Geraet, das
  #       das Feld nicht kennt, die Anzeige zurueck und ein aktives Mitglied
  #       sieht verwaist aus. Genau das ist die Sorte Fehler, die erst auffaellt,
  #       wenn jemand faelschlich aufgeraeumt wurde.
  #   (2) Ein Zukunfts-Stempel waere bei einem monotonen Merge NIE wieder
  #       einzuholen — "aktiv bis in alle Ewigkeit".
  #   (3) Das Lebenszeichen darf keinen Voll-Sync und keinen Versions-Bump
  #       ausloesen (Fan-Out: ein 300er-Haus wuerde sich sonst selbst zufunken)
  #       und geht an GENAU einen Empfaenger, den Gruender.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): monotonen Merge aus dem LWW-Sieger-Zweig -> 2 rot; Zukunfts-Kappung
  # raus -> 1 rot; Absender-Pruefung im Empfang raus -> 1 rot. Ohne Browser (~2 s).
  tests/space-member-seen.smoke.mjs
  # HAUS — Weck-Rufe bei GESCHLOSSENER App (880): Wer aus einem Haus geweckt
  # wird, entscheidet seit 880 der ABSENDER anhand des mit-synchronisierten
  # Weck-Wunsches der Empfaenger ("Alle / Nur Erwaehnungen / Stumm"). Er muss es
  # entscheiden, weil am gesperrten Handy die native Huelle die Meldung zeigt,
  # ohne dass die Web-Schicht laeuft, und der Weck-Ruf inhaltsfrei ist (kein
  # spaceId — der Server darf das Haus nie erfahren): der Empfaenger kann dort
  # nichts mehr filtern.
  #
  # Damit haengt eine NUTZER-ZUSAGE an drei Stellen, die zusammenpassen muessen —
  # Auswahl beim Absender, Roster-Merge, Wire-Format. Faellt eine aus, geht es
  # lautlos in die eine oder andere Richtung kaputt: ein stumm gestelltes Haus
  # weckt wieder (die App hat dem Nutzer das Gegenteil versprochen), oder "Alle"
  # hoert still auf zu wirken und ist wieder der tote Schalter, der es bis 880
  # war. Beides merkt niemand, bis sich jemand beschwert.
  #
  # Dazu die Mengen-Grenze: ein Haus-Fan-Out darf hoechstens 2 der 5
  # Weckrufe/Minute belegen, sonst verschwindet die naechste 1:1-Nachricht
  # desselben Nutzers still im 429 — der schwerere der beiden Fehler.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): "mentions" laesst Chat durch -> rot; "muted" laesst Wichtiges durch ->
  # rot; Kontingent auf 99 -> rot; Wunsch aus dem Roster-Merge -> rot;
  # Zukunfts-Kappung raus -> rot. Ohne Browser (~2 s).
  tests/space-wake.smoke.mjs
  # HAUS — Inaktive aufraeumen (903): Der Gruender stuft inaktive Mitglieder in
  # einem Zug auf Gast herab oder entfernt sie. Drei Sachen duerfen hier NIE
  # kippen, und alle drei gehen lautlos kaputt:
  #   (1) Gruender und das eigene Geraet sind unantastbar — und zwar nicht nur
  #       in der Anzeige, sondern auch beim Anwenden: eine veraltete
  #       Entscheidungs-Liste darf sie nicht treffen. Ein Haus ohne Gruender hat
  #       niemanden mehr, der es verwalten kann. (1617: Hier stand die Erbfolge
  #       als dritter Schutz. Sie ist ausgebaut — ein ehemaliger Erbe ist heute
  #       ein Verwalter wie jeder andere und steht ganz normal zur Wahl. Der
  #       Test misst das als eigene Zeile, damit ein Wiedereinbau auffaellt.)
  #   (2) "Kein Lebenszeichen bekannt" ist NICHT "inaktiv". Faellt der eigene
  #       Topf weg, steht am Tag der Einfuehrung das ganze Haus als "seit
  #       Ewigkeiten inaktiv" da und EIN Klick raeumt es leer.
  #   (3) Herabstufen muss die ROLLEN-LISTE setzen, nicht nur die abgeleitete
  #       Primaer-Rolle: `normalizeMemberRoles` leitet `role` aus `roles` ab —
  #       wer nur `role` setzt, dessen Herabstufung ist beim naechsten Laden
  #       wieder weg, und der signierte Rollen-Nachweis traegt die alte Rolle.
  # Gegenprobe (jede Grenze einzeln entschaerft, jedes Mal rot, je 2 Laeufe mit
  # derselben Zahl, jeder Mutant vorher als im Baum belegt): Guards beim
  # Anwenden raus -> 4 rot; nur `role` statt `roles` -> 4 rot; "ohne
  # Lebenszeichen" in den Zeitraum-Topf -> 5 rot; Tombstone weggelassen -> 1 rot.
  # Ohne Browser (~2 s). Nachgemessen in 1617, nachdem der Erbfolge-Schutz
  # ausgebaut wurde — der erste Mutant faerbte davor 5 statt 4 (die weggefallene
  # Zeile war „ein Erbe ueberlebt eine Entscheidung gegen ihn").
  tests/space-member-cleanup.smoke.mjs
  # HAUS — Rolle zuweisen (1004): Das Auswahl-Feld „Rolle zuweisen" im
  # Mitglieder-Tab ist eine EINFACH-Auswahl, also heisst es Ersetzen — was dort
  # gewaehlt wurde, ist danach die Rolle. Dieselbe Bruchart wie beim Aufraeumen
  # oben, nur auf dem taeglichen Weg, und sie war live: das Feld schrieb nur die
  # abgeleitete `role`. Man sah die neue Rolle sofort, beim naechsten Laden war
  # sie wieder weg — und der signierte Rollen-Nachweis (863) trug die alte, die
  # Aenderung erreichte also kein anderes Geraet. Nichts davon meldet sich.
  #   (1) Zuweisen setzt die ROLLEN-LISTE und ueberlebt Speichern + Neuladen.
  #   (2) `memberRoleList` (die Quelle des Nachweises) traegt die NEUE Rolle.
  #   (3) Die Liste wird nie leer — ohne Rolle heisst guest.
  #   (4) Gefragt wird, sobald das Mitglied MEHR ALS EINE Rolle traegt (dann
  #       nimmt Ersetzen ihm etwas, das der Rollen-Manager vergeben hat) — und
  #       nur dann: ein einfacher Wechsel Admin -> Gast fragt nicht. Gemessen an
  #       der ganzen Liste, nicht an der angezeigten Primaer-Rolle: sonst faellt
  #       eine Zweit-Rolle genau dann lautlos weg, wenn die Anzeige gleich
  #       bleibt — also genau dann, wenn keiner es sieht.
  #   (5) Dieselbe Regel auf dem Uebergabe-Weg (`applyFounderHandover`): neuer
  #       Gruender `['founder']`, alter `['admin']`. Wurde nur `role` gesetzt,
  #       stand nach dem naechsten Laden wieder der ALTE Gruender als Gruender
  #       da, waehrend `founderId` schon gewechselt hatte.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): nur `role` statt der Liste -> 10 rot; Verlust an der Primaer-Rolle
  # statt an der Liste gemessen -> 3 rot; leere Liste zugelassen -> 1 rot;
  # Rueckfrage an der Primaer-Rolle statt an der Anzahl -> 3 rot; nie gefragt
  # -> 2 rot; Uebergabe schreibt nur `role` -> 4 rot; Herabstufung ohne
  # Gruender-Pruefung -> 1 rot; immer stempeln -> 1 rot. Ohne Browser (~2 s).
  # Die Oberflaechen-Strecke dazu (Feld, Rueckfrage, Abbruch, Neustart) liegt in
  # `tests/space-role-assign.spec.ts` — wie beim Aufraeumen oben laeuft der
  # Browser-Teil ausserhalb dieses Gates.
  tests/space-role-assign.smoke.mjs
  # KONTO — Abschied beim Loeschen (903): Wer sein Konto loescht, verabschiedet
  # sich vorher bei allem, woran es haengt. Das Wesentliche ist die EINE
  # Anmelde-Stelle (`account-farewell.ts`): wer spaeter eine neue Sache baut,
  # traegt sie dort ein und muss nirgends sonst dran denken. Genau das verrottet
  # lautlos — ein Kanal, der aus der Liste faellt, faellt niemandem auf, weil
  # das Loeschen ja trotzdem funktioniert. Der Test nagelt fest:
  #   (1) Kontakte UND Haeuser sind angemeldet.
  #   (2) Ein werfender Kanal haelt die anderen nicht auf, und ein HAENGENDER
  #       blockiert nicht ewig — sonst hielte ein nicht antwortender Netz-Aufruf
  #       das Loeschen des eigenen Kontos unbegrenzt auf.
  #   (3) Die Haus-Seite ist der vorhandene Entfernungs-Tombstone (erreicht ueber
  #       den Roster-Merge auch die, die gerade offline waren) und laesst
  #       Gruender-Haeuser aus (dort wird der Tombstone verworfen, Senden waere
  #       wirkungslos). Gegen den ECHTEN `mergeSpaceRoster` geprueft, nicht nur
  #       gegen die gebaute Nutzlast.
  # Gegenprobe vor dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal
  # rot): Gruender-Ausnahme raus -> 1 rot; Tombstone weggelassen -> 3 rot;
  # Fehler-Auffangen je Kanal raus -> 1 rot. Ohne Browser, ~7 s (davon 6 s die
  # echte Kappungs-Messung).
  tests/account-farewell.smoke.mjs
  # HAUS — Anzeigename im Mitglieder-Tab (Support #89): Der Roster-Eintrag traegt
  # sehr oft keinen brauchbaren Namen (namenloses Konto schickt seine Geraete-ID
  # als displayName mit; ein privates Konto ohne Verzeichnis-Eintrag schickt gar
  # keinen Namen). Der alte Fallback schrieb dann die ROHE Geraete-ID ins
  # Namens-Feld — genau die Klasse "leise haesslich", die niemand als Fehler
  # meldet, bis ein Nutzer ein Ticket aufmacht. Der Test sperrt die Regel
  # 439k/711 (Forgejo #23/#59) jetzt auch fuers Haus: nie die rohe ID als Name,
  # sondern Haus-Name -> Kontakt/Profil/Chat -> AL-ID -> Platzhalter, plus das
  # known-Flag, an dem die Oberflaeche die Kennung beschriftet dazuschreibt.
  # Gegenprobe vor dem Eintragen: alten Fallback (displayName || deviceId)
  # wiederhergestellt -> 11 Pruefungen rot. Ohne Browser (~1 s).
  tests/space-member-name.smoke.mjs
  # GRUPPEN-CHAT — Absender-Name + Ungelesen (Support #98): Dieselbe Klasse eine
  # Ecke weiter. Der Gruppen-Empfang nahm `senderName || senderDeviceId` — und
  # `senderName` IST bei namenloser Konto-Erstellung die Geraete-ID, die reiste
  # also durch bis in die Blase, die Chat-Vorschau und den Hinweis. Der Test
  # sperrt die Regel 439k/711 fuer Gruppen (nie die rohe Kennung; Kontakt →
  # Leitung → Gruppen-Mitglieder-Profil → AL-ID → Platzhalter, und der
  # Mitglieder-Name kommt aus GENAU der Gruppe der Nachricht). Zweiter Teil:
  # `getGroupUnread` zaehlt nur die Gruppen-Chats (Kreis-Kachel), waehrend
  # `getTotalUnread` weiter alles zaehlt (Menschen-Kachel), und die Chat-Liste
  # meldet Hochzaehlen/Leeren/Vorschau als Ereignis — ohne das merkte ein
  # OFFENER Kreis-Bildschirm nie, dass etwas angekommen war. Gegenprobe vor dem
  # Eintragen (jede Grenze einzeln entschaerft, jedes Mal rot): alte
  # Leitungs-Logik `if (wire) return wire` -> 5 rot; Mitglieder-Profil aus der
  # Kaskade -> 3 rot; `notifyChatsChanged` aus `incrementChatUnread` -> 1 rot.
  # Ohne Browser (~1 s).
  tests/group-sender-name.smoke.mjs
  # 863: Rollen-/Gründer-Signatur — Rollen-/Gründer-Änderungen tragen die Gründer-
  # Unterschrift; ein Empfänger verwirft jede unberechtigte Rollen-/Gründer-
  # Änderung, echte greifen weiter.
  #
  # 1617: `resolveIncomingFounderId` sagte auf VIER Wegen ja — `first-sync`,
  # `transfer`, `succession-a` (Inaktivitaet, re-deriviert) und `succession-b`
  # (der vom Server gefuehrte Erbe). Die letzten zwei sind ausgebaut, und sie
  # waren die EINZIGEN, die einen Gruenderwechsel ohne Unterschrift des
  # Abgebenden durchliessen. Gemessen wird die Lage, in der sie frueher GRIFFEN:
  # sie muss jetzt verworfen werden, und daneben steht der Anker, dass die
  # unterschriebene Uebergabe weiter traegt (ohne ihn waeren beide Zeilen auch
  # dann gruen, wenn die Funktion GAR nichts mehr durchliesse).
  # Gegenprobe vor dem Eintragen, je 2 Laeufe, jeder Mutant vorher als im Baum
  # belegt, mit dem Halt, an dem er stirbt: Inaktivitaets-Nachfolge wieder
  # eingebaut -> 2 rot (beide Nachfolge-Halte — die Server-Lage erfuellt die
  # Inaktivitaets-Bedingung mit); NUR die Server-Erben-Uebergabe wieder
  # eingebaut -> 1 rot (genau ihr Halt). Der zweite Mutant trennt also, was der
  # erste zusammenwirft. Gegen den heilen Stand 2 von 2 gruen.
  tests/space-role-signature.smoke.mjs
  # OHNE UNSERE FREIGABE WIRKT KEINE GRUENDER-UEBERTRAGUNG (1617s). Der Befund
  # des Pruefers (1617p): die P2P-Uebergabe-Urkunde trug nur die Unterschrift des
  # ABGEBENDEN Gruenders. `verifyFounderTransfer` pruefte Form, Haus, beide
  # Kennungen und seine Konto-Kette — unsere Freigabe kam in dieser Kette nicht
  # vor. `createFounderTransfer` braucht nur den eigenen Konto-Schluessel und
  # keinen Server, ist also jederzeit wiederholbar: der Gruender konnte den
  # Wechsel auf den Geraeten ALLER Mitglieder durchsetzen, auch nachdem wir
  # seinen Antrag ABGELEHNT hatten.
  #
  # WARUM DAS INS GATE GEHOERT: Was den Weg vorher zuhielt, war die fehlende
  # Schaltflaeche in der Oberflaeche — nicht die Ungueltigkeit der Urkunde. Das
  # ist S12 („Schutz wird unmoeglich gemacht, nicht verboten. Ein Schalter ist
  # kein Schutz"). Wer den Riegel wieder ausbaut, baut damit einen
  # Gruenderwechsel OHNE unsere Freigabe ein, und genau das hat Aras abbestellt:
  # „Wenn ein Gruender weg will, soll er dann das bei uns beantragen, nicht
  # einfach selber machen. … Es geht um die Sicherheit z.b. eines Gemeindes."
  #
  # Die zweite Haelfte misst Phase 1b in
  # `signaling-server/space-founder-transfer.smoke.mjs` (Halte S1-S4d): dass die
  # Freigabe eine Unterschrift ABLEGT, dass sie gegen den kanonischen String
  # aufgeht, dass sie mit der Urkunde beim kuenftigen Gruender ankommt — und dass
  # OHNE Schluessel gar nicht freigegeben wird (503 mit Grund) statt einer
  # Freigabe ohne Beleg.
  #
  # Gegenprobe vor dem Eintragen, gemessen — 6 Mutanten, jeder vorher als im Baum
  # belegt, je 3 Laeufe mit derselben Zahl, jeder an einem ANDEREN Halt:
  # Freigabe-Pruefung ganz raus -> 11 rot (A1); Wechsel-Vergleich raus -> 3 (B1);
  # Unterschrift nicht gerechnet -> 5 (C1); kanonischer String weicht vom Server
  # ab -> 2 (D1); nur der erste Schluessel geprueft -> 1 (E1). Dazu der siebte,
  # der GRUEN BLEIBEN MUSS: beide neuen Bezeichner durchgaengig umbenannt -> 3 von
  # 3 gruen. Gegen den heilen Stand 3 von 3 gruen auf AL (Node v22.22.1) UND 3 von
  # 3 auf der Maschine, auf der dieses Gate laeuft (Bau-Server, Node v22.23.2) —
  # die zweite Zahl ist die, die zaehlt. Ohne Server, ohne Netz, ohne Timer.
  tests/founder-transfer-approval.smoke.mjs
  # 898: Raum-Rechte-Signatur — dieselbe Regel eine Ebene tiefer, und hier haengen
  # DATEIEN dran: die raum-gebundenen Wolke-Rechte (sehen/hochladen/loeschen)
  # reisten unsigniert und wurden per Last-Write-Wins gemergt, das speicher-
  # besitzende Braecken-Geraet las genau diesen Topf. Ein umgebautes Mitglieds-
  # Geraet konnte sich damit Datei-Rechte selbst zuschreiben. Der Test faehrt den
  # ECHTEN Modul-Code: selbst zugeschriebenes Recht faellt weg, echte Vergabe
  # durch Gruender/Bevollmaechtigten greift, ein Entzug ueberlebt Replay, alten
  # Schnappschuss und Fantasie-Loeschnotiz. Gegenprobe vor dem Eintragen (jede
  # Grenze einzeln entschaerft, jedes Mal rot): Empfangs-Gate raus -> die
  # Zuschreib-Checks rot; Haekchen-Vergleich raus -> der Abschreib-Check rot;
  # Capability-Pruefung auf CAP_ASSIGN_ROLES gelockert -> der Rollen-Vollmacht-
  # Check rot; Tombstone-Merge zurueck -> der Fantasie-Notiz-Check rot;
  # Entzugs-Nachweis ungeprueft -> die Faelschungs-Checks rot; Zeit-Vergleich im
  # Entzug raus -> die Wieder-Vergabe-Checks rot; Schnappschuss-Aufteilung aus ->
  # der Groessen-Check rot. Der Groessen-Check MUSS hier stehen: seit 898 traegt
  # jeder Datensatz seinen Nachweis (~1,5 KB statt ~200 B), ein ungeteilter
  # Schnappschuss reisst das 1-MiB-Body-Limit von /space-sync und geht STILL
  # verloren — dieselbe Klasse, die den Haus-Sync schon sechs Wochen tot gelegt
  # hat (814/815). Ohne Browser (~6 s).
  #
  # ZEIT-ANKER: `T0` in dieser Pruefung ist relativ zur echten Uhr
  # (`Date.now() - 3 h`) und muss es bleiben — festes Kalender-Datum verboten.
  # Die Bevollmaechtigten-Wege laufen durch den ECHTEN Modul-Code
  # (applyIncomingRoomRights / mayAssignRoomRights / setMemberRoomRights), der
  # gegen `Date.now()` misst und bewusst kein "Jetzt" von aussen annimmt. Eine
  # Vollmacht lebt DELEGATION_TTL_DAYS = 30 Tage; ein festes T0 laesst die
  # Pruefung darum exakt 30 Tage spaeter von selbst rot werden, ohne dass jemand
  # Code angefasst hat. Genau so stand das Gate am 18.08.2026 (Fehler #81, T0
  # war der 20.07.2026). Ein Waechter-Check ganz oben in der Datei faengt eine
  # Rueckkehr zum festen Datum jetzt mit klarem Namen ab. Die acht anderen
  # Vollmacht-Pruefungen sind NICHT betroffen (nachgemessen mit vorgestellter
  # Uhr): sie fahren nur reine Funktionen mit ausdruecklichem `now:`.
  # Nachgetragene Gegenprobe: die Punkt-in-der-Zeit-Pruefung
  # (`delegationAllowsAt(pool, …, at)`) liess sich ganz entfernen, ohne dass ein
  # Haekchen rot wurde — die JETZT-Pruefung daneben deckte jeden geprueften Fall
  # mit ab. Der Fall, der nur an ihr haengt, ist jetzt drin: ein Nachweis, der
  # AELTER ist als die Vollmacht selbst (Vordatierung statt Rueckdatierung).
  tests/space-room-rights-signature.smoke.mjs
  # RAUM-RECHTE: AUFLOESUNG + DURCHSETZUNG (524bx/1051b) — die Signatur-Seite
  # steht darueber; hier geht es darum, WORAUF ein Recht ueberhaupt angewendet
  # wird. Eine Datei erbt ihren Raum ueber die Ordner-Eltern-Kette, und daran
  # haengen zwei Riegel, die still kippen koennen: der Zyklus-Schutz (ohne ihn
  # dreht die Aufloesung ewig — im Gate als HAENGER sichtbar, nicht als rote
  # Zeile) und die 1051b-Unterscheidung „gehoert zu keinem Raum" gegen „diesen
  # Ordner kenne ich nicht". Faellt die zweite, kommt ein Eintrag in einem hier
  # unbekannten Ordner OHNE Raum-Gate durch und haengt spaeter in einem Raum, in
  # dem sein Urheber nie schreiben durfte. Dazu die Durchsetzung selbst: das
  # Operations-Haekchen muss zur Operation passen (sehen != hochladen !=
  # loeschen), und ein Recht aus einem ANDEREN Haus darf hier nicht zaehlen —
  # der Topf ist hausuebergreifend nach `${roomId}:${deviceId}` geschluesselt.
  # Seit 1257z faehrt der Test die ECHTEN Module; vorher baute er Diskriminator,
  # Store, Resolver und Durchsetzung im Testfile nach.
  # Gegenproben vor dem Eintragen: Zyklus-Schutz raus -> Haenger;
  # 1051b-Riegel raus -> rot; Operations-Haekchen ignoriert -> rot; Raum-Gate
  # uebersprungen -> rot; Diskriminator aufgeweicht -> rot; Haus-Filter beim
  # Rechte-Lesen raus -> rot (lief zunaechst gruen durch — es gab nur ein Haus im
  # Test; das zweite ist jetzt drin).
  tests/space-room-rights-sync.smoke.mjs
  # RAUM-RECHTE — HAUS-GRENZE im Empfang (1529). Dieselbe Klasse wie 1051a beim
  # Wolke-Index, nur eine Datei weiter: `applyIncomingRoomRights` fragte beim
  # Beantworten einer `op:'request'`-Anfrage NUR, ob der Anfragende nicht man
  # selbst ist. Wer eine libsignal-Leitung zum Antwortenden hatte und die
  # Haus-Kennung kannte, bekam damit den ganzen Raum-Rechte-Schnappschuss eines
  # PRIVATEN Hauses: interne Raum-Kennungen, Geraete-Kennungen der Mitglieder,
  # deren drei Haekchen und den vollen Gruender-Nachweis (an zwei echten Geraeten
  # gemessen, Tester 1529). Zweiter Riss daneben: geantwortet wurde an die im
  # PAKET genannte Adresse — der Schnappschuss liess sich also auf ein beliebiges
  # haus-fremdes Geraet umleiten, von einem Angreifer, der ihn selbst gar nicht
  # lesen koennen muss.
  #
  # WARUM ES EIN NETZ BRAUCHT: Der Antwort-Weg hat keinen Rueckkanal. Laeuft er
  # zu weit, sieht auf keinem Geraet etwas anders aus und die Antwort ist
  # verschluesselt — man sieht es nur, wenn man mit zwei Geraeten danach sucht.
  # Laeuft er zu ENG, verliert ein echtes Mitglied seine Rechte-Sicht (der
  # teurere Fehler), und auch das faellt erst auf einem ZWEITEN Geraet auf.
  #
  # Der Test faehrt den ECHTEN Modul-Code mit echter Krypto fuer die Nachweise:
  # Nicht-Mitglied bekommt gar nichts (auch nicht auf ein drittes Geraet
  # umgeleitet); entferntes Mitglied ebenso; ein Mitglied, das eine fremde
  # Rueckadresse nennt, bekommt die Antwort selbst; Geschwister-Geraet (1221) und
  # Gruender behalten ihren Schnappschuss; die Grenze gilt fuer JEDE
  # Nachrichten-Art (ein Fremder kommt auch mit ECHT signiertem add/remove/
  # snapshot nicht mehr durch, dasselbe Paket von einem Mitglied schon);
  # Umschlag != Nachricht -> nichts; unbekanntes Haus und leere Absender-Id sind
  # ein Nein.
  #
  # DIE SCHWEIGE-PRUEFUNGEN TRAGEN IHRE GEGENPROBE MIT: "0 Sende-Versuche" waere
  # wertlos, wenn es gar nichts zu senden gaebe. Vor ihnen wird darum belegt, dass
  # der Schnappschuss in diesem Moment WIRKLICH Raum-Kennung, Mitglieds-Geraete-Id,
  # Haekchen und Gruender-Nachweis traegt. Ebenso fahren die Merge-Pruefungen einen
  # PASSENDEN Nachweis: mit einem unpassenden fielen sie schon an der Unterschrift
  # und wuerden die Absender-Frage gar nicht messen.
  #
  # Gegenprobe vor dem Eintragen (jeder Mutant vorher als im Baum stehend belegt,
  # jeder danach zurueckgedreht): Mitgliedschafts-Pruefung ganz raus -> 8 rot;
  # Antwort an die im Paket genannte Rueckadresse -> 3 rot; Gate nur noch im
  # 'request'-Zweig (add/remove/snapshot ungeschuetzt) -> 4 rot; naiver
  # Gleichheits-Vergleich auf die Mitglieds-Id statt `isSpaceMemberDevice`
  # (1221-Rueckfall) -> 1 rot; Umschlag-gegen-Rumpf-Vergleich raus -> 1 rot.
  # Die Haus-Bindung am Datensatz (`verifyIncomingRecord` gegen den Umschlag) ist
  # die zweite Sicherung derselben Stelle: allein entschaerft 0 rot, zusammen mit
  # dem Umschlag-Vergleich 2 rot.
  #
  # DIE VERKABELUNG HAENGT NICHT AN DIESEM TEST, sondern an Phase 0: der Umschlag
  # ist ein PFLICHT-Parameter von `applyIncomingRoomRights`. Wer ihn im Aufrufer
  # (`use-inbox-listener.ts`) weglaesst, faellt mit `TS2554: Expected 2 arguments`
  # im Typcheck — gemessen. Das ist die Antwort auf die Falle, an der ein
  # Funktions-Test sonst gruen bliebe, waehrend der Fix gar nicht verkabelt ist.
  # Gegen den heilen Stand 12 Laeufe, 0-mal rot (32 Pruefungen, ~4 s). Ohne
  # Browser, deterministisch.
  tests/space-room-rights-stranger.smoke.mjs
  # 925: RECHTE-MATRIX-Signatur — die dritte und letzte unsignierte Stelle im
  # Haus-Sync. `customRoles` (die eigenen Rollen MIT ihren Haekchen) wurde beim
  # Empfang ROH ersetzt; das einzige Tor davor war die Versionsnummer, die der
  # Absender selbst setzt. Wer eine echte eigene Rolle trug (863 schuetzt nur, WER
  # eine Rolle traegt, nicht WAS sie darf), konnte ihr per manipuliertem Sync
  # beliebige Rechte anhaengen — auf allen Geraeten inklusive dem des Gruenders.
  # Der Test faehrt den ECHTEN Modul-Code: manipulierte Matrix faellt weg, echte
  # Gruender-/Bevollmaechtigten-Aenderung greift, Replay eines aelteren Nachweises
  # verliert, und ein BESTANDS-Haus verliert seine Rollen-Rechte NICHT. Die
  # Pruefung der kanonischen Form gegen die SPEICHER-Runde (loadSpaces-
  # Normalisierung) MUSS hier stehen: waeren beide Formen verschieden, braeche die
  # Unterschrift beim blossen Weitersenden aus dem Speicher und die Matrix froere
  # haus-weit ein (Klasse "gespeicherte Form != signierte Form"). Gegenprobe vor
  # dem Eintragen (jede Grenze einzeln entschaerft, jedes Mal rot): Matrix-Bindung
  # raus -> 2 rot; Empfangs-Gate raus -> 4 rot; unsignierte Matrix uebernehmen ->
  # 5 rot; Capability-Pruefung raus -> 2 rot; Widerruf-Durchsetzung raus -> 1 rot;
  # Bestandsschutz raus -> 1 rot; Zukunfts-Grenze raus -> 1 rot; Rollen-Obergrenze
  # raus -> 1 rot; Haekchen aus der kanonischen Form -> 3 rot; LWW raus -> 1 rot.
  # Ohne Browser (~3 s).
  tests/space-role-matrix-signature.smoke.mjs
  # HAUS-TOD (1097, Card 6.87) — schliesst der Gruender sein Haus, stirbt es bei
  # ALLEN. Vorher starb es nur auf seinem Geraet und lief bei den Mitgliedern
  # weiter (P11: Hausrecht hat der Gruender). Der Tod ist EINE unterschriebene
  # Aussage, die P2P reist — kein Server-Hebel, mit dem sich ein beliebiges Haus
  # abschalten liesse (S11). Zwei Klassen von Regression, die sonst still
  # durchgingen: (a) die Unterschrift wird weich (dann kann jedes Mitglied jedes
  # Haus toeten — es gibt hier bewusst KEINEN Vollmacht-Pfad, wer Rollen vergeben
  # darf, darf NICHT schliessen); (b) eine der Sperren faellt heraus und das Haus
  # lebt an genau dieser Stelle weiter. Der Chokepoint `sendSpaceSync` wird echt
  # gefahren (rejected = abgefangen vs. no_session = durchgelassen); die Wege
  # daneben (Chat-WS, Meta-WS, Anruf, Weck-Ruf, Schreib-Weg, Empfangs-Trichter,
  # Beitritt, Verzeichnis) als Quell-Pruefung — sie laufen NICHT durch den
  # Chokepoint und wuerden sonst unbemerkt wieder aufgehen. Gegenprobe vor dem
  # Eintragen (jedes Mal rot, dann zurueckgedreht): Sende-Sperre entschaerft
  # -> 1 rot; Empfangs-Sperre raus -> 1 rot; Gruender-Bindung der Pruefung raus
  # -> 4 rot. Ohne Browser (~5 s).
  #        1213 ergaenzt die DRITTE, teuerste Klasse: der Nachweis stimmt, aber
  #        er kommt nicht an. Der Server puffert fuer Offline-Empfaenger nichts
  #        (379a: "Empfaenger offline heisst: Sender haelt lokal und versucht
  #        spaeter erneut") — der Tod war trotzdem ein einziger Zuruf in die
  #        Sekunde des Loeschens, Ergebnis weggeworfen, Weitertrage-Merker schon
  #        VOR dem Versuch gesetzt. Wer da nicht verbunden war, sah sein Haus
  #        unveraendert weiter in der Liste, und der Gruender merkte nichts
  #        davon. Diese Klasse ist besonders still: alles Sichtbare (Signatur,
  #        Sperren, Oberflaeche) bleibt gruen, nur die Zustellung fehlt. Der Test
  #        haelt jetzt die Outbox — Mitglieder wandern beim Schliessen hinein,
  #        eine Runde ohne Quittung raeumt NICHTS ab, sie ueberlebt den
  #        App-Start (die Reinigung in `loadRecords` baut jeden Eintrag neu auf
  #        und wuerde sie sonst still wegputzen), und gestrichen wird nur gegen
  #        den vom Umschlag beglaubigten Quittierenden (S17). Gegenprobe vor dem
  #        Eintragen (jedes Mal rot, zurueckgedreht gruen): Outbox aus
  #        `broadcastSpaceDeath` genommen (der Ur-Zustand von 1213) -> 8 rot;
  #        Flush hakt ungequittiert ab -> 8 rot; Sanitizer traegt `pending` nicht
  #        mit -> 5 rot; Weitertragen ohne eigene Outbox -> 2 rot; `allowDead`
  #        von der Quittung genommen -> 1 rot; Quittung verlangt einen bekannten
  #        Haus-Stand (den der Gruender nach dem Aufraeumen nicht mehr hat)
  #        -> 1 rot.
  #        2096: the held server teardown (purge sent once and forgotten left a
  #        live space at the server for every member the death never reached).
  #        Counter-probe: cleanup pass drops `purgePending` -> 1 red.
  tests/space-death.smoke.mjs
  # 2096 — THE DELIVERY ITSELF, on the wire. The test above stood green for 27
  # deploys over a death that never left a founder's device: it ran with no
  # libsignal session at all, and its `no_session` was not even the wall but an
  # `indexedDB is not defined` crash inside the encrypt. This one runs every
  # device as a process of its own (own account key, own libsignal store, a
  # session only if the app code builds one) and routes the real `enc` of each
  # POST /space-sync: the wall with no bundle (0 posts, outbox never gives up),
  # bundles learned while alive (death posted, opened, acknowledged, outbox
  # empty), one side only (the member's packet builds the founder's session,
  # the answer is the death), member to member. Counter-probes, the mutant
  # being the MISSING LEARNED BUNDLE and nothing else: founder's bundle of the
  # member gone (case 2) -> 6 red; member's bundle of the founder gone (case 3)
  # -> 5 red; member A's bundle of member B gone (case 4) -> 3 red. Control:
  # the member's bundle of the founder gone in case 2 stays GREEN, correctly,
  # because the founder's PreKey message builds the member's session. Only the
  # sender needs the bundle. ~35 s, no browser.
  tests/space-death-delivery.smoke.mjs
  # ZURUECKGEHALTENE BEITRITTS-ZUSAGEN (Card 6.7) — die Kehrseite des
  # Empfangs-Riegels. Der Riegel nimmt eine `join_response` nur an, wenn die
  # Marke einer eigenen Anfrage vorliegt; beim Kind unter FSK 12 entsteht die
  # aber erst mit der signierten Verwalter-Zustimmung, waehrend die Anfrage beim
  # Server schon steht. In diesem Fenster trifft eine ECHTE Zusage ein Gerät
  # ohne Marke — sie wird gehalten statt verworfen. Zwei Klassen von Regression,
  # die sonst still durchgingen: (a) der Beitritts-WUNSCH wird zum Beleg
  # befoerdert — er ueberlebt eine Ablehnung absichtlich, ein Kind kaeme damit
  # ueber eine gefaelschte Zusage im offenen Relay an dem „nein" seines
  # Verwalters vorbei ins Haus; (b) die Marke faellt aus der Cloud-Sicherung,
  # dann verliert ein neu aufgesetzter Browser seine Zusage still. Der
  # Halte-Speicher wird echt gefahren (Rundlauf, Deckel, Frist relativ
  # gerechnet, unlesbarer Speicher); der Zweig selbst sitzt in einem React-Hook
  # und steht als Quell-Pruefung drin. Gegenprobe vor dem Eintragen (jedes Mal
  # rot, dann zurueckgedreht): Wunsch schliesst auf statt der Zustimmung -> 2
  # rot; Wunsch-Schranke beim Halten raus -> 1 rot; 1157-Riegel aufgemacht -> 3
  # rot; alreadyMember-Zweig abgeschaltet -> 1 rot; Deckel aufgehoben -> 2 rot;
  # Frist abgeschaltet -> 1 rot; Marke aus der Sicherung -> 1 rot. Ohne Browser (<2 s).
  tests/space-join-hold.smoke.mjs
  # VERLORENE ZUSAGE (1220, Card 6.7) — die Antwort bleibt LIEGEN, statt genau
  # einmal zugestellt zu werden. Frueher loeschte `/join-request/respond` die
  # Anfrage-Zeile und schickte dann den `notify`; war der Antragsteller in dem
  # Moment offline, war die Zusage weg (379a puffert nichts) UND der Rueckweg zu
  # (die Gruender-Liste kommt aus genau der geloeschten Zeile, ein
  # Antwort-Versuch von Hand prallt seit 1157 an der Adressaten-Pruefung ab).
  # Jetzt steht die Zeile auf `answered`, das Geraet holt sie beim Verbinden ab
  # und quittiert — erst die Quittung loescht.
  # Klassen von Regression, die sonst still durchgingen: (a) „nichts erfahren"
  # wird als „nicht mehr offen" gelesen — dann erklaert jeder Netz-Aussetzer eine
  # wartende Anfrage fuer beendet; (b) eine Anfrage mit WARTENDER Antwort gilt
  # als geschlossen — dann fragt der Mensch erneut an, statt hereinzukommen;
  # (c) quittiert wird VOR dem Anwenden — dann ist die Zusage bei einem Absturz
  # dazwischen wieder endgueltig weg, also genau der alte Fehler; (d) die Marke
  # wird beim Abgleich ENTFERNT statt gestempelt — dann laeuft eine doch noch
  # eintreffende Zusage in den 1157-Riegel; (e) die Kachel faellt auf „jede Marke
  # = Angefragt" zurueck — dann steht der Grund nicht mehr da, wo es nicht ging
  # (P14). Gegenprobe vor dem Eintragen (jedes Mal rot, dann zurueckgedreht):
  # wartende Antwort im Abgleich ignoriert -> 1 rot; `closed_at` wird nie gesetzt
  # -> 1 rot; keine Antwort gilt als „nicht mehr offen" -> 8 rot; Marke entfernt
  # statt gestempelt -> 4 rot; Kachel zurueck auf „jede Marke = Angefragt" ->
  # 1 rot; Server prueft eine andere kanonische Form -> 1 rot. Ohne Browser
  # (<2 s). Den Endpunkt selbst faehrt Phase 1b echt
  # (`signaling-server/join-request-mine.smoke.mjs`, per GLOB) — dort auch das
  # Liegenbleiben, die Quittung und das erneute Anfragen gegen einen echten
  # Server. Gegenprobe dort: UPDATE zurueck auf DELETE -> 7 rot; die
  # beantwortete Zeile weicht der neuen Anfrage nicht -> 2 rot; die Quittung
  # loescht jeden Status -> 1 rot.
  tests/space-join-request-stand.smoke.mjs
  # HAUS-KENNUNG (1107, Card 6.90) — die AL-H-ID reist als vom GRUENDER
  # unterschriebene Aussage im Haus-Sync mit. Ohne sie kann ein Mitglied sein Haus
  # nicht benennen, wenn es das Haus bei uns melden will (der Grund, aus dem die
  # Kennung ueberhaupt existiert). Drei Klassen von Regression, die sonst still
  # durchgingen: (a) fail-closed faellt und ein Geraet zeigt einen ungedeckten
  # Wert — dann kann jedes Mitglied allen anderen eine FREMDE Haus-Kennung
  # unterschieben und ein unbeteiligtes Haus wird gemeldet; (b) der LWW-Anker
  # wird weich und ein alter Nachweis holt eine zwangsgetauschte Nummer per
  # Replay zurueck (2.1.19); (c) das blanke `alId`-Feld rutscht doch in den
  # Sync-Payload. Dazu die Quell-Pruefung, dass der Nachweis am Versions-Gate
  # vorbeilaeuft — er entsteht ohne Versions-Bump und kaeme sonst nie an.
  # Gegenprobe vor dem Eintragen (jedes Mal rot, dann zurueckgedreht):
  # fail-closed-Anzeige entschaerft -> 1 rot; LWW-Vergleich raus -> 1 rot;
  # monotoner Stempel raus -> 1 rot. Ohne Browser (~3 s).
  tests/space-al-id-grant.smoke.mjs
  # HAUS-STUFE (1151, Card 6.49) — die FSK-Stufe reist wie die Kennung als vom
  # GRUENDER unterschriebene Aussage im Haus-Sync. Vorher uebernahm der
  # Empfaenger `msg.fsk` roh: ohne Wert-Check (der Konto-Pfad nimmt nur
  # [0,6,12,16,18], der Haus-Pfad nahm auch eine Zeichenkette oder ein Objekt)
  # und ohne Autoritaet, obwohl Rollen/Rechte-Matrix/Kennung an genau dieser
  # Stelle Gates haben. Drei Klassen von Regression, die sonst still durchgingen:
  # (a) die rohe Uebernahme kommt zurueck — dann setzt jedes Mitglied allen
  # anderen eine beliebige Stufe, und ein Nicht-Zahl-Wert laeuft bis in die
  # Anzeige; (b) der LWW-Anker wird weich und ein alter Nachweis holt eine
  # ENTZOGENE Freigabe per Replay zurueck; (c) der Wert-Check faellt und eine
  # nicht kanonische Menge landet so im Speicher. Dazu die Quell-Pruefung, dass
  # der Nachweis in BEIDEN Sende-Wegen mitreist und am Versions-Gate vorbeilaeuft
  # — er entsteht ohne Versions-Bump und kaeme sonst nie an.
  # Gegenprobe vor dem Eintragen (jedes Mal rot, dann zurueckgedreht): rohe
  # Uebernahme zurueck -> 1 rot; Kanonik-Pruefung raus -> 1 rot; LWW-Vergleich
  # raus -> 2 rot; monotoner Stempel raus -> 2 rot; Gruender-Bindung raus -> 2
  # rot. Ohne Browser (~4 s).
  tests/space-fsk-grant.smoke.mjs
  # GERAETE-ABGLEICH — Payload-GROESSE des Voll-Syncs (814): Bilder reisen als
  # Objekt-Speicher-Refs, nie mehr als Base64 inline. Die harte Schranke im
  # Test reisst sofort, wenn je wieder ein Bild inline in buildSyncPayload
  # rutscht — genau die Regression, die den Sync sechs Wochen stumm getoetet
  # hat (Icon+20 Emojis: ~347 KB inline vs. ~5 KB mit Refs).
  tests/space-image-sync.smoke.mjs
  # GERAETE-ABGLEICH — die Schriftfarbe des Hauses (0.1.42). Der Wert reist im
  # selben Sync, und dessen Sender ist JEDES Mitglied: eine Positiv-Liste per
  # TABELLE[wert] wuerde bei "__proto__" ein Objekt liefern, das weder ?? noch ||
  # abfaengt (React stuerzt ab). Zweitens haelt der Test fest, dass "nichts
  # gewaehlt" ein eigener Zustand bleibt — faellt er still auf "hell", faerben
  # sich Haus-Kachel und Haus-Kopf bei jedem Haus um, das die Einstellung nie
  # angefasst hat. Gegenproben im Kopf der Datei. Ohne Browser (~1 s).
  tests/space-text-color.smoke.mjs
  # GERAETE-ABGLEICH — der Haus-Look (0.1.54): Hintergrund + Akzentfarbe, die
  # ein Haus der App SEINER MITGLIEDER mitgibt. Reist im selben Sync, Sender ist
  # jedes Mitglied — und der Wert wird beim Anwenden zu einer Zahl in einer
  # CSS-Variablen: dieselbe Prototyp-Falle wie oben, nur faellt hier nicht eine
  # Klasse aus, sondern die Farb-Formel. Zweitens haelt der Test die GRENZE
  # fest (genau zwei Hebel): waechst der Look still um Schrift, Rundung, Dichte
  # oder Hell/Dunkel, koennte ein Haus die Barrierefreiheits-Einstellungen
  # seiner Mitglieder umstellen (R5). Drittens die drei Stellen, an denen ein
  # Look ohne Icon/Banner/Schriftfarbe frueher stumm verschwunden waere.
  # Gegenproben im Kopf der Datei. Ohne Browser (~1 s).
  tests/space-look.smoke.mjs
  # GERAETE-ABGLEICH — die /space-sync-LEITUNG selbst (Server-Subprozess):
  # E2E-Envelope-Relay, fail-closed-Auth, und die Body-Groessengrenze (815).
  # Die Groesse MUSS im Gate stehen: die alte pauschale 8-KiB-Grenze hat jeden
  # echten Haus-Voll-Sync sechs Wochen lang STUMM weggeworfen (Befund 814) —
  # kein Test mass je die Groesse, der Fehler fiel nur durch Zufall auf. Der
  # Test prueft Alltagsgroessen durch (200/470 KB), 413 statt stummem 400
  # drueber, Server-Log der Ablehnung und den Abbruch statt Endlos-Puffern.
  signaling-server/space-sync-e2e.smoke.mjs
  # HAUS — Rate-Limit + Fan-Out-Backpressure derselben /space-sync-Leitung (857):
  # der Endpoint ist ein Fan-Out (eine Aktion = eine Anfrage PRO Empfaenger) und
  # hatte weder Rate-Limit noch bufferedAmount-Pruefung — 1-MiB-Body × N Sockets
  # bei unbegrenzter Rate (Verstaerkungs-/DoS-Flaeche gegen die Skalierungs-Regel).
  # Der Test sperrt beides: die 4. Anfrage/Fenster → 429 (Check VOR readBody, je
  # Session-Identitaet getrennt), und ein ueberlaufender Ziel-Socket bekommt den
  # Frame verworfen (delivered:false) statt weiter in den Server-RAM gepuffert.
  signaling-server/space-sync-limits.smoke.mjs
  # HAUS — Kanal-Rechte-Push /space-channel-acl (816, gleiche Rohr-Klasse wie
  # 815): die Allowlist waechst mit Kanaele × Mitglieder und riss die alte
  # pauschale 8-KiB-Grenze als mehrdeutiger 400 (im Log nur ein groessenloses
  # "too large", client-seitig geschluckt) — der Server bekam nie eine
  # Rechte-Liste, das Kanal-/Call-Gate stand dauerhaft fail-open und niemand
  # merkte es. Der Test prueft Alltagsgroesse durch (~50 KB: anonym → 413,
  # mit Session-Token → 200 und die Liste WIRKT), 413 + Groessen-Log ueber
  # dem 1-MiB-Limit, dazu Publish-Auth, Hash-/Stale-Schutz und das Relay-Gate.
  signaling-server/space-channel-acl.smoke.mjs
  # HAUS — der Abo-Feed liefert nur, solange das Haus offen im Verzeichnis steht
  # (1262). Die Verzeichnis-Bedingung wurde nur beim ABONNIEREN geprueft, nie
  # beim ABHOLEN. Faellt ein Haus aus dem Verzeichnis (ruhende Seite,
  # Inaktivitaets-Loeschung), bleiben Abo-Token und Termin-Schnappschuss bis zum
  # naechsten stuendlichen Wartungslauf stehen — und `GET /calendar-feed`
  # lieferte in diesem Fenster weiter aus, waehrend der ICS-Feed nebenan
  # dieselbe Bedingung seit jeher prueft und sofort 404 gibt. Derselbe
  # Datenbestand, zwei verschiedene Antworten; entwertet wird das Token vom
  # HAUS (es steht nicht mehr im Verzeichnis), nicht vom Server (S11).
  #
  # WARUM DIE FAELLE DEN ZUSTAND IN DER DATENBANK SETZEN: sonst stellt ihn nur
  # ein zeitgesteuerter Wartungslauf her. Ueber `DELETE /spaces/:id`
  # nachzustellen ginge NICHT — der Abbau raeumt Token und Feed mit weg, die
  # Antwort waere 403 statt 404, und der Lauf bliebe auch OHNE den Riegel gruen.
  # Darum belegt jeder der beiden Faelle vorher, dass Token UND Schnappschuss
  # wirklich noch stehen: „404" darf nicht heissen koennen „ist ohnehin weg".
  #
  # Gegenprobe vor dem Eintragen, gemessen: Riegel raus -> Faelle 4 und 5 rot
  # (200 statt 404), 3 von 3 Laeufen, jedes Mal dieselben zwei; `is_public = 1`
  # aus dem Feed-SELECT -> Fall 2 rot (der interne Termin kommt mit, der
  # Bestandsschutz aus 366f). Gegen den heilen Stand 6 von 6 Laeufen gruen, 0
  # falsch rot. Eigener Server-Prozess auf vergebenem Port, ~2 s.
  signaling-server/calendar-feed-listing.smoke.mjs
  # PUSH — Web-Push-Fundament /push/wakeup (Server-Subprozess): VAPID-Versand,
  # RFC-8291-Verschluesselung, und die kind-Whitelist BEIDSEITIG — 'revoke'
  # (stiller Rueckzugs-Weckruf) reicht durch, Unbekanntes faellt auf 'message'.
  # Lief bisher NIRGENDS automatisch; die Whitelist ist genau die Sorte still
  # kaputt: faellt 'revoke' je raus, meldet das Ziel „Neue Nachricht" fuer eine
  # geloeschte Aufgabe, und niemand merkt es. Gegenprobe vor dem Eintragen:
  # 'revoke' aus WAKEUP_KINDS entfernt → Schritt 6 rot (expected revoke, got
  # message).
  signaling-server/web-push-vapid.smoke.mjs
  # PUSH — Test-Benachrichtigung („kommt bei mir ueberhaupt etwas an?"): Der
  # Knopf zieht einen ZUFAELLIGEN Meldungs-Typ und schickt ihn als echten
  # Weckruf ans eigene Geraet. Zoege er eine ABGESCHALTETE Kategorie, kaeme
  # nichts an — und der Nutzer hielte den Test fuer kaputt, obwohl alles richtig
  # funktioniert. Genau dafuer gibt es den Knopf, also darf er nicht selbst
  # falsch anzeigen. Zusaetzlich haelt der Lauf die DREI Typ-Listen gegeneinander
  # (Service Worker, native Huelle, Test-Tabelle): laeuft eine auseinander, ist
  # ein Kanal still nicht mehr testbar. Rein rechnerisch, ohne Browser (~1 s).
  # Gegenprobe vor dem Eintragen (jedes Mal rot): Kategorie-Filter aus
  # `enabledTestKinds` entfernt → „nur die zwei eingeschalteten Typen kommen
  # vor" rot; Master-Schalter-Pruefung entfernt → „Master-Schalter aus → kein
  # Typ" rot.
  tests/test-notification-kinds.smoke.mjs
  tests/room-task-rewards.smoke.mjs
  # ALLTAG — Belohnung für erledigte Aufgaben (task-rewards.ts): Punkte werden aus
  # den (bereits synchronisierten) erledigten Aufgaben ABGELEITET, nicht als Zähler
  # gespeichert — so reisen sie beim Abgleich verlustfrei mit (kein Haus-Bug 796).
  # Prüft Ableitung pro Tag (einmalig/wiederkehrend, Unter-Aufgaben nicht doppelt,
  # eigener Mitglieds-Status bei geteilten), Wochenziel 6/7, Wochen-Serie mit
  # Karenz, „Nur Punkte" (Bonus 0), und das Säubern der Einstellung.
  tests/task-rewards.smoke.mjs
  # KREIS — Familien-Belohnung (family-rewards.ts): der Verwalter prägt einen Punkt
  # beim BESTÄTIGEN einer dem Kind zugewiesenen Freigabe-Aufgabe; append-only
  # Ledger, Union-Merge per id (reist verlustfrei, wie Haus 6.34f). Prüft
  # Empfangs-Härtung, Union/LWW/Idempotenz, Tages-Serie mit Karenz, Bilanz je Kind
  # und das Präge-Gate (nur verknüpftes Kind, idempotent über die Aufgaben-id).
  tests/family-rewards.smoke.mjs
  # KREIS — Kind-Geraete-Aliasse (child-device-aliases.ts): Alles, was ein
  # Verwalter ueber sein Kind haelt (Profil, Taschengeld, Familien-Punkte),
  # haengt an einer GERAETE-Kennung. Die wechselt aber: der Vertreter der
  # Geraete-Gruppe rueckt nach, wenn ein Geraet wegfaellt, und ein nach dem
  # Speicher-Leeren neu gekoppeltes Geraet bringt eine weitere mit. Genau das
  # liess Aras' Kind mit Profil und Taschengeld verschwinden (1347/1336c),
  # ohne dass er an seinem eigenen Geraet etwas getan hatte — und genau das
  # faellt still aus, weil nichts abstuerzt: die Karte steht da, nur leer.
  # Prueft die Faltung ueber Gruppen-Kennung UND AL-ID, die Abgrenzung gegen
  # ein fremdes Kind, dass Profil/Taschengeld/Punkte ihr Kind unter jeder
  # seiner Kennungen finden, dass ein Kennungs-Wechsel keine Gutschrift
  # doppelt bucht, und den Drift-Waechter ueber die gespiegelten
  # Speicher-Schluessel.
  # 1347h dazu: das GEDAECHTNIS. Faellt eine Geraete-Zeile aus der
  # Server-Liste (Geraet entfernt; einziges Geraet kommt unter neuer Kennung
  # zurueck), bleibt der Bestand darunter erreichbar — ueber die
  # Gruppen-Geschichte und ueber die AL-ID, auch ueber ZWEI Wegfaelle hinweg.
  # Und wird das Kind geloest, faellt sein ganzes Gedaechtnis mit (R6).
  # Der Zwei-Wegfall-Fall steht hier mit Absicht: mit nur EINEM Kettenglied
  # liessen drei Mutationen den Prueflauf gruen durch, weil jeweils ein
  # anderer Pfad rettete.
  # Gemessen: heiler Stand 30/30 gruen; 13 Gegenproben einzeln, Rest heil —
  # 13 von 13 rot.
  tests/child-device-aliases.smoke.mjs
  # KREIS — Taschengeld (pocket-money.ts): Kassenbuch Kind + Verwalter. Drei
  # Zusicherungen hängen hier, die alle still reißen können. (1) ROLLE: eine
  # Richtigstellung (`correction`, 1350) darf NUR vom Verwalter kommen — fällt
  # die Sperre, schreibt sich ein Kind über die P2P-Leitung selbst Taschengeld
  # zu, und im Buch sieht das aus wie eine normale Korrektur. (2) STAND: jede
  # Buchung zählt mit dem Betrag ihrer JÜNGSTEN Korrektur, und bei gleichem
  # Zeitstempel entscheidet die Id — sonst rechnen zwei Verwalter-Geräte
  # verschiedene Stände aus demselben Buch. Dazu die Zäsur-Regel (eine geänderte
  # Einstellung heilt eine falsch gebuchte Gutschrift NICHT — genau darum gibt
  # es die Richtigstellung), Insert-only am Empfang und die payout-Quittung.
  # (3) KENNUNGS-WECHSEL: die Geräte-Kennung eines Kindes wechselt (1347a), die
  # alten Buchungen bleiben unter der ALTEN im Buch. Vergleicht die
  # Richtigstellung auf Gleichheit statt über den Alias-Topf, ist ausgerechnet
  # die alte Buchung nicht mehr zu reparieren — obwohl ihre Zeile samt Knopf vor
  # dem Verwalter steht. Genau dieser Fall traf Aras.
  # Gemessen vor dem Eintragen: heiler Stand 24 von 24 Läufen grün (kein
  # Falsch-Rot); Rollen-Sperre entfernt 24 von 24 rot; Stand ignoriert die
  # Korrektur 24 von 24 rot; Alias-Vergleich durch Gleichheit ersetzt 24 von
  # 24 rot. Ohne Uhr-Abhängigkeit — die Zäsur-Prüfung setzt ihr Datum von Hand,
  # damit der Eintrag nicht um Mitternacht kippt.
  # (4) VORGESCHICHTE (1889): über die Leitung reist nur die Einstellung. Trägt
  # sie ihre abgelösten Zeiträume nicht mit, zeigt das Kind nach einer Änderung
  # still weniger als der Verwalter (Aras: 10,00 € gegen 26,81 €). Die Teile, die
  # mit echten Änderungen arbeiten, rechnen relativ zum Tag des Laufs, nie mit
  # einem festen Datum. Gemessen: Einstellung ohne Vorgeschichte → rot (Abbruch);
  # Hebung ohne Altbestand → 6 rot; laufender Zeitraum vor der Vorgeschichte →
  # 2 rot; gespeicherte Gutschriften zählen trotz Vorgeschichte → 5 rot;
  # Band-Prüfung von `carried` weg → 1 rot; Korrektur-Ziel nur im Speicher →
  # 5 rot. Heiler Stand grün.
  # (5) HEBUNG AUF ZWEI GERÄTEN (1889d/g) + RECHENLAST (1889e): ein Zweitgerät mit
  # noch unvollständigem Buch hob später und ärmer, seine Fassung gewann LWW, und
  # 26,81 € fielen still auf 10,00 € — dauerhaft, weil eine zweite Hebung und
  # eine Änderung nichts mehr heilten. `carried` wird darum vereinigt, nie
  # ersetzt, und jede Hebung heilt aus dem gespeicherten Buch. Die Vorgeschichte
  # wird bei jedem Lesen gerechnet: überlappende Zeiträume kosteten bis 24 s je
  # Lesen. Gemessen: Empfang ersetzt carried → 5 rot; Hebung nur ohne
  # Vorgeschichte → 4 rot; Änderung übernimmt carried des Vorgängers → 2 rot;
  # Überlappung erlaubt → 3 rot; Termin-Deckel weg → 2 rot; Vereinigung hängt an
  # der Reihenfolge → 1 rot; Altbestand ohne Datumsgrenze → 3 rot. Heiler Stand
  # grün. Die zwei Zeitmessungen haben weiten Abstand (18 ms bzw. 32 ms gegen
  # 1000 bzw. 500 ms) — sie melden nur den Rückfall in Sekunden.
  tests/pocket-money.smoke.mjs
  # UPLOAD-DROSSEL (524z) — der Nutzer stellt ein, wie viel Leitung die Wolke
  # nehmen darf. Zwei Klassen von Fehlern haengen hier: (1) die Drossel bremst
  # NICHT (Refill fuellt zu schnell, gespeicherter Ueberhang wird nach dem
  # Runter-Regeln weiter ausgegeben) — dann belegt der Upload wieder die ganze
  # Leitung, ohne dass die Einstellung sichtbar ignoriert wird; (2) die Drossel
  # bremst FUER IMMER: faellt der Unbegrenzt-Kurzschluss oder die
  # Kapazitaets-Haeppchen-Schleife, laeuft `take()` nicht mehr zu Ende und der
  # Transfer haengt still. Diese zweite Klasse zeigt sich im Gate als HAENGER,
  # nicht als rote Zeile — die Haenger-Bremse (SMOKE_TIMEOUT) faengt sie ab.
  # Uhr und Schlaf sind am Modul injizierbar; der Test haengt eine virtuelle Uhr
  # ein und misst exakte Wartezeiten statt echt zu warten. Seit 1257r faehrt er
  # das ECHTE Modul; vorher bildete er den Token-Bucket im Testfile nach.
  # Gegenproben vor dem Eintragen: Refill fuellt immer voll -> rot; `setRate`
  # kappt den Ueberhang nicht -> rot; Unbegrenzt-Kurzschluss raus -> Haenger;
  # Kapazitaets-Haeppchen raus -> Haenger. Die ersten beiden liefen zunaechst
  # gruen durch — dafuer fehlten die Faelle 5b/5c, die jetzt drin sind.
  # Nicht abgedeckt (bewusst): die Groesse der EINZELNEN Wartezeit. `waitMs` auf
  # 1 ms zu setzen bleibt gruen, weil die Gesamt-Pacing-Zeit dieselbe ist — nur
  # in vielen kleinen Schlafen statt einem. Das kostet CPU, verletzt aber keine
  # Zusage; wer es festnageln will, muesste die Zahl der Schlafe zaehlen.
  tests/transfer-throttle.smoke.mjs
  tests/task-sender-binding.smoke.mjs
  # ALLTAG — Einkaufsliste vom Zweitgeraet (1873): das Absender-Tor rechnet
  # konto-weit. Ben hat Anna vom Handy aufgenommen; ein Posten von ihrem Tablet
  # fiel am geraete-exakten Tor still weg. Echt beglaubigte Konten, echtes Paket.
  # Gegenproben vor dem Eintragen: Tor wieder geraete-exakt -> die A2-Pruefungen
  # rot; Bootstrap-Bein konto-weit gelockert -> die Fremd-Zweitgeraet-Pruefung rot.
  tests/shopping-sender-account.smoke.mjs
  tests/task-item-ownership.smoke.mjs
  # ALLTAG — geteilte Liste loeschen / Mitglied entfernen (817b): loescht der
  # Ersteller eine geteilte Liste oder wirft er ein Mitglied raus, verschwindet
  # sie beim Betroffenen NICHT still — sie wird entscheidungs-offen (Behalten/
  # Loeschen-Banner). Genau die frueher stumme Luecke: der Empfaenger sass auf
  # einer verwaisten, unloeschbaren Geisterliste (kein Listen-Rueckzugs-Protokoll,
  # nur der Geraete-Kanal wurde bedient). Prueft: Rueckzug MARKIERT statt zu
  # loeschen; nur der etablierte Ersteller darf zurueckziehen (ein Mitglied nicht
  # — konto-gebunden); Behalten entkoppelt Liste+Items zur eigenen Kopie; Loeschen
  # raeumt lokal + Tombstone gegen nachzuegelnden Invite; Sendeseite
  # (removeTaskList/setListMembers) erreicht die Mitglieder statt nur die eigenen
  # Geraete. Gegenprobe vor dem Eintragen: Eigentuemer-Bindung in
  # handleTaskListInviteRevoke aus → die zwei Carol-Pruefungen rot.
  tests/task-list-revoke-keep-delete.smoke.mjs
  # ALLTAG — geteilte EINZEL-Aufgabe loeschen / Mitglied entfernen (817g): dasselbe
  # sanfte Behalten/Loeschen-Modell wie bei Listen, nur fuer die einzelne Aufgabe.
  # Frueher loeschte der Rueckzug (`task_invite_revoke`) HART fuer alle; jetzt
  # markiert er entscheidungs-offen (`Task.revoked`) und der Betroffene waehlt
  # Behalten (eigene, entkoppelte Aufgabe) / Loeschen (lokal weg + Tombstone).
  # Prueft: Rueckzug MARKIERT statt zu loeschen (deleted + removed + Alt-Sender
  # ohne origin); nur der Ersteller darf zurueckziehen (Mitglied nicht,
  # konto-gebunden); Behalten entkoppelt + ueberlebt einen nachzuegelnden Invite;
  # Loeschen raeumt lokal + Tombstone; Sendeseite (removeTask) erreicht die
  # Mitglieder. Gegenprobe vor dem Eintragen: applyRemoteInviteRevoke wieder auf
  # Hart-Loeschen gedreht → die "Aufgabe bleibt erhalten"/"markiert"-Pruefungen rot.
  tests/task-revoke-keep-delete.smoke.mjs
  # ALLTAG — geteilten TERMIN absagen / Mitglied entfernen (817h): dasselbe
  # sanfte Behalten/Loeschen-Modell wie bei Listen/Aufgaben, fuer geteilte Termine.
  # Frueher loeschte `calendar_invite_cancel` die Einladung beim Empfaenger HART
  # und OHNE Absender-Pruefung (jeder Kontakt mit der eventId haette absagen
  # koennen). Jetzt: entscheidungs-offen (`ReceivedInvitation.revoked`), Banner
  # Behalten (eigener, entkoppelter Termin) / Loeschen (weg + Tombstone), und
  # konto-gebunden gegen den gespeicherten `organizerDeviceId` geprueft (schliesst
  # die Absender-Luecke). Prueft: Absage MARKIERT statt zu loeschen (deleted +
  # removed + Alt-Sender ohne origin); ein fremder Kanal wird abgewiesen; Behalten
  # legt einen eigenen Termin an + ueberlebt einen nachzuegelnden Invite; Loeschen
  # setzt einen Tombstone. Gegenprobe vor dem Eintragen: die
  # isSenderAccountBound-Pruefung in handleCalendarInviteCancel aus → die zwei
  # Fremd-Kanal-Pruefungen rot.
  tests/calendar-revoke-keep-delete.smoke.mjs
  tests/task-approval.smoke.mjs
  # ALLTAG — Austritt aus einer geteilten Aufgabe bleibt ausgetreten
  # (Folgefund der 3-Geraete-Abnahme zu "Rueckzuege erreichen den Empfaenger
  # nicht"): der Wiederbelebungs-Schutz wehrte nur AELTERE Staende ab — ein
  # Edit des Senders KURZ NACH dem Austritt trug einen juengeren Stempel,
  # ueberholte die Loesch-Notiz regulaer und drueckte dem Ausgetretenen die
  # Aufgabe wieder rein. Jetzt zaehlt zusaetzlich MEIN Mitglieder-Eintrag im
  # Paket als Anker: alt (Sender kannte den Austritt nicht) → verworfen;
  # frisch (bewusste Neu-Einladung nach verarbeitetem Austritt) → angenommen.
  # Gegenprobe: das Repro lief VOR dem Anker-Check mit exakt den 3 erwarteten
  # Prüfungen rot (Resurrection nach Austritt UND nach Rueckzug), danach gruen.
  #
  # ZEIT-ANKER (1203): die Zeitpunkte stehen relativ zur echten Uhr (`ANKER =
  # Date.now() - 3 h`) und muessen es bleiben — festes Kalender-Datum verboten. Die
  # Loesch-Notiz verfaellt nach 180 Tagen (device-sync-tombstones.ts), gemessen
  # gegen `Date.now()`; auf einem festen Datum lebt der Rueckzug danach wieder auf
  # und vier Pruefungen werden von selbst rot (Klasse Fehler #81). Ein
  # Waechter-Check direkt unter dem Anker faengt einen Rueckfall ab.
  tests/task-decline-resurrection.smoke.mjs
  # ALLTAG — gemeinsame Flush-Kette der Task-Outbox (flushTaskPendingQueue):
  # Reconnect-Flush und Mount-Pass hielten je eine EIGENE Typ-Kette; als
  # Revoke/Decline dazukamen, kannte der Mount-Pass sie nicht — ein Rueckzug am
  # Queue-Anfang blockierte den ganzen Mount-Flush des Rooms (Deckblatt
  # "Rueckzuege erreichen den Empfaenger nicht"). Prueft alle acht Paket-Typen,
  # die FIFO-Regel (kein Ueberholen bei Sende-Fehler) und den Downgrade-Fall.
  # Gegenprobe vor dem Eintragen: revoke-Zweig aus der Kette entfernt (= der
  # alte Mount-Pass-Zustand) → 6 Pruefungen rot.
  tests/task-pending-flush.smoke.mjs
  # 802 (4.77): Empfangs-Bestaetigung zwischen Personen — Historie/Cursor/Delta/Drosseln
  # der 1:1-Kontakt-Leitung (Outbox-first, „was kam seit X?", server-blind).
  tests/contact-delivery.smoke.mjs
  # 2148b — the resend door spaces a queue resend (15 s, doubling per
  # unacknowledged run, at most 5 min) for every row kind, through the door
  # and past it; the real task and calendar flush chains, two waves in a row.
  tests/resend-spacing.smoke.mjs
  # 2148i — every p2p send names a key with a row in `OUTBOUND_P2P` (derived
  # from the source), every row answers „offline?" and „when does the trying
  # end?", and the frame on the wire is byte-identical to the old tag.
  tests/wire-tags.smoke.mjs
  # 1349e — ANWESENHEITS-NACHWEIS im Kontakt-QR (Client-Seite).
  #
  # Anlass: Der QR trug nur den 6-Zeichen-Kurzcode. Scannen und Tippen riefen
  # damit denselben Server-Aufruf exakt gleich auf — der Server konnte sie nicht
  # unterscheiden und legte auf beide FSK 16. Ein Konto zwischen 6 und 16 hatte
  # danach GAR KEINEN Weg mehr zu einem Kontakt (Befund des Testers, 1349d),
  # waehrend drei Stellen ihm den Scan weiter zusagten.
  #
  # Warum ins Gate: Was hier bricht, bricht LEISE. Faellt der Nachweis aus dem
  # Aufruf, sieht der Server nur noch getippte Codes — die Oberflaeche ist
  # unveraendert, der Scan liefert eine ganz normale Absage, und niemand merkt,
  # dass die 6-bis-16-Luecke zurueck ist. Wandert er in die ADRESSE, steht ein
  # Fuenf-Minuten-Schluessel in jedem Zugriffs-Protokoll auf dem Weg. Und faellt
  # der eigene Dedupe-Schluessel der Verwalter-Bitte weg, ueberschreibt der
  # zweite gescannte Freund den ersten — der Verwalter sieht nur einen, und es
  # sieht dabei nichts kaputt aus.
  #
  # Kosten: deterministisch, kein Netz, kein Server, kein Browser (`fetch` ist
  # eine Attrappe, der Speicher eine Map). 36 Pruefungen, ~3,7 s lokal.
  #
  # Gegenproben vor dem Eintragen, gemessen (jeder Mutant vorher im Baum
  # nachgewiesen, sonst waere „gruen" nur ein nicht angekommener Mutant):
  # Nachweis in die Adresse statt in die Kopfzeile -> 2 von 36 rot; Nachweis gar
  # nicht mitgeschickt -> 1 rot; alle Absagen wieder auf einen Grund -> 2 rot;
  # `relayKey` ohne eigenen Fall -> 3 rot; Bitte verfaellt statt zu warten -> 5
  # rot; verstuemmelter Nachweis durchgewinkt -> 4 rot.
  # Gegen den heilen Stand 6 Laeufe hintereinander: 216 von 216 gruen, kein Flaky.
  tests/contact-presence-proof.smoke.mjs
  # 1377f — DIE KONTAKT-WARTESCHLANGE, WENN DER SERVER NICHTS MEHR SAGT.
  #
  # Seit 1377f antwortet der Server einem Absender ohne Grund (keine Beziehung,
  # die er pruefen kann) mit `delivered: null` — dieselbe Antwort fuer online,
  # offline und unbekannt. Beim Einloesen eines Codes, beim Annehmen einer Anfrage
  # und bei einer Anfrage aus einer Empfehlung ist das der Normalfall. Die App
  # haelt den Auftrag dann, bis das ZIEL ihn abschliesst (seine Antwort oder der
  # Paar-Raum), und nach 30 Tagen endet er mit Hinweis.
  #
  # Warum ins Gate: Was hier bricht, bricht LEISE. Faellt `null` wieder auf
  # „unveraendert lassen", ist eine Kopplung an ein offline Ziel still verloren
  # (P16) — der Knopf sagt trotzdem „gesendet". Setzt das erneute Einreihen den
  # Zeitpunkt neu, laeuft die Frist nie ab; feuert es wieder ein Ereignis, drehen
  # Ereignis, `update_presence` und Wiederholung im Kreis. Und fehlt der Schluessel
  # in der Empfehlung, bleibt jede Anfrage daraus fuer immer ungesiegelt liegen.
  # Server-Haelfte: `signaling-server/presence-answer-gate.smoke.mjs` (Phase 1b).
  #
  # Kosten: kein Server, kein Browser (`fetch` ist eine Attrappe, der Speicher
  # eine Map). 46 Pruefungen, ~3 s lokal.
  #
  # Gemessen vor dem Eintragen (gegen e8f9132e + Arbeitsstand): 22 Mutanten je 3
  # Laeufe, alle 3/3 rot an ihrem Halt, der Umbenennungs-Mutant 0/3. Dort, wo das
  # Gate laeuft (Bau-Server, v22.23.2, eigene Buehne): 5/5 gruen, der Mutant
  # „Verbinden ohne Tages-Takt" 3/3 rot an W12 wie hier.
  tests/contact-outbox-answer.smoke.mjs
  # 1349g — DER EINE LESER fuer gescannte Codes.
  #
  # Anlass: Die Klassifizierung lag IN `QRCodeScreen.tsx` und gehoerte damit
  # einem einzigen Bildschirm. Vier weitere Stellen scannten daneben mit eigener,
  # viel schmalerer Logik. Zwei davon verwarfen einen fremden Code STUMM und
  # scannten weiter — wer den richtigen Code vor den falschen Scanner hielt,
  # bekam nichts und erfuhr nicht warum (P14 in seiner schaerfsten Form). Die
  # anderen zwei sagten „ungueltig", was auch nicht stimmte: der Code war
  # gueltig, nur woanders zuhause. Dazu kannte der zentrale Scanner ZWEI EIGENE
  # Codes nicht — den Design-Code und den Spenden-Code.
  #
  # Warum ins Gate: Die Reihenfolge in der Kette ist die ganze Sache, und sie
  # bricht LEISE. Rutscht der Design-Zweig hinter die Adressen-Regel, ist der
  # Design-Code wieder ein „Link oeffnen" — und bei ausgeschaltetem „Links
  # erlauben" gibt es gar keinen Weg mehr zu ihm. Faellt umgekehrt die
  # Traeger-Pruefung weg, reisst jede fremde Adresse mit `AT1`+10 Ziffern darin
  # einen Design-Dialog auf. Beides sieht auf dem Schirm nach nichts aus.
  #
  # Kosten: deterministisch, kein Netz, kein Server, kein Browser. 46 Pruefungen,
  # ~3,5 s lokal.
  #
  # Gegenproben vor dem Eintragen, gemessen (jeder Mutant vorher im Baum
  # nachgewiesen): Design-Zweig hinter die Adressen-Regel -> 3 von 46 rot;
  # Traeger-Pruefung weg -> 2 rot; Ueberweisungs-Zweig weg -> 7 rot; EPC-Leser
  # ohne Kopf-Pruefung -> 1 rot. Der zweite Mutant hat dabei einen Fehler in der
  # PRUEFDATEI aufgedeckt (Proben mit neun statt zehn Ziffern, also ein Fall der
  # nichts pruefte) — behoben, seither faellt er um.
  # Gegen den heilen Stand 6 Laeufe hintereinander: 276 von 276 gruen, kein Flaky.
  tests/scan-classify.smoke.mjs
  # CHAT — Datei-Uebertragung ohne Groessen-Grenze (879). Die Stuecke werden
  # jetzt einzeln aus der Datei gelesen und beim Empfaenger sofort auf die
  # Platte gelegt, statt die ganze Datei als EINE Base64-Zeichenkette zu
  # halten — sonst starb der Tab jenseits einiger hundert MB, ohne dass
  # irgendwo eine Grenze stand. Prueft: Stuecke aneinandergereiht ergeben
  # zeichengleich das Base64 der ganzen Datei (alte Gegenseiten verstehen sie
  # weiter), Wiederaufnahme am letzten abgelegten Teil statt von vorn,
  # verdrehte/doppelte Stuecke, und „verworfen statt halb fertig".
  # Gegenprobe vor dem Eintragen: Roh-Stueckgroesse nicht mehr durch 3 teilbar
  # → 3 rot; Wiederaufnahme fest auf 0 → 3 rot; Teil-Ablegen entfernt → 4 rot.
  tests/chat-file-transfer.smoke.mjs
  # CHAT — DER GERAETE-SPIEGEL HAENGT AM SPEICHER-PUNKT (1649, S12/A20). Der
  #        Befund: eine im KREIS geschriebene Nachricht wurde nie live auf die
  #        eigenen Geraete gespiegelt, ein im Kreis geteiltes Bild kam dort
  #        UEBERHAUPT NIE an (Medien reisen bewusst nur live, nie ueber die
  #        Outbox — Live zu und Puffer gesperrt heisst: kein Weg). Ursache war
  #        ein `isPairRoom`-Riegel im `ChatScreen`; beim Reparieren kam heraus,
  #        dass VIER weitere Schreiber das Spiegeln gar nicht erst riefen
  #        (Mini-Chat der Alltag-Blase, Ablehnungs-Text der Aufgaben-Freigabe,
  #        Absage mit Text beim eingehenden Anruf, dazu der Gruppen-Zweig). Ein
  #        fuenfter Riegel an der fuenften Stelle waere die falsche Reparatur
  #        gewesen — der Spiegel haengt jetzt an `saveHistory`.
  #        DIE ZUSICHERUNG, und sie ist auf der LEITUNG gemessen (abgefangenes
  #        `broadcast` des Verteilers), nicht am Speicher: was ginge wirklich an
  #        die eigenen Geraete? Kreis-Nachricht und Kreis-Bild (mit Bytes und
  #        `vol`), 1:1 unveraendert, kein Doppel, kein Echo eines
  #        hereingespiegelten Eintrags, kein Alt-Historie-Schwall beim Oeffnen,
  #        nur GESCHRIEBENES wird gemeldet (das Kontingent kuerzt — P16), die
  #        Absage `{ mirror: false }` haelt, und eine EINGEHENDE Anruf-Zeile
  #        reist nicht mit (jedes klingelnde Geraet protokolliert sie fuer sich,
  #        mit eigener Zufalls-Id — gespiegelt staende sie so oft im Verlauf,
  #        wie das Konto Geraete hat).
  #        UND SEIT 1649n DIE GEGENRICHTUNG (Abschnitt 8): der UMZUG einer
  #        Gruppe auf eine neue Kennung verschickt seinen Alt-Block NICHT.
  #        `moveGroupChatLocal` schreibt den ganzen alten Verlauf unter der
  #        neuen Kennung, und dort liegt in der Regel noch nichts — der Spiegel
  #        am Speicher-Punkt sah also jede Nachricht als neu (gemessen ohne die
  #        Absage: 40 Nachrichten = 40 Pakete, drei Bilder = drei Pakete MIT den
  #        vollen Bytes; Deckel ist MAX_MESSAGES = 500, also mehr als bei der
  #        Rueckholung mit RESTORE_MAX_MESSAGES = 200). Verloren geht nichts:
  #        jedes Geraet zieht seinen eigenen Bestand selbst um (`group-move.ts`
  #        → `followGroupMove`, ausgeloest ueber `movedFrom`). Vor JEDEM Ablesen
  #        steht dort ein Anker — „nichts gefahren" ist trivial wahr, wenn der
  #        Umzug gar nichts bewegt hat —, dahinter die Gegenprobe, dass der
  #        Ziel-Raum nicht stumm geworden ist.
  #        GEMESSEN gegen be8ebd37 (24 Pruefungen), AUF DEM BAU-SERVER (Node
  #        v22.23.2, wo dieses Gate laeuft) und hier (v22.22.1): je 5 von 5
  #        gruen am heilen Stand.
  #        Faengt er den Rueckfall? 11 Mutanten, alle rot, jeder an einem
  #        ANDEREN Halt: alter isPairRoom-Riegel (dort auch 5 von 5 rot auf dem
  #        Bau-Server); Vergleich mit dem Speicher weg; Absage im
  #        Spiegel-Empfang weg; Anruf-Regel weg; nach dem Kuerzen alles statt
  #        des Geschriebenen melden; `{ mirror: false }` ignoriert; Bytes nicht
  #        angehaengt; `volatileItem` auf false — dazu aus 1649n: die Absage im
  #        Umzug entfernt (rot am Alt-Block UND am Bild, auf dem Bau-Server
  #        ebenfalls 5 von 5); der Umzug als No-Op (rot an den ANKERN, das ist
  #        der Beweis, dass der Anker traegt); der Spiegel nach dem Umzug
  #        dauerhaft aus (rot NUR an der Gegenprobe).
  #        ZWEI Mutanten bleiben absichtlich GRUEN: Seam und Handler
  #        durchgehend umbenannt, und die Reihenfolge der Zusammenlegung im
  #        Umzug gedreht — der Lauf fragt nach der Form, nicht nach Namen, und
  #        haengt nicht an den Umzugs-Interna. Ohne Browser, ohne Netz (~2 s).
  tests/chat-mirror-writers.smoke.mjs
  # CHAT — Familien-Rueckbau mit Bestandsschutz (1039f, Aras 1039b): es gibt
  # keine automatisch gebildete Familien-Gruppe mehr, bestehende Familien laufen
  # als NORMALE Gruppen weiter und behalten dabei ihre Kennung (`fg-…`). Zwei
  # Bruecharten, beide leise: (a) die Umstellung greift nicht — dann steht die
  # Karte weiter gesperrt da (kein Umbenennen, keine Mitglieder, kein Verlassen)
  # oder fehlt auf einem Geraet, das den Kreis nie geoeffnet hatte, ganz;
  # (b) die zentrale Raum-Kennungs-Weiche (room-id.ts) erkennt `fg-…` nicht mehr
  # als Gruppen-Raum — dann hat die migrierte Gruppe weder Verlauf noch
  # Verbindung noch Versand, waehrend die Karte weiter dasteht und der Chat
  # aufgeht. Prueft beides plus das Abraeumen der Alt-Speicher (Datensaetze,
  # Wartetopf, Sende-Warteschlangen, offene Aufnahme-Frage) und Idempotenz.
  # Gegenproben vor dem Eintragen: System-Marke bleibt stehen → 1 rot;
  # Datensatz ohne Karte wird nicht angelegt → 9 rot; Alt-Speicher bleibt
  # liegen → 3 rot; Weiche auf nur-`group-` gedreht → 6 rot.
  tests/family-group-migrate.smoke.mjs
  # GERAETE-ABGLEICH — eine Gruppe liegt auf ALLEN meinen Geraeten (1039g).
  # Aras' Befund 1039a: „auf mein Handy habe ich ein Familien Kreis da und noch
  # ein Test einen aber auf Windows App sehe ich die beiden nicht." Der Gruppen-
  # Fanout richtet sich an die MITGLIEDER, und die eigenen Zweitgeraete stehen
  # dort nie drin — Meta, Mitglieder und Chat-Eintrag blieben auf dem Geraet
  # liegen, an dem die Gruppe entstand. Jetzt reist der volle Stand ueber den
  # Daten-Verteiler (Topf `group`). Die Bruchart ist leise: es fehlt nichts
  # sichtbar, die Gruppe ist auf dem zweiten Geraet einfach nicht da. Prueft
  # Senden (Anlegen/Aendern/Verlassen), Empfangen (Meta + Mitglieder + Chat-
  # Eintrag), LWW und dass ein uebernommener Stand nicht zurueckgeschickt wird.
  # Gegenproben vor dem Eintragen: Topf gar nicht angemeldet → Test bricht ab
  # (kein Stand da); Chat-Eintrag beim Empfang nicht angelegt → 2 rot; LWW-Anker
  # bei Mitglieder-Aenderung nicht angehoben → 1 rot; uebernommener Stand neu
  # gestempelt (Echo) → 2 rot; Loesch-Notiz raeumt nur die Meta → 2 rot.
  tests/group-device-sync.smoke.mjs
  # DASSELBE FUER DIE KREIS-BEREICHE — was ich anlege, liegt auf meinen anderen
  # Geraeten (1655). Aras' Befund 1641v: „Zwischen meinen eigenen Geraeten laeuft
  # es eben nicht." Gemessen (1647e): SECHS der zehn Bereiche hatten am
  # Verteiler GAR KEINEN Topf — Pinnwand, Kosten, Budget, Abstimmung,
  # Wer-bringt-was, Stundenplan. Die Bruchart ist die leiseste, die es hier gibt:
  # der SCHALTER reiste die ganze Zeit (`group_areas`), also stand der Bereich
  # drueben da und war leer — und ein leerer Bereich sieht aus wie „da war halt
  # noch nichts". Prueft die Tabelle (`GROUP_AREA_CONTENT_SYNC` deckt genau die
  # Bereichs-Schluessel ab), dass jeder der acht Toepfe angemeldet ist und seinen
  # Bereich in den Voll-Stand gibt, dass eine eigene Aenderung im Delta landet,
  # dass ein Stand vom Zweitgeraet lokal ankommt, dass er nicht postwendend
  # zurueckgeht, und dass der Austritt raeumt UND Loesch-Notizen hinterlaesst.
  #
  # ZWEI WEITERE WEGE seit 1655j (Befund des Pruefers: beide waren gebaut, trugen
  # — und kein Lauf mass sie; seine Mutanten blieben ueber die GANZE Batterie
  # gruen, einer davon nahm SIEBEN von acht Bereichen den Weg zum Zweitgeraet):
  #   • DER NACHTRAG des Altbestands (`syncBackfillOnce`). Das ist der Weg, der
  #     Aras' eigene Lage repariert: wer schon abgleicht, haelt einen Zeiger und
  #     bekommt nur Deltas — was dalag, ALS ein Topf neu angemeldet wurde, hat
  #     keine Historie-Zeile. Ein FRISCH verknuepftes Geraet holt dagegen den
  #     Voll-Stand und merkt von dem Loch nichts; darum faellt es nirgends auf.
  #     Der Lauf legt dafuer Bestand DIREKT in den Speicher, VOR der Anmeldung.
  #   • DER WEG VOM KONTAKT. Ben schickt an mein Handy; sein Fanout erreicht
  #     meinen PC nur, soweit meine Geraete-Liste bei ihm angekommen ist. Darum
  #     reicht jeder `applyReceived…` den Stand an den Verteiler weiter.
  #
  # UND SEIT 1655n: ZWEI GERAETE, ZWEI STIMMEN. Das ist die Sorge, mit der dieses
  # Deckblatt beauftragt wurde („zwei Geraete, zwei Stimmen, und LWW wirft eine
  # weg"). Sie traegt nicht, weil es kein LWW ist: die Abstimmung vereinigt nach
  # `voterDeviceId`. Nur war diese Vereinigung von KEINEM Lauf gedeckt — der
  # Pruefer nahm ihre lokale Seite heraus, eine Stimme verschwand, und die ganze
  # Batterie blieb gruen. Der Grund: das eingehende Paket im alten Halt fuehrte
  # den lokalen Waehler selbst mit (nur aelter), also kam er eben von dort. Der
  # Kern ist ein Waehler, den das Paket NICHT kennt.
  #   `poll.smoke.mjs` hat seit 1655n einen Halt derselben Sorte — der laeuft
  #   aber NICHT im Deploy-Gate (er steht nicht in dieser Liste, zusammen mit
  #   bring-list, cost-split, group-budget und pinboard; eigenes Thema). Der Halt
  #   HIER ist der, der den Deploy anhaelt.
  #
  # Die harte Haelfte gegen den Rueckfall ist der UEBERSETZER, nicht dieser Lauf:
  # `GROUP_AREA_CONTENT_SYNC` ist ein `Record<GroupAreaKey, …>` und verlangt fuer
  # jeden Bereich einen Eintrag (S12). Gemessen: ein siebter Bereich in
  # `GroupAreaKey` ohne Tabellen-Eintrag → `error TS2741` in group-area-sync.ts.
  # Dieser Lauf misst die andere Haelfte — ob hinter dem Eintrag wirklich eine
  # Anmeldung steht.
  #
  # PRAEZISIERUNG (Pruefer, 1655i, selbst nachgemessen): der Riegel greift erst,
  # wenn der Schluessel im TYP steht. Nur in `GROUP_AREA_KEYS` eintragen stirbt
  # schon vorher — `error TS2322` in group-areas.ts(52,3). Wer den Riegel
  # nachfahren will, aendert also BEIDES; sonst misst er die falsche Schranke.
  #
  # Gegenproben vor dem Eintragen (gemessen gegen 52aa30aa bzw. 49ffd77d, je 1
  # Lauf ausser wo anders vermerkt; „stirbt an" = der Halt, der rot wird):
  #   Tabellen-Eintrag meldet nichts an     → 5 rot (Anmeldung, Voll-Stand, Delta, Empfang, Notiz)
  #   `announce` spiegelt nicht             → 1 rot, stirbt am DELTA (Voll-Stand bleibt gruen)
  #   `readState` gibt nichts heraus        → 3 rot, stirbt an Anmeldung + Voll-Stand
  #   Empfang nimmt nichts an               → 1 rot, stirbt am EMPFANG
  #   Austritt ohne Loesch-Notiz            → 1 rot, stirbt an der NOTIZ (Topf-leer bleibt gruen)
  #   Austritt raeumt nicht weg             → 2 rot, stirbt an Topf-leer + Notiz
  #   ein Bereich faellt aus GROUP_AREA_KEYS → 1 rot, stirbt an der TABELLE
  #   zweiter Topf eines Bereichs fehlt     → 5 rot (die Begleichung wird eigenstaendig gemessen)
  #   Echo eingebaut (3 von 3 Laeufen)      → 1 rot, stirbt am ECHO-Halt
  #   Nachtrag ganz abgeschaltet            → 8 rot + der Gutschrift-ANKER = 9
  #   EIN Merker statt einer je Topf        → 8 rot: sieben Toepfe (nur `pinboard`
  #     reicht nach, es ist der erste Aufrufer) UND der Gutschrift-ANKER, der an
  #     `budget_entry` haengt und mit ihm faellt. Hier stand zuerst 7 — bei der
  #     Zeile darueber war der Anker mitgezaehlt, hier nicht (Pruefer 1655m,
  #     selbst nachgemessen gegen 7eef9b19, 3 von 3 Laeufen `87 ok, 8 Fehler`).
  #   Gutschrift wird mitgereicht (3 von 3) → 1 rot, stirbt am GUTSCHRIFT-Halt
  #   `applyReceivedPoll` spiegelt nicht    → 1 rot, stirbt am KONTAKT-Halt der Abstimmung
  #   dito Pinnwand / Kosten-Begleichung    → je 1 rot, je am eigenen Kontakt-Halt
  #   dito Budget                           → 2 rot (Einstellung UND Zeile, ein Aufruf)
  #   Aufbau: Mitglieder fehlen             → 2 rot, ANKER zuerst — mit Grund, keine Zusicherung
  #   Stimmen-Vereinigung: lokale Seite weg → 2 rot (3 von 3), stirbt an „MEINE Stimme ueberlebt"
  #   Stimmen: reines LWW ueber das Objekt  → 2 rot (3 von 3), stirbt an „die Stimme vom
  #     Zweitgeraet kommt dazu" — ein ANDERER Halt als der darueber, die beiden
  #     Bruchrichtungen sind auseinandergehalten
  # GRUEN-Probe (muss gruen BLEIBEN): `initPinboardSync` durchgehend umbenannt
  # → 0 rot. Der Lauf haengt also nicht an Funktions-NAMEN.
  #
  # ZWEI Halte sind an ihrem Mutanten GRUEN geblieben und mussten umgebaut
  # werden — beide messen jetzt am AUSGANG (`onBroadcast`), und der Grund ist
  # beide Male derselbe: eine Zwischenschicht deckte die Spur zu.
  #   • Der Gutschrift-Halt fragte das DELTA. Eine Gutschrift kann dort gar nicht
  #     auftauchen, weil `readState` sie ohnehin herausfiltert — gemessen war der
  #     Filter, nicht der Nachtrag, und der Halt waere gruen gewesen, was immer
  #     der Nachtrag tut.
  #   • Der Echo-Halt: siehe unten.
  #
  # Woran er sehr wohl haengt, und das ist Absicht: an den TOPF-Namen. Die sind
  # Wire-Form, kein interner Bezeichner — ein Zweitgeraet mit aelterem Stand
  # hoert nur unter diesem Namen zu. Einen umzubenennen ist kein Refactoring,
  # sondern ein Bruch, und dass ein Lauf dann rot wird, ist das Gewollte.
  #
  # ACHT der NEUN Namen haelt DIESER Lauf — der neunte NICHT, und wer das nicht
  # weiss, prueft beim Umbau acht und laesst einen liegen (Pruefer 1655s, hier
  # selbst nachgemessen gegen `ba146da4`, je ein `definePot`-Name umbenannt):
  #   pinboard_entry 9 rot · poll 10 · bring_list 8 · timetable_plan 8 ·
  #   cost_expense 8 · cost_settlement 8 · budget_config 8 · budget_entry 9
  #   moment .......... 0 rot — dieser Lauf sieht ihn NICHT
  # `moment` steht zwar in `GROUP_AREA_CONTENT_SYNC` (als Bereich `moments`),
  # aber seine Halte hier gehen ueber die sechs NACHGERUESTETEN Bereiche; die
  # Momente hatten ihren Topf schon vorher und haben ihren eigenen Lauf. Gehalten
  # wird der Name von `moment-device-sync.smoke.mjs` (17 rot) und
  # `sync-pot-registered.smoke.mjs` (1 rot, „Topf moment wird benutzt, aber
  # NIRGENDS angemeldet"). BEIDE stehen in dieser Liste — der Riegel reicht also
  # fuer alle neun bis in den Deploy, nur eben ueber drei Laeufe statt ueber
  # einen. Das ist Arbeitsteilung und kein Loch; es steht hier, weil der Satz
  # darueber sonst mehr verspricht, als dieser Lauf haelt (**P14**).
  #
  # ZWEI Fassungen des Echo-Halts sind an ihrem Mutanten GRUEN geblieben, beide
  # aus einem eigenen Grund; sie stehen im Kopf des Laufs, damit sie niemand
  # wieder einsetzt. Gemessen wird jetzt am AUSGANG (`onBroadcast`) — ein Paket
  # ist raus oder es ist nicht raus, da deckt nichts zu.
  #
  # GRUEN GESEHEN, WO DAS GATE LAEUFT: auf dem Bau-Server (`ssh forgejo`,
  # Node v22.23.2, 03.09.2026-Regel), 5 von 5 Laeufen 99 ok / 0 rot, dazu die
  # Positiv-Kontrolle `group-device-sync.smoke.mjs` (20 gruen) und je EIN Mutant
  # dort ebenfalls rot — beim ersten Eintragen „announce spiegelt nicht" (1 rot),
  # beim Nachtrag-Ausbau (1655j) „Nachtrag ganz abgeschaltet" (9 rot). Das Rot
  # ist also echt und kein Geist der Kopie. Kein Netz, kein `fetch`, kein
  # Browser geht ein.
  tests/group-area-sync.smoke.mjs
  # DER RIEGEL UEBER ALLEN TOEPFEN — wer die Anmeldung vergisst, merkt es beim
  # BAUEN und nicht erst, wenn einem Menschen auf dem Zweitgeraet etwas fehlt
  # (1662a). Genau das ist der Zeile darueber passiert: der Topf `group` kam
  # NACH Aras' Meldung 1039a. Der Befund 1641ae, echtes Modul, derselbe Aufruf
  # zweimal:  Topf angemeldet -> Historie rueckt vor;  nicht angemeldet -> sie
  # steht still, dabei kein Fehler, kein Log, kein Wurf. `syncUpsert` begann mit
  # `const spec = pots.get(pot); if (!spec) return;`. Die Funktion laeuft auf dem
  # eigenen Geraet tadellos, die Daten verlassen es nur nie — die stille Sorte.
  # Der Lauf liest die Quellen (alle vier Sende-Wege gegen alle drei Anmelde-
  # Wege) und faehrt danach den Aufruf wirklich, misst also FORM und VERHALTEN.
  # Ueber UNSEREN Code, nicht ueber die Laufzeit: keine Node-Fassung, kein Netz,
  # kein Browser geht ins Ergebnis ein. Zur Laufzeit wird bewusst NICHT geworfen
  # (alle Toepfe melden sich erst in `init*Sync()` hinter
  # `startDeviceSync().then(…)` an — ein Wurf traefe keinen vergessenen Topf,
  # sondern einen Nutzer mitten in der Eingabe); hart ist es nur hier.
  # Gemessen gegen f9ae5c9b, auf dem Bau-Server (Node v22.23.2, wo dieses Gate
  # laeuft): heiler Baum 5 von 5 gruen, vergessene Anmeldung 5 von 5 rot; lokal
  # (v22.22.1) 12 von 12 gruen und je 12 von 12 rot fuer die vergessene
  # Anmeldung und den Rueckfall auf den stillen No-op. 11 Mutanten, jeder an
  # SEINEM Halt gestorben: Anmeldung vergessen / entfernt / `pot:`-Eigenschaft
  # umbenannt (Kern), dynamischer Ausdruck ohne Eintrag, Ausnahme ohne ihren
  # Grund, eine bzw. alle vier Sende-Stellen wieder still, Melder ohne laute
  # Meldung, Meldung ohne Topf-Namen, Entdopplung ausgebaut, Melder feuert auch
  # bei angemeldetem Topf; dazu ein leerer Suchraum fuer die drei Zaehl-Halte.
  # ZWEI Mutanten mussten GRUEN bleiben und blieben es: Topf durchgaengig
  # umbenannt (Konstante + Literal) und Melder durchgaengig umbenannt — der Lauf
  # fragt nach der FORM, nicht nach Namen, sonst hielte er jeden fremden Umbau
  # auf, ohne dass etwas kaputt ist.
  #
  # SEIT 1662b IST DIESER LAUF DAS ZWEITE NETZ, NICHT DAS ERSTE. Ein Topf ist
  # kein roher Text mehr: `syncUpsert` nimmt nur noch eine Marke aus
  # `definePot<T>(name)`, `syncUpsert("task", x)` uebersetzt gar nicht erst.
  # Gemessen am Uebersetzer (jede Probe einzeln, mit Gegenprobe): roher Text rot,
  # Marke aus einem Text erfunden rot, falsche Datenart am richtigen Topf rot,
  # ordentlich deklariert gruen, und die Marke bleibt ein Text (Loesch-Notizen
  # und `string`-Zuweisung gruen) — 5 von 5 wie erwartet. Was der Uebersetzer
  # NICHT kann, faengt dieser Lauf weiter: einen Topf, der deklariert und nie
  # ANGEMELDET wird (die Anmeldung geschieht zur Laufzeit in `init*Sync()`), und
  # einen mit `as` erzwungenen Cast. Darum bleibt er im Gate.
  #
  # 1662h — DER LAUF HATTE SELBST EINE LUECKE, gefunden vom Tester (1662g). Die
  # Anmelde-Seite suchte baumweit nach dem TEXTMUSTER `pot: <Wert>`: jedes Objekt
  # mit einem Feld `pot` zaehlte als Anmeldung. Kein Konstrukt — im Bestand gibt
  # es solche Felder wirklich (der Namensraum fuer die Loesch-Notizen der
  # Raum-Rechte laeuft ueber einen eigenen Transport, nie ueber `syncUpsert`).
  # Gemessen: ein benutzter, nirgends angemeldeter Topf blieb GRUEN (73 ok, 0
  # Fehler, exit 0), sobald irgendwo ein gleichnamiges `pot:`-Feld stand — der
  # echte Fehler waere zugedeckt gewesen. Gezaehlt wird jetzt nur noch, was
  # wirklich Argument von registerSyncPot/registerJsonArrayPot/registerSyncedValue
  # ist (Klammer-Abgleich; ein benannter Datensatz wie `registerSyncPot(x)` wird
  # ueber seine const-Definition aufgeloest). Dadurch faellt `angemeldet` von 67
  # auf 52 — genau die 15 Nicht-Anmeldungen (7 `spaceidx_*`, `space_room_rights`,
  # 7 `cloudidx_*` aus der STORE-Tabelle, deren echte Anmeldung ueber `meta.pot`
  # laeuft und ohnehin in DYNAMISCH_ERLAUBT steht). Die 46 benutzten Toepfe sind
  # unveraendert alle angemeldet.
  # Nachgemessen gegen dc5baefa: heiler Baum 10 von 10 gruen (Bau-Server 5 von 5),
  # Kollisions-Mutant 10 von 10 rot (Bau-Server 5 von 5). Gegenprobe: derselbe
  # Topf ordentlich angemeldet -> gruen. Und ein DRITTER Gruen-Mutant kam dazu,
  # weil die Verengung genau hier falsch rot werden koennte: der benannte
  # Datensatz durchgaengig umbenannt -> bleibt gruen.
  # 1662i — DER PREIS DER VERENGUNG, jetzt GEMESSEN statt geschaetzt. Hier stand
  # erst, ein per Spread zusammengesetzter Datensatz mache den Lauf falsch ROT.
  # Der Tester hat die Grenze nachgemessen, und der Satz war ZU BREIT: `{ ...basis,
  # pot: FOO }` bleibt gruen, denn das `pot:` steht ja im Anmelde-Block. Falsch rot
  # wurde nur, wenn im Anmelde-Block gar KEIN `pot:` vorkommt. Wer den alten Satz
  # las, haette einen harmlosen Spread fuer gefaehrlich gehalten — und den echten
  # Fall nicht erkannt.
  # Der haeufigste davon ist seitdem behoben: ein eingestreuter Datensatz
  # (`registerJsonArrayPot({ ...spec })`) wird ueber seine const-Definition
  # aufgeloest. Das war keine Kosmetik — ein falsches Rot haelt den Deploy fuer
  # ALLE an, und die Meldung schickte den Leser eine Anmeldung suchen, die es gibt.
  # Gemessen (gegen c34d5b1a): eingestreute Spec, echt angemeldet -> 10 von 10
  # GRUEN (vorher rot); Kollisions-Mutant aus 1662g -> weiter 10 von 10 rot;
  # NEU M13, ein `pot:`-Objekt, das in KEINE Anmeldung eingestreut wird -> rot.
  # Die Aufloesung macht also kein neues Loch: gezaehlt wird nur, was wirklich in
  # einen Anmelde-Aufruf fliesst.
  # WAS JETZT NOCH falsch rot wird, beide Faelle gemessen und im Baum heute
  # nirgends vorhanden: ZWEI Spread-Ebenen (`{...aussen}` mit `aussen = {...innen}`)
  # und eine Spec, die eine FUNKTION zurueckgibt. Passiert das, sagt die
  # Fehlermeldung es selbst — sie nennt seit 1662i ausdruecklich die Moeglichkeit,
  # dass nicht der Topf kaputt ist, sondern dieser Lauf zu eng.
  tests/sync-pot-registered.smoke.mjs
  # NEUVERBINDEN: JEDER TOPF IN EINER BENANNTEN ZEILE (1708). Die Rueckhol-Frage
  # beim Koppeln nannte `group` und `moment` nicht; alles Ungenannte fiel in das
  # Auffangbecken „Sonstiges". Wer das Wort abwaehlte, waehlte seine Kreise ab —
  # und dazu das Entsperr-Geheimnis, die Notizen ueber entfernte und stillgelegte
  # Geraete und die Zustell-Warteschlange. Gemessen: 16 deklarierte Toepfe lagen
  # dort. Liest jede `definePot`/`defineValuePot`-Deklaration unter `src/` und wird
  # rot fuer jeden Topf, der im Auffangbecken landet, und fuer einen Namen in
  # `RESTORE_GROUPS`, den es nirgends gibt. Der Leser muss selbst rot werden
  # koennen: eine unlesbare Deklaration ist rot, nicht uebersprungen.
  # Gegenprobe: alte Zuordnung (b4d301d4) -> rot, 16 Toepfe genannt.
  # GRUEN GESEHEN, WO DAS GATE LAEUFT: AregolandForgejo, Node v22.23.2, eigene
  # Buehne, 3 von 3 Laeufen. Kein Netz, nur `fs` und ein Modul-Import.
  tests/restore-group-coverage.smoke.mjs
  # DER MERKER RUECKT NUR UEBER DAS VOR, WAS WIRKLICH HIER LIEGT (1708). Zwei
  # Geraete als Worker (je eigener Speicher, eigene Modul-Instanzen), verbunden
  # ueber den echten Weg `onPeerReachable` -> Anfrage -> Antwort -> `injectEvent`;
  # ersetzt ist nur der Draht. Gemessen VOR dem Umbau: kennt das neue Geraet den
  # Topf eines Eintrags noch nicht (anderer App-Stand) oder lehnt sein Speicher
  # ihn ab, rueckte der Merker trotzdem vor — nach dem Update bzw. mit freiem
  # Platz kam der Kreis NIE wieder. Prueft: beides haelt den Merker an und laesst
  # die Rueckholung offen; die Wahl des Nutzers gilt dabei weiter (auch gegen ein
  # Geschwister auf dem Stand vor 1708); Neues in einer abgewaehlten Zeile kommt
  # trotzdem an; eine ENTSCHIEDENE Abwahl laesst den Merker vorruecken.
  # DRITTES GERAET (1708j): die Wahl gilt ueber die Koppel-Phase hinaus. Ein
  # Tablet, das beim Koppeln aus war und erst danach auftaucht, schickt seinen
  # Voll-Stand und seine nie quittierten Einzel-Aenderungen — Abgewaehltes von vor
  # der Wahl bleibt draussen, Neues kommt an. Gemessen VOR dem Umbau (Tester,
  # auch schon vor 1708a): der abgewaehlte Bestand kam still doch an. Dazu der
  # Weg zurueck, den es heute gibt: erneut koppeln, alles behalten, dann kommt
  # es von jedem gerade erreichbaren Geschwister.
  # „IST DAS NEU?" BEANTWORTET DER ABGLEICH (1708z). Gefragt wird der
  # Aenderungs-Zeitpunkt aus der Historie des Absenders (`changedAt`/`at`), nie
  # ein Feld des Topfs. Gemessen VOR dem Umbau (Tester 1708v/1708w): ein alter
  # Kontakt (`addedAt` wandert nicht) kam nach „30 Tage" nie mehr an, auch nicht
  # umbenannt; ein neuer Kontakt ohne Stempel fiel in einer abgewaehlten Zeile
  # fuer immer weg; ein alter Eintrag mit „neu" aussehendem Stempel kam ueber ein
  # drittes Geraet doch. Alle drei hier rot vor dem Umbau, gruen danach.
  # Mutanten (dieser Lauf + `restore-choice-engine.smoke.mjs`), je rot: Merker
  # immer vorruecken, Wahl nur in der Phase `chosen`, Einzel-Aenderung
  # ungefiltert, Zeitraum auch fuer Delta/Aenderung, ohne Zeitpunkt wegwerfen,
  # Zeitpunkt beim Uebernehmen nicht weitergeben.
  # GRUEN GESEHEN, WO DAS GATE LAEUFT: AregolandForgejo, Node v22.23.2, eigene
  # Buehne, 3 von 3 Laeufen. Kein Netz, keine Uhr-Abhaengigkeit ausser „jetzt".
  tests/restore-watermark-two-devices.smoke.mjs
  # DIE REGEL AM ECHTEN VERTEILER, EIN GERAET (869, 1708z, 1708ao). Der Empfaenger
  # fragt `changedAt` und nie den Stempel eines Topfs; wer uebernimmt, gibt den
  # Zeitpunkt weiter; der Zeitraum gilt nicht fuer ein Delta; ohne Zeitpunkt wird
  # nichts ausgelassen. Und (1708ao): ueber dem Deckel der Historie (4200
  # Aenderungen nach der Wahl) bleibt ein Eintrag, dessen Zeile weggeraeumt wurde,
  # alt — gemessen vom Tester, vorher meldete er den nachgerueckten Horizont und
  # kam trotz Abwahl an. Mutanten, je rot: Rueckfall auf `start` (3), Spur mit `s`
  # statt `c` (3); dazu aus 1708z Zeitraum fuer Delta/Aenderung, ohne Zeitpunkt
  # wegwerfen, Zeitpunkt nicht weitergeben.
  # GRUEN GESEHEN, WO DAS GATE LAEUFT: AregolandForgejo, Node v22.23.2, eigene
  # Buehne, 3 von 3 Laeufen. Laufzeit dort knapp 7 s (die 4200 Aenderungen).
  tests/restore-choice-engine.smoke.mjs
  # SPEICHER-TUER (1685) — ein Schluessel traegt seine REICHWEITE.
  # Die dritte Tuer, eine Ebene unter den beiden oben. Jene greifen, sobald eine
  # Funktion etwas VERSCHICKT; wer nur fuer sich speicherte, kam an beiden vorbei.
  # Gemessen blieben so Daten eines Menschen auf dem Geraet liegen, auf dem sie
  # entstanden — darunter Schutz-Schalter wie „nicht auffindbar", die dadurch nur
  # dort galten, wo man sie umgelegt hatte.
  # Die harte Haelfte ist der UEBERSETZER: `writeLocal` nimmt nur noch eine Marke,
  # und die entsteht allein ueber `localKey`/`localKeyFamily` MIT Reichweite. Ein
  # roher Text uebersetzt nicht — das faengt schon Phase 0 (`tsc --noEmit`).
  # DIESER Lauf faengt, was ein Typ nicht verlangen kann — dieselbe Naht wie 1662:
  # deklarieren ist nicht anmelden. Geprueft: keine geschmiedete Marke
  # (`as LocalKey`, `@ts-ignore`) am Schreibaufruf, kein `.setItem` am Weg vorbei,
  # jede Antwort traegt einen SATZ (ein „bleibt hier" ohne Grund waere eine
  # erzwungene Leerstelle), jeder Name hat EINE Antwort, und der Umzugs-Griff
  # `movedLocalKey` steht nur an den benannten Stellen mit Bauform-Bedingung.
  # RATSCHE: `tests/local-key-unserved.json` haelt die 50 Bestands-Luecken fest
  # („gehoert einem Menschen, nichts traegt es"). Die Liste darf SCHRUMPFEN, aber
  # eine neue Funktion kann sich nicht still dazulegen — sie baut einen Topf oder
  # begruendet das Geraet. Das ist kein Schalter (S12): die Liste ist eine
  # Obergrenze, keine Anmeldung, und wer seine Zeile vergisst, wird rot.
  # KEIN `pot:`-Feld-Muster (der Fehler aus 1641az): gezaehlt wird die
  # DEKLARATION, nicht ein gleichnamiges Feld irgendwo im Baum.
  # Gegenproben vor dem Eintragen, Baum unveraendert gruen (3785 ok / 0 Fehler):
  # roher Text als Schluessel → tsc rot (TS2345); Marke per Typ-Umwandlung
  # geschmiedet → rot; Grund auf „lokal" verkuerzt → rot; Schutz-Schalter
  # `aregoland_discoverable` auf „stays: device" umgebogen → rot; neuer
  # `unserved`-Schluessel nicht auf der Liste → rot, UND die Gegenrichtung
  # (Liste nennt einen Schluessel, den es nicht mehr gibt) ebenfalls rot.
  tests/local-key-reach.smoke.mjs
  # SCHUTZ-SCHALTER REISEN — und im Zweifel bleibt der SICHERE Stand (1685).
  # Die vier aus der Messung: `contact-request-policy`, `menschen-unknown`,
  # `aregoland_discoverable`, `aregoland_privacy_visibility`. Hier ist eine
  # falsche Antwort teurer als gar keine, darum ein eigener Lauf neben der
  # Reichweiten-Pruefung: die sieht, DASS „reist" dasteht, nicht, dass es stimmt.
  # Der Kern ist der Erst-Abgleich (P16): treffen zwei Geraete mit verschiedenem
  # Stand aufeinander, gewinnt NICHT der neuere Zeitstempel, sondern der
  # engere Zustand — sonst hebt ein Tablet, das nie jemand angefasst hat, mit
  # seiner offenen Voreinstellung die Sperre vom Handy auf. Erst NACH dem ersten
  # Abgleich lockert ein neuerer Fern-Wert kontoweit.
  # Geprueft in beide Richtungen je Schalter, dazu die Sichtbarkeits-Liste
  # (Schnittmenge statt Vereinigung), die Kopplung (kommt die Anfragen-Sperre
  # herein, geht „auffindbar" mit aus) und der Server-Weg (lokal „block" schlaegt
  # einen offenen Server-Stand durch und wird ihm zurueckgeschrieben).
  tests/protection-settings-sync.smoke.mjs
  # GERAETE-ABGLEICH — ein Moment liegt auf ALLEN meinen Geraeten (1060).
  # Aras' Befund: „Ich sehe jetzt die Gruppe drin aber leider nicht alle Fotos
  # die ich da in Momente gepostet habe. Eines ist zu sehen, was Mia gepostet hat
  # aber nicht das was ich gemacht habe." Die Fanout-Ziele beim Posten sind die
  # MITGLIEDER-Geraete der Gruppe — die eigenen Zweitgeraete stehen dort nie
  # drin, also blieb der EIGENE Moment auf dem Geraet liegen, an dem er entstand,
  # waehrend der FREMDE ankam (die Absenderin beliefert beide meiner Geraete).
  # Die Bruchart ist leise: nichts ist kaputt, das eigene Foto ist drueben
  # einfach nicht da. Prueft den einmaligen Bestands-Nachlauf (Aras' Fotos lagen
  # schon da), den Spiegel beim Posten, dass der Stand KEINEN Eintrag weglaesst
  # (nur Medien-Bytes werden gedeckelt), Empfang/LWW/Union und den Rueckzug.
  # Gegenproben vor dem Eintragen: Nachlauf abgeschaltet → 1 rot; Spiegel beim
  # Posten weg → 1 rot; readState deckelt die Menge statt der Bytes → 3 rot;
  # Medien-Budget ohne Wirkung → 1 rot; Union/Bytes-Nachnahme weg → 3 rot;
  # Loesch-Notiz weg → 1 rot.
  #
  # ZEIT-ANKER (1203): die Zeit-Achse `t(n)` steht relativ zur echten Uhr (`t(0)` =
  # 10 Tage zurueck) und muss es bleiben — festes Kalender-Datum verboten. Die
  # Loesch-Notiz des Rueckzugs verfaellt nach 180 Tagen (device-sync-tombstones.ts),
  # gemessen gegen `Date.now()`; auf festen Daten lebt der zurueckgezogene Moment
  # danach wieder auf und die letzte Pruefung wird von selbst rot (Klasse Fehler
  # #81). Ein Waechter-Check neben `ok()` faengt einen Rueckfall ab.
  tests/moment-device-sync.smoke.mjs
  # KREIS — der Moment traegt seine Gruppen-Kennung selbst (1076). Vorher hing
  # die Zuordnung an der Empfaenger-Menge: ein Moment gehoerte zur Gruppe,
  # solange ALLE seine Empfaenger heute noch Mitglied sind. Verliess einer die
  # Gruppe, fielen alle aelteren Momente mit ihm als Empfaenger still aus der
  # Karte — auf allen Geraeten, auch beim Autor selbst, ohne dass jemand etwas
  # zurueckgezogen haette. Die Bruchart ist leise: nichts meldet sich, der
  # eigene Beitrag ist einfach weg. Prueft die Zuordnung des Bestands (der
  # ungestoerte Fall, der ausgeschiedene Empfaenger, das spaeter dazugekommene
  # Mitglied, Mehrdeutigkeit → lieber gar keine Zuordnung, Autor-Anker,
  # Familien-Momente bleiben bei ihrer eigenen Regel 11.15) und die Tuer beim
  # Empfang (nur die Kennung eines MITGLIEDS zaehlt, sonst wird sie abgenommen
  # und der Moment bleibt trotzdem erhalten; eine vergebene Kennung ueberlebt
  # ein Paket ohne Kennung) — dazu die Altlast-Faelle Bindung/LWW/Rueckzug/
  # Outbox/Herzen/Kommentare.
  # Gegenproben vor dem Eintragen: Stufe „jemand ging weg" aus der Zuordnung
  # entfernt → 1 rot; Mitglieds-Pruefung beim Empfang auf `true` verkuerzt →
  # 2 rot; Erhalt der schon vergebenen Kennung weg → 1 rot.
  tests/moments.smoke.mjs
  # KREIS — voller Browser-Speicher bei Momenten (1381). `writeMoments` schluckte
  # einen Quota-Fehler still (`catch { /* Quota */ }`) und jeder Aufrufer lief
  # weiter, als waere geschrieben worden. Zwei Schaeden, beide leise: die Meldung
  # „Neuer Moment" ging raus, obwohl nichts lag (der Mensch tippt darauf und
  # findet nichts) — und der nicht abgelegte Moment ging trotzdem an die EIGENEN
  # Geraete, wo der Verteiler ihn beim naechsten Delta als GELOESCHT las und dem
  # Schwestergeraet wegnahm. Aus einem `catch { }` wurde eine Loeschung auf allen
  # Geraeten. Gemessen (1381a, echtes Chromium): Deckel ~5 MiB fuer die ganze App,
  # ein Moment mit normalem Foto ~155 KB, ein Kurzvideo an der 3-MB-Grenze ~4,2 MB
  # — Schluss bei 23-33 Fotos bzw. beim ERSTEN Video, der 200er-Deckel des Feeds
  # wird nie erreicht. Prueft: nichts gespeichert => nichts gemeldet, nichts
  # weitergereicht, KEINE Loesch-Anweisung; jede eigene Handlung liefert den Grund
  # (`storage` vs. `gone`, die Absage muss sagen wer ihn aufloest, P14); der
  # Zustand ist abfragbar und geht von selbst weg, wenn wieder Platz ist.
  # Gemessen, nicht geschaetzt: gegen den kaputten Stand (writeMoments schluckt
  # und meldet `true`) 24 von 24 Laeufen rot, gegen den heilen 0 von 24 —
  # deterministisch, kein Browser, keine Ports, keine feste Uhr.
  tests/moment-storage-full.smoke.mjs
  # KREIS — der 200er-Deckel loescht nicht mehr (1493). Der Eintrag oben prueft,
  # was bei VOLLEM Speicher passiert; dieser den Fall davor, und der lief bis 1493
  # still schief: `writeMoments` schnitt bei JEDEM Schreibvorgang auf 200 ab. Der
  # 201. Beitrag loeschte den aeltesten — kein Vermerk, keine Meldung, und die
  # eigene Wolke rettete ihn nicht (das Kreis-Paket liegt unter einem festen Pfad,
  # wird bei jedem Lauf ueberschrieben, und drin stand genau die schon gedeckelte
  # Liste). Fuer den Menschen gab es keinen Weg zurueck: er hatte den angebotenen
  # Sicherungs-Weg benutzt, und wir haben trotzdem geloescht (**S15**, **P16**).
  # Der Deckel BLEIBT bei 200 — er schuetzt den warmen Weg. Was darueber liegt,
  # zieht in den kalten Bestand um (`moment-archive.ts`, IndexedDB).
  #
  # Warum das ins Netz gehoert: Der Bruch ist die leiseste Art, die es gibt — es
  # faellt nichts aus, es meldet nichts, und bemerkbar wird er erst bei jemandem
  # mit mehr als 200 Momenten, also nie im Alltag der Entwicklung. Ein Rueckfall
  # kostet Daten, die niemand wiederherstellen kann. Node genuegt: der ganze
  # Befund lebt in Speicher-Schicht, Datenbank und Sicherungs-Motor, nicht in der
  # Anzeige (der Kreis zeigt ohnehin nur die neuesten vier je Gruppe).
  #
  # Neun Zusagen, jede eine eigene — nicht neunmal dieselbe:
  # KEIN VERLUST (warm + kalt zusammen sind vollstaendig, warm bleibt beim
  # Deckel, P10) · DER STEMPEL VON AUSSEN (`updatedAt` kommt bei einem
  # empfangenen Moment ungeprueft von der Gegenstelle; steht dort kein Datum,
  # wirft der Pfad-Bauer des Sicherungs-Motors an genau diesem Element und es
  # geht NIE hoch, waehrend der Lauf daneben gruen weiterlaeuft — S13/P16) ·
  # DER UMZUG KOMMT VON SELBST (niemand muss ihn rufen) · DIE REIHENFOLGE (nimmt
  # die Datenbank nicht an, wird NICHTS weggenommen — das ist der ganze Vertrag:
  # ein Umzug, der die Bestaetigung nicht abwartet, ist wieder eine Loeschung) ·
  # MELDEN STATT LOESCHEN (voller Speicher + tote Datenbank: der neue Moment wird
  # ehrlich abgewiesen und KEIN alter geopfert — Aras 940, „Hinweis geben, nicht
  # eigenstaendig aufraeumen") · DIE BILDER (der Aufraeum-Lauf muss den kalten
  # Bestand mitlesen, sonst rettet der Umzug die Zeile und verliert das Foto; mit
  # Gegenprobe an einem ECHTEN Waisen-Bild, sonst hiesse gruen nur „der Lauf
  # loescht ueberhaupt nichts") · DIE EIGENE WOLKE (voller Rundlauf mit dem
  # ECHTEN Sicherungs-Motor: hoch, Geraet leer, zurueck — der archivierte Moment
  # ist wirklich drin und kommt wirklich wieder, samt Bild) · RECHTE (ein
  # Rueckzug erreicht den kalten Bestand, ein erschlichener nicht, S17) ·
  # GRUPPEN (Austritt raeumt den kalten Bestand mit, und ein Gruppen-Umzug
  # schreibt ihn mit um — sonst faende ihn ein spaeterer Austritt nicht mehr) ·
  # HAUSRECHT (das Entfernen durch die Gruenderin greift auch kalt, in BEIDEN
  # Lagen — nur kalt, und warm+kalt zugleich; eine Entfernung, die nur einen der
  # beiden Bestaende trifft, ist keine).
  #
  # Gemessen vor dem Eintragen (nicht geschaetzt): 20 Laeufe unbelastet -> 20x
  # gruen, 0x falsch-rot, langsamster 5143 ms; dazu 12 Laeufe unter Last (load
  # average 12 auf 8 Kernen, CI=1) -> ebenfalls alle gruen, langsamster 9961 ms.
  # Also 32 von 32 gruen. Gegen ELF kaputte Staende (jeder Mutant vorher im Baum
  # belegt, danach zurueckgedreht) -> rot bei allen elf: der alte
  # `slice(0, MOMENTS_CAP)` zurueck (15 Haken rot), Umzug ohne die Bestaetigung
  # abzuwarten, Aufraeum-Lauf ohne den kalten Bestand, Kategorie „Kreis" ohne das
  # Archiv, kalter Rueckzug ohne Rechte-Pruefung, Gruppen-Austritt und
  # Gruppen-Umzug ohne den kalten Bestand, Stempel ohne Lesbarkeits-Pruefung,
  # `markMomentRemoved` ohne die kalte Fassung, kalter Rueckzug immer als
  # Entfernung, und das Hausrecht gar nicht geprueft.
  # Deterministisch: kein Browser, keine Ports, keine feste Uhr — nur `setTimeout(0)`
  # als Taktgeber, keine Frist, an der ein langsamer Rechner scheitern koennte.
  # 62 Haken, ~5 s.
  tests/moment-archive.smoke.mjs
  # KREIS — Umzug der Momente-Medien in den Geraetespeicher (1461). Der Eintrag
  # oben beschreibt, was bei vollem Speicher passiert; DIESER nimmt den Anlass
  # weg: Foto und Kurzvideo lagen als Base64 IM Moment, also im ~5-MiB-Topf der
  # ganzen App (1445b, echtes Chromium: 5.242.132 Zeichen; ein Foto 266.699 —
  # Schluss nach 19 Stueck, bei einem Kurzvideo nach EINEM). Ab da konnte die App
  # gar nichts mehr ablegen: kein Termin, kein Kontakt, keine Zustellung ans Kind.
  # Jetzt liegen die Bytes in der IndexedDB, der Moment traegt nur die `mediaId`.
  # Der Grund, warum das ins Gate gehoert: hier wechselt ein DATENFORMAT, und ein
  # Rueckfall verliert Bilder, die niemand wiederherstellen kann.
  # Prueft vor allem den Fall, der wehtut (S15): der Umzug laeuft auf einem Geraet,
  # das durch genau diese Momente RANDVOLL ist — beim Umzug der Normalfall, nicht
  # die Ausnahme. Der Speicher-Ersatz hat darum eine ECHTE Obergrenze statt eines
  # Deckel-Schalters: ein neuer Schluessel wird abgewiesen, ein SCHRUMPFENDER
  # geht durch (Browser-Semantik, und der ganze Grund, warum der Umzug ankommt).
  # Dazu: jeder Moment zeigt auf SEINE Bytes (Text gegen Bytes gehalten, eine
  # vertauschende Schleife hinterliesse 18 heile Momente mit fremden Bildern), die
  # Leitungs-Outboxen ziehen mit (dort lagen die Bytes ein zweites Mal, 1381a),
  # der Platz ist danach WIRKLICH frei (was vorher abgewiesen wurde, passt jetzt),
  # die Marke liegt im Medien- statt im Schluessel-Speicher (dort waere sie auf
  # einem vollen Geraet der erste abgewiesene Schreibvorgang), ein halber Umzug
  # setzt sie nicht, und das Aufraeumen wirft nur nach Schonfrist weg — nie ohne
  # Feed-Schluessel, sonst nimmt ein Zurueckholen alle Bilder mit.
  # Gemessen, nicht geschaetzt: gegen den heilen Stand 24 von 24 Laeufen gruen
  # (0 faelschlich rot); gegen den kaputten Stand (`externalizeMomentMedia` als
  # No-op, Mutant vor dem Zaehlen im Baum belegt) 24 von 24 rot. Dazu einzeln rot
  # bei: Schonfrist weg, Outbox uebersprungen, Feed-Riegel weg. Deterministisch,
  # kein Browser, keine Ports, keine feste Uhr.
  tests/moment-media-migration.smoke.mjs
  # KREIS — Gruender-Entfernen bei Momenten (1323). Aras: „Ich als Gruppen
  # Gruender wuerde gerne es auch moderieren koennen. Ich meine Momente, auch
  # loeschen koennen wo andere angelegt haben." Der Gruender (`owner`) und sein
  # `admin` schicken dafuer ein `moment_revoke` mit gesetztem `removedBy`. Das
  # Paket LOESCHT Daten auf FREMDEN Geraeten — was es darf, entscheidet allein die
  # Rollen-Pruefung beim EMPFAENGER (S17: Autoritaet aus dem eigenen Spiegel, nie
  # aus dem Paket). Die Bruchart waere still und schwer: ein einfaches Mitglied
  # raeumt der ganzen Gruppe die Momente weg, und niemand sieht eine Fehlermeldung.
  # Prueft die drei Erschleich-Wege (behaupteter Absender im Body, mitgeschickte
  # Mitglieder-Liste, behauptete Gruppen-Kennung an einem Moment OHNE vergebene
  # Kennung), den Gruender von nebenan, die Zeile beim Verfasser (steht nur dort,
  # nennt WER und nie WARUM, nimmt danach keinen Inhalt mehr an) und dass sie den
  # Geraete-Abgleich in BEIDEN LWW-Richtungen uebersteht.
  #
  # ZEIT-ANKER: die Achse `t(n)` steht relativ zur echten Uhr (`t(0)` = 10 Tage
  # zurueck) und muss es bleiben — festes Kalender-Datum verboten (Klasse Fehler
  # #81). Der Stempel der Zeile kommt aus der ECHTEN Uhr; die LWW-Zweige werden
  # darum bewusst ueber eine vom Schwestergeraet hereingereichte Zeile mit
  # kontrolliertem Stempel angefahren (`legeMarkiert`) — ohne den Griff liefen sie
  # gruen durch, ohne irgendetwas zu pruefen.
  #
  # NACHGESCHAERFT (Befund des Testers zu 1323b): Autoritaet haengt seither an
  # einer BEGLAUBIGTEN Kennung (`groupIdVetted`), nicht mehr an irgendeiner. Der
  # Nachzug (11.2, `assignMissingMomentGroupIds`) RAET die Gruppe aus der
  # Empfaenger-Menge und schrieb sie in denselben `groupId`-Platz wie eine
  # geprueffte — wer nur „ist eine Kennung da?" fragte, machte das Raten zur
  # Rechtsgrundlage. Und das Raten ist steuerbar: wer mir eine eigene Gruppe
  # ankuendigt, bestimmt deren Mitglieder-Liste selbst (Bootstrap in
  # `onGroupAnnounce` uebernimmt sie samt Rollen), also auch die Runde, gegen die
  # geraten wird. Der Fall steht als 3c im Test, End-to-End ueber den echten
  # Empfangs-Weg: ein Kontakt, der NIE in der Gruppe des Autors war, loeschte
  # fremde Beitraege von den Geraeten Dritter.
  #
  # ZWEITE NACHSCHAERFUNG (Befund 1323k): Der Spiegel des EMPFAENGERS allein traegt
  # nicht. Eine Gruppen-Kennung ist bloss Zufall und an ihren Erzeuger nicht
  # gebunden (`generateGroupId`) — jedes Mitglied kennt sie. Wer sie mir ankuendigt,
  # BEVOR ich die Gruppe habe, fuellt meinen leeren Spiegel samt Rollen (der
  # Bootstrap verlangt nur, dass der Absender sich selbst als `owner` eintraegt).
  # Ein einfaches Mitglied ernannte sich so zur Gruenderin, und weil der Autor in
  # diesem gefaelschten Spiegel steht, wurde sein Moment sogar ordentlich
  # beglaubigt. Darum ENTSCHEIDEN JETZT ZWEI QUELLEN: zusaetzlich die
  # Moderations-Liste des AUTORS (`Moment.moderators`, Gruender+Admins aus SEINEM
  # Spiegel beim Posten). Sie reist in seinem Paket, und das ist an ihn gebunden —
  # faelschen kann sie nur er selbst, und er entscheidet damit ausschliesslich
  # ueber den eigenen Beitrag. Faelle 3d.
  #
  # DRITTE RUNDE (1323m + Befund 1323r): (a) Der RENN-FALL heilt. Kam ein Moment an,
  # BEVOR ich die Gruppe seines Autors kannte, nahm `vetClaimedGroupId` ihm die
  # Kennung ab und NICHTS holte das nach — ein brandneuer, einwandfreier Moment
  # blieb fuer immer unmoderierbar, waehrend der daneben den Knopf zeigte. Die
  # Behauptung wird jetzt aufgehoben (`groupIdClaimed`, auf Form und Laenge
  # geprueft) und dieselbe Pruefung nachgeholt (`revetClaimedMomentGroups`), sobald
  # die Gruppe da ist. Der Nachhol-Lauf liest NUR die Behauptung des Autors, nie
  # die GERATENE Kennung — sonst kaeme 1323b durch die Hintertuer zurueck; die
  # zugehoerige Gegenprobe schlug zuerst NICHT an, der Testfall traf die Bedingung
  # nicht (jetzt: Moment ohne Behauptung, Autor in der geratenen Gruppe).
  # (b) Der GERAETE-ABGLEICH nahm die Beglaubigung weg: ein Schwestergeraet, das
  # die Gruppe noch nicht kennt, schickt seinen Stand MIT Kennung, aber OHNE Marke,
  # und der rohe Gewinner-Stand gewann. Derselbe Moment, auf einem Geraet der Knopf
  # da, auf dem anderen nicht. `groupOfMerge` fuehrt Kennung, Marke und offene
  # Behauptung jetzt ueberall zusammen — die Marke wandert dabei NIE auf eine
  # andere Kennung.
  #
  # (c) Der Marken-Erhalt aus (b) machte eine Stelle ueberhaupt erst erreichbar,
  # die vorher verdeckt war: ueber den VERTEILER-KANAL kam eine fremde
  # Moderations-Liste herein. Der Verteiler prueft keine Absender-Bindung (er kann
  # nicht, er ist konto-verschluesselt) — ein Stand von drueben darf darum keine
  # Liste hereinreichen, die der Autor nie geschrieben hat. Liegt hier schon eine,
  # bleibt sie stehen; sie wird nur vom Autor selbst geaendert. Gefunden beim
  # Nachfahren der Fremd-Probe des Testers, nicht vom eigenen Test.
  #
  # VIERTE RUNDE (Befund 1323u): Die Form- und Laengen-Schranke am aufgehobenen
  # Anspruch lag nur in EINEM Zweig von `vetClaimedGroupId`. Trug ein Paket gar
  # keine `groupId`, kehrte die Funktion vorher um — und nahm ein mitgeschicktes
  # `groupIdClaimed` UNGEPRUEFT mit in den Speicher: ein einziges Paket eines ganz
  # normalen Kontakts schrieb 2 MB. Dass das Feld nicht auf `MomentWire` steht,
  # haelt zur Laufzeit nichts ab. Jetzt werden Marke UND Anspruch aus dem Paket
  # immer weggeworfen und nur aus der eigenen Pruefung neu gesetzt; die Schranke
  # steht als EINE Funktion (`sanitizeClaimedGroupId`) fuer alle Wege. Dazu zwei
  # Ungleichbehandlungen geradegezogen, beide heute nur ueber den eigenen
  # Verteiler erreichbar: der `newer`-Zweig nahm die Moderations-Liste roh
  # (`["CARLA",{"boese":1},"CARLA","",123]` lag im Speicher), und ein Stand von
  # drueben durfte den hier liegenden Anspruch ersetzen — der entscheidet, WELCHE
  # Gruppe beglaubigt wird, und ist damit so schutzwuerdig wie die Liste.
  #
  # FUENFTE RUNDE (Befund 1323w) — und der Grund, warum die Tuer jetzt anders
  # gebaut ist. `removedBy` war das DRITTE Feld derselben Sorte, das ein Paket
  # mitbringen konnte, und das schwerste: `applyModerationRemoval` steigt bei einer
  # schon vorhandenen Marke aus („schon markiert, nichts zu tun"). Ein Autor schickte
  # seinen Moment also mit fertiger Marke — und war damit DAUERHAFT IMMUN gegen die
  # Moderation, genau das, was dieses Deckblatt verhindern soll. Der Knopf der
  # Gruenderin stand da, die Rueckfrage kam, und auf allen anderen Geraeten passierte
  # nichts. Dazu stand vor der Gruppe „Von {Name} entfernt" mit frei gewaehltem Namen
  # an einem Beitrag, den dieser Mensch nie angefasst hat.
  #
  # Dreimal dasselbe Muster (1323u `groupIdClaimed`, jetzt `removedBy`) heisst: die
  # STREICH-Liste war die falsche Form. Ein Paket geht jetzt durch eine POSITIV-Liste
  # (`momentFromWire`) — nur benannte Felder kommen durch. Wer kuenftig eins vergisst,
  # verliert ein FELD (faellt im Test auf) statt einen RIEGEL (faellt im Angriff auf).
  # Die Prueflaeufe halten darum BEIDE Richtungen: nichts Fremdes kommt durch, und
  # alles, was reisen soll, kommt an. Der Geraete-Verteiler behaelt bewusst die andere
  # Regel — von dort kommen nur eigene Geraete, und dorthin gehoeren diese Felder.
  #
  # SECHSTE RUNDE (Nachpruefung 1323y, kein Fund) — dazugekommen ist nur eine
  # Zusicherung, die vorher unausgesprochen war: die Entfernungs-Zeile VERLAESST DAS
  # GERAET NICHT. Das ist die P11-Zusage „kein Grabstein bei den uebrigen
  # Mitgliedern" von der Sende-Seite her, und sie haelt heute aus ZWEI unabhaengigen
  # Gruenden, die beide Zufaelle der Reihenfolge sind: die Leitungs-Outbox wird beim
  # Markieren geraeumt, UND die Momentaufnahme darin stammt ohnehin von VOR der
  # Markierung. Gemessen, nicht angenommen. Wer spaeter einen Re-Fanout eines
  # BESTEHENDEN Moments baut, reisst genau das auf — dann wird hier rot, statt dass
  # ein fremder Name in einer fremden Gruppe auftaucht.
  #
  # ZUR SENDE-SEITE, damit es nicht als Fehler gelesen wird: `sendMoment` nimmt den
  # GESPEICHERTEN Moment und wirft nur Foto und Video heraus. Ein eigener Post geht
  # damit mit `groupIdVetted: true` hinaus — lokale Buchfuehrung auf der Leitung.
  # Beim Empfaenger prallt sie an der Positiv-Liste ab, es entsteht also nichts;
  # `removedBy` kann diesen Weg gar nicht erst nehmen (siehe oben). Ein Gegenstueck
  # `momentToWire` waere das saubere Aufraeumen, ist aber kein Befund.
  #
  # WAS DIESE PRUEFUNG NICHT ZEIGT: die zwei Quellen sind nicht unabhaengig. Der
  # Autor baut seine Liste aus SEINEM Spiegel, und der ist genauso faelschbar wie
  # meiner. Wer BEIDE faelscht, bekommt zwei Ja. Der Angriff ist teurer geworden,
  # nicht unmoeglich — die Wurzel ist Deckblatt 1380.
  #
  # Gemessen vor dem Eintragen (nicht geschaetzt): heiler Stand 0 von 24 Laeufen
  # rot bei 147 Checks. 35 Gegenproben, je 3 Laeufe, Zahlen ueber alle drei stabil
  # — JEDE schlaegt an: Rollen-Pruefung auf `return true` -> 5 rot; Beglaubigung
  # ignoriert -> 6 rot; Renn-Fall-Behauptung wieder weggeworfen -> 4 rot;
  # Nachhol-Lauf liest die geratene Kennung -> 1 rot; Nachhol-Lauf prueft die
  # Mitgliedschaft nicht -> 2 rot; Behauptung ohne Form-Pruefung -> 2 rot;
  # Abgleich nimmt den rohen Gewinner-Stand -> 2 rot; Abgleich-Gegenrichtung ohne
  # Marke -> 1 rot; Marke wandert auf eine FREMDE Kennung -> 1 rot;
  # Verteiler-Kanal ersetzt die Autoren-Liste -> 1 rot; Verteiler-Kanal reicht sie
  # gar nicht mehr herueber -> 1 rot (letztere blieb zuerst bei 0 rot: der Testfall
  # lief ueber den `newer`-Zweig und erreichte die Zeile nicht); Anspruch aus dem
  # PAKET wird uebernommen -> 1 rot; Abgleich saeubert den hereinkommenden Stand
  # nicht -> 1 rot; Verteiler ersetzt den hier liegenden Anspruch -> 2 rot;
  # `removedBy` aus dem Paket uebernommen -> 5 rot; Positiv-Liste laesst das Foto
  # fallen -> 1 rot; Positiv-Liste laesst die Moderations-Liste fallen -> 9 rot; Autoren-Liste ignoriert (nur noch der Spiegel) -> 7 rot;
  # leere Autoren-Liste als Freibrief -> 4 rot; Spiegel-Pruefung faellt weg (nur
  # noch die Autoren-Liste) -> 1 rot; Autoren-Liste reist beim Posten nicht mit ->
  # 2 rot; Deckel der Liste faellt weg -> 1 rot; Nachzug beglaubigt seine geratene
  # Kennung -> 2 rot; Absender behauptet seine Beglaubigung selbst -> 1 rot;
  # Empfang beglaubigt gar nicht -> 7 rot; eigener Post nicht beglaubigt -> 1 rot;
  # Marke faellt beim Erhalt der Kennung weg -> 1 rot; Marke faellt im Abgleich weg
  # (beide Richtungen) -> je 1 rot; Verfasser verliert seine Zeile -> 1 rot;
  # keepRemovedEmpty ohne Wirkung -> 4 rot; Zeile ueberlebt den frischeren
  # Voll-Stand nicht -> 2 rot; Zeile reist ohne neueren Stempel nicht herueber ->
  # 4 rot; Stempel nicht angehoben -> 1 rot; Nachzuegler laesst den Moment
  # auferstehen -> 1 rot; Markierung nimmt wieder Herzen/Kommentare an -> 2 rot;
  # wartende Pakete nicht geraeumt -> 2 rot.
  #
  # EINE der 35 schlaegt NICHT an, und das ist so richtig: `keepRemovedEmpty` beim
  # FRISCHEN Einbau -> 0 rot. Seit der Positiv-Liste kann dort gar keine Marke mehr
  # ankommen, der Griff ist also unerreichbare Doppel-Sicherung. Er bleibt trotzdem
  # stehen: „dieser Zustand kann hier nicht auftreten" ist die Sorte Annahme, die
  # beim naechsten Umbau von allein falsch wird — und vor der Positiv-Liste lag
  # genau hier der Zustand „Marke UND voller Inhalt" (Befund 1323w).
  #
  # ACHTUNG, PROVENIENZ DER ZAHLEN: gemessen VOR 1380. Dort fiel die Rolle
  # `admin` aus dem Kreis weg, und vier Pruefzeilen dieses Tests drehten sich mit
  # — aus „der Admin darf" wurde „ein gespeicherter Admin darf NICHT". Der Test
  # selbst ist gruen und deckt dasselbe ab; die Trefferzahlen oben koennen um
  # einzelne Zeilen daneben liegen. Wer sich auf eine davon stuetzen will, misst
  # sie neu — hier wird nichts geraten.
  #
  # Und die Rollen-Wegnahme richtig eingeordnet: `admin` war KEIN toter Zweig.
  # Es gab genau einen Vergabe-Weg, und der war legitim — der Familien-Rueckbau
  # (`family-group-migrate.ts`) machte jeden Verwalter einer migrierten Familie
  # zum `admin`. Diese Menschen verlieren mit 1380 echte Rechte (keine Aufnahme,
  # kein Umbenennen, keine fremde Moderation). LAUFEND vergeben liess sich die
  # Rolle nirgends, und NEU erreichbar war sie nur ueber die Draht-Luecke im
  # `member_added` — darum ist sie weg. Wer hier spaeter liest „konnte niemand
  # vergeben", liest die alte, falsche Fassung dieses Absatzes.
  tests/moment-moderation.smoke.mjs
  # KREIS — MODERATION AM ERSATZGERAET (1673, Card 11.27/11.41). Gebundene
  # Gruppe, das Geraet im Gruender-Eintrag ist abgemeldet: gemessen verwarf jedes
  # andere Mitglied das Moderations-Paket, weil nichts mehr das Ersatzgeraet mit
  # dem Eintrag verband. Das Paket traegt jetzt einen Gruender-Beleg gegen den
  # ANKER in der Kennung. Der Lauf haelt beide Haelften — die Gegenseite nimmt an,
  # und sie wird nicht zu weit: fremdes Konto, gefaelschter Beleg, weitergereichter
  # Beleg, fremde Gruppe, fehlende Autor-Liste, alte Kennung. Und dass der
  # Gruender-Beleg NICHT in den Beweis-Index geht. Neun Mutanten, alle rot;
  # Zahlen im Kopf der Datei.
  tests/moment-moderation-founder.smoke.mjs
  # KREIS — Gruender-Bindung der Gruppen-Kennung (1380, Card 11.35 im Kreis-Modul). Die Wurzel
  # unter dem Moderations-Befund oben: eine Gruppen-Kennung waren 12
  # Zufalls-Bytes und an niemanden gebunden. Wer eine Gruppe bei jemandem
  # ankuendigte, der ihre Kennung noch nicht hatte, fuellte dessen leeren
  # Spiegel SAMT ROLLEN — geprueft wurde nur, ob der Absender sich in seiner
  # EIGENEN Liste als owner eintraegt. Ein einfaches Mitglied konnte sich damit
  # bei jedem Dritten zur Gruenderin ernennen, und der gefaelschte Stand heilte
  # nie (die echte Gruenderin stand darin gar nicht). Seit 1380 traegt eine NEUE
  # Sorte (`group-g<48 Hex>`) den Anker in der Kennung: den Fingerabdruck des
  # Gruender-KONTO-Schluessels. Der Bootstrap ist fail-closed, `owner` wird nur
  # noch, wen der Nachweis benennt, und ein beglaubigter Stand HEILT einen schon
  # gefaelschten Spiegel.
  #
  # Das Praefix liegt INNERHALB des alten (`group-`), nicht daneben. Die erste
  # Fassung stellte es daneben (`gb-`), und eine nicht aktualisierte App fiel
  # damit ueberall durch: die Einladung legte eine sichtbare Gruppe an, in der
  # weder Verlauf noch Senden ging und die auch nicht sagte, warum (P14). Das
  # `g` traegt den Unterschied — es ist kein Hex-Zeichen, eine Bestandskennung
  # kann an der Stelle also nie eines tragen. Gemessen gegen die ECHTE alte
  # Weiche (`git show 95d782b8^:src/app/lib/room-id.ts`): `group-g…` -> true,
  # `group-…` -> true, `fg-…` -> true, `gb-…` -> false. Im Test steht die alte
  # Regel woertlich nachgebaut (Abschnitt 7), weil es die Fassung im Baum nicht
  # mehr gibt.
  #
  # Die unabhaengige Nachpruefung des Testers ist hier VIERMAL gelaufen und hat
  # jedes Mal etwas gefunden. Festgenagelt sind: (a) `meta_updated` baute die
  # Meta aus dem Draht neu und liess dabei Nachweis UND Rueckspul-Stempel
  # fallen. (b) Das danebengestellte Praefix, siehe oben. (c) Derselbe Schaden
  # durch eine ZWEITE Tuer: der Geraete-Abgleich schrieb den eingehenden Stand
  # roh in den Meta-Topf, ganz an `saveGroupMeta` vorbei; dazu kannte der Riegel
  # keine Monotonie. Beides sitzt in EINEM Riegel (`keepFounderBinding`), durch
  # den BEIDE Schreib-Wege gehen. (d) `founderProofAt` wurde aus dem Abgleich
  # als blosse ZAHL uebernommen, an keinen Nachweis gebunden — ein zu hoher
  # Stempel liegt ueber jedem echten `issued_at`, das je nachkommt, und fror die
  # Heilung dauerhaft ein. Der Abgleich schreibt den behaupteten Stempel jetzt
  # gar nicht erst und zieht ihn danach aus dem GEPRUEFTEN Nachweis nach
  # (`adoptSyncedFounderStamp`, dieselbe Frage wie am Draht).
  #
  # EIN VERSUCH IST ZURUECKGEBAUT, und das steht hier, damit ihn niemand
  # nochmal macht. Mit `heals` bei `>` heilt ein bei MIR zurueckgespulter
  # Spiegel erst, wenn die Gruenderin das naechste Mal ihre Mitglieder aendert —
  # ein echter Preis, und er steht als getragene Grenze in Card 11.35. Der
  # Versuch, das mit `>=` aufzuloesen (dazu ein Stempel-Nachzug an jeder
  # gepruefen Aussage und eine Sperre im Abgleich), hat ein GROESSERES Loch
  # aufgemacht: `>=` traegt nur, wenn JEDE Spiegel-Aenderung der Gruenderin den
  # Stempel hebt — und an einem Geraet ohne Konto-Schluessel (frisch verknuepft)
  # oder auf einer Fassung von vor 1380 kann sie gar nicht unterschreiben. Sie
  # aendert den Spiegel, ohne eine Aussage zu erzeugen. Danach genuegte der
  # aktuelle echte Nachweis samt seiner Liste, um ihre Aenderung rueckgaengig zu
  # machen: eine von ihr ENTFERNTE holte sich damit SELBST zurueck (Befund
  # 1380ab). Die Sperre im Abgleich verwarf ausserdem rechtmaessige
  # Mitglieder-Aenderungen still, auch Entfernungen (1380ac).
  #
  # Die Wurzel liegt tiefer und hat ein eigenes Deckblatt (1444): der Stempel
  # wird gelesen als „Stand der Mitgliederliste", ist aber nur „Stand der
  # zuletzt gesehenen Unterschrift". Solange der Mitglieder-Spiegel keinen
  # eigenen Stand hat, laufen die beiden auseinander, und jeder Riegel auf
  # dieser Gleichsetzung heilt einmal zu viel oder blockt einmal zu viel.
  # Abschnitt 4g faehrt darum BEIDES: dass die Grenze haelt (eine Entfernte kann
  # sich nicht selbst zurueckholen) und was sie kostet (ein zurueckgespulter
  # Stand bleibt bis zur naechsten echten Mitglieder-Aenderung stehen).
  #
  # Warum das ins Netz gehoert: die Pruefung sitzt auf einem Weg, den niemand
  # von Hand geht — sie faellt lautlos aus. Ein weggefallener Anker-Vergleich
  # sieht im Betrieb aus wie „laeuft", bis jemand ihn benutzt. Beide Richtungen
  # sind festgenagelt: der ECHTE Nachweis muss durchkommen (sonst bricht das
  # Anlegen jeder Gruppe), der gefaelschte nicht.
  #
  # GEMESSEN, Stand nach dem Rueckbau (122 Checks) — komplett neu erhoben, nicht
  # fortgeschrieben: 30 Laeufe gegen den heilen Stand -> 30x gruen, 0x
  # falsch-rot, langsamster Lauf 572 ms. Gegen 32 kaputte Staende (je EINE Regel
  # mutiert, danach zurueckgedreht) -> rot bei ALLEN 32. Jede Mutation ist unten
  # so benannt, dass sie sich ohne Raten nachbauen laesst.
  #   Anker-Vergleich faellt weg -> 3; Unterschrift nicht geprueft -> 5;
  #   Zukunfts-Stempel im Nachweis erlaubt -> 1; gebundene Kennung gar nicht
  #   geprueft (immer `unbound`) -> 36; Liste gilt immer als beglaubigt -> 5;
  #   Rueckspul-Sperre faellt weg (`heals: attested`) -> 12; Rolle kommt wieder
  #   aus dem Draht -> 4; Anker-Laengenpruefung faellt weg -> 1; neue Gruppe
  #   bleibt ungebunden -> 5; Nachweis beim Anlegen nicht ausgestellt -> 2;
  #   gespeicherter `admin` nicht eingeebnet -> 1; Heilung ergaenzt statt zu
  #   ersetzen -> 5; `saveGroupMeta` ohne Riegel -> 14; nur der Nachweis wird
  #   gerettet, der Stempel nicht -> 15; gebundenes Praefix steht wieder NEBEN
  #   `group-` -> 3; Alt-Praefix `gb-` nicht mehr erkannt -> 1; Raum-Weiche
  #   verliert die Bestandssorte -> 1; `member_added` nimmt die Rolle wieder aus
  #   dem Draht -> 1; `admin` wieder privilegiert -> 2; Abgleich schreibt wieder
  #   roh -> 18; Stempel darf sinken -> 8; Zukunfts-Schranke am Riegel weg -> 4;
  #   Nachweis-Herkunft ungeprueft -> 2; Nachweis-Rettung weg -> 7; Stempel
  #   waechst nie mit -> 19; **Heilung wieder gelockert auf `>=` -> 4**; Stempel
  #   wandert ohne beglaubigte Liste -> 2; **behaupteter Stempel aus dem Abgleich
  #   wieder uebernommen -> 1**; gepruefter Stempel nicht nachgezogen -> 1;
  #   Nachzug prueft den Nachweis nicht -> 3; Nachzug ignoriert die Liste -> 2;
  #   ein dritter roher Schreiber danebengestellt -> 1.
  #
  # SECHS dieser Gegenproben haben beim Messen selbst etwas gefunden — der
  # Grund, warum hier bei jeder Aenderung an der Regel neu gemessen und nicht
  # fortgeschrieben wird (S7): (1) „Raum-Weiche verliert die Bestandssorte"
  # blieb zuerst bei 0 rot (die neue Sorte wird ueber zwei Wege erkannt) —
  # dagegen stehen zwei Gegen-Anker in Abschnitt 1b. (2) „Anker-Laengenpruefung
  # faellt weg" blieb bei 0 rot, obwohl im Gate „2" stand: der Fall, an dem die
  # Regel ALLEIN haengt, ist `group-g` + genau 24 Hex; steht jetzt in 1b.
  # (3) „Ein dritter roher Schreiber" blieb bei 0 rot — die Quelltext-Anker
  # nagelten feste TEXTSTELLEN fest und haetten einen NEUEN Schreiber nie
  # gesehen; Abschnitt 4f-6 liest jetzt aus dem Quelltext, WER ueberhaupt
  # `writeAllMeta` aufruft. (4) „Stempel wandert ohne beglaubigte Liste" blieb
  # bei 0 rot, weil die Pruefzeile einen gleich alten Nachweis nahm — den kann
  # `Math.max` ohnehin nicht heben; sie nimmt jetzt einen NEUEREN. (5) Die
  # Zukunfts-Schranke im Riegel war nach dem Rueckbau unerreichbar geworden
  # (der Abgleich reicht den behaupteten Stempel nicht mehr durch) und damit
  # unbemerkt toter Code, der wie Schutz aussieht — Abschnitt 4h faehrt sie
  # jetzt ueber `saveGroupMeta`. (6) Zwei Gegenproben stuerzten ab statt sauber
  # rot zu werden; der Prueflauf bricht nun mit einem Satz ab, wenn die Buehne
  # nicht steht.
  tests/group-founder-binding.smoke.mjs
  # KREIS — GRUPPEN-UMZUG auf eine gebundene Kennung (1414, Card 11.36).
  # Fortsetzung von 11.35: dort blieb die BESTANDSGRUPPE (`group-…`, `fg-…`)
  # ungebunden liegen — sie traegt keinen Gruender-Anker und kann keinen
  # nachruesten, weil er IN der Kennung steckt. Bei ihr blieb der
  # Phantom-Bootstrap offen und ueber ihn auch die Loeschung fremder Momente.
  # Aras hat den Umzug angeordnet (1380s). Er ist NICHT zurueckzudrehen, und
  # „halb umgezogen" ist der eine Zustand, den es nicht geben darf — genau darum
  # haengt hier ein Netz dran.
  #
  # Deckt ab: nach dem Lauf gibt es die alte Kennung nicht mehr und die neue
  # traegt den Anker · Name, Bild, Mitglieder und Rollen kommen mit · der
  # Gruender-Nachweis steht fuer die NEUE Kennung (der Bootstrap ist dort also
  # zu) · der Bestand kommt mit (Verlauf, wartende Nachricht, Momente samt
  # Beglaubigung, Pinnwand, Abstimmung, Wer-bringt-was, Stundenplan, Kosten,
  # Budget, Bereiche, Einstellungen, Stumm, Kladde) · die Gutschrift-Id des
  # Budgets wird NEU abgeleitet (sonst bucht der naechste Lauf sie ein zweites
  # Mal und der Frei-Betrag verdoppelt sich still) · eine fremde und eine schon
  # gebundene Gruppe ziehen nicht um · OHNE Konto-Schluessel passiert gar nichts
  # · wiederholbar · Abbruch mittendrin wird auf DIESELBE Ziel-Kennung zu Ende
  # gefuehrt · die alte Kennung kommt NIE zurueck (weder ueber ein spaetes Paket
  # noch ueber den Geraete-Abgleich) · ein Mitglied/Zweitgeraet zieht seinen
  # EIGENEN Bestand nach · und der Empfangs-Weg glaubt das `movedFrom` nicht,
  # sondern liest die Berechtigung im eigenen Spiegel nach (S17).
  #
  # ZWEI REIHENFOLGEN, die in der App niemand steuert, werden ausdruecklich
  # gefahren (Abschnitt 8b) — ein Lauf, der sich die guenstige Reihenfolge selbst
  # legt, prueft nur den Weg, auf dem es ohnehin haelt: (1) die App war NACH dem
  # Verschieben des Inhalts weg und VOR dem Abbau der alten Stammdaten; (2) die
  # NEUE Gruppe kommt im Abgleich an, bevor dieses Geraet die alte ueberhaupt
  # kennt, und die alte kommt erst danach.
  #
  # Und drei Riegel gegen die WIEDERKEHR der alten, ungebundenen Kennung: ein
  # spaetes Paket eines Mitglieds, das den Umzug nicht kennt, legt weder Meta
  # noch Mitglieder noch eine Karte in der Chat-Liste an — jeder Weg mit eigener
  # Gegenprobe, damit der Riegel nicht einfach alles blockt. Dazu fliegen die
  # wartenden Gruppen-Ereignisse der alten Kennung aus den Outboxen (die einer
  # nicht umgezogenen Gruppe bleiben liegen — auch das mit Gegenprobe).
  #
  # DREI BEFUNDE DES TESTERS haengen als eigene Abschnitte drin, jeder mit der
  # Lage nachgestellt, die ihn gezeigt hat (1414e/f/g):
  #   8d — die alte Karte traegt den Umzugs-Zusatz „(umgezogen)" und wird bewegt;
  #        danach muss die LEBENDE Gruppe trotzdem ihren sauberen Namen tragen
  #        und mit der Meta uebereinstimmen. Vorher trug die lebende Gruppe den
  #        Hinweis, der sagen sollte „hier nicht mehr".
  #   8e — nach dem Folgen traegt die neue Meta `movedFrom`, und ein Zweitgeraet,
  #        das die Gruppe ueber den Abgleich bekommt, zieht seinen eigenen
  #        Verlauf und Moment nach und hat am Ende genau EINE Karte. Vorher blieb
  #        das Zweitgeraet eines MITGLIEDS mit allem in der alten Gruppe zurueck.
  #   8f — der Verlauf liegt unter beiden Kennungen (Absturz zwischen Schreiben
  #        und Leeren), und die Wiederaufnahme doppelt ihn nicht.
  #   8g — der Umzug ist lokal durch, die Einladung aber NICHT raus (1414s). Sie
  #        war ein Einmal-Schuss: zwischen dem Abhaken des Umzugs und dem Ablegen
  #        in der Outbox liegt ein Fenster (App zugemacht, Speicher voll, Leitung
  #        wirft), und was dort verschwand, griff kein spaeterer Start je wieder
  #        auf — die Gruenderin schriebe in der neuen Gruppe, alle anderen saessen
  #        in der alten (P5). Das Buch fuehrt darum zwei Stufen: „hier umgezogen"
  #        und „angekuendigt". Geprueft wird, dass der zweite Lauf den Umzug NICHT
  #        mehr meldet, die Ankuendigung aber weiter nachzuholen ist; dass der
  #        Haken idempotent ist; dass ein Mitglied, das einem fremden Umzug nur
  #        GEFOLGT ist, nichts ankuendigt (sonst lud es in eine fremde Gruppe
  #        ein); und dass ein am vollen Speicher abgelehntes Parken in der Outbox
  #        MISSERFOLG meldet statt still als Zustellung zu gelten (P16).
  #
  # DER REIHENFOLGE-ANKER ZAEHLT JETZT, statt nur zu verorten (1414t). Er hielt
  # die vier Stationen des Empfangs-Wegs ueber `indexOf` in Reihenfolge — ein
  # ZWEITER `followGroupMove`-Aufruf in anderer Schreibweise vor der Schranke lief
  # daran vorbei und blieb gruen, ausgerechnet bei der einzigen Sicherung dafuer,
  # dass ein abgewiesenes Paket den Bestand nicht verschiebt. Gibt es nur einen
  # Aufruf, muss es der gepruefte sein. Dieselbe Zaehlung haelt den neuen Haken
  # aus 8g: genau EINE Stelle darf abhaken, und nur nach beiden Sendungen.
  #
  # ZWEI REIHENFOLGEN, die in der App niemand steuert, werden ausdrueckich
  # gefahren (Abschnitt 8b) — ein Lauf, der sich die guenstige Reihenfolge selbst
  # legt, prueft nur den Weg, auf dem es ohnehin haelt: (1) die App war NACH dem
  # Verschieben des Inhalts weg und VOR dem Abbau der alten Stammdaten; (2) die
  # NEUE Gruppe kommt im Abgleich an, bevor dieses Geraet die alte ueberhaupt
  # kennt, und die alte kommt erst danach.
  #
  # Dazu 8h: eine GEMERKTE Gruppen-Kennung zeigt nach dem Umzug nicht ins Leere.
  # Der Umzug bewegt, was im Speicher liegt — einen Merker im Bildschirm-Zustand
  # kennt er nicht. Der Rueckweg aus dem Alltag in den Kreis (11.29) haelt so
  # einen; zieht die Gruppe dazwischen um, landet die Rueckkehr auf einer
  # zugeklappten Liste. Geloest wird es durch Nachfragen beim Verbrauchen
  # (`currentGroupId`), nicht durch Mitziehen — und der Anker zaehlt wieder:
  # JEDE Stelle, die den Merker setzt, muss das Buch fragen.
  #
  # Dazu 8i: die Ankuendigung ueberlebt es, wenn das Geraet, das umgezogen ist,
  # nie wiederkommt. Ankuendigen darf seit 1414ac JEDES Geraet der Gruenderin —
  # bewusst weiter als der Umzug selbst, der geraete-genau bleibt. Beim Umzug ist
  # die Enge der Riegel gegen den Doppel-Umzug (jedes Geraet wuerfelte sonst eine
  # eigene Kennung); angekuendigt wird nichts gewuerfelt, das Ziel steht fest.
  # Zwei Ankuendiger schicken dieselbe Einladung auf dieselbe Kennung — und genau
  # diese Doppelung IST die Reparatur, ein einziger Ankuendiger waere wieder ein
  # Geraet, dessen Ausfall alles anhaelt. Gefragt wird nur die eigene
  # Geraete-Liste, NICHT der Personen-Index (S17).
  #
  # Und 8j: DER EMPFANGS-WEG WIRD AUSGEFUEHRT, NICHT GELESEN (1414ad). Hier stand
  # einmal, er sei nur ueber Quelltext-Anker zu halten. Das gilt fuer einen
  # Nachbau, nicht fuers Herausloesen: der Zweig wird im Wortlaut aus
  # use-p2p-handlers.ts geschnitten (Klammern gezaehlt), mit dem ohnehin
  # vorhandenen `typescript` uebersetzt und mit den ECHTEN Modulen ausgefuehrt;
  # Attrappe sind allein zwei React-Setzer. Passt der Schnitt nicht mehr, WIRFT
  # der Lauf — ein Anker wuerde still gruen. Preis: wer im Empfangs-Zweig etwas
  # Neues aufruft, muss es im eingehaengten Satz eintragen.
  #
  # Dazu 8k: die Ankuendigung vom ZWEITGERAET bei jemandem, der die Geraete-Liste
  # der Gruenderin nicht kennt (1414an). Ob eine Einladung ein Umzug ist,
  # entscheidet der Empfaenger daran, ob der Absender in SEINEM Spiegel die
  # Gruenderin der alten Gruppe ist — und dafuer gab es nur die geteilte
  # Geraete-Liste, die AUSSCHLIESSLICH zwischen 1:1-Kontakten reist. Wer die
  # Gruenderin nur aus der Gruppe kennt, hatte sie nie: bei ihm standen zwei
  # gleich heissende Gruppen, und nichts sagte, welche lebt (P14). Die Einladung
  # traegt darum den BELEG, dass das Gruender-Geraet zum selben Konto gehoert wie
  # die neue Gruppe (`account-key-cert`, Bauform aus 1221k). Gefahren mit ECHTEN
  # Schluesseln und einer ECHTEN Beglaubigung am ausgefuehrten Empfangs-Weg,
  # inklusive dreier Faelschungen und der Gegenprobe OHNE Beleg.
  #
  # Dazu 8l: ZWEI Geraete kuendigen denselben Umzug an (1414am). „Die Doppelung
  # ist folgenlos" stand vorher auf einer Messung, die eine ANDERE Frage
  # beantwortet hatte — den Nachschlag vom SELBEN Geraet bei einem spaeteren
  # Start. Jetzt gefahren: beide Reihenfolgen, jedes Geraet mit eigenem Stand.
  # Eine Karte, sauberer Name, Verlauf einmal, und niemand faellt aus der
  # Mitglieder-Liste — auch nicht, wenn das Zweitgeraet hinterher seinen
  # AELTEREN Stand schickt (der Rueckspul-Stempel haelt ihn draussen).
  #
  # Dazu 8k-b: DIE BERECHTIGUNGS-FRAGE (1414ay). Sie lautet vollstaendig „Darf
  # DIESER Absender MIR sagen, dass Gruppe X nach Gruppe Y umgezogen ist?" und
  # stand nirgends — darum wurden nacheinander zwei benachbarte Fragen richtig
  # beantwortet, und keine war diese. Zuletzt eine, die vom Absender gar nicht
  # sprach: damit konnte jedes Mitglied eine ECHTE Ankuendigung umbiegen und bei
  # einem Dritten eine andere Gruppe derselben Gruenderin abraeumen (S17, live
  # gewesen). Beantwortet wird sie jetzt an EINER Stelle, und die beigelegte
  # Berechtigung hat zwei Glieder: Konto-Unterschrift ueber (neue Kennung, alte
  # Kennung, Absender) UND die Konto-Beglaubigung des Gruender-Geraets. Beide
  # sind noetig — jedes fuer sich laesst einen Angriff durch, beide sind einzeln
  # gemessen.
  #
  # DER VERSAND WIRD AUSGEFUEHRT, NICHT GELESEN (1414ci). Der Haken „dieser Umzug
  # ist angekuendigt" IST die P5-Zusage: faellt er zu frueh, greift kein Start je
  # wieder auf, was im Fenster verlorenging. Gehalten haben ihn FUENF
  # Quelltext-Anker — und der Tester ist an allen fuenf vorbeigekommen, mit einer
  # eingeschobenen Zeile, die ein Mensch wirklich schreiben wuerde
  # (`angekuendigt = true;` hinter der Einladung, Grund: „das doppelte
  # Ankuendigen nervt"): 228 ok, 0 fail, eslint 0 Fehler. Die Anker pruefen, dass
  # die Zeilen DASTEHEN, nicht dass ihr Wert traegt. Jetzt laeuft der Versand in
  # Abschnitt 8m wirklich: `settleGroupFanout` direkt, und `runGroupMoves` im
  # Wortlaut aus `App.tsx` geschnitten und ausgefuehrt. Die alten Anker bleiben
  # als Reissleine daneben stehen (1414bl: eine Lage, die heute nichts allein
  # faengt, ist morgen die einzige) — aber die Sicherung ist das Verhalten.
  #
  # DIE NAHT DAZWISCHEN IST SEIT 1414cp EBENFALLS AUSGEFUEHRT (Stueck C). Der
  # duenne `dispatchGroupEvent`-Mantel in `App.tsx` verbindet beide Stuecke und
  # hing an einem einzigen Anker; der Tester hat dessen Grenze gemessen: toter
  # Code VOR der verankerten Zeile (`return true;`) laesst sie stehen und kam
  # durch — 245 ok, 0 fail. Der natuerliche Umbau daneben (gefilterte Liste an
  # `settleGroupFanout`) wurde vom Anker sehr wohl gefangen; gemessen, nicht
  # vermutet. Jetzt wird der Mantel geschnitten und ausgefuehrt, und zwar
  # UMGEKEHRT zu Stueck (B): dort ist die Auskunft gestellt (Frage: was macht der
  # Lauf mit ihr), hier ist sie ECHT und nur die Leitung gestellt (Frage: kommt
  # sie ueberhaupt heraus).
  #
  # DIE ZAHL DER PRUEFZEILEN STEHT NICHT MEHR HIER, SIE STEHT ALS BODEN IM LAUF.
  # Sie ist binnen zwei Tagen zweimal auseinandergelaufen, beim zweiten Mal durch
  # ein fremdes Deckblatt (1484), das sauber gearbeitet hat und diese Card gar
  # nicht liest. Eine Angabe, die jeder Fremde still ungueltig machen kann, traegt
  # nichts. Der Boden am Ende von `group-move.smoke.mjs` dreht es um: Wachsen ist
  # frei, nur Schrumpfen faellt auf — und genau das ist der Unfall, vor dem die
  # Zahl schuetzen sollte. Gegenprobe: Abschnitt 8m entfernt -> 228 statt 245, der
  # Boden macht daraus 1 rot mit dem Grund im Klartext.
  #
  # GEZAEHLT WIRD, WAS DER LAUF ERREICHT HAT — `pass + fail`, nicht `pass`
  # (1414cp). Mit `pass` senkte JEDE echte rote Zeile den Zaehler, der Boden
  # feuerte mit, und seine Meldung sagte dem Suchenden, jemand habe Pruefzeilen
  # ENTFERNT: eine falsche Diagnose genau in dem Moment, in dem einer einen
  # echten Fund debuggt. Gemessen, beide Richtungen: der Mutant des Testers
  # ergab mit `pass` 242 ok / 4 fail, mit `pass + fail` 242 ok / 3 fail; und
  # Abschnitt (C) entfernt schlaegt der Boden unveraendert an (245 ok, 1 fail).
  # Der Boden schuetzt, was bis zu seiner Zahl reicht: wer einen Abschnitt
  # hinzufuegt und ihn geschuetzt haben will, hebt ihn mit an — ein fremdes
  # Deckblatt muss nichts tun.
  #
  # Gegenproben vor dem Eintragen, jede einzeln gemessen:
  #   ZUM VERSAND (1414ci), alle vier neu: der Mutant des Testers
  #   (`angekuendigt = true;`) -> 3 rot, VORHER 0; Haken bedingungslos -> 5;
  #   `settleGroupFanout` meldet immer Erfolg -> 5 (war 3 vor Stueck C: dort
  #   laeuft die ECHTE Funktion, also beisst dieser Mutant jetzt auch dort);
  #   Parken-Ergebnis ungelesen -> 2; Umbenennung vom Ergebnis entkoppelt -> 3 (damit haengt
  #   auch die P14-Kopplung am Verhalten, nicht mehr nur am Reihenfolge-Anker).
  #   ZUR NAHT (1414cp), alle vier neu: toter Code vor der verankerten Zeile
  #   (`return true;` im Mantel) -> 3 rot, VORHER 0; gefilterte Liste an
  #   `settleGroupFanout` -> 2; Weck-Rueckruf verschluckt -> 1; Paar-Leitungen
  #   nicht verbunden -> 1; `settleGroupFanout` gar nicht mehr aufgerufen
  #   (Versand meldet immer Erfolg) -> 4, dokumentiert war 1. Und der Schnitt
  #   selbst: `dispatchGroupEvent` umbenannt -> `BUEHNE STEHT NICHT`, Ausgang 1
  #   (laut statt still gruen).
  #   ACHTUNG BEIM ERWEITERN: die Buehnen-Zeile von (C) fragt nur, ob der
  #   Schnitt den richtigen Mantel erwischt hat (`sendGroupEvent`), NICHT ob er
  #   `settleGroupFanout` noch aufruft. Anfangs fragte sie beides — dann brach
  #   der Lauf beim Mutanten oben mit „der Schnitt ging nicht" ab: laut, aber
  #   mit der falschen Diagnose. Eine Buehnen-Zeile prueft den Aufbau, nie das
  #   Gemessene; sonst verkleidet sie einen Befund als Werkzeug-Fehler.
  #   ZWEI ZAHLEN FUER DENSELBEN NAMEN, und das ist keine Abweichung (1414cv):
  #   „Versand meldet immer Erfolg" gibt 3 ODER 4 rot, je nach Mutanten-FORM.
  #   `return true;` DAVOR laesst die verankerte Zeile tot stehen -> der Anker
  #   findet sie weiter, nur das Verhalten schlaegt an: 3. Den Aufruf ERSETZEN
  #   nimmt den Anker mit: 4. Wer eine der beiden Zahlen nachmisst und die
  #   andere liest, sucht sonst einen Unterschied, den es nicht gibt.
  #   UND DER BODEN DIAGNOSTIZIERT DEN UEBERSPRUNGENEN FALL RICHTIG (gemessen,
  #   1414cv): wird eine Pruefzeile nicht ausgefuehrt statt rot, sinkt
  #   `pass + fail` und der Boden meldet „es ist ein Stueck ausgefallen" — was
  #   genau zutrifft. Eine echte rote Zeile senkt ihn dagegen nicht mehr.
  #   Inhalts-Umzug ausgebaut -> 28 rot, dann sauberer Abbruch an der Buehne;
  #   Riegel gegen die Wiederkehr in `saveGroupMeta` weg -> 2; in
  #   `saveGroupMembers` -> 1; in `savePersistedChat` -> 1; im Geraete-Abgleich
  #   -> 4; zweiter Anlauf wuerfelt eine NEUE Ziel-Kennung -> 4;
  #   Eigentuemer-Pruefung weg -> 5; `movedFrom` nicht in der neuen Meta
  #   (Gruenderin) -> 1; Gutschrift-Id nicht neu abgeleitet -> 1;
  #   `followGroupMove` laesst auch eine gebundene Kennung umziehen -> 1;
  #   Gruender-Nachweis nicht ausgestellt -> 4; alte Kennung MIT Loesch-Notiz
  #   abgebaut -> 2; schon gebundene Gruppen erneut umgezogen -> 10; ein Topf
  #   faellt hinten runter (Momente) -> 5; Beglaubigung des Moments faellt weg
  #   -> 1; Absicht erst NACH dem Schieben ins Buch -> 4; wartende
  #   Gruppen-Ereignisse bleiben liegen -> 1; alter Verlauf angehaengt statt
  #   davorgesetzt -> 1; alte Karten-Vorschau ueberschreibt die juengere -> 1;
  #   Umzug laeuft vor dem Anlegen der Meta -> 1; Umzug laeuft vor der
  #   Rechte-/Stufen-Schranke -> 1; Empfangs-Weg glaubt `movedFrom` ohne eigenen
  #   Spiegel -> 2.
  #   Dazu die acht, die die drei Befunde festnageln: Karten-Name beim Folgen
  #   nicht an der Meta ausgerichtet -> 2; Einladung wieder nach der Umbenennung
  #   -> 1; Karte im Empfangs-Weg nur beim Anlegen benannt -> 1; `movedFrom` beim
  #   Folgen nicht weitergegeben -> 1; neue Meta im Empfangs-Weg ohne
  #   `movedFrom` -> 1; Umzug zaehlt nicht als bekannte Gruppe -> 1; Verlauf beim
  #   Zusammenlegen nicht entdoppelt -> 2.
  #   Dazu die zwoelf zu 1414s/1414t, jede einzeln gefahren und jede an der
  #   gemeinten Zeile rot: zweiter `followGroupMove`-Aufruf VOR der Schranke
  #   (der Umweg, der den alten Anker gruen liess) -> 1; bekannte Zeile vor die
  #   Schranke gezogen -> 1; Karten-Ausrichtung am Ende von `followGroupMove`
  #   ausgebaut -> 2 (sie traegt auf dem Geraete-Abgleich, wo kein Handler
  #   nachzieht — im Empfangs-Weg ist sie nur die zweite Lage); Haken bedingungslos -> 1; Haken VOR den Sendungen
  #   -> 2; angekuendigt wieder aus dem Rueckgabewert des Umzugs statt aus dem
  #   Buch -> 1; beim Umzug gleich mit abgehakt -> 2; Nachhol-Liste nur fuer
  #   OFFENE Umzuege -> 2; Rollen-Pruefung weg (jeder kuendigt an) -> 1; Parken
  #   meldet immer Erfolg -> 1; Parken-Ergebnis wird nicht gelesen -> 1; Versand
  #   meldet immer Erfolg -> 1.
  #   Und die vier zur gemerkten Kennung: Aufloesung an der Verbrauchsstelle weg
  #   -> 1; ein zweiter, unaufgeloester Setzer daneben -> 1; `currentGroupId`
  #   fragt das Buch nicht -> 2; `currentGroupId` liefert immer das Buch-Ziel
  #   (eine nie umgezogene Kennung waere danach leer) -> 2.
  #   Und die sieben zu 1414ac/1414ad: Ankuendigen wieder geraete-genau (das
  #   Zweitgeraet schwiege) -> 1; ohne Konto-Pruefung darf jede Gruenderin
  #   ankuendigen -> 3; am AUSGEFUEHRTEN Empfangs-Weg: der Umzugs-Umweg vor der
  #   Schranke -> 6 (davon 5 am Verhalten), DERSELBE Umweg mit einem Leerzeichen
  #   vor der Klammer -> 5 (nur am Verhalten; der Zaehl-Anker ist dafuer blind —
  #   genau das war der Befund 1414ad), der Umweg ueber einen Alias -> der Lauf
  #   bricht ab, S17-Spiegelpruefung aus `isMove` entfernt -> 7, ein Umzug zaehlt
  #   nicht mehr als bekannte Gruppe -> 5.
  #   Und die vier zum Beleg: Beleg-Zweig ausgebaut -> 4 (der Umzug kommt bei
  #   jemandem ohne Geraete-Liste nicht mehr an); Beleg-Pruefung sagt immer ja
  #   -> 3 (die drei Faelschungen kaemen durch); Geraete-Gleichheit im Beleg
  #   nicht geprueft -> 1; Beleg nicht beigelegt -> 1.
  #   Und die eine zur Doppel-Ankuendigung: Stempel-Pruefung in `heals` raus
  #   -> 1 rot, ein Mitglied verschwindet sichtbar aus der Gruppe.
  #   Und die drei zur Berechtigung: zurueck auf die Fassung ohne
  #   Absender-Bindung -> 6 rot (die Umleitung greift wieder); Beleg fuers
  #   Gruender-Geraet raus -> 4 rot (ein FREMDES Konto zieht meinen Bestand ab);
  #   Konto-Schluessel aus dem rohen Paket statt aus `verdict.proof` -> 1 rot
  #   (nur am Anker; am Verhalten heute dasselbe).
  #   Und die drei zum Personen-Index (1414bn): Grund (2) zurueck auf
  #   `isSenderAccountBound` -> 4 rot (ein KONTAKT behauptet das Geraet der
  #   Gruenderin in seiner eigenen Liste und raeumt damit eine fremde Gruppe ab —
  #   ohne eine einzige Unterschrift); Grund (2) ganz weg -> 2 rot (mein DRITTES
  #   eigenes Geraet folgt der Ankuendigung meines zweiten nicht mehr); Grund (2)
  #   auf ODER geschwaecht -> 1 rot (ein Absender ausserhalb meiner Konto-Liste
  #   kaeme durch).
  #   Und ein PAAR, das nur zusammen messbar ist (Befund des Testers, 1414bl):
  #   Abgleich Beweis<->Ereignis raus -> 0 rot; den Ankuendiger aus der
  #   kanonischen Form nehmen -> 0 rot; BEIDES zusammen -> 1 rot (eine
  #   unveraendert weitergereichte Bewilligung traegt wieder). Sie decken
  #   EINANDER ab — wer eine davon anfasst, misst mit der anderen zusammen, sonst
  #   entfernt er nacheinander beide und sieht zweimal gruen.
  #   Und die eine zur Bedingung, an der der Schnitt haengt (1414bv): die
  #   Beglaubigungs-Pruefung in `buildGroupMoveProof` raus -> 1 rot. Ein
  #   Zweitgeraet kann die Berechtigung nur bauen, wenn es die Konto-Beglaubigung
  #   des Gruender-Geraets hat; ohne sie kommt seine Ankuendigung seit dem
  #   Personen-Index-Schnitt bei niemand Fremdem mehr an.
  # Gegen den heilen Stand 24 Laeufe: 0 von 24 rot, kein Flaky.
  #
  # FUENF dieser Gegenproben haben beim Messen selbst etwas gefunden — der Grund,
  # warum hier gemessen und nicht geschaetzt wird (S7): (1) „zweiter Anlauf
  # wuerfelt eine neue Kennung" blieb bei 0 rot, weil die Wiederaufnahme das Ziel
  # ohnehin durchreichte. (2) Der Reihenfolge-Anker arbeitete mit `indexOf`, und
  # eine ENTFERNTE Zeile kam als -1 zurueck — also als „steht ganz vorne".
  # (3) „alte Kennung MIT Loesch-Notiz" blieb bei 0 rot, weil der Quelltext-Anker
  # `deleteGroupMetaLocalOnly(` mitzaehlte; geprueft wird jetzt der GRABSTEIN im
  # Verteiler. (4) „wartende Gruppen-Ereignisse bleiben liegen" blieb bei 0 rot —
  # und das war kein Testfehler, sondern einer im Code daneben:
  # `removeGroupEventPendingForGroup` lief ueber `Object.keys(localStorage)` und
  # damit auf einer Attrappe ins Leere; es geht jetzt ueber `length`/`key(i)`.
  # (5) „Karte nur beim Anlegen benannt" blieb bei 0 rot, weil der Anker nur zwei
  # Textstellen der Reihe nach verglich und ein davorgesetztes `if (chatWasNew)`
  # beide stehen liess — er verlangt jetzt, dass dazwischen gar keine Bedingung
  # steht.
  tests/group-move.smoke.mjs
  # KIND UNTER 12 IN EINER GRUPPE — UEBER DEN VERWALTER (1730, Card 11.45).
  # Aras (1703x): ein Kind unter 12 wird in Gruppen aufgenommen; hat es einen
  # Verwalter, geht die Einladung erst an ihn und zaehlt erst nach seinem Ja.
  # Bei einer Gruppe steht KEIN Server dazwischen (S2) — was das Kind-Geraet
  # hier durchlaesst, ist alles, was es gibt. Kippt die Pruefung, steht ein
  # Kind ohne Wissen seines Verwalters in einer Gruppe mit Fremden (R1), und
  # von aussen sieht das niemand.
  #
  # Gefahren mit echten Modulen und echten Schluesseln: die Frage selbst ueber
  # sieben Zustaende (Vorlage Kontakt-Scan), der Einladungs-Weg AUS DEM HOOK
  # GESCHNITTEN wie in group-move (nichts nachgetippt), das unterschriebene Ja
  # vom echten Verwalter-Weg bis zum echten Kind-Handler — mit Gegenproben
  # (fremde Unterschrift, umgehaengte Gruppe, fremdes Kind, unbestaetigter
  # Verwalter), die erste Gruppen-Nachricht, eine schon bestehende Gruppe, und
  # das Herausnehmen vor dem Ja.
  #
  # Gemessen (nicht geschaetzt), zehn Rueckbauten einzeln, Rest heil — 10 von
  # 10 rot: Einladungs-Riegel offen, Bestaetigung im Handler weg, Unterschrift
  # ungeprueft, Entfernen ohne Eigentuemer-Pruefung, Frage ohne Bestaetigung,
  # Bootstrap immer erlaubt, gehaltene Einladung nicht verbraucht, Mauer
  # ignoriert, keine Bitte an den Verwalter, Ja-Merker ignoriert.
  #
  # ANLEGEN (1730o) fragt dieselbe Frage: unter 12 mit Verwalter entsteht vor
  # dem Ja nichts, das Ja ist an Name und Mitglieder gebunden und legt genau
  # das an, einmal. Zehn weitere Rueckbauten, 10 von 10 rot: Blatt ohne
  # Verwalter-Zweig, Pruefsumme ungeprueft, Wunsch vor dem Anlegen nicht
  # verbraucht (zweite Gruppe), Bestaetigung weg, zu viele Mitglieder
  # durchgelassen, Bitte an den Verwalter bleibt ewig, Kreis wieder nach Stufe,
  # keine Einladung nach dem Ja, Pruefsumme ohne Mitglieder, Unterschrift
  # ungeprueft.
  #
  # DER VIERTE WEG (1730t) und die strenge Bestaetigung (1730u): der
  # Geraete-Abgleich (`applyIncomingGroup`) fragt dieselbe Frage und stellt
  # zurueck statt zu verwerfen; das Ja des Verwalters reist selbst mit (Topf
  # `group_admission`); ein fehlendes `guardian_confirmed` ist ein Nein.
  # Zehn weitere Rueckbauten, 10 von 10 rot: Abgleich ohne Frage, abgelehnt
  # ohne Zurueckstellen, Ja-Topf nicht angemeldet, milde Lesart in der Frage,
  # im Handler und in der Funktion selbst, angelegte Gruppe ohne ihr Ja, Blatt
  # ohne Grund, uebernommenes Ja nicht gespeichert, alte Eintraege nicht
  # gelesen. Heiler Stand 79 ok (dazu: vor der ersten nachgewiesenen
  # Anmeldung gehalten und niemand gefragt, mit der Bestaetigung gefragt).
  # Ohne Browser, ~7 s.
  tests/group-guardian-admission.smoke.mjs
  # KREIS — DIE EINLADUNG, VON DER ABSENDERIN BIS AUFS GERAET (1950).
  # Aras lud zwei Menschen ein, sie sahen nichts, und bestaetigen musste er
  # auch nichts. Der Lauf misst die ganze Kette statt sie zu lesen: die beiden
  # Absender-Stuecke AUS App.tsx GESCHNITTEN (ueber den TypeScript-Parser, nicht
  # ueber Klammer-Zaehlen — die Datei ist voll Prosa in Klammern), durch die
  # Zustell-Tuer und die echte Abrechnung, und das Paket, das dabei ueber die
  # Leitung geht, danach in den aus dem Hook geschnittenen Empfangs-Weg.
  #
  # Der Befund stand am Ende der Kette: bei jedem `none`-Urteil — Kind ohne
  # Verwalter, Kind mit unbestaetigtem Verwalter, Konto ohne jeden Nachweis —
  # endete die Einladung mit einem `return`. Kein Spiegel, nichts gehalten,
  # niemand gefragt, keine Spur auf keiner Seite (**P16**, **P17**). Jetzt wird
  # sie gehalten und wieder aufgenommen, sobald jemand antworten kann.
  #
  # Gemessen, vier Rueckbauten einzeln: `none` faellt wieder durch (3 rot),
  # Versand-Ergebnis nicht festgehalten (3 rot), Warteschlange nicht gelesen
  # (1 rot), Verwalter nachtraeglich nicht gefragt (2 rot). Heiler Stand 23 ok.
  # Ohne Browser, ~8 s.
  tests/group-invite-delivery.smoke.mjs
  # KREIS — DIE BITTE AN DEN VERWALTER, UEBER ZWEI GERAETE (2025, Support #128).
  # Aras lud seine Kinder in eine Gruppe ein. Bei den Kindern stand die
  # Einladung und sagte, der Verwalter muesse bestaetigen; bei ihm kam nie
  # etwas an. Karte 11.45 hatte die Luecke selbst benannt: „kein Lauf deckt
  # die Karte im Familien-Reiter und die Zustellung zwischen zwei echten
  # Geraeten". Jeder bisherige Lauf endete an der Warteschlange des Kindes.
  #
  # Dieser traegt die Bitte den ganzen Weg, mit echten Schluesseln und echten
  # Umschlaegen, in ZWEI Zusammenhaengen: parken → Outbox → verschliessen →
  # Rahmen ueber die Leitung → aufschliessen → Handler → Verwalter-Inbox →
  # was der Familien-Reiter rendert. Er BEGINNT im kaputten Zustand (dem
  # Umschlag, der nicht passt), nicht nach dem Warten auf einen heilen.
  #
  # Drei Befunde: der Umschlag hat eine feste Groesse und weist durch WERFEN
  # ab — der Wurf beendete nicht die eine Meldung, sondern den Lauf, und alles
  # andere des Kindes blieb still liegen (gemessen: null Rahmen statt zwei);
  # zwei Stellen massen gegen die falsche Grenze („8192" des Servers statt
  # 2044 des Umschlags); und `guardianAsked` hielt die ABSICHT fest statt der
  # Tatsache, so dass eine nie abgeschickte Bitte nie wieder gestellt wurde.
  #
  # Gemessen, fuenf Rueckbauten einzeln, Rest heil: Kapselung je Eintrag weg
  # (1 rot), Tuer der Warteschlange weg (2 rot), Kuerzen auf die Umschlag-
  # Groesse weg (6 rot), Marke wieder aus der Absicht (2 rot), Anlege-Wunsch
  # nicht mehr am Umschlag gemessen (1 rot).
  #
  # 2025g — ABSCHNITT 10, DER SATZ, DEN DAS KIND LIEST. Alles darueber misst die
  # DATEN-Haelfte. Die Haelfte, die ein Mensch liest, hielt bis dahin nichts: der
  # Tester baute die Kreis-Zeile auf ihre Form VOR der Reparatur zurueck (der
  # `guardianAsked`-Zweig geloescht, also steht wieder immer da, jemand
  # entscheide) und dieser Lauf blieb GRUEN — dieselbe Gestalt wie der Fehler
  # aus Support #128, eine Schicht weiter aussen. Die Wahl steckt seither in
  # `heldInvitationLine` (`group-guardian-admission.ts`) und wird an den beiden
  # Einladungen gemessen, die dieser Lauf wirklich erzeugt: die, deren
  # Einreihen scheiterte, und eine, die wirklich rausging. Schluessel UND
  # deutscher Satz, denn ein richtiger Schluessel vor einem falschen Satz ist
  # immer noch eine falsche Aussage — und der Aufruf im Schirm rechnet seinen
  # Schluessel jetzt, was `i18n-missing-keys.smoke.mjs` still ueberspringt
  # (bewusste Luecke dort), also schlaegt Abschnitt 10 selber nach.
  #
  # Gemessen, drei Rueckbauten einzeln, Rest heil, jeder an SEINEM Halt rot:
  # `guardianAsked`-Zweig geloescht (3 rot: 10a/10b/10c), Zweig auf den
  # Warte-Satz umgebogen (2 rot: 10a/10b), `=== false` zu `!== true` gelockert
  # (1 rot: 10f). Heiler Stand 44 ok.
  # Ohne Browser, ~12 s.
  tests/guardian-group-request.smoke.mjs
  # KREIS — DIE SONDE „VERWALTER-BRUECKE" (2025, Support #128, Card 11.45).
  # Aras' Diagnose hatte Kategorien fuer Anrufe, Zustellung, Push, Geraete-
  # Abgleich und Alltag — und ueber die Bruecke, um die es ging, keine einzige
  # Zeile. Die Sonde, die das schloss, hielt danach selbst nichts: keine Datei
  # unter `tests/` nannte `logGuardianOut`, `logGuardianIn` oder die Kategorie
  # ueberhaupt (gegengemessen 2025g). Eine Sonde ist genau das, was man NICHT
  # verstummen sieht — gelesen wird sie erst, wenn schon etwas kaputt ist, und
  # dann ist es zu spaet, ihr Schweigen zu entdecken.
  #
  # Gefahren wird der echte Weg ueber zwei Zusammenhaenge: Kind schreibt
  # queued → sent → acked → done, Verwalter arrived → unsealed → acked, die
  # Sorte steht auf beiden Seiten. Und NICHTS sonst: Gruppen-Name und
  # Anzeigename reisen durch den ECHTEN Umschlag und werden im Text gesucht —
  # ein ausgedachtes Wort fehlte von selbst und belegte nichts.
  #
  # Drei Gegenproben, ohne die ein gruener Sonden-Lauf nichts wert ist:
  # ausgeschaltet bleibt die Kategorie still (die guten Zeilen massen also die
  # Sonde und keinen Standardwert), die ABWEISUNG wird auch geschrieben, und
  # eine GEFAELSCHTE Quittung schreibt kein `acked`.
  #
  # Gemessen, vier Rueckbauten einzeln, Rest heil: `unsealed` beim Verwalter
  # weg (1 rot: 3c), `refused_too_big` weg (1 rot: 6b), `done` weg (1 rot: 7c),
  # Gruppen-Name in die Sorte gelegt (2 rot: beide Zusagen). Heiler Stand 24 ok.
  # Ohne Browser, ~10 s.
  tests/guardian-bridge-diag.smoke.mjs
  # KREIS — WHAT THE CHILD SEES WHEN ITS REPORT LIES NOWHERE (2158, noticed at
  # 1885). The relay queue is one key; with the key store full the shelf catches
  # it up to 512 KiB, and past that the child's next own report is really gone.
  # Seven of the nine senders threw the answer away, so the level choice said
  # „your guardians were asked" for a request that lay nowhere. The run STARTS
  # in that state (full store, queue past the ceiling) and drives all seven
  # senders: `nowhere`, the reason key, the report really absent, nothing that
  # waited dropped; the counter-check at the same full store (`shelved` waits,
  # no reason); blocked, too big, FSK 16; the family-tab card coming and going.
  # Measured, nine mutants one by one, rest healthy, each red at its own halt
  # (see the head of the run). Healthy 83 ok. Without a browser, ~5 s.
  tests/guardian-ask-overflow.smoke.mjs
  # KREIS — THE SAME PROBE, THE ANSWER DIRECTION (2170, noticed at 1705, Card 11.45).
  # The run above closed the REQUEST half of the bridge. Aras then reported the
  # other half: „I confirm the two group invitations on the Windows app and
  # nothing happens." Measured at the code, `handleChildGroupJoinApproved` had
  # ELEVEN ways out and every one was a `console.warn` or nothing at all — and
  # the production build DROPS `console.*` from the app source (esbuild.drop on
  # `command === 'build'`). So on the device a person holds, a guardian's yes
  # that stopped left no trace anywhere, and the sentence could not be answered
  # from either device.
  #
  # Driven is the real way on both sides. Guardian: held (and honestly WHERE —
  # the 1885k lesson, `queued_on_shelf` is not `refused_not_stored`), handed
  # over, resent, acknowledged, the four ways a receipt is refused, dropped as
  # outdated, given up. Child: each of the eleven exits with its own word, then
  # `no_held_invitation`, `apply_null`, `applied`, `acked`, `not_acked`. The
  # count of devices stands beside it — „did my yes reach the device my child
  # uses" is the question a guardian cannot otherwise ask.
  #
  # And NOTHING else: group name and display name travel through the REAL
  # package and are then searched for in the text — a made-up word would be
  # absent by itself and prove nothing.
  #
  # Counter-measured with a mutant PER EXIT (43 of them), each seen red on its
  # own — `--mutants`, ~4 min, not in the gate. A mutant that takes the stage
  # down instead of silencing the exit is counted as a failure, not a pass.
  # Healthy state 81 ok. No browser, ~5 s.
  tests/guardian-answer-diag.smoke.mjs
  # KREIS — WEM GEHOERT DIE GRUPPE (1450, Card 11.41).
  # Wer sein Handy ersetzt, verlor bis hierher ALLE Gruender-Rechte an seinen
  # eigenen Gruppen: `isGroupOwner` verglich eine GERAETE-Kennung Zeichen fuer
  # Zeichen, und der Mitglieds-Eintrag nennt das Geraet, an dem die Gruppe
  # entstand. Am Ersatzgeraet war die Antwort nein — kein Umbenennen, kein
  # Aufnehmen, kein Entfernen. Vom Tester gemessen (1450), von Aras erlebt
  # (1597: Gruppe am Handy angelegt, am PC nicht verwaltbar).
  #
  # Das Recht ist damit WEITER geworden, und genau darum steht der Lauf hier:
  # die Halte, die es nach oben belegen, sind billig — die, die es nach unten
  # begrenzen, sind die Arbeit. Drei davon:
  #   • ein FREMDES Konto wird nicht Gruenderin einer gebundenen Gruppe (S17),
  #   • die Mitglieder-Liste kommt ueber den Draht und darf gegen den Anker
  #     NICHTS ausrichten — in beide Richtungen (die Erschleichung aus 11.35),
  #   • der Umzug (11.36) bekommt DIESELBE Ziel-Kennung auf jedem Geraet eines
  #     Kontos. Bis 1450 Schritt B hielt ihn dafuer die geraete-genaue
  #     `isGroupOwner` auf EINEM Geraet fest, weil er seine Kennung WUERFELTE;
  #     jetzt wird sie aus dem Konto-Schluessel ABGELEITET, und die Enge ist
  #     weggefallen. Faellt dieser Halt, ist nicht die Eigentuemer-Frage kaputt,
  #     sondern der Umzug: die Gruppe stuende danach doppelt da.
  #
  # Der teuerste Mutant war der, der GRUEN bleiben musste: eine reine
  # Umbenennung der Antwort-Felder. Sie machte den Lauf zuerst rot (8 Fehler),
  # weil die Form-Pruefung `via`/`reason` hart las — ein Eintrag, der bei
  # fremden Umbauten falsch rot wird, haelt den Deploy fuer alle an, ohne dass
  # etwas kaputt ist. Er liest die Antwort jetzt namenlos. Zahlen im Kopf der
  # Datei; gruen gesehen auf dem Bau-Server (Node v22.23.2, Stand 49d67af5).
  tests/group-ownership.smoke.mjs
  # KREIS — GRUPPEN-HANDLUNGEN VOM ZWEITGERAET (1477, Card 11.38).
  # Das Loch UNTER 11.35/11.36: jede Rechte-Frage im Kreis endet bei derselben
  # Zeile `m.deviceId === sender || isSenderAccountBound(m.deviceId, sender)`.
  # Der zweite Teil (1039g) lehnt auf dem Personen-Index, und der wird
  # ausschliesslich aus KONTAKT-Geraete-Listen gebaut — die reisen NUR zwischen
  # 1:1-Kontakten. Wer die Absenderin nur aus der Gruppe kennt, bekommt ihre
  # Liste nie, und darum fiel bei ihm JEDE Handlung ihres Zweitgeraets durch.
  #
  # Der Tester hat gemessen (1477a), dass das KEINE Anzeige-Sache ist: eine
  # Entfernung fand beim Empfaenger wirklich nicht statt, seine eigenen
  # Gruppen-Sendungen gingen weiter an die Entfernte, und ihre Nachrichten nahm
  # er weiter an — die Gruppe zerfiel in zwei Haelften. Der Absender bekam dabei
  # kein „geht nicht" (P14), und die App tat, als sei es geschehen (P16).
  #
  # Repariert mit der Bauform aus 1221k/1414an: das Paket traegt den BELEG, dass
  # das handelnde Geraet zum selben Konto gehoert wie ein Mitglieds-Eintrag im
  # Spiegel des Empfaengers. Aufgenommen wird er an EINER Stelle unten im
  # Empfangs-Weg (S12) und AWAIT-bar vor der Zustellung — nebenher geprueft kaeme
  # das Ergebnis mal vor und mal nach dem Urteil, und der Fehler haenge an der
  # Laufzeit.
  #
  # DIE ZWEITE HAELFTE (1477e): derselbe Index liess auch das FALSCHE durch.
  # `personIdOf` liefert fuer eine BEHAUPTUNG dasselbe true wie fuer einen
  # Beweis — Ben traegt ANNAS Geraet in seine EIGENE Konto-Liste, unterschreibt
  # sie ECHT mit seinem Schluessel und ist danach bei Caro konto-gebunden zu
  # Anna (gemessen 1414bn). Von den vier Vereinigungs-Quellen ist genau EINE
  # behauptbar: die Kontakt-Liste. Darum fragen Berechtigungen den Index jetzt
  # im Beweis-Modus (`buildPersonIndex({provenOnly:true})` /
  # `isSenderAccountProven`), waehrend Anzeige und Zuordnung die volle Fassung
  # behalten. Ein Beweis, der bloss als vierte Quelle IN den Index geschrieben
  # wird, macht dessen andere drei nicht beweisbar — er laesst ihn nur
  # beweiskraeftig AUSSEHEN.
  #
  # Deckt ab (86 Pruefzeilen): der ZWISCHENSTAND `isSenderAccountProven` vor und
  # nach dem Beleg (der Angelpunkt, an dem alle zehn Pruefstellen haengen) · die
  # ECHTEN Pruef-Funktionen der Inhalts-Wege — Abstimmung, Wer-bringt-was,
  # Kosten, Budget, Stundenplan, Pinnwand — importiert, nicht nachgebaut, jede
  # vorher abgewiesen und nachher angenommen · der Stempel am Paket · KEIN Beleg
  # (und keine Unterschrift) vom Mitglieds-Geraet selbst · der Merker gibt nach
  # einem Wechsel des Konto-Schluessels nicht den alten Beleg heraus.
  #
  # Gegenproben im Lauf, jede muss abprallen: weitergereichter Beleg in fremder
  # Hand · Beleg mit SELBST BEHAUPTETEM Handelnden (der Handelnde kommt von der
  # LEITUNG, nie aus dem Paket — S17, der Fehler aus 1414ay) · fremde
  # Beglaubigung ueber Annas Konto-Schluessel · ein in sich GUELTIGER Beleg ueber
  # einen Eintrag, den meine Gruppe nicht kennt · Beleg auf eine andere Gruppe
  # umgebogen · verbogene Unterschrift · Paket ganz ohne Beleg (Bestands-Fassung,
  # S15) wirkt nicht und wirft nicht.
  #
  # Was sich NICHT importieren laesst, haengt als Quelltext-Riegel dran — der
  # Gruppen-Handler steckt in einem React-Hook. Diese Zeilen bilden kein
  # Verhalten nach; sie halten fest, dass die echten Stellen weiter ueber den
  # oben GEMESSENEN Angelpunkt gehen, dass die Aufnahme zwischen Entschluesseln
  # und erster Zustellung steht, und dass KEIN Gruppen-Sendeweg den Stempel
  # vergisst (zwoelf Typen einzeln, plus group_msg und group_file_start).
  #
  # Abschnitt 1c haelt die Zeile, vor der 1477i/1414cb warnen: group_announce
  # war die EINZIGE geraete-exakte Stelle im Gruppen-Empfang (1380 zaeunte hier
  # den Phantom-Bootstrap ein, 1414bn schnitt sie eigens vom Personen-Index ab).
  # Die Lockerung auf isSenderAccountProven ist tragbar, ueber
  # isSenderAccountBound waere sie der Angriff aus 1414ay. Gemessen wird BEIDES:
  # ueber den Index waere Ben die Gruenderin, ueber den Beleg nicht.
  #
  # Abschnitt 1b faehrt den Angriff aus 1414bn im Aufbau (Caro hat Bens Liste
  # mit Annas Geraet darin): die Liste WIRKT weiter im Index, die Berechtigung
  # folgt ihr nicht mehr. Abschnitt 6 haelt die Flaeche — je Gruppen-Modul
  # zuerst eine Gegenprobe, dass es ueberhaupt eine Bindungs-Pruefung enthaelt,
  # dann dass es nicht zur behauptbaren Fassung greift. Abschnitt 7 beantwortet
  # die Rueckfrage aus 1477f am laufenden Code: kostet der Schnitt die
  # Umbenennung? Nein — ohne Beleg faellt sie durch, mit Beleg kommt sie an.
  #
  # 1477z — die Abschnitte 1d/1e und warum group_announce eine EIGENE Fassung
  # bekommen hat. Die Zeile stand kurzzeitig auf isSenderAccountProven, mit der
  # Begruendung „ueber den Beleg, niemals ueber den Index". Das war falsch:
  # isSenderAccountProven IST der Index, nur enger — und darin steckt der
  # Konto-Schluessel-Hebel 693, der entgegen seiner eigenen Beschreibung sehr
  # wohl behauptbar ist (eine ECHTE, weitergereichte Geraete-Liste bindet den
  # fremden Konto-Schluessel an die Weiterreichende; canonicalRoster deckt den
  # Absender nicht). Damit ging der Phantom-Bootstrap aus 1414ay wieder, den
  # 1414bn geschnitten hatte — gefunden vom Tester in 1477x. Die Zeile steht
  # jetzt auf isSenderProvenByActorProof: Kanal-Gleichheit, eigene
  # Konto-Registry, geprueftes isProvenKinship. Kein buildPersonIndex.
  # Abschnitt 1d faehrt den 693-Umweg ueber die ECHTEN Wege
  # (buildMyDeviceRosterMessage -> handleIncomingDeviceRoster); Abschnitt 1e
  # deckt die beiden index-freien Beine ueber das eigene dritte Geraet.
  #
  # 1477al — Abschnitt 8 nagelt eine Restflaeche fest, die in der Card zu eng
  # stand: eine Beglaubigung, die es GIBT, zaehlt nach einer
  # Konto-Schluessel-Konvergenz nicht mehr (buildGroupActorProof prueft sie vor
  # dem Ausstellen gegen den NEUEN Schluessel). Das trifft ausgerechnet das
  # Verknuepfen eines Zweitgeraets — genau den Vorgang, fuer den der Beleg da
  # ist; es geht vorueber, sobald das MITGLIEDS-Geraet neu beglaubigt.
  #
  # Abschnitt 8b beantwortet, WELCHER der beiden Riegel das tut — 8 allein zeigt
  # nur, dass beide zugleich fallen, und die Card behauptet eine Ursache. Die
  # Kreuzprobe (1477as) faehrt beide Groessen: eigene Beglaubigung veraltet,
  # Mitglieds-Beglaubigung gueltig -> der Beleg entsteht TROTZDEM. Damit ist
  # getAccountKeyCertSig ausgeschlossen. Jede Zeile misst ihre Vorbedingung
  # SELBST — beim ersten Anlauf beglaubigte der Aufbau jedes Mal frisch,
  # „veraltet" war nie veraltet, und die Tabelle haette etwas anderes behauptet
  # als sie herstellt. Wer die Kreuzprobe kuerzt, nimmt der Card ihre Ursache.
  #
  # Gegenproben vor dem Eintragen, jede einzeln gemessen und jede zuerst als im
  # Baum stehend belegt: Beleg wird nicht aufgenommen (der Zustand vor 1477)
  # -> 3 rot; Pruefung immer wahr -> 5; Handelnder aus dem Paket statt von der
  # Leitung -> 1; Gruppen-Schranke weg -> 1; Sendeweg 'poll_post' ohne Stempel
  # -> 2; Eintragen wirkungslos -> 9; belegte Zugehoerigkeit nicht im
  # Personen-Index vereinigt -> 8; Vorab-Pruefung im Beleg-Bau ausgehaengt -> 3
  # (Abschnitte 8/8b); actorCanonical ohne Leitungs-Bindung -> 4 (der S17-Fehler
  # selbst — ein weitergereichter Beleg wuerde damit tragen, Abschnitt 7). Zum Schnitt: isSenderAccountProven nimmt den
  # vollen Index -> 4; Kontakt-Listen auch im Beweis-Modus drin -> 5; ein
  # Gruppen-Modul faellt auf die behauptbare Fassung zurueck -> 2; belegte
  # Zugehoerigkeit nicht vereinigt -> 9. Zur group_announce-Zeile: zurueck auf
  # isSenderAccountProven -> 2 (die Regression aus 1477x); rein geraete-exakt
  # -> 1 (die Zeile ist nicht tot); drittes Bein doch ueber den Index -> 3;
  # Beleg-Bein immer wahr -> 5; die beiden index-freien Beine ausgehaengt -> 1.
  # Gegen den heilen Stand 12 Laeufe: 0 von 12 rot, kein Flaky.
  #
  # ⚠️ WER DIESE GEGENPROBEN NACHFAEHRT, MACHT ES ABBRUCHSICHER. Ein Lauf, der
  # mitten in einer Mutation stirbt (Timeout, Kill), laesst den Mutanten im Baum
  # stehen — und ein Mutant sieht nicht aus wie ein Fehler, sondern wie Code. Am
  # 02.09. lag so `const rosters = getAllContactRosters();` im Arbeitsordner,
  # also GENAU die Luecke, die dieser Test schliesst, kurz vor einem Abschluss,
  # der veroeffentlicht haette. Gefunden hat es allein die Null-Messung des
  # heilen Stands zu Beginn des naechsten Laufs (60 statt 0 rot). Also:
  # Wiederherstellung per `git checkout --` in einem `trap … EXIT INT TERM`,
  # und zu Beginn pruefen, dass src/ sauber ist — sonst misst man den Mutanten
  # von vorhin und haelt ihn fuer den Stand.
  #
  # VIERTE Gegenprobe, die beim Messen etwas gefunden hat (zu den dreien
  # unten): „die beiden index-freien Beine ausgehaengt" blieb zuerst bei 0 rot,
  # obwohl der Mutant im Baum stand — die Buehne konnte den Schaden nicht
  # herstellen. Der Schaden hat einen Namen: das EIGENE Konto mit drei Geraeten.
  # Stehen Handy und Tablet in derselben Gruppe, baut das Tablet gar keinen
  # Beleg (buildGroupActorProof steigt aus, sobald das sendende Geraet selbst im
  # Spiegel steht) — kuendigt es die Gruppe dem Laptop an, traegt nur noch die
  # eigene Registry. Seit Abschnitt 1e ist derselbe Mutant 1 rot.
  #
  # DREI dieser Gegenproben haben beim Messen selbst etwas gefunden (S7):
  # (1) „Handelnder aus dem Paket" blieb zuerst bei 0 rot — der Mutant STAND im
  # Baum, aber die Buehne konnte den Schaden gar nicht herstellen: kein Fall
  # trug einen selbst behaupteten Handelnden. Der Fall steht jetzt drin.
  # (2) „Gruppen-Schranke weg" ebenso — die Schranke ist keine Krypto-Schranke,
  # sie haelt nur Zweckloses fern (P9); messbar wurde sie erst mit einem in sich
  # GUELTIGEN fremden Beleg, wofuer die Gegenseite ein zweites eigenes Geraet
  # braucht. (3) Der Reihenfolge-Anker verglich `indexOf`-Werte, ohne zu pruefen,
  # dass die Stellen ueberhaupt gefunden wurden — eine ENTFERNTE Aufnahme kam als
  # -1 zurueck und damit als „steht ganz vorne". Genau derselbe Fehler wie beim
  # Umzugs-Anker eine Card weiter oben; er blieb gruen fuer die eine Gegenprobe,
  # auf die es am meisten ankommt.
  #        SEIT 1657s HAELT ER AUCH „EIN GERAET ALLEIN GENUEGT NICHT" — die
  #        Gruppen-Haelfte derselben Eigenschaft, an der die drei Texte aus
  #        1657n haengen (die Roster-Haelfte steht bei
  #        `guardian-cert-reaches-child.smoke.mjs`). Der Beleg hat ZWEI eigene
  #        Bedingungen, die getrennt fallen: die Beglaubigung des MITGLIEDS-
  #        Geraets aus dem Spiegel und, seit 1606f, die des HANDELNDEN (Glied 3).
  #        Der Konvergenz-Abschnitt darueber trifft die erste, aber nur ueber den
  #        Umweg des Schluesselwechsels; die zweite isolierte bisher niemand.
  #        DAS HANDELNDE GERAET IST DABEI EIN FINGERABDRUCK-KONTO, und das ist
  #        keine Kosmetik: bei `keyType: "jwk"` legt `ensureAccountKeyCert`
  #        touch-frei nach, die Verfassung gibt es dort gar nicht. Der erste
  #        Entwurf stand auf `jwk` und war prompt rot, obwohl der Code stimmte.
  #        VERLAESSLICHKEIT — gemessen gegen acc4d813, je 3 Laeufe, jeder Mutant
  #        vorher im Baum nachgewiesen, jeder an SEINEM Halt:
  #          Glied 3 heraus                3/3 rot, am MITGLIEDS-Halt
  #          Mitglieds-Seite ganz gelockert (Suche + Riegel + Kette)
  #                                        3/3 rot, am HANDELNDEN-Halt
  #          heiler Baum                   3/3 gruen
  #        ⚠️ Auch hier erreicht KEIN Ein-Zeilen-Mutant die neuen Halte — und auch
  #        hier ist das keine Aussage ueber den Lauf. Gemessen (3/3):
  #          Suche allein             Lauf gruen; an den neuen Halten: 0
  #          Suche + Riegel           Lauf gruen; an den neuen Halten: 0
  #          nur das Gegenpruefen vor dem Ausstellen (der zweite
  #          `verifyAccountKeyCertificate`-Aufruf)
  #                                   Lauf 3 ROT — aber an den KONVERGENZ-Halten;
  #                                   an den neuen: 0
  #          Suche + Riegel + Kette   3/3 rot, am HANDELNDEN-Halt
  #        Der Gegenpruef-Aufruf ist also gedeckt, nur von aelteren Halten im
  #        selben Lauf. Dieselbe Unterscheidung wie beim Roster-Weg: je HALT, nicht
  #        je Lauf.
  tests/group-actor-proof.smoke.mjs
  # CHAT — Absender-Mitgliedschaft im Gruppen-Empfang (860): der group_msg-/
  # group_file-Empfang (onGroupMessage) legte eingehende Pakete UNGEPRUEFT im
  # lokalen Gruppen-Verlauf ab — ein aus der Gruppe ENTFERNTES Mitglied konnte
  # weiter in den Verlauf aller anderen schreiben, solange seine 1:1-Leitung
  # stand (der group_event-Pfad prueft Rechte, group_msg pruefte nichts).
  # isGroupMessageSenderAuthorized gated jetzt mit Transport-Bindung
  # (senderDeviceId == verifizierter Pair-Peer, exakt) UND Mitgliedschaft gegen
  # die autoritative Liste (bekannte Gruppe: loadGroupMembers) oder — bei
  # unbekannter Gruppe — die mitgelieferte Liste (Bootstrap).
  # Gegenprobe vor dem Eintragen: Funktion auf `return true` verkuerzt → 7 rot.
  tests/group-message-guard.smoke.mjs
  # CHAT — Rueckholung des Verlaufs beim Kontakt (901). Vier Dinge duerfen hier
  # NIE verrutschen: (a) ohne ausdrueckliches "Ja" geht nichts raus und ein "Nein"
  # schickt gar keine Antwort zurueck; (b) heraus gehen nur geschriebene
  # Nachrichten DIESES einen Chats — keine Medien, keine Anruf-Zeilen, nichts aus
  # anderen Chats; (c) beim Uebernehmen werden die SEITEN GEDREHT und der Block
  # landet VOR dem inzwischen Entstandenen (eine Chat-Nachricht traegt nur die
  # Uhrzeit, die Reihenfolge IST die Zeitangabe); (d) ein Abbruch mittendrin
  # hinterlaesst nichts Halbes und der zweite Anlauf dupliziert nicht. Dazu die
  # gemeinsamen Termine: nur was den Fragenden betrifft, nur ab heute, Shield
  # haelt. Gegenproben vor dem Eintragen: Seitenwechsel raus -> 2 rot;
  # Medien-/Anruf-Filter raus -> 2 rot; Zwischenlager raus (Paket sofort
  # schreiben) -> 4 rot; Ruhezeit nach dem Nein raus -> 1 rot; Kontakt-Bindung
  # der Frage raus -> 1 rot; Anfrage-Nachweis raus (ungefragt annehmen) -> 1 rot;
  # Eingeladenen-Filter der Termine raus -> 3 rot; Datumsgrenze raus -> 2 rot;
  # beim Gebenden Geloeschtes doch mitgeschickt -> 3 rot.
  # Dazu die AUSLIEFERUNG der gemeinsamen Termine (901g): die Anfrage kommt
  # inhaltsfrei auch ueber eine noch ungepruefte Leitung herein, das Senden der
  # Termine ist aber fail-closed geriegelt. Blockt der Riegel, MUSS der Auftrag
  # liegenbleiben — der Fragende holt es nicht nach (er darf nur fragen, solange
  # sein Verlauf leer ist, und der fuellt sich gerade). Genau die "leise
  # kaputt"-Klasse: die Termine waeren fuer immer weg, ohne dass es jemand
  # merkt. Gegenproben: Auftrag bei blockiertem Senden geloescht (der alte
  # Fehler) -> 3 rot; Auftrag gar nicht erst abgelegt -> 6 rot; Frist raus -> 1
  # rot; erledigten Auftrag nicht geloescht -> 2 rot.
  tests/history-restore.smoke.mjs
  # ANMELDEN — Menschen-Aufbau, Org-Baum, Kind-Kontakt-Freigabe, Verwalter-Krypto
  tests/menschen-build.smoke.mjs
  tests/org-tree.smoke.mjs
  # KINDERSCHUTZ-HARDLOCK 4.9 (297/467/368c/987) — wann ein Kind-Geraet einen vom
  # Verwalter freigegebenen Kontakt uebernimmt. Der Inbox-Relay authentifiziert den
  # Absender NICHT: ohne diese Kette schiebt ein Fremder ohne Login einen Kontakt in
  # die Liste eines Kindes. Vier Riegel haengen daran: die Verwalter-Signatur ueber
  # den kanonischen String, die Verwalter-LISTE (echt signiert reicht nicht, es muss
  # ein Verwalter DIESES Kindes sein), die Selbst-Zertifizierung des mitgelieferten
  # `parent_public_key_jwk` (sonst legt ein Fremder seinen Key unter die echte
  # Verwalter-ID) und der mitsignierte Namens-Blob (sonst haengt der Server einen
  # echten Blob aus einer ANDEREN Freigabe um: Kind sieht "Oma" bei Lenas ID).
  # Dazu 987: ab FSK 12 entscheidet das Kind selbst — eine ECHTE Freigabe wird dann
  # verworfen.
  # Seit 1257f faehrt der Test das ECHTE `applyApprovedContact` (ueber die Fabrik
  # `createChildActionHandlers`). Vorher baute er die ganze Kette im Testfile nach
  # und konnte gar nicht rot werden — genau das war der Anlass von Deckblatt 1257.
  # Gegenproben vor dem Eintragen: Signaturpruefung auf `const valid = true` -> 4
  # rot (blieb mit dem alten Nachbau gruen); `isKeySelfCertifying` auf `return
  # true` -> 1 rot (blieb ebenfalls gruen); Verwalter-Listen-Riegel raus -> 1 rot;
  # 987-Riegel raus -> 1 rot; Namens-Blob nicht mitsigniert -> 2 rot.
  # 1588 dazu: was das KIND davon zu sehen bekommt. Kein Hinweis nennt die Rolle
  # ("Verwalter") und keiner eine rohe Geraete-Kennung — auch nicht als Rueckfall,
  # wenn der verschluesselte Name fehlt; dann bleibt der gespeicherte Name LEER
  # (die Kennung stand sonst DAUERHAFT als Kontakt-Name beim Kind, nicht nur im
  # Hinweis). Sechs Mutanten, jeder stirbt an einem ANDEREN Halt: Kennung als
  # gespeicherter Name zurueck -> Halt 12; entschluesselter Name kommt nie durch
  # -> Halt 13; Hinweis faellt ganz aus -> Halt 14a (der Anker; 14b-d blieben
  # gruen, ein fehlender Text enthaelt kein "Verwalter"); Rollenwort zurueck ->
  # Halt 14b+15; Kontakt-Kennung im Hinweis -> Halt 14c; Verwalter-Kennung im
  # Hinweis -> Halt 14d. Ein siebter Mutant benennt `guardianDid` durch und muss
  # GRUEN bleiben (der Lauf fragt die Zusage, nicht den Namen) -> 0 rot.
  # Verlaesslichkeit: heil 5 von 5 gruen, Mutant "Kontakt-Kennung im Hinweis"
  # 5 von 5 gefangen, Mutant "Hinweis faellt aus" 5 von 5 gefangen. Gemessen
  # gegen 17702a4a auf Node 22.22.1; die vier neuen Halte zusaetzlich 5 von 5
  # gruen auf dem Bau-Server (Node 22.23.2, wo dieses Gate laeuft).
  # 1588 Teil 2: dieselbe Zusage fuer die ZWOELF Einstellungs-Hinweise
  # (`childSettingToastText` in `lib/guardian-settings.ts` trug den ganzen Satz
  # samt Rollenwort; jetzt nur noch das Satz-ENDE, den Anfang setzt die
  # Aufrufstelle mit `guardianDid(guardianId)`). Gefahren wird der ECHTE
  # `handleChildSettingsUpdate`, nicht die Text-Funktion allein — was das Kind
  # sieht, entsteht erst an der Aufrufstelle. Fuenf Mutanten, jeder an einem
  # anderen Halt: Rollenwort in einen Satz zurueck -> Halt 16b+16c; Satzanfang
  # gross ohne Rollenwort -> nur 16c; Aufrufstelle ohne Namen -> Halt 18;
  # Hinweis faellt aus -> Halt 17 (Anker) + 18; eine Kategorie aus der Liste
  # -> Halt 16a (der Anker ueber die Zahl der geprueften Saetze).
  # Der Mutant "eine Kategorie fehlt" war beim ersten Lauf scheinbar gruen —
  # er stand gar nicht im Baum (das Setz-Skript hatte nicht geschrieben). Von
  # Hand gesetzt, im Baum belegt und nachgemessen: 1 rot. Genau der Fall, vor
  # dem `Agents/Developer.md` warnt; darum steht er hier und nicht die erste
  # Zahl. Der Rename-Mutant (`guardianDid` durchbenannt, 9 Stellen, im Baum
  # belegt) bleibt GRUEN. `childSettingToastText` wird dagegen importiert —
  # ein Umbenennen macht diesen Lauf rot; das ist ein Import-Bruch mit klarer
  # Meldung, kein Namens-Test.
  # Verlaesslichkeit: heil 5 von 5 gruen, Mutant "Aufrufstelle ohne Namen"
  # 5 von 5 gefangen. Gemessen gegen cf62cdc3 auf Node 22.22.1.
  tests/child-contact-approval.smoke.mjs
  # VERWALTER->KIND-EINSTELLUNGEN (154f, S1) — welche Raeume ein Verwalter dem Kind
  # freigibt, welche Sprache, welcher Start-Bildschirm: das laeuft ueber das
  # Server-Feld `payload_encrypted`, und bis 154f war das Feld trotz Namen
  # KLARTEXT — der Server las mit, welche Raum-IDs freigegeben werden. Bricht die
  # Verschluesselung, faellt das Feld still auf Klartext zurueck und niemand sieht
  # es: das Kind bekommt seine Einstellungen weiterhin. Der Test faehrt seit 1257h
  # das ECHTE Modul; vorher baute er PWCv1 im Testfile nach ("direkt auf
  # WebCrypto, ohne App-Module/Alias") und konnte gar nicht rot werden.
  # Gegenproben vor dem Eintragen: `encryptGuardianSettingPayload` gibt den
  # Klartext zurueck -> 7 rot; PWCv1-Erkennung im Entschluesseln ausgehebelt
  # (alles gilt als Alt-Klartext) -> 5 rot; Empfaenger-ID aus der HKDF-Ableitung
  # entfernt -> 1 rot. Die dritte Gegenprobe blieb zunaechst gruen: die Bindung an
  # die Geraete-ID hatte gar keinen Fall (richtiger Schluessel, falsche ID). Der
  # fehlt jetzt nicht mehr.
  tests/guardian-settings-crypto.smoke.mjs
  # WAS DER VERWALTER SETZT, KOMMT AN — ODER ER ERFAEHRT ES (1601, Support #126,
  # P16/P14). Der Eintrag darueber haelt die KRYPTO der Verwalter->Kind-Zustellung;
  # dieser haelt, dass sie ueberhaupt jemanden erreicht. Aras hatte zwei Kinder
  # frisch verknuepft, Namen und Altersfreigabe gesetzt — beim Kind kam nichts an.
  # Ursache: ein Kind-Geraet, dessen Identitaets-Schluessel der Verwalter noch
  # nicht kannte (frisch verknuepft), fiel im Sende-Weg still heraus. Richtig war
  # nur die Haelfte davon: kein Klartext-Rueckfall. Falsch war der Rest — nichts
  # wurde vorgemerkt, nichts erneut versucht, und der Verwalter sah den neuen
  # Namen trotzdem in seiner Liste stehen.
  # Der Rueckfall waere unsichtbar: alles meldet Erfolg, nur beim Kind steht das
  # Alte. Genau darum gehoert er ins Netz.
  # Verlaesslichkeit: heil 5 von 5 gruen; 9 Mutanten je an IHREM Halt gefangen
  # (uebersprungenes Geraet nicht genannt / `fsk_level` nicht im POST / FSK aus
  # der Nachlieferung / `dev:`-Merker weckt die ganze Gruppe / stummes Geraet
  # ohne eigenen Merker / frischer statt gehaltener Zeitstempel / Unterschrift
  # fehlt im Outbox-Paket / Profil nicht nachgeliefert / `targets` meldet nur die
  # Erreichten). Ein zehnter Mutant muss GRUEN bleiben und tut es: das Format der
  # Outbox-Schluessel durchgaengig umbenannt — der Lauf fragt ueber
  # `settingDeliveryKey()`, nicht ueber die Zeichenkette.
  # Gemessen gegen 516b98dd, auf dem Bau-Server (Node 22.23.2), wo dieses Gate
  # laeuft — nicht auf AL.
  tests/guardian-change-reaches-child.smoke.mjs
  # EINE VERWALTER-EINSTELLUNG BLEIBT GEHALTEN, BIS SIE RAUS IST (1979c/d, P16).
  # Gemessen 1979b: ohne bekannten Schluessel wurde die Kalender-Liste weder
  # gesendet noch vorgemerkt — nach dem Lernen des Schluessels ging 0 raus, der
  # Verwalter sah sie als gesetzt. Und ein `dev:`-Merker mit „keine Liste"
  # (`null`) sendete 0 und raeumte den Merker. Jetzt merkt der Sende-Weg selbst
  # vor, der Warte-Hinweis zaehlt die vorgemerkten Geraete mit, und ein Merker
  # geht erst, wenn alles raus ist. Beide Richtungen (aufheben/enger stellen)
  # und der Zwei-Geraete-Fall; jeder Abschnitt beginnt im kaputten Zustand.
  # Rot gegen f9c95019 (22 Halte). 5 Mutanten je an IHREM Halt gefangen:
  # Warte-Zahl ohne Merker / „null" nicht gebaut / unvollstaendiger Bau raeumt
  # den Merker / Sende-Weg merkt nicht vor / gescheiterter POST nicht gehalten.
  tests/guardian-setting-held-until-sent.smoke.mjs
  # EIN PAKET, DAS DIESE FASSUNG NICHT ANWENDEN KANN, IST KEINE FAELSCHUNG
  # (1979f, P18, S13). Gemessen 1979b: jede Kind-App vor 1855a lehnte jede
  # Einstellung als `bad-signature` ab — nur in der Konsole, kein Wort beim Kind;
  # und ein Paket mit unbekanntem Wert stand im Verlauf, obwohl es nicht galt.
  # Jetzt: Format-Nummer + eingefrorener Kopf; neueres Format mit echtem Kopf und
  # unbekannter Wert/Kategorie werden gehalten (sicherer Zustand, keine Quittung,
  # kein Verlaufs-Eintrag), gefaelschter Kopf bleibt abgelehnt. Echte Pakete aus
  # der Outbox des Verwalters, echter `handleChildSettingsUpdate`.
  # Rot gegen f9c95019 (11 Halte). 5 Mutanten je an IHREM Halt gefangen:
  # Geraete-Liste des Kopfs ungeprueft / kein sicherer Zustand / Verlauf vor der
  # Uebernahme / Unbekanntes nicht gehalten / neueres Format als Absage.
  tests/guardian-setting-newer-format.smoke.mjs
  # WO DER ZUSTAND EINER SENDUNG STEHT (1979e/1979f, P16/P18, Cards 0.1.88 und
  # 0.1.89). Gemessen 1979b/1979n: der Verwalter hob eine Sperre auf, beim Kind
  # kam sie nicht an, und an der Stelle, an der er getippt hatte, aenderte sich
  # NICHTS — ein anderer Kasten sagte „wartet", nannte einen Grund, der in
  # jedem Lauf falsch war, und zaehlte das Geraet MIT Schluessel statt das ohne.
  # Eine beantwortete Bitte flog im Moment des Tippens aus dem Postfach.
  # Jetzt: die Marke haengt an der ZEILE (je Kategorie, nie je Geraet), „kein
  # Schluessel" und „nicht quittiert" sind EIN Zustand, die beantwortete Bitte
  # bleibt bis zur Quittung stehen, und der Satz beim Kind hat genau EINEN
  # Platz — am Kasten oder in der Banner-Zeile, gelesen an der Kategorie.
  # Die Liste der Kategorien mit Kasten wird gegen die echten Mounts in den
  # .tsx-Dateien gemessen, in beide Richtungen.
  # 90 Halte. 4 Mutanten je an IHREM Halt gefangen: Spanne aus der Marke
  # gestrichen / Merker aus der Kategorie-Antwort gestrichen / Raeumer liest MIT
  # Spanne (dann fliegt die frisch beantwortete Bitte im selben Atemzug weg) /
  # Leer-Listen-Riegel aus dem Raeumer gestrichen (dann raeumt der erste
  # Rendervorgang der Familien-Sicht jede beantwortete Karte weg).
  tests/guardian-delivery-marks.smoke.mjs
  # `format` ENTSCHEIDET, WELCHE PRUEFUNG LAEUFT — UND IST DAS EINE FELD, DAS
  # KEINE UNTERSCHRIFT DECKT (1979ai, S17). Gemessen: dasselbe Paket dreimal,
  # nur `format` im Rahmen verschieden (Wert-Unterschrift, versiegelter Wert und
  # Kopf byteweise gleich) — als `2` wird nichts uebernommen, als `1` und ohne
  # das Feld wird der Wert uebernommen UND quittiert. Heute unerreichbar
  # (GUARDIAN_SETTING_FORMAT ist 1, keine App sendet 2), und die Wert-
  # Unterschrift JETZT zu aendern hiesse jede unterwegs gehaltene Zustellung
  # ungueltig machen — der Bruch von 1855a. Darum steht die Regel an der
  # Konstante und dieser Halt wird rot, sobald jemand die Zahl anhebt, ohne sie
  # mitzunehmen. Mit Eichung: eine Ersatz-Funktion, die das Format ignoriert,
  # wird gefangen. Gegenprobe gefahren (Format auf 2 gesetzt -> rot).
  tests/guardian-setting-format-downgrade.smoke.mjs
  # WAS EIN VERWALTER SETZT, SIEHT JEDER VERWALTER — UEBER DAS KIND (1707,
  # S1/S13/S17/P16/R6). Zwei bestaetigte Verwalter konnten am Server alles gleich,
  # aber keiner sah, was der andere gesetzt hatte: Name, Einstellungen,
  # Kalender-Layer, Freigaben (gemessen 1707c/1707k). Das Kind haelt jetzt fest,
  # was es von Verwaltern uebernommen hat, und meldet es jedem verankerten
  # Verwalter-Geraet unterschrieben zurueck. Der Rueckfall waere doppelt still:
  # faellt die Pruefung, nimmt ein Verwalter einen gefaelschten Stand an; faellt
  # die Empfaenger-Wahl, geht der Name des Kindes an ein Geraet aus einer
  # unbelegten Liste.
  # Gegenproben vor dem Eintragen, je an IHREM Halt rot, danach byteweise
  # zurueck: Unterschrift nicht geprueft -> 7a+7d; rohe statt belegte
  # Geraete-Liste -> 2a+2b; Loesch-Notiz beim Uebernehmen ignoriert -> 6b;
  # `isMyChild` raus -> 8; LWW-Vergleich im Spiegel raus -> 5; Kind-Kennung im
  # Unterschriebenen nicht verglichen -> 7b; ueberholte gehaltene Zustellung
  # nicht geraeumt -> 6c; auch die NEUERE geraeumt -> 6d; Spiegel beim Verbinden
  # nicht geraeumt -> 8c; Lesefehler-Riegel raus -> 8a; weiter verknuepftes Kind
  # nicht behalten -> 8d; Freigaben beim Push nicht getilgt -> 8e; Meldungs-Zweig
  # beim Kind raus -> 10f+10h+10k; Nachreichen des Bestands-Profils raus -> 10d;
  # leere Antwort auf die Nachfrage raus -> 10b; gehaltenes Verwalter-Profil
  # nicht geprueft -> 10k; Unterwegs-Spanne raus -> 11b; Aenderungs-Ereignis der
  # Zustellungen raus -> 11a; Profil-Raeumen an der Meldung des Kindes raus ->
  # 12b; Zeitstempel im Profil-Paket (`sendChildProfileDelivery`) raus -> 12b;
  # auch neuere Zustellungen raeumen -> 6d+12e.
  tests/child-guardian-state.smoke.mjs
  tests/guardian-fsk-stale.smoke.mjs
  tests/guardian-anchors.smoke.mjs
  # DER ANKER GILT AUCH BEIM WIEDERHERSTELLEN (1628, S7/S17/R1). Der Eintrag
  #        darueber haelt den Anker-Satz selbst; dieser haelt den EINEN Weg zur
  #        Verwalter-Liste, der ihn bis 1628 nicht fragte. `applyRecoverState`
  #        (`auth/identity.ts`) schrieb `guardians` roh aus der `/recover`-
  #        Antwort — ein boesartiger Server trug damit eine FREMDE, nie bezeugte
  #        Kennung als Verwalter ein, und deren Zweitgeraet las die
  #        Kinderschutz-Meldung des Kindes im Klartext (gefahren, Tester
  #        1583d/1628). Alle anderen Wege (`auth_ok`, `child_linked`) fragten
  #        den Anker laengst; `setKindStatus` selbst prueft nichts.
  #        WARUM EIN EIGENER EINTRAG UND NICHT EINE ZEILE MEHR IM ANKER-LAUF:
  #        der misst das Modul, dieser die ENTSCHEIDUNG eines Aufrufers und ihre
  #        Wirkung bei den Lesern (`isRosterPeer`, `guardianRecipients`). Genau
  #        dazwischen lag die Luecke — ein gruener Anker-Lauf sagte 834 Tage
  #        lang nichts darueber.
  #        Der Lauf haelt BEIDE Richtungen, und das ist der Punkt: `guardians`
  #        schaltet frei (nur Bezeugtes), `is_child` sperrt (bedingungslos). Wer
  #        den ganzen Block hinter den Anker legt, entsperrt genau das Kind, das
  #        er schuetzen soll — das faengt Halt H3.
  #        Verlaesslichkeit: heil 12 von 12 gruen; 5 Mutanten je an IHREM Halt
  #        gefangen (Riegel zurueckgedreht / ganzer Block hinter den Anker /
  #        Riegel wirft alles weg / Anker nur als Tor / der Leser `isRosterPeer`
  #        fragt die Liste nicht mehr). Ein sechster muss GRUEN bleiben und tut
  #        es: interne Namen durchgaengig umbenannt — der Lauf fragt ueber die
  #        Wirkung, nicht ueber eine Zeichenkette.
  #        Gemessen gegen b5fba02a, auf dem Bau-Server (Node 22.23.2), wo dieses
  #        Gate laeuft — nicht auf AL: dort 5 von 5 gruen, der Rueckdreher 5 von
  #        5 rot.
  tests/recover-guardian-anchor.smoke.mjs
  # ANKER UEBER DAS ERSATZGERAET (1752, S17/R1). Der Eintrag darueber haelt den
  #        Riegel in `applyRecoverState` — der fragt den Anker, und der Anker
  #        eines Ersatz-Handys kommt im Umschlag des Verwalters. Stand darin die
  #        rohe Server-Liste, lieferte der Server beide Seiten der Schnittmenge.
  #        Dieser Lauf faehrt die ganze Kette mit echten Schluesseln und zwei
  #        getrennten Geraete-Speichern: fremde Kennung im zweiten Platz wird
  #        weder Anker noch Verwalter noch Empfaenger; ehrlich mit einem und mit
  #        zwei Verwaltern (Runde des Kindes, eigene Zustimmung, eigenes anderes
  #        Geraet) kommt jeder an. Dass die Karte die Server-Liste nicht roh
  #        weiterreichen KANN, haelt der Uebersetzer (`WitnessedGuardianIds`,
  #        Phase 0) — gemessen: `serverGuardianIds as string[]` in die Karte
  #        -> TS2322.
  #        Gegenproben vor dem Eintragen, je an IHREM Halt rot, danach byteweise
  #        zurueck: alles bezeugt -> 10 rot (K, W1, W7); nichts bezeugt -> 18;
  #        Runde als Quelle raus -> 7 (K, W3); Zustimmung nicht gemerkt -> W4;
  #        eigene entdeckte Geraete raus -> W5; Alias ohne Beweis angenommen ->
  #        W6; eigene Kennung raus -> 6. Heil 33 von 33 gruen.
  tests/child-replace-witness.smoke.mjs
  tests/account-key-cert.smoke.mjs
  # DER TIPP MUSS WIRKEN (1562, P14/P16). Der Eintrag darueber haelt die
  #        KRYPTO der Beglaubigungs-Kette; dieser haelt, dass sie beim Menschen
  #        ueberhaupt ankommt. Das eine sagt nichts ueber das andere — genau
  #        dazwischen lag 1562. Gebrochen war die GEGENRICHTUNG des
  #        Verwalter-Bypasses (`guardian-bypass-roster.smoke.mjs`, weiter
  #        unten): ein Fingerabdruck-Konto ohne
  #        Konto-Beglaubigung erreicht sein gesperrtes Kind (FSK 6) vom
  #        ZWEITgeraet nicht — und weil es bei FSK 6 kein `held` gibt, wird der
  #        Beitrag STILL verworfen. Der Verwalter schreibt vom PC, beim Kind
  #        kommt nichts an, keiner von beiden erfaehrt es.
  #        Aufloesen kann das der Mensch mit einem Tipp (`GuardianCertBanner`,
  #        seit 1562 app-weit statt nur in der Familien-Sicht). Der Tipp tat es
  #        gemessen NICHT: die Beglaubigung wurde erzeugt, der Hinweis
  #        verschwand — und die Liste ging weiter ohne Beweis hinaus, weil sie
  #        ihn aus dem GESPEICHERTEN Geraete-Eintrag liest und der erst beim
  #        naechsten App-Start neu gebaut wurde. Ein „erledigt", das keines war.
  #        Der Lauf misst darum den ZWISCHENSTAND mit (traegt der eigene
  #        Listen-Eintrag die Beglaubigung sofort?), nicht nur das Ergebnis:
  #        das Ergebnis ist auch ueber 726 und den Gruppen-Beleg herstellbar,
  #        und dann bliebe er gruen, waehrend dieser Weg gebrochen ist. Beide
  #        anderen Traeger sind im Lauf bewusst abgeschaltet.
  #        SEIT 1562o haelt er eine ZWEITE Sache: WEM der Hinweis ueberhaupt
  #        gilt. Die Bedingung verlangte verknuepfte Kinder — ein kinderloses
  #        Konto mit Zweitgeraet sah nie etwas, obwohl seit 1561 auch die
  #        Sende-Ziele am Beweis-Modus haengen und sein Zweitgeraet bei Anrufen
  #        still bleibt (1561e, Zeile H5: dort gibt es kein Netz). Sie liegt
  #        darum in `device-cert-hint.ts` statt in der Komponente — so ist sie
  #        ohne React pruefbar. Jede Vorbedingung einzeln, damit
  #        nicht eine den Ausfall der anderen zudeckt.
  #        VERLAESSLICHKEIT — gemessen, nicht geschaetzt. JEDE Zahl traegt den
  #        Stand, gegen den sie gilt: zwischen Messung und Auslieferung liegt die
  #        Zusammenfuehrung, und ein fremder Commit auf einem Modul des Laufs
  #        macht aus derselben Zahl eine Aussage ueber einen anderen Baum.
  #          gemessen gegen d652d4f6:
  #            heiler Baum                                  8 von 8 Laeufen gruen
  #            `announceSelfDevice()` heraus (Stand davor)   4 von 4 rot (5 Pruefungen)
  #            dieselbe Zeile VOR `saveStored` gezogen      4 von 4 rot (5 Pruefungen)
  #          gemessen gegen e0b80354:
  #            Kontakt-Fall heraus (Stand vor 1562o)        4 von 4 rot (1 Pruefung)
  #            Vorrang der beiden Faelle vertauscht         4 von 4 rot (1 Pruefung)
  #          WIEDERHOLT gegen 9a881643, weil der fremde Commit fd61df2b
  #          `device-roster-share.ts` angefasst hat (`peerProfilesFor` faechert
  #          seither nur noch den BELEGTEN Teil auf) — ein Modul, durch das
  #          dieser Lauf geht:
  #            heiler Baum                                  3 von 3 gruen
  #            `announceSelfDevice()` heraus                4 von 4 rot, DIESELBEN
  #                                                         5 Pruefungen
  #        Wiederholt wird dabei der MUTANT, nicht der gruene Lauf: dass es nach
  #        der Zusammenfuehrung noch gruen ist, misst der Deploy bei jedem Push
  #        ohnehin. Was er nie wiederherstellt, ist die andere Haelfte — dass der
  #        Lauf den Rueckfall auch FAENGT. Genau die kann eine fremde Aenderung
  #        still kippen, und dann bleibt alles gruen.
  #        Der zweite Mutant haelt die REIHENFOLGE, nicht nur das Vorhandensein
  #        des Aufrufs — vor dem Ablegen angekuendigt, baut der Eintrag ohne
  #        Beglaubigung, und der Ausfall ist derselbe. Der vierte haelt, dass ein
  #        Verwalter den SCHWEREREN Text behaelt (still verworfen schlaegt
  #        klingelt-nicht), statt in den Kontakt-Text zu rutschen.
  #        SEIT 1606j EIN DRITTER FALL, und er ist eine Reparatur an einer Zeile
  #        aus 1606f: die gemeinsame Gruppe war ein NETZ (der Gruppen-Beleg 1477
  #        trug das Zweitgeraet auch ohne Beglaubigung) und ist seit 1606f keines
  #        mehr — der Beleg verlangt jetzt die eigene Beglaubigung des handelnden
  #        Geraets. Ein Konto mit Gruppe, aber ohne Kinder und ohne Kontakte,
  #        fiel damit auf `"none"` durch: der Verlust war da, der Hinweis nicht
  #        (gemessen `beleg: false`, `hinweis: "none"` — genau der Ausfall ohne
  #        Wort, den **P14** verbietet). Gemessen gegen 753c2630: Gruppen-Fall
  #        heraus 4/4 rot (2 Pruefungen), Rangfolge verdreht 4/4 rot (1).
  #        DER ZWEITE IST DER WICHTIGERE: ohne ihn koennte jemand den Fall
  #        einbauen und dabei den KONTAKT-Text verdraengen, ohne dass etwas rot
  #        wird — der Hinweis staende da und benennte den falschen Verlust.
  #        NICHT festgenagelt ist, dass in dieser Lage kein Beleg mehr entsteht.
  #        Das ist der heutige Zustand und ein gemessener Preis; eine Zusicherung
  #        darauf wuerde beim Reparieren rot und den Deploy fuer alle aufhalten.
  #        SEIT 1657 EIN VIERTER TEIL: WEM der Hinweis gilt, wenn der Mensch ein
  #        KIND ist. `isChildAccount` sass als vierte Vorbedingung ganz oben und
  #        schnitt alle drei Faelle ab, obwohl sein Grund nur fuer einen traegt
  #        (ein Kind ist kein Verwalter). Ein Kind auf Android ist ein
  #        Fingerabdruck-Konto (834): sein Zweitgeraet fiel aus den Kreis-Zielen,
  #        und niemand sagte es ihm — waehrend der Erwachsene in derselben Lage
  #        seinen Hinweis bekam. Gemessen (1657, echte Module) ist das der
  #        EINZIGE Fall, der auf heutigem Code still ausfaellt UND nicht von
  #        selbst heilt: ein Software-Konto legt touch-frei nach
  #        (`initSpaceMemberDevices` beim Start, ebenso jeder Listen-Versand)
  #        und schweigt weiter zu Recht.
  #        Die Zeile `Kind-Konto: kein Hinweis` ist darum ERSETZT, nicht
  #        gestrichen — der Verwalter-Text bleibt dem Kind erspart, und genau das
  #        haelt jetzt eine eigene Zeile fest. Ohne sie koennte jemand
  #        `isChildAccount` ganz ausbauen und einem Kind erschiene „damit dein
  #        Kind deine anderen Geraete erkennt".
  #        VERLAESSLICHKEIT — gemessen gegen a5f8a233, jeder Mutant vorher im
  #        Baum nachgewiesen, und JEDER an SEINEM Halt (zwei Mutanten auf
  #        demselben Halt liessen den Rest unbelegt):
  #          heiler Baum                                 3 von 3 Laeufen gruen
  #          Stand VOR 1657 (Kind-Riegel wieder oben)    3 von 3 rot (3 Pruefungen:
  #                                                       Kontakt-, Kreis- und
  #                                                       Vorrang-Halt)
  #          `!isChildAccount()` am Verwalter-Fall raus  3 von 3 rot (2 Pruefungen:
  #                                                       Verwalter-Text und
  #                                                       Vorrang-Halt)
  #          Zweitgeraet-Vorbedingung heraus             3 rot, darunter der
  #                                                       Kind-Halt
  #          Touch-Vorbedingung heraus                   3 rot, darunter der
  #                                                       Kind-Halt
  #          Schluss-Rueckfall meldet statt zu schweigen 3 von 3 rot, darunter
  #                                                       der Kind-Halt
  #        UND EINER, DER GRUEN BLEIBEN MUSS: `isChildAccount` durchgehend
  #        umbenannt (reine Umbenennung, niemandem geht etwas kaputt) — 3 von 3
  #        gruen. Der Lauf fragt also nach dem VERHALTEN, nicht nach einem Namen;
  #        sonst hielte er beim naechsten Umbau den Deploy fuer alle auf, ohne
  #        dass etwas kaputt ist.
  #        GRUEN GESEHEN, WO DAS GATE LAEUFT: auf dem Bau-Server (Node v22.23.2,
  #        Basis a5f8a233) 3 von 3 gruen, und dort auch die Gegenprobe — der
  #        Mutant „Kind-Riegel wieder oben" wird auf DERSELBEN Laufzeit rot
  #        (3 Pruefungen). Ein Grün, das dort nicht auch rot werden kann, belegt
  #        nichts.
  #        SEIT 1657j AUCH DIE ZWEITE KIND-FORM. `isChildAccount` liest ZWEI
  #        (`is_child === true` ODER `accountType === "child"`, child-lock.ts);
  #        der Lauf setzte nur die erste, `accountType` kam darin 0-mal vor
  #        (Gegenprobe: `is_child` kam vor, die Suche greift also). Ungedeckt war
  #        nicht das Verhalten — der Pruefer hat beide gefahren und beide tragen
  #        (1657f) —, sondern der HALT: faellt die zweite Form spaeter aus
  #        `isChildAccount`, bliebe der Lauf gruen.
  #        JEDE der drei neuen Zeilen setzt `kinder: true` DAZU, und das ist der
  #        Punkt. Ohne verknuepfte Kinder haengt das Ergebnis gar nicht an
  #        `isChildAccount`, und die Zeile waere trivial wahr: gemessen blieb
  #        `fall({ kontakte: true, kindKonto: "child" }) === "contacts"` gruen,
  #        auch als die zweite Form ganz heraus war. Erst mit `kinder: true`
  #        faellt der Verwalter-Text weg oder eben nicht.
  #        Gemessen gegen 0f4c7d81, jeder Mutant vorher im Baum nachgewiesen:
  #          zweite Form aus `isChildAccount` heraus   3 von 3 rot, an ALLEN drei
  #                                                     neuen Halten
  #          Vergleich aufgeweicht (`!!id.accountType`
  #          statt `=== "child"`)                      3 von 3 rot, an der
  #                                                     Gegenprobe-Zeile
  #          heiler Baum                               gruen
  #        Die Gegenprobe (`accountType: "adult"` ist KEIN Kind) nagelt den
  #        genauen Vergleich fest — ohne sie waere „`accountType` ist ueberhaupt
  #        gesetzt" genauso gruen, und aus einem Erwachsenen mit gesetztem Feld
  #        wuerde still ein Kind.
  #        SEIT 1657s EIN FUENFTER TEIL: EIN GERAET ALLEIN GENUEGT NICHT.
  #        An dieser einen Eigenschaft haengen seit 1657n DREI Oberflaechen-Texte
  #        (`guardianCert.bannerBody`, `contactsBody`, `groupsBody` — „Bestaetige
  #        jedes deiner Geraete einmal"). Gemessen war sie (Pruefer 1657m/q,
  #        Developer 1657n), gehalten von KEINEM Lauf: die Abschnitte davor
  #        fahren die Verfassung, in der beide beglaubigt sind. Eine spaetere
  #        Lockerung haette alle drei Texte still falsch gemacht (1657q).
  #        BEIDE HAELFTEN, weil sie an verschiedenen Stellen fallen: „nur das
  #        Zweitgeraet" am fehlenden `rosterAttestation` bzw. am Anker (Glied
  #        1+2), „nur das Erstgeraet" am Eintrag des Zweitgeraets (Glied 4).
  #        Die Positiv-Kontrolle (beide -> traegt) steht daneben, sonst waere der
  #        Abschnitt auch dann gruen, wenn gar nichts mehr ginge.
  #        VERLAESSLICHKEIT — gemessen gegen acc4d813, je 3 Laeufe, jeder Mutant
  #        vorher im Baum nachgewiesen:
  #          Filter + Glied 4 zusammen heraus   3/3 rot, an „nur das ERSTgeraet"
  #          Filter + Glied 4 + Kette heraus    3/3 rot, an BEIDEN neuen Halten
  #          heiler Baum                        3/3 gruen
  #        ⚠️ KEIN EIN-ZEILEN-MUTANT ERREICHT DIE NEUEN HALTE — und diese Zeile
  #        sagt AUSDRUECKLICH nichts ueber den ganzen Lauf. Genau daran ist ihre
  #        erste Fassung gescheitert: dort stand „nur `attestableDevices` ->
  #        gruen", und das las sich als Aussage ueber den Lauf. Gemessen ist der
  #        Lauf dabei ROT (Befund des Pruefers, 1657v, gegen 27afe316; von mir
  #        gegen b9d6a508 nachgemessen, 3/3; vom Pruefer nochmals gegen
  #        e8879997 bestaetigt, 1657y). Die Basis steht hier ausgeschrieben,
  #        weil genau diese Zeile sie zuerst falsch trug — sie schrieb mir die
  #        Basis des Pruefers zu, waehrend Lauf-Kopf und Card die richtige
  #        nannten:
  #          nur `attestableDevices`  Lauf 2 ROT — aber an ALTEN Halten („die
  #                                   Liste geht ohne Beweis hinaus",
  #                                   „abgebrochener Touch"); an den neuen: 0
  #          nur Glied 4              Lauf gruen; an den neuen: 0
  #          nur die Kette            Lauf gruen; an den neuen: 0
  #        Der Anspruch gilt also je HALT, nicht je Lauf. Wer ihn als Lauf-Aussage
  #        liest und mit `attestableDevices` anfaengt, bekommt Rot und schliesst
  #        daraus entweder „der Kommentar ist falsch" oder — schlimmer — „der neue
  #        Halt ist doch ein-zeilen-empfindlich". Beides waere verkehrt.
  #        UND ES IST EINE GUTE NACHRICHT, keine schlechte: „kein Ein-Zeilen-
  #        Mutant" liest sich wie „diese Zeilen sind ungedeckt". Sie sind es
  #        nicht — `attestableDevices` ist von aelteren Halten im SELBEN Lauf
  #        gedeckt. Wer sie ausbaut, merkt es.
  #        Fuer die NEUEN Halte gilt: erst Filter + Glied 4 zusammen -> rot am
  #        „nur das ERSTgeraet"-Halt, alle drei -> rot an beiden. Das ist eine
  #        Eigenschaft des CODES (doppelt verriegelt), keine Schwaeche der Halte —
  #        wer SIE nachmisst, muss die Zeilen ZUSAMMEN herausnehmen.
  tests/guardian-cert-reaches-child.smoke.mjs
  tests/guardian-roster-binding.smoke.mjs
  # BEGLAUBIGUNG DER GETEILTEN GERAETE-LISTE (1500). An dieser Liste haengt, wen
  #        die App fuer dieselbe Person haelt — und daran wiederum Berechtigungen
  #        quer durch Aufgaben, Familie, Anrufe und Freigaben. Zweimal gemessen
  #        durchlaessig: ein fremdes Geraet in die eigene Liste kopieren (1414bn)
  #        und die ECHTE Liste ueber die eigene Leitung weiterreichen
  #        (1477x/1501d). Beides bricht LEISE — die Unterschriften gehen auf, die
  #        Liste sieht heil aus, nur die Person dahinter ist eine andere.
  #        Der Lauf haelt zugleich die GEGENRICHTUNG: eine Liste ohne
  #        Beglaubigung (Alt-Fassung, Fingerabdruck-Konto vor seinem
  #        Einrichtungs-Moment) muss weiter angenommen werden — ein Riegel, der
  #        den ehrlichen Weg mitnimmt, waere kein Ergebnis, sondern ein
  #        getauschtes Loch. Verlaesslichkeit siehe Kopf der Datei: 12/12 gruen
  #        am heilen Baum, 3 rot ohne den Anker.
  tests/contact-roster-attestation.smoke.mjs
  # VERWALTER-BYPASS UEBER DIE GETEILTE LISTE (1501, R2). `isSenderMyGuardian`
  #        loest die eine Ausnahme aus, bei der Geteiltes OHNE Rueckfrage sofort
  #        hineingeht — auch bei einem gesperrten Kind (FSK 6), das gar keine
  #        Rueckfrage beantworten koennte. Wer ihn bekommt, steht im geschuetzten
  #        Bereich eines Minderjaehrigen. Gemessen in 1501d war er ueber DREI
  #        Wege offen: das Verwalter-Geraet in die eigene Liste schreiben, die
  #        echte Verwalter-Liste weiterreichen, und der erschlichene
  #        Konto-Schluessel. Alle drei ueber den Personen-Index, alle drei ohne
  #        eine einzige gefaelschte Unterschrift.
  #        Der Eintrag daneben (1500) haelt den UNTERBAU — dass die Liste einen
  #        Beweis traegt. Dieser haelt, dass DIESE Zeile ihn auch benutzt; das
  #        eine sagt nichts ueber das andere, und genau dazwischen lag 1501.
  #        Er haelt zugleich die GEGENRICHTUNG: der ehrliche Verwalter muss am
  #        Erst- UND am Zweitgeraet durchkommen, sonst erreicht ein Kind seinen
  #        Verwalter nicht mehr — ein Riegel, der das mitnimmt, waere kein
  #        Ergebnis, sondern ein getauschtes Loch.
  #        WAS DEN BYPASS AM ENDE HAELT, ist nicht der Beweis selbst, sondern
  #        der Filter JE GERAET in `person-identity.ts`: die Liste des
  #        Angreifers IST beglaubigt — fuer SEINE Geraete —, und das
  #        Verwalter-Geraet liegt unbeglaubigt daneben im selben Eintrag. Auf
  #        die ganze Liste gelockert, oeffnet der Bypass wieder (Befund 1501k).
  #        Verlaesslichkeit siehe Kopf der Datei: 12/12 gruen am heilen Baum;
  #        :201 zurueck auf `isSenderAccountBound` 4/4 rot (14 Pruefungen),
  #        Anker heraus 4/4 rot (6), Filter gelockert 4/4 rot (6), 726 heraus
  #        4/4 rot (3, haelt die Gegenrichtung), 693 zurueck 4/4 rot (2).
  #        ZWEI Restflaechen stehen im Kopf der Datei und sind hier NICHT
  #        gedeckt. Die erste (auswaerts, Sende-Ziele) haelt seit 1561 der
  #        Eintrag DARUNTER; die zweite (ehrlicher Verwalter ohne Beglaubigung
  #        und ohne 726) ist weiter offen und hat ihr eigenes Deckblatt (1562).
  #        Wer den Lauf gruen sieht, hat die zweite nicht mitgeprueft.
  tests/guardian-bypass-roster.smoke.mjs
  # SENDE-ZIELE AUS DEM BEHAUPTBAREN INDEX (1561, S13/R2). Die Gegenrichtung des
  #        Eintrags darueber, und eine eigene Klasse. Einwaerts fragt seit 1500b
  #        jede Pruefstelle den Beweis-Modus; AUSWAERTS fragte niemand. Der volle
  #        Personen-Index vereinigt weiter ueber die behauptbare Kontakt-Liste —
  #        das ist Absicht (Anzeige/Zuordnung) —, aber an ihm hingen auch
  #        SENDE-ZIELE: wer sich hineinvereinigt, wurde Empfaenger, ohne dass an
  #        dieser Stelle je eine Berechtigung gefragt wurde.
  #        Gemessen (1561e) an SECHS Stellen ueber sechs Verfassungen, jede in
  #        jeder Angriffs-Verfassung offen: Familien-Belohnung, die
  #        VERWALTER-LISTE eines Kindes (R2), Gruppen-Klingeln, Klingel-Abbruch,
  #        Nachliefern des Aufgaben-Pakets, 1:1-Anruf — und ueber
  #        `message-fanout` damit auch jede Nachricht und jede Datei. Beim
  #        Gruppen-Anruf blieb es nicht beim Klingeln: die Ziele wandern in die
  #        Raum-Allowlist des Servers, der Fremde DURFTE beitreten, bekam den
  #        Anruf-Schluessel und sah die Teilnehmer-Liste.
  #        Der Lauf haelt BEIDE Haelften. Die Zeilen: die sechs Stellen plus die
  #        siebte, die den Index gar nicht anfasst (`resolveCallTargets` las die
  #        ROHE Roster-Liste daneben — `provenOnly` aenderte dort nichts; ein
  #        Riegel nur am Index laesst sie offen). Und die BAUFORM: Abschnitt 6
  #        zaehlt jede Tuer zum Behauptbaren im ganzen src-Baum gegen eine
  #        benannte Liste, damit eine ACHTE Stelle nicht mehr aus Versehen
  #        falsch fragen kann (S12/A20). Drei Stellen stehen dort ausdruecklich
  #        als RESTFLAECHE (gelesen, nicht gemessen) — sie sind damit benannt,
  #        nicht abgehakt.
  #        Er haelt zugleich die GEGENRICHTUNG: der Anker faellt nie weg (was
  #        ein Nutzer adressiert hat, bleibt adressiert, P16), und das EHRLICHE
  #        Verwalter-Zweitgeraet steht mit beglaubigter Liste ueberall im Ziel.
  #        Was die Enge OHNE Beglaubigung kostet, ist gemessen und gehoert nach
  #        1562 — hier bewusst NICHT festgenagelt, eine Zeile auf den heutigen
  #        Zustand wuerde beim Reparieren rot und den Deploy aufhalten.
  #        Verlaesslichkeit siehe Kopf der Datei: 8/8 gruen am heilen Baum;
  #        Beglaubigungs-Filter der rohen Liste weg 4/4 rot (2 Pruefungen),
  #        Empfaenger-Tuer baut den vollen Index 4/4 rot (14), Nachliefern
  #        zurueck auf den vollen Index 4/4 rot (4), Anruf-Fan-out liest die
  #        rohe Liste daneben 4/4 rot (3), neue Tuer in nicht gelisteter Datei
  #        4/4 rot (1), Erlaubnis mit falscher Anzahl 4/4 rot (1), und
  #        `message-fanout` auf den WEITEN Satz umgelenkt 4/4 rot (2). Die
  #        vorletzten beiden sind die Gegenprobe auf die Bauform-Haelfte: ohne
  #        sie koennte Abschnitt 6 gruen bleiben, waehrend er nichts mehr haelt.
  #        Der letzte kam mit 1561p dazu und ist der Grund fuer die dritte Tuer:
  #        `resolveAllKnownRooms` reicht den weiten Satz FERTIG heraus, sodass
  #        ein neuer Aufrufer keine der gezaehlten Tueren mehr anfassen muss —
  #        dieser Mutant lenkte jede 1:1-Nachricht und jede Datei zurueck auf
  #        den behauptbaren Satz (im Sende-Lauf ging der Text nachweislich an
  #        den Angreifer) und der Eintrag blieb VOLLSTAENDIG GRUEN.
  #        Mit 1561t dazu: `peerProfilesFor` zurueck auf die rohe Liste 4/4 rot
  #        (2 Pruefungen). Nicht jede Nutzlast ist eine Nachricht — dort ging
  #        der Name hinaus, den ich privat fuer das Geraet eines DRITTEN
  #        vergeben habe, an einen Kontakt, der dessen Kennung ohne jedes
  #        Zertifikat in seine eigene Liste geschrieben hatte. Die Zusage stand
  #        als Kommentar ueber der Funktion, bevor sie hielt.
  #        Mit 1561aa (Gegenmessen des Testers) kamen vier weitere dazu, je 4/4
  #        rot: neue Sende-Stelle ueber `getAllContactRosters` (1), ueber den
  #        rohen Speicher (1), ein neuer Export in der Heimat-Datei (1), ein
  #        roher Zugang ohne Tuer (2). Der erste davon ist der Anlass: der
  #        Tester hat mit DIESEM Eintrag eine vierte Tuer gruen durchgefahren —
  #        derselbe rohe Inhalt, nur fuer alle Kontakte auf einmal. Seither
  #        zaehlt der Eintrag nicht nur Zugaenge, sondern nagelt das INVENTAR
  #        der Heimat-Datei fest: ein neuer Export wird rot, bis ihn jemand
  #        einordnet. Eine Aufzaehlung ist sonst so vollstaendig wie der Tag,
  #        an dem sie geschrieben wurde.
  #        Mit 1561ag noch eine Ebene tiefer: die Erhebung der Exporte haengt
  #        nicht mehr an der SCHREIBWEISE. Sie las erst `^export function` und
  #        war blind fuer `export const rawDevicesOf = (id) => …` — gemessen
  #        vom Tester, derselbe Zugang, nur anders geschrieben, blieb gruen.
  #        Jetzt kommt die Liste aus dem Modul-Namensraum; fuenf Schreibweisen
  #        gemessen (const, function, class, let, weitergereicht), jede 4/4 rot.
  #        `class` und der weitergereichte Export standen auf keiner Liste, die
  #        sich haette schreiben lassen — genau darum ist der Namensraum die
  #        Erhebung und kein weiteres Muster.
  #        Mit 1561aj dieselbe Drehung eine Tuer weiter: die Namens-Tueren
  #        wurden als AUFRUF-Text gesucht und waren damit blind fuer einen
  #        aliasierten Import, eine Zwischendatei und deren Aufrufer (gemessen).
  #        Gesucht wird jetzt der WEG — die Import-Anweisung, ohne die ein Modul
  #        in ESM gar nicht hereinkommt; wie die Bindung heisst, ist egal.
  #        Neun Formen gemessen, je 4/4 rot, davon zwei als Gegenprobe. Dabei
  #        auch eine Tuer in einer Datei mit NUL-Byte: die faellt aus jeder
  #        baumweiten `rg`-Trefferliste STILL heraus, dieser Lauf sieht sie
  #        (er liest die Dateien selbst statt zu greppen).
  #        Mit 1561al noch eine Ebene: die Import-Erhebung war immer noch ein
  #        handgeschriebenes Muster und damit blind fuer `import Helper, { … }`.
  #        Der Riegel zerlegt TypeScript seither nicht mehr selbst, sondern
  #        fragt `ts.createSourceFile` — den Parser, den dieser Baum ohnehin
  #        benutzt (`typescript` ist bestehende devDependency, keine neue
  #        Abhaengigkeit). Beim Umbau selbst gefunden und mitgefasst: eine
  #        Weiterreichung OHNE `from` wusch die Tuer, sodass der AUFRUFER
  #        unsichtbar blieb. Was der Graph NICHT fasst, steht als benannte
  #        Restflaeche im Kopf: er folgt Namen, nicht Werten.
  #        Mit 1561aq ist auch das zu: der Riegel bewacht jetzt die ERLAUBNIS-
  #        GRENZE. Wer eine Tuer erreicht und selbst etwas exportiert, ordnet
  #        diesen Export ein — selbst eine Tuer (dann werden seine Aufrufer
  #        gezaehlt) oder mit einem Satz, warum bei ihm nichts durchgeht. Anlass
  #        war ein Fall im Baum: `allowedCallRooms` gab die Raeume roh heraus,
  #        drei Aufrufer standen in keiner Liste. Der Tuer-Besitz pflanzt sich
  #        dabei auch ueber PRIVATE Hilfsfunktionen fort — das brachte fuenf
  #        weitere Exporte zum Vorschein. Die Zusage im Kopf ist entsprechend
  #        geschrumpft: kein Allsatz mehr, sondern was er wirklich leistet.
  #        Mit 1561as die letzte Naht — und sie lag nicht an einer Schreibweise,
  #        sondern an der ART der Tuer (Befund des CEO). Die Fortpflanzung von
  #        1561aq setzte auf NAMEN auf, also begann der Tuer-Besitz bei einer
  #        MUSTER-Tuer nirgends: `provenOnly: false` ist ein Argument-Wert, der
  #        rohe Speicher-Schluessel eine Zeichenkette, daran kann kein Import
  #        binden. Gemessen: eine Huelle in `menschen.ts` ueber die PRIVATE
  #        Stelle mit `provenOnly: false` plus ein Aufrufer blieb 4/4 GRUEN,
  #        dieselbe Huelle an einer Modul-Tuer war rot. Der Besitz beginnt jetzt
  #        bei der Deklaration, in deren Text das Muster steht — sechs Exporte
  #        wurden dadurch ueberhaupt erst sichtbar, zwei davon als eigene Arten
  #        (`faltung`: der Satz entscheidet nur die Gruppierung; `sperre`: der
  #        rohe Schluessel steht in einer Sperr-Liste, um ABGEWIESEN zu werden).
  #        Zugleich die alte GRENZE-Begruendung fuer `buildPersonIndex` ersetzt:
  #        sie behauptete, ohne `provenOnly: false` hinzuschreiben komme niemand
  #        an den rohen Satz — widerlegt von jedem Aufrufer von
  #        `loadMenschenEntries`. Sie nannte die Zusage, um die es geht, und eine
  #        Zeile, die eine Zusage NENNT, ist kein Beleg fuer sie.
  #        Gemessen gegen c680053a: gesund 8/8 gruen, fuenf Mutanten je rot an
  #        drei verschiedenen Halten, und einer absichtlich GRUEN GEBLIEBEN —
  #        die durchgehende Umbenennung des Helfers, damit der Eintrag nicht bei
  #        fremden Umbauten falsch rot wird.
  tests/delivery-targets.smoke.mjs
  # DIE SCHREIB-SEITE DESSELBEN INDEX (1606, S12/S17). Die andere Wand des
  #        Raums, den der Eintrag darueber deckt — und der Grund, warum der eine
  #        den anderen nicht ersetzt. 1561 bewacht, WER den behauptbaren Satz
  #        LESEN darf; sechs Sende-Stellen sind darueber gemessen zu. Wer in den
  #        Beweis-Index SCHREIBT, kam an dieser Wand nie vorbei: drei exportierte
  #        Tueren nahmen eine bloße Behauptung entgegen —
  #        `registerFamilyVerbund(groups)`, `registerProvenKinship(a,b)` (darueber
  #        stand „NUR nach bestandener Pruefung aufrufen": ein Kommentar, kein
  #        Riegel) und `saveContactRoster(…, attestedIds)`.
  #        GEMESSEN (Befund des Testers 1561af, in 1606 nachgestellt): EIN Aufruf
  #        mit `[[fremd, verwalter]]` stellte den Fremden in Belohnung,
  #        Verwalter-Liste, Klingeln, Klingel-Abbruch und 1:1-Anruf, und
  #        `isSenderAccountProven` sagte ja — waehrend der Roster-Speicher ihn
  #        gar nicht kannte (0 Eintraege). Ueber `saveContactRoster` dasselbe
  #        Bild mit frei erfundener Beglaubigung, ohne eine einzige Unterschrift.
  #        Der Eintrag darueber blieb dabei VOLLSTAENDIG GRUEN, und das war
  #        richtig: an seiner Wand passierte nichts.
  #        DIE ZUSICHERUNG: ein Eingang in den Beweis-Index nimmt vom Aufrufer
  #        nie entgegen, WER zu wem gehoert. Er nimmt einen Beleg und rechnet ihn
  #        selbst nach (Gruppen-Beleg), oder er fragt den eigenen Server und
  #        schreibt dessen Antwort (Familien-Verbund), oder er rechnet die
  #        Beglaubigung beim Ablegen selbst auf (Geraete-Liste). Wer nur eine
  #        Kennung nennt, stellt eine FRAGE — bei 403 entsteht nichts.
  #        Er haelt zugleich die GEGENRICHTUNG (**P16**): durch alle drei Tueren
  #        muss der ehrliche Verwalter am Zweitgeraet weiter schreiben, und in
  #        jeder Verfassung wird das daneben abgelesen.
  #        DAS LOCH RUTSCHTE DABEI EINE EBENE TIEFER, und das gehoert hierher,
  #        weil es die Bauform erklaert (1606d, wieder der Tester): die drei
  #        Setzer waren weg, aber die verbliebene Tuer nahm die Kennung des
  #        HANDELNDEN als Argument — „von der Leitung", so stand es im Kommentar.
  #        Ein neues Modul, das sie aus dem UMSCHLAG nahm, schrieb sie
  #        unveraendert hinein; dieser Lauf blieb gruen, weil er die Tueren
  #        zaehlt und sie richtig aufruft. Seit 1606f nimmt
  #        `absorbGroupActorProof` nur noch das PAKET: der Handelnde steht darin,
  #        bringt seine eigene Beglaubigung mit und wird aus seinem
  #        Geraete-Schluessel abgeleitet. Damit gilt scharf: jede Kennung ist
  #        eine FRAGE oder wird NACHGERECHNET, hingeschrieben wird keine.
  #        DER DRITTE EINGANG WAR GAR KEINE TUER (1606i). Der Tester hat nicht
  #        nach Funktionen gesucht, sondern die EINGAENGE des Index abgezaehlt —
  #        es sind drei, und der dritte ist ein localStorage-Schluessel. Der
  #        Beleg der Geraete-Liste wurde beim Ablegen geprueft und danach
  #        WEGGEWORFEN; auf der Platte stand nur sein SCHLUSS. Wer den Schluessel
  #        roh schreibt, brauchte keine der bewachten Funktionen. Die zwei
  #        Nachbarn sind FLUECHTIG — dort ueberlebt kein Schluss seinen Beweis.
  #        Seit 1606m liegt beim Roster das Beweismaterial auf der Platte, und
  #        der Schluss entsteht fluechtig daneben (`verifyStoredAttestations`,
  #        einmal je Sitzung).
  #        Verlaesslichkeit siehe Kopf der Datei, gemessen gegen b311c21f: 8/8
  #        gruen am heilen Baum; ausgefallener Umlauf gilt als Antwort 4/4 rot
  #        (4 Pruefungen), Antwort-Status nicht gelesen 4/4 rot (3), `token &&`
  #        vor dem Nachfassen 4/4 rot (2), Merker vor dem `await` 4/4 rot (4),
  #        Kontowechsel raeumt den Merker nicht 4/4 rot (1), Rueckfall feuert
  #        auch bei 403 4/4 rot (6), Beleg-Pruefung heraus 4/4 rot (6), Glied 3
  #        heraus 4/4 rot (5), Glied 4 heraus 4/4 rot (1), kanonische Form ohne
  #        den Handelnden 4/4 rot (2), der Handelnde wieder als Argument 4/4 rot
  #        (1), `saveContactRoster` glaubt der Liste 4/4 rot (3), der SCHLUSS
  #        wieder von der Platte 4/4 rot (4), das Nachrechnen glaubt dem Beleg
  #        4/4 rot (3), Geraete-Beglaubigung nicht aufbewahrt 4/4 rot (2), ein
  #        Setzer unter ANDEREM Namen zurueck 4/4 rot (3), Zurueckspielen der
  #        Listen wieder erlaubt 4/4 rot (2). Einer bleibt ABSICHTLICH gruen:
  #        eine reine Umbenennung modul-privater Namen, 0/4.
  #        ZWEI SIND NICHT GEZAEHLT, WEIL SIE NICHTS AENDERN — und der zweite
  #        sagt etwas Gutes ueber die Bauform: den Beleg auch OHNE bestandene
  #        Pruefung abzulegen bleibt gruen, weil er beim LESEN ohnehin
  #        nachgerechnet wird. Die Zusicherung haengt an der Lese-Seite, nicht
  #        daran, dass die Schreib-Seite sorgfaeltig war.
  #        DREI DAVON WAREN BEIM ERSTEN ANLAUF GRUEN, obwohl der Fall schon
  #        dastand — er erreichte die gemeinte Zeile nicht (Gruppen-Schranke
  #        davor, Paket schon an der Form gescheitert, Schaden gar nicht
  #        hergestellt). Wer eine Zeile fuer ueberfluessig haelt, weil sein
  #        Mutant gruen bleibt, hat vielleicht bloss den Fall nicht, der ihren
  #        Schaden erzeugt.
  #        DIE GEGENRICHTUNG IST TEUER BEZAHLT: zwei der Mutanten sind echte,
  #        LIVE ausgelieferte Fehler gewesen (1606e) — ohne Sitzungs-Token wurde
  #        gar nicht mehr unterschrieben, und der Sitzungs-Merker verbuchte einen
  #        Versuch statt einer Antwort, sodass EIN Netzfehler den Verbund fuer
  #        die ganze Sitzung kostete. Beide waren gruen an einem Lauf, der nur
  #        die Angriffs-Seite fuhr (**P16**).
  #        RESTFLAECHE, benannt und NICHT gedeckt: der Tauri-Speicher-Spiegel
  #        (`storage-mirror-boot.ts`) schreibt beim Wiederherstellen alle
  #        localStorage-Schluessel zurueck, auch die Geraete-Listen. Er spielt
  #        den EIGENEN frueheren Stand dieses Geraets zurueck, nicht ein fremdes
  #        Paket — gelesen, nicht gefahren (**A17**), eigenes Deckblatt 1614.
  tests/proven-index-writes.smoke.mjs
  # KONTO-ANKER AUS DEM KOPPEL-PAYLOAD (1559, S17). Dieselbe Frage wie die zwei
  #        Eintraege darueber, nur an der anderen Wurzel: WEN haelt die App fuer
  #        dieselbe Person. 1500 hat die geteilte Geraete-Liste zugemacht; der
  #        Anker wird aber auch beim ERST-KOPPELN gebunden (QR, Kurzcode,
  #        Teilen-Link, Kontakt-Anfrage, Sym-Pairing, contact_reverse), und dort
  #        stand er ungeprueft im Payload — ein Feld, das die Gegenseite frei
  #        setzt. Wer einen fremden Konto-Schluessel in seinen eigenen Code
  #        schrieb, wurde beim Opfer mit dessen Eigentuemerin zu EINER Person
  #        (gemessen 1500o). Es bricht LEISE: der Kontakt entsteht normal, die
  #        Geraete-Signaturen gehen auf, nur die Person dahinter ist eine andere.
  #        DIE ZWEI GLIEDER SIND BEIDE TRAGEND, und jedes sieht einzeln aus wie
  #        eine Pruefung: eine Beglaubigung ist eine Unterschrift ueber einen
  #        oeffentlichen Wert (jeder kann einen FREMDEN Konto-Schluessel
  #        beglaubigen), eine Geraete-Bindung eine Aussage ueber eine
  #        oeffentliche Kennung (jeder kann fuer ein FREMDES Geraet einstehen).
  #        Wer eines fuer doppelt haelt und ausbaut, macht den Angriff wieder auf.
  #        Der Lauf haelt zugleich die GEGENRICHTUNG: der ehrliche Weg koppelt
  #        weiter (alle Eingaenge und das Zweitgeraet), und ein Payload ohne
  #        Nachweise faellt nicht durch — er bindet nur keinen Anker.
  #        Verlaesslichkeit siehe Kopf der Datei: 12/12 gruen am heilen Baum;
  #        Glied 3 weg 4/4 rot (2), Glied 2 weg 4/4 rot (2), ganze Pruefung weg
  #        4/4 rot (8), Beleg-Bedingung im Personen-Index weg 4/4 rot (1),
  #        Speicher-Tuer weg 4/4 rot (2), Absender ohne Nachweise 4/4 rot (8),
  #        Zwischenlager verliert die Geraete-Bindung 4/4 rot (2), Payload ueber
  #        die Server-Schranke 4/4 rot (1), neunte Anlege-Stelle schreibt roh
  #        4/4 rot (1).
  #        ER HAELT AUCH DIE GROESSE: der Server nimmt einen Koppel-Payload nur
  #        bis 4096 Zeichen an (vier Stellen — Kurzcode, Sym-Pairing,
  #        Kontakt-Anfrage, Empfehlung), und 1559 macht ihn um ~300 groesser.
  #        Gemessen 1560 von 4096 mit realistischem Signal-Bundle; reisst die
  #        Schranke spaeter, bricht nicht der Anker, sondern das KOPPELN auf
  #        allen vier Wegen zugleich.
  tests/pairing-account-key-proof.smoke.mjs
  # DIE ZUSTELL-TUER UND IHRE SORTEN-TABELLE (1661, S12/A20). `delivery-targets.smoke.mjs`
  #        bewacht EINE der fuenf Fragen, die eine Sendung beantwortet
  #        („wer bekommt es") — und die ist als TUER gebaut, darum von sieben
  #        Sende-Stellen auf eine gefallen und bei einer geblieben. Die vier
  #        anderen waren LISTEN und sind gewachsen (Weck-Sorten 7 -> 12) oder
  #        auseinandergelaufen: Termin und Aufgabe stehen im Menue nebeneinander
  #        und sind in drei von fuenf Spalten verschieden. Dieselben Menschen
  #        haben beides geschrieben; der Unterschied liegt an der Bauform.
  #        DIE ZUSICHERUNG: eine Sorte, die nicht ALLE fuenf Spalten deklariert,
  #        kommt gar nicht erst durch. Der Riegel dafuer ist der Uebersetzer
  #        (`Record<DeliveryKind, DeliveryRule>`, keine Spalte optional) und
  #        nicht dieser Lauf — gemessen: fehlende Zeile, fehlende Spalte und
  #        neue Sorte ohne Zeile sind je tsc-ROT, der heile Stand gruen, eine
  #        durchgehende Umbenennung bleibt gruen.
  #        WOFUER DANN DIESER LAUF: fuer die Stelle, an der der Uebersetzer
  #        BLIND ist. `why: ""` erfuellt `string` tadellos und ist trotzdem
  #        genau das „geht nicht" ohne Grund, das **P14** verbietet — gemessen
  #        tsc GRUEN, hier ROT. Dazu die Spalten selbst: dass die Ziel-Menge aus
  #        der ZEILE kommt (echte P-256-Schluessel, echte beglaubigte
  #        Geraete-Liste, mit Gegenprobe dass das Zweitgeraet erreichbar IST),
  #        und dass die REIHENFOLGE aus der Zeile kommt und nicht vom Aufrufer —
  #        vormerken vor oder nach dem Senden, spiegeln vor dem Senden, wecken
  #        nur der nicht erreichten.
  #        WAS ER NICHT KANN, und das gehoert dazu: er sagt NICHTS darueber, ob
  #        die App diese Tuer benutzt — er misst, dass sie richtig ANTWORTET.
  #        Das ist die Zusage des Laufs `delivery-pipeline-wired.smoke.mjs`
  #        (BEIM NAMEN genannt, nicht als „der Eintrag darunter"): die dort
  #        aufgezaehlten Sorten gehen durch die Tuer, und die Ziel-Mengen haben
  #        sich dabei nicht verschoben. WELCHE das sind, steht in seiner Tabelle
  #        `STELLEN` und NICHT hier — die Menge waechst mit jedem Umhaenge-
  #        Schritt (1661b/c/d/m), eine Aufzaehlung an dieser Stelle waere beim
  #        naechsten still falsch (1661l). Ein zweiter Weg hinaus ist weiter
  #        offen: solange die tieferliegenden Sende-Funktionen von ueberall
  #        erreichbar sind, ist die Tuer eine Bitte und kein Riegel (Schritt E).
  #        UND SIE SCHWEIGT NICHT, WO SIE NICHT TRAEGT: eine Sorte, die diese
  #        Tuer nicht nimmt (`server-relay`, das Haus — es liegt in 1646), WIRFT.
  #        Ohne das liefe der Aufruf durch, faende null Ziele und meldete „nicht
  #        zugestellt" — ununterscheidbar von einem echten Fehlschlag, und genau
  #        diese Sorte Schweigen hat 1641 zwei Dutzend Mal eingesammelt (**P16**).
  #        SEIT SCHRITT M EIN ABSCHNITT MEHR (1661m): der Maszstab fuer
  #        Rueckzuege. Ein Rueckzug teilt die Zeile seiner Einladung nur, wenn er
  #        sich in KEINER Spalte von ihr unterscheidet — die Termin-Absage tut
  #        das, der Aufgaben- und der Listen-Rueckzug nicht und haben je eine
  #        eigene Zeile. Gemessen als abgeleitete GROESSE (in wie vielen
  #        Haltbarkeits-Feldern jeder von seiner Einladung abweicht: 4 gegen 2)
  #        samt Richtung, denn eine Vertauschung traegt dieselben Werte.
  #        VERLAESSLICHKEIT — gemessen, nicht geschaetzt. Gegen f9ae5c9b: hier
  #        (Node 22.22.1) heil 5/5 gruen, ein Mutant 5/5 rot; auf der
  #        Gate-Maschine (Node 22.23.2) einzeln gefahren 3/3 gruen, derselbe
  #        Mutant 3/3 rot. Nach Schritt M dort noch einmal beides: heil 3/3
  #        gruen, die Vertauschung der zwei Rueckzuege 3/3 rot.
  #        JEDER EINZELNE MUTANT MIT SEINEM HALT STEHT IM KOPF DES LAUFS, nicht
  #        hier — und hier steht bewusst keine Gesamtzahl mehr: sie waechst mit
  #        jedem Abschnitt, wird von allein falsch und sieht dabei aus wie
  #        Ordnung (**A20**). Zwei Sachen, die man dort nachlesen soll: einer
  #        bleibt absichtlich GRUEN (durchgehende Umbenennung bzw. umformulierte
  #        Begruendung — ein Lauf, der darauf ausschlaegt, zeigt auf Namen statt
  #        auf Zusagen), und drei Halte haben KEINEN eigenen Mutanten, mit Grund
  #        je Halt.
  #        WARUM ER NICHT BEI SEINEN VERWANDTEN STEHT: die Eintraege um
  #        `delivery-targets.smoke.mjs` verweisen aufeinander mit „der Eintrag
  #        darueber"/„darunter". Ein Eintrag dazwischen macht jeden dieser
  #        Verweise still falsch — sie zeigen dann auf den Neuen. Darum steht
  #        dieser hier und nennt seinen Verwandten beim NAMEN.
  tests/delivery-pipeline.smoke.mjs
  # DIE ZUSTELL-TUER WIRD BENUTZT (1661b, S12/P16). Der Eintrag ueber diesem
  #        (`delivery-pipeline.smoke.mjs`, BEIM NAMEN, damit ein spaeter
  #        eingeschobener Eintrag diesen Verweis nicht still umbiegt) misst, dass
  #        die Tuer richtig ANTWORTET. Dieser hier misst, dass der Verkehr
  #        wirklich durch sie laeuft — und die eine Frage, an der ein
  #        verhaltenserhaltendes Umhaengen scheitert: hat sich dabei eine
  #        ZIEL-MENGE verschoben?
  #        DIE ZUSICHERUNG: fuer `message`/`file`/`call` ist die Menge Feld fuer
  #        Feld dieselbe wie die des alten Aufloesers (`resolveCallTargets`),
  #        fuer `group-call` dieselbe wie die von `deliveryFanOut` — an echten
  #        P-256-Schluesseln und echten beglaubigten Geraete-Listen, nicht gegen
  #        eine Abschrift. Mit Gegenprobe in beide Richtungen: die Menge traegt
  #        wirklich ein Zweitgeraet (sonst hiesse „gleich" nur, dass beide leer
  #        sind), und eine Sorte mit anderer Spalte 1 (`calendar`) ist ungleich
  #        (sonst hiesse „gleich" nur, dass der Vergleich nichts sieht). Dazu:
  #        der Weck-Kanal kommt aus der Zeile — als BEZIEHUNG zwischen Anruf und
  #        Klingeln („beide klingeln nativ, genau EINES weckt zusaetzlich"), denn
  #        eine Vertauschung traegt dieselben Werte (1575f); die Anweisung wird
  #        am ECHTEN Push-Modul gegen einen abgefangenen `fetch` ausgefuehrt
  #        (`/push/call` gegen `/push/wakeup`); und der echte `fanOutText` laeuft
  #        wirklich, samt Blick in die Warteschlange VOR dem Senden.
  #        SEIT SCHRITT D mehrere Sorten in ZWEI Dateien statt drei in einer
  #        (welche, sagt die Tabelle `STELLEN` im Lauf selbst — sie waechst), und
  #        ein Abschnitt fuer die eine Stelle, an der das Umhaengen des Kreises
  #        eine Ziel-Menge verschieben koennte: die Bereiche geben der Tuer schon
  #        AUFGEFAECHERTE Geraete-Kennungen, `person-devices` darueber ist nur
  #        dann verhaltenserhaltend, wenn die Auffaecherung idempotent ist —
  #        gemessen statt angenommen, mit Gegenproben in beide Richtungen. Dazu
  #        zwei Halte auf den Unterschied zwischen dem Moment und den uebrigen
  #        sechs Bereichen (eigene Weck-Sorte, stiller Rueckzug): genau darauf
  #        gab es keinen, und der erste Mutant dagegen blieb GRUEN — die
  #        Aufteilung haette still zusammenfallen koennen.
  #        SEIT SCHRITT C ZWEI HALTE MEHR. Die Sende-Historie hat ZWEI
  #        Zeitpunkte: die Nachricht bucht „gesendet" NACH dem Senden, Datei und
  #        Aufgabe schon beim VORMERKEN (dort ist es eine Resend-Drossel, keine
  #        Aussage ueber den Erfolg). Bis dahin war das ein `boolean`, und zwei
  #        Zeilen mit demselben `true` taten Verschiedenes — wieder als BEZIEHUNG
  #        gemessen, mit Gegenprobe an einer Zeile, die gar nichts bucht. Dazu
  #        ein Quelltext-Riegel dafuer, dass Termin, Aufgabe und Liste die Tuer
  #        wirklich rufen (sie stecken in einem React-Hook und lassen sich nicht
  #        importieren) — gefragt wird nach dem IMPORTIERTEN Namen, ein Alias
  #        macht ihn also nicht rot, und das ist gemessen (M13 gruen geblieben).
  #        UND ZWEI STELLEN, AN DENEN NICHT GESCHWIEGEN WIRD: ein Anruf-Push ohne
  #        Anruf-Art WIRFT (ein Klingeln, das nicht klingelt, saehe von aussen aus
  #        wie ein Empfaenger, der nicht abnimmt), und ein fehlender Spiegel
  #        steht als `mirrored:false` im Ergebnis statt als stilles Ja (**P16**).
  #        WAS ER NICHT KANN: die Aufrufstellen von Anruf und Klingeln sind hier
  #        nicht gefahren (React-/Orchestrator-Ebene) — gemessen wird, dass die
  #        Zeile richtig antwortet, nicht dass jene Stellen sie fragen. Und er
  #        sagt nichts darueber, ob es noch einen zweiten Weg hinaus gibt; das
  #        ist Schritt E.
  #        SEIT SCHRITT M ZWEI SORTEN MEHR (1661m): die zwei Rueckzuege stehen
  #        als EIGENE Zeilen da und nicht als `revoke: true` an ihrer Einladung —
  #        sie weichen in der Haltbarkeit ab. Warum das eine eigene Zeile
  #        rechtfertigt, misst `delivery-pipeline.smoke.mjs`; hier steht nur,
  #        DASS der Hook sie durch die Tuer schickt.
  #        VERLAESSLICHKEIT — gemessen, nicht geschaetzt. Gegen 0a863546 + dem
  #        Umbau: hier (Node 22.22.1) heil 5/5 gruen; auf der Gate-Maschine
  #        (Node 22.23.2, einzeln gefahren) heil 3/3 gruen und ein Mutant 3/3
  #        rot. Nach Schritt C, D und M dort je noch einmal beides: heil 3/3
  #        gruen und ein Mutant 3/3 rot.
  #        JEDER EINZELNE MUTANT MIT SEINEM HALT STEHT IM KOPF DES LAUFS, nicht
  #        hier — und hier steht bewusst keine Gesamtzahl mehr. Sie ist mit jedem
  #        Umhaenge-Schritt gewachsen, und genau an dieser Stelle standen darum
  #        zwei einander widersprechende Zaehlungen nebeneinander, ohne dass ein
  #        Lauf davon rot geworden waere: eine falsche Aufzaehlung faellt beim
  #        Lesen auf, eine falsche Summe sieht aus wie Ordnung (**A20**, 1661l).
  #        Zwei Sachen dort nachlesen: zwei Mutanten bleiben ABSICHTLICH gruen
  #        (Umbenennungen, davon eine per Alias in der quelltext-geprueften
  #        Datei), und einer (`group-call` -> `anchor-fanout`) blieb gruen, ohne
  #        dass es eine Luecke ist — fuer einen gewoehnlichen Kontakt liefern
  #        beide Formen dieselbe Menge; dieser Lauf nagelt fuers Klingeln fest,
  #        DASS und WIE WEIT aufgefaechert wird, nicht ueber welchen der zwei
  #        Wege.
  #        Nach dem fremden Commit dc5baefa (1662b, u.a. `sync-engine.ts` — ein
  #        Modul, durch das dieser Lauf geht) noch einmal gefahren, VOR dem
  #        Nachlesen ob es greifen kann (1562aa): heil 3/3 gruen, ein Mutant 3/3
  #        rot (1562v).
  #        SEIT SCHRITT E EIN ABSCHNITT MEHR (Abschnitt 10, 1661): die zwei
  #        Ersetzungen, auf denen das Umhaengen des Klingelns steht. Damit
  #        `sendGroupCallRing` die Sende-Marke nehmen konnte, musste der
  #        Gruppen-Anruf aufhoeren, sich seine Paar-Raeume selbst abzuleiten — er
  #        hielt nur die Geraete-Kennungen der Tuer fest und machte daraus je
  #        Ziel wieder ein `deriveRoomId`. Zwei Griffe sind dabei WEGGEFALLEN,
  #        und beide waren eine Behauptung ueber die Tuer: die eigene
  #        Entdopplung (`new Set(...)`) und die eigene Raum-Ableitung. Waere eine
  #        der beiden falsch, haette Schritt E das Verhalten GEAENDERT statt es
  #        umzuhaengen — und der Pruefer faende es erst nach dem
  #        Veroeffentlichen als verschobene Ziel-Menge. Darum hier, und als
  #        BEZIEHUNG statt als Werte-Vorkommen: die Tuer gibt jede Kennung nur
  #        einmal heraus, und ihr Raum IST der von Hand abgeleitete — beides mit
  #        Gegenprobe, dass die Pruefung einen Unterschied ueberhaupt sehen
  #        koennte.
  #        ZWEI HALTE, ZWEI MUTANTEN, UND EINER DAVON MUSSTE ZWEIMAL GEBAUT
  #        WERDEN. Der Halt „der Raum der Tuer IST der von Hand abgeleitete"
  #        stirbt an M22 (die Fanout-Sorten bekommen einen gruppen-eigenen Raum)
  #        — 3/3 rot hier UND auf der Gate-Maschine, an genau diesem Halt und an
  #        keinem frueheren. Der Halt „die Tuer gibt jede Kennung nur EINMAL
  #        heraus" hat dagegen KEINEN eigenen Mutanten, und das ist gemessen und
  #        nicht uebersehen: zwei Anlaeufe (M21 „Entdopplung ganz raus", M21b
  #        „Entdopplung nur innerhalb eines Ankers") starben beide 3/3 rot an
  #        Abschnitt 9, der dieselbe Zeile mit dem SCHAERFEREN Fall nagelt
  #        (ueberlappende Anker). Zwei Mutanten am selben Halt sagen nichts ueber
  #        den dahinter (1562at) — der Halt bleibt trotzdem stehen, damit
  #        Abschnitt 10 seine Vorbedingung LOKAL nennt und nicht aus Abschnitt 9
  #        geborgt.
  #        UND EINER, DER GRUEN BLEIBEN MUSS: M23 tauscht die Argument-
  #        Reihenfolge in `deriveRoomId` — die Funktion sortiert, also aendert
  #        das nichts an der Sache und darf den Lauf nicht rot machen (1575c).
  #        3/3 GRUEN GEBLIEBEN. Damit misst der Halt den RAUM und nicht die
  #        Aufruf-Form.
  #        Gegen origin/main 9693be8c samt Umbau noch einmal ganz gefahren, VOR
  #        dem Nachlesen ob die fremden Commits greifen koennen (1562aa): hier
  #        heil 3/3 gruen, auf der Gate-Maschine heil 3/3 gruen und M22 3/3 rot,
  #        danach wieder gruen.
  tests/delivery-pipeline-wired.smoke.mjs
  # EIN TERMIN HAELT JETZT SO LANGE WIE EINE AUFGABE (1645, Schritte A und D).
  #        DER BEFUND: Termin und Aufgabe stehen im Menue nebeneinander, und in
  #        der Zustellung war der Termin in drei von vier Spalten anders —
  #        eingereiht erst NACH einem Fehlschlag, geraeumt vom eigenen
  #        Sende-Erfolg, keine Sende-Historie. `send()` gibt aber `true` zurueck,
  #        sobald der Datenkanal die Bytes ANGENOMMEN hat, nicht wenn die
  #        Gegenseite sie HAT. Zuckte die Leitung im Quittungs-Fenster, war der
  #        Termin weg: nichts in der Warteschlange, nichts in der Historie, kein
  #        Nachlieferer — und der Absender sah ein Ja (**P16**). Gemessen vom
  #        Pruefer (1641h): Termin mit `send() = true` -> Warteschlange 0,
  #        Sende-Historie 0; 1:1-Text in derselben Lage -> 1 und 1.
  #        WARUM DIESER EINTRAG NEBEN DIE ZWEI DARUEBER GEHOERT: die messen die
  #        ZEILE der Zustell-Tuer und dass die App sie ruft. Eine richtige Zeile
  #        ohne Verdrahtung waere dort gruen und beim Nutzer trotzdem kaputt —
  #        dieser Lauf misst, was unter der Zeile haengt: dass die
  #        Quittungs-Kennung ins Paket UND in den Warteschlangen-Eintrag kommt
  #        (dieselbe, sonst faende die zurueckkommende Quittung ihren Eintrag
  #        nie), dass sie den Eintrag raeumt und der eigene Sende-Erfolg es
  #        NICHT tut, dass der Deckel greift, wenn die Gegenseite nie quittiert
  #        (Alt-Client — sonst waere aus dem stillen Verlust eine Outbox
  #        geworden, die nie leer wird), dass die EINE Flush-Kette alle Sorten
  #        kennt, und dass der Delta-Nachlieferer wirklich nachliefert.
  #        WIE VERLAESSLICH, gemessen gegen origin/main faf777a9 samt Umbau:
  #        hier (Node v22.22.1) heil 5/5 gruen; 13 Mutanten, die je EIN Stueck
  #        des Umbaus zurueckdrehen, alle 3/3 ROT — jeder mit dem Halt, an dem er
  #        stirbt, im Kopf der Datei (1562at). Auf der GATE-MASCHINE
  #        (Node v22.23.2, einzeln, nicht das ganze Gate): heil 3/3 gruen, M9
  #        („der Flush raeumt wieder auf den Sende-Erfolg hin") 3/3 ROT, nach
  #        Ruecknahme wieder 3/3 gruen.
  #        UND EINER, DER GRUEN BLEIBEN MUSS: M14 benennt `sendPacketAck`
  #        durchgehend um — reine Umbenennung, kein Verhalten, 3/3 GRUEN
  #        GEBLIEBEN (1575c). Der Quelltext-Halt in Abschnitt 8 liest den Namen
  #        darum aus der Deklaration der Datei statt ihn zu tippen.
  #        EIN MUTANT HAT DEN LAUF SELBST KORRIGIERT: M13 (das Empfangs-Echo
  #        ausgebaut) blieb zuerst GRUEN — Abschnitt 8 las ein festes Fenster von
  #        700 Zeichen und reichte damit vom `calendar_invite`-Zweig in den
  #        `calendar_invite_cancel`-Zweig hinein, dessen Echo den Halt gruen
  #        hielt. Er schneidet jetzt am naechsten Zweig ab; danach 3/3 ROT.
  tests/termin-haltbarkeit.smoke.mjs
  # DIE TERMIN-ANTWORT IST AN DIE LEITUNG GEBUNDEN UND WIRD QUITTIERT (1740 —
  #        S17, P16, P14). Der Eintrag UEBER DIESEM (`termin-haltbarkeit.smoke.mjs`)
  #        haelt den Hinweg; dieser den Rueckweg. DER BEFUND: der RSVP-Handler
  #        warf den Kanal weg und suchte den Eingeladenen nach der BEHAUPTETEN
  #        Kennung — ein Mit-Eingeladener setzte fremde Zu-/Absagen. Und eine
  #        Antwort, die auf keinen Eintrag passte, war still weg, weil der
  #        Absender schon auf den eigenen Sende-Erfolg geraeumt hatte. Prueft:
  #        die Leitung entscheidet; ein luegendes Paket wird gar nicht angewendet;
  #        ein BELEGTES Zweitgeraet trifft den Eintrag des Menschen (1645j), ein
  #        behauptetes nicht; was nicht liegt, ist `not-yet`; eine wiederkommende
  #        Antwort wird nicht neu geschrieben; Handler, Absender und Zeile.
  #        WIE VERLAESSLICH: heil gruen; der Stand vor dem Umbau 18 ROT; 10
  #        Mutanten (M1-M10 im Kopf der Datei) je einzeln ROT an ihrer
  #        Zusicherung. Das Empfangs-Echo ohne Quittung faellt in
  #        `termin-haltbarkeit` (calendar_rsvp), ein nacktes `return;` im Handler
  #        in `quittung-abgelegt`. Kuratiert: laedt App-Code, braucht tsx.
  tests/termin-antwort-leitung.smoke.mjs
  # THE APPOINTMENT INVITES THE PERSON (1645k — P16, S13). The picker shows
  #        one row per proven person, and delivery reaches that person's proven
  #        devices (`calendar`/`calendar-revoke`: `person-devices`), with the
  #        Privacy-Shield and removal decided per person. The two entries above
  #        hold the way there and back; this one the target set. Counter-probe
  #        per half and the mutants stand in the file's head.
  tests/termin-mensch.smoke.mjs
  # THE TASK MEANS THE PERSON, ON THE WAY BACK (1967a — P16, S13, S17). The
  #        entry below holds the width; this one the reply way it had to wait
  #        for. THE FINDING: all three receive helpers matched the literal
  #        device id. A leave sent from a sibling device was dropped in silence
  #        (`applyRemoteInviteDecline` returned false); a status and an approval
  #        report PUSHED the same person in a second time under a second id —
  #        visible damage, not a silent loss. Checks: the answer finds the
  #        PERSON's entry and every entry of hers; the entry keeps the id it was
  #        invited under; LWW unchanged; an unproven second device of a contact
  #        stays its own entry (S13); and — measured, not taken over — that the
  #        channel binding of all three handlers was already standing.
  #        Since 1967f also the CREATOR side: withdrawal and approval decision
  #        check the line against the creator's account, so the creator's second
  #        device is heard when it tells the truth, and another account is kept
  #        out even when it claims the creator's id.
  #        HOW RELIABLE: healed green; 8 mutants (M1-M8 in the file's head) each
  #        RED at its own half. Curated: loads app code, needs tsx.
  tests/aufgabe-mensch-rueckweg.smoke.mjs
  # THE TASK MEANS THE PERSON (1967b — P16, S13, P14). What 1645k did for the
  #        appointment, for the task: the member pickers show one row per proven
  #        person, and `task`/`task-list` plus their two withdrawals reach that
  #        person's proven devices. Before, a task assigned to a human whose
  #        baked-in id was dead reached NOBODY, silently and for good. Checks:
  #        the three feed sites and the two modals; the four rows; and the case
  #        decision for the five task REPLIES, which stay at the anchors because
  #        they do not send through the door at all — with the remainder that
  #        leaves open measured beside it (P14), not asserted.
  #        HOW RELIABLE: healed green; 4 mutants (M1-M4 in the file's head) each
  #        RED at its own half. Curated: loads app code, needs tsx.
  tests/aufgabe-mensch.smoke.mjs
  # DER TERMIN ERREICHT, WEN DER NUTZER EINLAEDT (1389 — P16, P14, S15). Die
  #        drei Eintraege darueber halten Hinweg, Rueckweg und Zielmenge; dieser
  #        haelt, DASS ueberhaupt etwas losgeht. DER BEFUND: neue Termine tragen
  #        „Privat" von Haus aus (484), und „Privat" ohne Freigabe-Liste hiess
  #        „bleibt auf diesem Geraet" — ein Gruppen-Termin mit einem Kind darauf
  #        erreichte niemanden, waehrend im Detail „Ausstehend" am Namen stand.
  #        Genau die Bruchart, gegen die dieses Netz steht: still kaputt, und
  #        die Anzeige sagte das Gegenteil. Der Schalter regelt seit 1389 den
  #        INHALT; wer eingeladen ist, bekommt den Termin, und wer nicht
  #        freigegeben ist, bekommt ihn als blosses Zeitfenster.
  #        Prueft: die eine Entscheidungs-Stelle (`inviteTargets`), dass die
  #        Maske den zurueckhaltenden Zustand nicht mehr bauen kann
  #        (`shieldWhitelist`), dass der Bestand trotzdem liegen bleibt (S15)
  #        und im Detail ehrlich dasteht (P14).
  #        WIE VERLAESSLICH: heil gruen; 5 Mutanten (M1-M5 im Kopf der Datei)
  #        je einzeln ROT an ihrer Zusicherung. Kuratiert: laedt App-Code,
  #        braucht tsx.
  tests/termin-einladung-geht-raus.smoke.mjs
  # UND DER KREIS HAELT JETZT SO LANGE WIE DAS 1:1 (1758, Schritte B bis D).
  #        Der Eintrag UEBER DIESEM (`termin-haltbarkeit.smoke.mjs`, beim Namen
  #        genannt, damit ein spaeter eingeschobener Eintrag diesen Verweis nicht
  #        still umbiegt) haelt dieselbe Zusage fuer den Termin. Dieser hier
  #        haelt sie fuer die fuenf Kreis-Zeilen — es ist DIESELBE Ursache, nur
  #        an fuenf weiteren Fundstellen, und behoben wurde sie als GEAENDERTE
  #        TABELLE statt als fuenf Riegel (**A20**).
  #        DER BEFUND, in zwei Haelften. 1758b (Pruefer, 1758a): Kreis-Text mit
  #        `send() = true` -> Warteschlange 0, Sende-Historie 0, keine
  #        Quittungs-Kennung im Paket, kein Weckruf; das 1:1 daneben 1 und 1. Der
  #        Absender sah „zugestellt" fuer etwas, das nie ankam (**P16**).
  #        1846: dieselbe Spalte, anderer Fall — bricht eine Kreis-Sendung mitten
  #        im Auffaechern ab (Android beendet die App), war fuer die noch nicht
  #        erreichten Mitglieder nichts vorgemerkt. Mit 16 Mitgliedern und einem
  #        1-MB-Foto: Abbruch nach 3/6/9 s -> 14/11/9 bekamen es nie.
  #        WAS ER MISST, WAS DIE ZWEI DARUEBER NICHT MESSEN: dass „vor dem
  #        Senden" den GANZEN Fanout meint. Ein `park` unmittelbar vor DESSEN
  #        `send` ist spaltenrichtig und verliert trotzdem jedes Mitglied hinter
  #        dem Abbruch — eine reine Spalten-Pruefung sieht das nicht.
  #        UND DIE ANDERE RICHTUNG: dass die Warteschlange trotzdem wieder leer
  #        wird. Eine Sorte ohne Empfangs-Quittung braucht jemanden, der ihren
  #        Eintrag nach gelungenem Senden wegnimmt; das tut seit 1758 die Tuer
  #        selbst (`unpark`). Ohne diese Haelfte waere „park nach vorn ziehen"
  #        eine Warteschlange, die nie leer wird.
  #        MUTANTEN, je mit dem Halt, an dem sie sterben (voll im Kopf des
  #        Laufs, hier die Kurzform): `park` wieder je Ziel -> 1 rot; `unpark`
  #        tot -> 2 rot; das Kreis-Echo ausgebaut -> 1 rot; die Chat-Zeile
  #        zurueck auf `own-send-ok` -> 3 rot; „liegt noch bei mir" ignoriert
  #        die Gruppe -> 1 rot. Dazu einer, der tsc ROT macht und diesen Lauf
  #        gar nicht erst starten laesst: `after-failed-send` wieder in eine
  #        Zeile geschrieben — genau 1 Fehler, auf genau der Zeile.
  #        UND EINER, DER GRUEN BLEIBEN MUSS: `markiereKreisWegVonMir`
  #        durchgehend umbenannt — reine Umbenennung, kein Verhalten, GRUEN
  #        GEBLIEBEN (1575c).
  #        NICHT EINZELN AUF DER GATE-MASCHINE NACHGEFAHREN — benannter Rest,
  #        eine Zahl von hier sagt nichts darueber, wie er dort ausfaellt
  #        (Card 0.54).
  tests/kreis-haltbarkeit.smoke.mjs
  # DIE ACHT ZEILEN OHNE QUITTUNG HABEN JETZT EINE (1975 — P16, P14, S15). Der
  #        Eintrag UEBER DIESEM haelt den Kreis; dieser die acht, die nach 1758
  #        ausserhalb des Kreises stehen blieben: Termin-Wunsch und Antwort,
  #        Terminanfrage und Antwort, Gegenvorschlag, Familien-Punkt und die
  #        zwei Freigabe-Wege. DER BEFUND: ihr Eintrag verschwand, sobald der
  #        Datenkanal die Bytes genommen hatte — nicht, wenn jemand sie hatte.
  #        Prueft JE ZEILE (nicht an einer Stichprobe): die Spalte, dass der
  #        Eintrag nach gelungenem Senden liegen bleibt, dass eine Gegenseite
  #        von vor 1975 weiter auf den Sende-Erfolg geraeumt wird (weder Verlust
  #        noch ewige Warteschlange), dass ein ausbleibendes Echo den Eintrag
  #        liegen laesst, und Frist samt Deckel — auch fuer Bestands-Eintraege
  #        ohne Frist (**S15**). Dazu der Quelltext-Halt auf die acht
  #        Empfangs-Zweige und die acht Sende-Haken, und gefahren das Urteil der
  #        Verwalter-Antwort, die bis 1975 an einem Bildschirm hing.
  #        WIE VERLAESSLICH: heil 3/3 gruen; 9 Mutanten (M1-M8, M10 im Kopf der
  #        Datei) je einzeln 3/3 ROT an ihrer Zusicherung; M9 (reine Umbenennung
  #        des Helfers) 3/3 GRUEN GEBLIEBEN — beide Namen liest der Lauf aus
  #        ihrer Deklaration (1575c). Kuratiert: laedt App-Code, braucht tsx.
  tests/acht-ohne-quittung.smoke.mjs
  # DIE REISENDE ZUSTELL-WARTESCHLANGE (1817, Card 0.79). Eine haengende
  #        Zustellung liegt nicht mehr nur auf dem Geraet, das sie angelegt hat:
  #        sie steht im Topf `delivery_order` und reist auf die eigenen anderen
  #        Geraete. Dieser Lauf haelt die vier Zusagen, ohne die der Umbau
  #        gefaehrlich waere: die ADRESSE ist das Ziel-GERAET (ein Paar-Raum
  #        traegt die eigene Kennung und koennte nicht reisen — das Schwester-
  #        geraet findet den Auftrag unter SEINEM Raum wieder); die KENNUNG
  #        reist unveraendert (darauf entdoppelt der Empfaenger, und darauf steht
  #        die Entscheidung, eine Bremse statt einer Sperre zu bauen); die
  #        ERKENNUNG laesst ein Schwestergeraet erst zustellen, wenn der
  #        Empfaenger es zuordnen kann (sonst saehe er einen FREMDEN, nicht ein
  #        Doppel); und der ZAEHLER verliert beim gleichzeitigen Zustellen keinen
  #        Versuch — je Geraet ein eigenes Fach, zusammengefuehrt mit `max`,
  #        gemessen in BEIDEN Richtungen. Ohne die letzte Zeile duerfte der
  #        Deckel nicht kontoweit sein: reines Last-Write-Wins wuerfe einen
  #        Versuch weg, und aus acht wuerden unbemerkt mehr.
  tests/delivery-queue.smoke.mjs
  # WOHER EIN SENDE-AUSWEIS KOMMT (1661 Schritt E, als Wert seit 1825p,
  #        Card 0.57/0.68 — S12). Die Sende-Wege des P2PManager, die zu einer
  #        Zeile der Zustell-Tabelle gehoeren, senden nur mit einem AUSWEIS aus
  #        dem Register von `send-room.ts`; was der Manager damit tut, haelt
  #        `send-room-ausweis.smoke.mjs` (zwei Eintraege tiefer). DIESER LAUF
  #        haelt die andere Haelfte: jede Herkunft — Tuer, Nachsende-Tuer, erstes
  #        Senden eines Aufgaben-Kommentars — ist genau EINMAL zu holen (zur
  #        Laufzeit: ein zweites Holen wirft); ein Ausweis ist ein Wert (String,
  #        Kopie, zurueckgelesener Eintrag sind keiner); die Nachsende-Tuer zieht
  #        ihn nach dem Rueckruf ein, `deliver` am Ende der Zustellung. Dazu
  #        statisch, welche Dateien einen Aussteller holen.
  #        BIS 1825p HING ER AN EINEM NAMEN (`sendRoomForReplay`, nur in der
  #        Nachsende-Tuer). Den gibt es nicht mehr: ein Name haelt keinen
  #        generischen Helfer auf, ein Register schon (1825r).
  #        ER LIEST MIT `readFileSync`, NICHT mit einer baumweiten Suche: ein
  #        NUL-Byte macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
  #        SEIT 1825y HAELT ER AUCH, WOHER ES KEINEN GIBT: die reine Frage
  #        `deliveryTargetsFor` stellt nichts mehr aus (sie stellte bis dahin
  #        Ausweise aus, die nie eingezogen wurden — ein Nachsende-Weg konnte
  #        sich dort im Moment des Nachsendens einen holen und ohne Meldung
  #        senden, Befund des Pruefers 1825y). Ausgestellt wird in `deliver` und
  #        im Live-Fanout `openDirectFanout`, der nur die zwei Sorten ohne Tuer
  #        annimmt (Klingeln, Gruppen-Ereignis), es der Karte meldet und bei
  #        `close()` einzieht.
  #        GEMESSEN gegen 50866bcb plus Umbau: hier heil gruen; Gate-Maschine
  #        (Node 22.23.2, eigene Buehne) heil 3/3 gruen, der Mutant „das Register
  #        nimmt jedes Objekt mit roomId" 3/3 rot. Und gegen dd17198c plus Umbau
  #        (1825y): hier heil gruen, die drei Mutanten der neuen Haelfte je 3/3
  #        rot, die durchgehende Umbenennung 0/3; Gate-Maschine heil 3/3 gruen
  #        und der Mutant „die reine Frage stellt wieder aus" dort 3/3 rot. Jeder Mutant mit seinem Halt steht im
  #        Kopf des Laufs. Dauer ~3 s.
  tests/send-room-riegel.smoke.mjs
  # DIE HERKUNFT DES SENDE-AUSWEISES — FRUEHWARNUNG (1825j; seit 1825p nicht
  #        mehr der Riegel, Card 0.68). Der Riegel ist der Wert
  #        (`send-room-ausweis.smoke.mjs`, der Eintrag darunter). DIESER LAUF
  #        liest mit dem Uebersetzer und meldet beim Bauen, wo der Ausweis
  #        verlangt wird und eine Behauptung, ein `any` oder eine Unterdrueckung
  #        ankommt. Das saendete zur Laufzeit nie — an einer Tuer-Leitung hiesse
  #        es aber, dass jede Zustellung dieser Sorte still erst ueber das
  #        Nachsenden ankaeme. Die drei Umgehungen aus 1825j sind hier rot; ein
  #        generischer Helfer und ein Eintrag ueber `readLocalList<T>` bleiben
  #        hier GRUEN — die faengt der Wert, nicht dieser Lauf.
  #        GEMESSEN gegen 50866bcb plus Umbau: hier heil gruen (106 Stellen, an
  #        denen der Ausweis verlangt wird, 0 Verstoesse); Gate-Maschine (Node
  #        22.23.2) heil 3/3 gruen. Mutanten im Kopf der Datei.
  #        Laeuft mit Node allein (nur `typescript`), hier ueber tsx wie die
  #        Nachbarn. Dauer ~40 s — das Programm zu bauen ist der Preis.
  tests/send-room-herkunft.smoke.mjs
  # DER SENDE-AUSWEIS AM ECHTEN MANAGER (1825p, Card 0.68 — S12, S7). Der
  #        Riegel gegen ein Nachsenden ohne Meldung liegt im WERT: jeder
  #        Sende-Weg des P2PManager, dessen Parameter den Ausweis verlangt, fragt
  #        als erste Anweisung das Register in `send-room.ts` und sendet ohne
  #        gueltigen Ausweis nicht. Vorher lebte die Marke nur im Typ, und der
  #        Pruefer hat drei Formen gemessen, die an tsc, eslint und beiden
  #        Riegeln vorbei sendeten (1825r): ein generischer Helfer
  #        `<T>(x) => x as T`, ein Eintrag ueber `readLocalList<T>`, und
  #        `sendTaskDiscussion`, der gar keine Marke verlangte.
  #        DIESER LAUF faehrt den echten Manager an einer Leitung, die
  #        mitschreibt: FORM (der Ausweis geht nur an die Pruefung, als erste
  #        Anweisung; die Wege leitet er aus dem Quelltext ab, die Pruefung
  #        erkennt er an ihrem Import), NEIN (jede Form, die kein Ausweis ist, an
  #        jedem Weg — danach kein Rahmen mehr auf der Leitung) und JA (mit
  #        Ausweis geht es hinaus).
  #        SEIT 1825ai TRAEGT DER AUSWEIS SEINE ZEILE: einer fuers Klingeln
  #        bringt keinen Poll hinaus. Der Lauf faehrt darum jeden Weg auch mit
  #        einer FREMDEN Sorte (24 von 24 abgewiesen) und haelt fest, dass jeder
  #        Weg in der Zuordnung Weg -> Zeile steht — fehlt er dort, sendet er
  #        gar nichts mehr. Was er NICHT sieht: einen FALSCHEN Eintrag in dieser
  #        Zuordnung — bis 1825al (er mass gegen dieselbe Tabelle). SEITDEM
  #        liest er dazu die echten AUFRUFSTELLEN (Tuer, Nachsende-Tuer,
  #        Live-Fanout): jede muss zu der Zeile passen, die die Zuordnung dem
  #        Weg zuschreibt, und jeder Weg muss an einer Stelle vorkommen. Zwei
  #        stehen dort mit Grund als Ausnahme (Klingeln, Abbruch — ihre Ausweise
  #        reisen ueber eine Ref in den Auflegen-Zweig) und sind statisch plus
  #        zur Laufzeit belegt. Dazu haelt er die Liste der Wiederholungen OHNE
  #        Zeile (`RESEND_WAYS_WITHOUT_ROW`) gegen die Nachsende-Bloecke — die
  #        Aufzaehlung stand in Card 0.68 und war um vier Wege veraltet (1825an).
  #        Gemessen gegen 91484a8d plus Umbau: hier heil gruen (22 Paare
  #        Zeile/Weg, 49 Nachsende-Bloecke, 33 Wege ohne Zeile); Gate-Maschine
  #        heil 3/3 gruen, die falsche Zeile in der Zuordnung dort 3/3 rot.
  #        Gegen dd17198c plus Umbau: hier heil gruen, Gate-Maschine heil 3/3
  #        gruen und K1 („die Pruefung sieht die Sorte nicht an") dort 3/3 rot.
  #        WAS DAS GATE NICHT SIEHT: die Nachsende-Fluesse in
  #        `use-p2p-handlers.ts` laufen in Node nicht. Eine der drei Formen dort
  #        laesst das Gate gruen — sendet aber nicht, weil dieser Manager es
  #        nicht zulaesst; genau das misst dieser Lauf.
  #        UND SEIT 1825z/ac MISST ER, DASS MAN ES SIEHT: eine Abweisung steht
  #        in der Karte „Zustellung" (mit dem Weg, ohne Raum), eine angenommene
  #        Sendung schreibt dort keine. Bis dahin gab es nur die Konsole — und
  #        der Produktions-Bau entfernt jeden `console.*`-Aufruf; am
  #        ausgelieferten Buendel gemessen steht der Satz dort 0-mal (Befund des
  #        Pruefers, 1825ac). Draussen blieb also gar keine Spur, und in der
  #        Karte sah die Abweisung aus wie ein gewoehnlicher Fehlversuch.
  #        Gate-Maschine dazu: heil 3/3 gruen, der Mutant „der Griff schreibt
  #        die Abweisung nicht in die Karte" 3/3 rot.
  #        GEMESSEN gegen 50866bcb plus Umbau: hier heil gruen (168 Versuche,
  #        168 Abweisungen, 0 Rahmen); Gate-Maschine (Node 22.23.2, eigene
  #        Buehne) heil 3/3 gruen, der Mutant „das Register nimmt jedes Objekt
  #        mit roomId" 3/3 rot. Gegen dd17198c plus Umbau (1825z): der Mutant
  #        „der Griff schreibt die Abweisung nicht in die Karte" 3/3 rot. Jeder Mutant mit seinem Halt im Kopf der Datei —
  #        darunter einer, der Pruefung, Aussteller und Parameter durchgehend
  #        umbenennt und GRUEN bleibt. Dauer ~5 s.
  tests/send-room-ausweis.smoke.mjs
  # AENDERUNGSVERLAUF — jede Art hat eine Beschriftung (1180). Der Verwalter-
  #        Verlauf uebersetzt `kategorie` + `aktion` in einen deutschen Satz und
  #        gibt sonst die ROHE Kennung aus. Genau das lief ueber Monate: die
  #        Kategorien kamen nach und nach dazu, die Beschriftung nicht, und ein
  #        Verwalter las in seiner Oberflaeche woertlich „space_search". Nichts
  #        stuerzt ab, nichts wird rot — es steht nur Unsinn auf dem Schirm eines
  #        Menschen, und aufgefallen ist es erst zufaellig bei einer anderen
  #        Aufgabe. Der Test schreibt die Liste NICHT ab (das waere derselbe
  #        Fehler eine Datei weiter), sondern holt sie aus den Stellen, die sie
  #        bestimmen.
  #        1375j: Das ist seit dem Server-Ausbau der APP-Code, nicht mehr
  #        server.js — `guardian_audit_log` gibt es nicht mehr (Aras 1375g:
  #        keine Listen auf dem Server), beide Seiten fuehren ihren Verlauf auf
  #        dem Geraet. Gelesen werden `noteGuardianAction` (Verwalter-Seite),
  #        `recordVerifiedGuardianAction` + `recordOwnAuditEntry` + die
  #        Arten-Liste in `noteSignedData` (Kind-Seite) und
  #        GUARDIAN_SETTING_CATEGORIES (fuer die eine Stelle, die ihre Kategorie
  #        aus dem Auftrag uebernimmt).
  #        UND ER PRUEFT SEITDEM MEHR: Kommt jede Verwalter-Handlung ueberhaupt
  #        beim KIND an? Solange der Server mitschrieb, war das eine
  #        Anzeige-Frage; jetzt ist es der Kern — was nicht ankommt, erfaehrt das
  #        Kind NIE, es gibt keine Zeile mehr zum Nachlesen. Eine vergessene
  #        Zustellung ist damit ein unsichtbares Loch im Kinderschutz.
  #        Weil Quelltext-Lesen still verrottet (siehe Kopf dieser Datei),
  #        prueft der Lauf ZUERST sich selbst: Zahl der Aufrufe je Marke, Zahl
  #        der uebernommenen Kategorien, Pflicht-Kennungen, Zahl der Arten in
  #        `noteSignedData` — bricht das Lesen, wird er ROT statt still gruen.
  #        Gegenproben gemessen (1375j): eine Art aus `noteSignedData` nehmen ->
  #        2 rot, darunter „kommt beim Kind nicht an" mit Namen der Handlung;
  #        einen `noteGuardianAction`-Aufruf umbenennen -> 2 rot mit „nur 6
  #        Aufrufe gefunden". Rein rechnerisch, kein Browser (<1 s).
  tests/guardian-audit-categories.smoke.mjs
  # KIND-SCHALTER (986) — die drei Server-Schalter am Kind-Konto (Anrufen an/aus,
  # Obergrenze Anruf-Teilnehmer, "Spitzname selbst aendern") sind ECDSA-signiert.
  # Client und Server bauen den signierten String GETRENNT; weicht einer ab, laeuft
  # jeder Verwalter-Klick in invalid_signature, obwohl beide Dateien fuer sich
  # richtig aussehen. Der Server-Smoke (Phase 1b) merkt das nicht — er prueft mit
  # dem Test-Helfer, nicht mit dem App-Code. Dieser Test faehrt einen echten
  # signaling-server hoch und laesst die ECHTE Client-Funktion dagegen reden.
  # Gegenprobe: ein Zeichen in childSwitchesSignedValues auf einer Seite aendern
  # -> rot.
  tests/child-switches-signature.smoke.mjs
  # ANMELDEN (961) — wer sein Konto OHNE Namen anlegt, darf nicht die rohe
  # Geraete-Kennung als Anzeigenamen bekommen. Der stille Erst-Start macht genau
  # das (createIdentity("")), und der Wert reist von dort als senderName/
  # authorName mit: gemeinsame Ursache hinter Forgejo #23/#59/#70/#98. Ein
  # empfaengerseitiges "senderName || senderDeviceId" faengt das NICHT auf — es
  # sieht einen gefuellten Wert und greift gar nicht erst. Genau die "leise
  # kaputt"-Klasse: der Betroffene merkt es nie, bei IHM steht sein Name nirgends
  # im Weg. Der Test haelt beides fest: neue Konten bleiben sauber, und
  # Bestands-Konten mit Kennung im Blob werden beim Laden genau einmal geheilt.
  tests/identity-no-name.smoke.mjs
  # KONTAKT-NAME (1187, Support #110) — die Gegenstelle zu 961: dort blieb die
  # eigene Kennung im eigenen Blob, hier landet die FREMDE Kennung im
  # Kontakt-Speicher. Jeder Anlege-Weg uebernimmt `displayName` roh aus dem Paket
  # der Gegenseite, und zwei setzten sie sogar selbst als letzte Notloesung ein
  # (`… || fc.deviceId`). Aras' Empfaengerliste in „Termin anfragen" zeigte
  # darum zwei Kontakte mit ihrer 24-stelligen Kennung als Namen. Der Test haelt
  # beide Haelften fest: die eine Stelle beim Speichern raeumt sie ab (alle Wege,
  # auch der Geraete-Abgleich), und BESTANDSKONTAKTE werden beim Lesen genau
  # einmal geheilt — ohne das profitierte nur ein neu angelegter Kontakt und die
  # gemeldete Liste bliebe, wie sie ist (S15). Dazu die Anzeige-Kaskade: AL-ID,
  # sonst Platzhalter, nie die Kennung und nie ihr Anfang.
  tests/contact-name-no-device-id.smoke.mjs
  # NAME, DER HINAUSGEHT (1727) — der lokale Spitzname eines Kontakts darf das
  #        Geraet nie verlassen (0 App Module.md 0.1.60, 0.84). Anzeige- und
  #        Sende-Kaskade lieferten beide einen gewoehnlichen Text; gemessen
  #        wanderte der Anzeige-Wert an fuenf Stellen in etwas, das hinausgeht
  #        (Kosten, Moment-Empfaenger, Familien-Rueckbau, Kind-Freigabe). Seither
  #        traegt jedes gesendete Namens-Feld die Marke `ShareableName`, und
  #        `pnpm typecheck` (Phase 0) haelt die Regel. DIESER Lauf haelt die Marke
  #        selbst: nicht zu `string` gelockert, keine Anzeige-Fassung, die sie
  #        ausstellt, kein `as ShareableName` ausserhalb der Tueren, kein
  #        Anzeige-Wert durch `wireName` gewaschen, und jedes Namens-Feld neben
  #        seiner Geraete-Kennung markiert ODER mit Grund beantwortet (abgeleitet,
  #        nicht aufgezaehlt). Geeicht: mit Marke und vor dem Umstellen stand
  #        `tsc` an allen fuenf Stellen rot; fuenf Mutanten je an ihrer Regel rot,
  #        eine legitime Aenderung gruen. Gruen gesehen auf dem Bau-Server
  #        (Node 22.23.2, eigene Kopie von 8b07cdcb, 69 ok). Rein lesend, ~15 s.
  tests/shareable-name.smoke.mjs
  # AL-ID NACHZIEHEN (1187f, Support #110) — Aras zum Fix oben: "Wie kann AL ID
  # unbekannt sein? Das duerfte nicht gehen." Stimmt: jeder Mensch hat eine
  # AL-ID. Sie kam aber NUR beim Hinzufuegen mit; fehlte sie dort, gab es keinen
  # Nachzieh-Weg. Den Server fragen ist verboten ("welche AL-ID hat diese
  # Geraete-ID?" verriete, wer sich fuer wen interessiert, S2/Card 1101a), also
  # reist sie P2P im geteilten Profil mit. Damit traegt dieser Kanal erstmals eine
  # KENNUNG — und dabei fiel auf, dass er seinen Absender nie geprueft hat:
  # `senderDeviceId` kam ungeprueft aus dem Paket, ein verbundener Kontakt konnte
  # also Name/Bild/Geburtstag eines ANDEREN setzen und dessen Eintrag loeschen.
  # Der Test haelt beide Regeln fest (Absender = die Leitung, und welche AL-ID
  # uebernommen werden darf) — beides leise kaputt, wenn es kippt.
  tests/profile-share-al-id.smoke.mjs
  # AL-ID AUS DEM HAUS-ROSTER (1246) — der Weg oben hat eine Wartezeit: er haengt
  # daran, dass die GEGENSEITE aktualisiert und sich einmal verbindet, denn sie
  # ist der Absender. Wer ein Haus mit mir teilt, hat seine Kennung aber laengst
  # auf meinem Geraet liegen (sie reist seit 6.88 im Roster mit) — sie wird von
  # dort in den Kontakt nachgetragen. Uebertragen wird nichts, kein Server-
  # Nachschlag. Der Test haelt die zwei Entscheidungen fest, die leise kippen
  # koennen: eine BEKANNTE Kennung wird nie abgeloest (die Roster-Kennung ist
  # zweiter Hand, der Gruender traegt sie unsigniert weiter — sonst haengte er
  # einem Kontakt app-weit eine fremde Kennung an), und der schon gespeicherte
  # Bestand wird bei jedem Start mit ausgewertet (S15) statt auf den naechsten
  # Roster zu warten. Dazu: ein Haus ist kein Verzeichnis (nie ein neuer Kontakt).
  tests/space-roster-contact-al-id.smoke.mjs
  # GERAETE-STECKBRIEF (941) — Name/Art/App-Version reisen ueber dieselbe
  # Geraete-Liste; "zuletzt gesehen" fuehrt jeder Empfaenger nur lokal. Der Test
  # haelt drei Dinge fest, die leise kaputtgehen koennen: (1) zwei Geraete-Zeilen
  # duerfen NIE denselben Text tragen (genau Aras' Befund: zweimal dieselbe AL-ID),
  # (2) die zwei Abgleich-Bahnen — wer nur umbenennt, darf den Kern (Schluessel,
  # Hauptgeraet) nicht zurueckdrehen, und ein Altgeraet ohne Steckbrief darf die
  # Namen nicht wegraeumen, (3) ein verfaelschter Name wird nicht angezeigt, ohne
  # dass deswegen die ganze Geraete-Liste faellt (sonst braeche Anruf/Chat an
  # Zweitgeraete). Dazu das Umbenennen (Schritt C): der Besitzer benennt seine
  # eigenen Geraete um, der Verwalter die seines Kindes — der Name reist als
  # eigener `peerProfiles`-Abschnitt auf derselben Geraete-Liste. Vier Riegel
  # haengen daran: nur Verwalter duerfen fremde Geraete benennen, nur mit
  # gueltiger Signatur, nur fuer Geraete des Empfaengers (sonst erfuehre ein
  # fremder Kontakt die Namen), und immer gewinnt der neuere Stempel.
  # Gegenproben vor dem Eintragen: Steckbrief-Signaturpruefung auf `return true`
  # gedreht -> 1 rot; profileAt-Bahn auf updatedAt zurueckgefuehrt -> 3 rot;
  # Dopplungs-Aufloesung in resolveDeviceLabels entfernt -> 2 rot; Verwalter-
  # Riegel raus -> 1 rot; peerProfile-Signaturpruefung raus -> 1 rot;
  # Empfaenger-Filter raus -> 1 rot; LWW beim Fremd-Namen raus -> 1 rot.
  tests/device-profile.smoke.mjs
  # KONTO-GERAETE (1131a) — eine Registry-Antwort, in der das EIGENE Geraet fehlt,
  # ist keine Wahrheit ueber die eigenen Geschwister. Wird ein Geraet per
  # `/identity/unlink` aus der Registry genommen, fragt es weiter mit seinem lokalen
  # eudi_hash ab und bekommt eine Liste ohne sich selbst. Wer die als Massstab nimmt,
  # verkleinert damit lokal aufgebaute Listen: die Peer-Liste des Geraete-Abgleichs
  # (device-sync), die Nest-Leitungen (setPeers baut Weggefallene ab) und den
  # Konto-Roster. Beschreibt die Antwort einen FREMDEN Cluster (1108a,
  # Konto-Uebernahme; Hash anderweitig belegt), fliegen die echten Geschwister raus
  # und `clusterAllow` sperrt sie auch fuers Neu-Lernen — der Abgleich zwischen den
  # eigenen Geraeten endet still. Genauso eine ausgebliebene Antwort: keine Antwort
  # ist ein Nein (S10). Der Test faehrt das ECHTE `readOwnClusterDevices` ueber alle
  # Antwort-Formen und einen ECHTEN Wegwerf-Ort (`pruneUnlinked` in
  # account-devices.ts) — inklusive der Gegenrichtung: ein echtes Entfernen wirkt
  # weiterhin (634a/744 bleibt). Gegenproben vor dem Eintragen: Riegel in
  # pruneUnlinked auf die alte Laengen-Pruefung zurueckgedreht -> 1 rot;
  # missing-Erkennung in readOwnClusterDevices auf `listed` gedreht -> 3 rot.
  tests/own-cluster-registry.smoke.mjs
  # LESE-GNADENFRIST NACH GERAETE-ENTFERNUNG (1531) — wird ein Geraet entfernt,
  # wechseln die verbleibenden auf ein frisches Konto-Geheimnis; das alte bleibt als
  # reine LESE-Gnadenfrist liegen, damit Umschlaege noch nicht rotierter Geschwister
  # lesbar bleiben (685). Gemessen (1531a/c): sie lief NIE ab — `_prev` wurde
  # nirgends geloescht, nur von der naechsten Rotation ueberschrieben. Genau dieses
  # alte Geheimnis hat aber auch das ENTFERNTE Geraet noch, und die Paar-Raum-ID
  # haengt allein am eudi_hash (vor und nach der Rotation bitgleich) — das Entfernen
  # machte die Tuer also nur halb zu. Der Test nagelt beide Enden fest: die Frist
  # endet PRAEZISE mit der Rotation (letztes ack -> Pendenz leer) und SPAETESTENS
  # nach 14 Tagen. Dazu der Bestaetigungs-Text, der bis 1531 „Deine uebrigen Geraete
  # wechseln sofort" versprach, waehrend nur EIN Geraet sofort wechselt (S7), und
  # die Stelle, an der ein offener Wechsel ueberhaupt sichtbar ist (S6).
  # Rein rechnerisch, kein Browser, kein Netz (<2 s).
  # Gegenproben vor dem Eintragen (jeder Mutant erst im Baum belegt, danach
  # zurueckgedreht und wieder gruen gesehen): Ablauf-Pruefung raus (Stand vor 1531)
  # -> 2 rot; ack-Zweig zurueck auf `savePending(null)` (Stand vor 1531) -> 1 rot;
  # altes „sofort"-Versprechen zurueck in de.json -> 1 rot; S6-Karte aus
  # CloudDeviceBackupTab herausgeschnitten -> 1 rot. Dazu die GEGENRICHTUNG, damit
  # der Lauf nicht bloss „prev verschwindet" misst: `prev` sofort wegwerfen statt
  # Frist geben -> 8 rot. Verlaesslichkeit gemessen, nicht geschaetzt: 12 von 12
  # Laeufen gruen gegen den heilen Stand, 12 von 12 rot gegen den kaputten.
  tests/account-secret-grace.smoke.mjs
  # GETEILTE GERAETE-LISTE NACH DEM ABLOESEN (1531, Befund 1531s) — ein soeben
  # entferntes Geraet fiel aus der geteilten Liste (`getAccountRoster`) erst beim
  # naechsten APP-START: `pruneUnlinked` haengt hinter dem Einmal-Riegel in
  # `initAccountDevices`, und `removeOtherDevice` rief danach nur `refresh()`.
  # Beim KIND ist genau diese Liste die Quelle fuer `guardianRecipients` — bis zum
  # naechsten Start versiegelte es seine Kinderschutz-Meldungen weiter fuer das
  # entfernte Geraet, und das oeffnete sie. Zwei verschiedene Listen: die
  # Peer-Liste des Abgleichs kommt aus der Registry und schrumpft sofort, diese
  # nicht (1531y). Der Mensch hat den Widerruf ausgeloest und die App hat ihn
  # bestaetigt; bis dahin blieb der FREIERE Zustand stehen (P16).
  # Mitgeprueft wird der Teilen-Stempel, an dem der ganze Widerruf haengt: kommt
  # die geschrumpfte Liste mit GLEICHEM Stempel, weist die LWW sie ab und das
  # entfernte Geraet bleibt Empfaenger (gemessen 1531s). `nowIso()` hat
  # Millisekunden-Aufloesung, zwei Aenderungen im selben Tick bekamen denselben
  # Wert — der Stempel steigt seit 1531 darum STRENG.
  # Rein rechnerisch, kein Browser, kein Netz (<2 s).
  # Gegenproben vor dem Eintragen (jeder Mutant erst im Baum belegt, danach
  # zurueckgedreht und wieder gruen gesehen): Stempel nicht mehr streng (Stand
  # vor 1531) -> 1 rot; Aufruf aus `removeOtherDevice` entfernt -> 2 rot. Dazu die
  # GEGENRICHTUNG, damit der Lauf nicht bloss „die Liste wird kleiner" misst:
  # `forgetAccountDevice` leert die GANZE Liste -> 3 rot (das waere schlimmer als
  # das offene Fenster — beim Kind fielen alle Verwalter-Geraete weg, R1).
  tests/device-roster-forget.smoke.mjs
  # WER EINEN MENSCHEN ENTFERNT, SCHICKT IHM NICHTS MEHR (1875) — auch nicht aus
  # den Warteschlangen, die nie in den Zustell-Topf umgezogen sind: Datei (nur
  # direkte), Korrektur, Rueckhol-Frage und -Ja, Termin-Ruecklauf, „fuer beide
  # loeschen", Kontakt-Outbox. Vorher raeumte `internalRemoveContact` nur den
  # Topf, und das Geraet stellte weiter zu (P16, R6). Gemessen ueber den lokalen
  # Weg, ueber die Loesch-Notiz eines Schwestergeraets und fuer ein weiteres
  # Geraet desselben Menschen, das keine eigene Kontakt-Zeile ist. Die
  # GEGENRICHTUNG steht mit drin: ein anderer Kontakt behaelt alles, die
  # Kreis-Datei an denselben Menschen bleibt, und wo nichts wartet, entsteht
  # nichts. Dazu gelesen: App.tsx reicht das Raeumen im Modul-Rumpf herein, und
  # contacts.ts importiert die Warteschlangen nicht (das schloss einen
  # Lade-Kreis, gemessen: sieben Module warfen beim Zuerst-Laden).
  # Rein rechnerisch, kein Browser, kein Netz (<5 s).
  # Gegenproben vor dem Eintragen (jeder Mutant erst im Baum belegt, danach
  # zurueckgedreht und wieder gruen gesehen): Aufruf aus internalRemoveContact
  # entfernt -> 21 rot; Raeumen hinter den Frueh-Return -> 8 rot; Datei-Raeumen
  # nimmt die Kreis-Datei mit -> 2 rot; Kontakt-Outbox fuer alle Ziele geraeumt
  # -> 1 rot; Aufruf in App.tsx entfernt -> 1 rot.
  # Und die andere Haelfte (1875e): eine Warteschlange endet mit der Beziehung,
  # der sie dient. Ein entfernter Kontakt bleibt im Kreis, und der Kreis schickt
  # weiter an ihn — Kreis-Text im Topf und Kreis-Datei im Paar-Raum bleiben auf
  # jedem Weg liegen (lokal, Loesch-Notiz, zweites Geraet, Knopf-Weg
  # `purgePersonLocally`, „Verlauf loeschen"), und der Nachsende-Lauf liest sie
  # wirklich (Raum in der Wieder-Online-Runde, Tor offen, Mitgliedschaft statt
  # Kontakt gefragt). Gegenproben: Kreis-Text geht beim Entfernen mit -> 6 rot;
  # Kreis-Erkennung immer ja -> 6 rot (die 1:1-Richtung); immer nein -> 7 rot;
  # clearChatLocal nimmt alle Dateien -> 6 rot; clearPendingMessages nimmt den
  # Kreis-Text -> 2 rot.
  tests/person-queues-forget.smoke.mjs
  # HAUPTGERAET-WAHL (717, 1257a) — WELCHES Geraet Hauptgeraet ist, entscheidet
  # keine Nutzer-Wahl und kein Server-Zustand, sondern eine reine Funktion, die
  # jedes Geraet ueber dieselbe Registry-Liste selbst rechnet: aeltestes
  # nicht-abgespaltenes Personen-Geraet, createdAt ASC, Tiebreak deviceId.
  # Daran haengen die Sender-Keys fuers Haus und das Default-`storage`-Geraet der
  # Wolke — rechnen zwei Geraete verschieden, zerfaellt die Sender-Key-Einigkeit
  # still, ohne Fehlermeldung. Zwei Riegel sind die eigentliche Aussage: ein
  # ABGESPALTENES Profil ist nie Kandidat (sonst waehlten Geraete quer ueber die
  # Trennungsgrenze), und ein SPEICHER-Geraet (Nest) ist es auch dann nicht, wenn
  # es das aelteste ist (sonst laege der Sender-Key auf einer Kiste ohne Mensch).
  # Bis 1257a stand hier kein Eintrag — der Test lief in KEINEM Workflow, und er
  # haette auch nichts bewiesen: er bildete `electMainDeviceId` im Testfile nach,
  # statt es zu importieren. Beides ist zu: er faehrt jetzt das ECHTE Modul.
  # Gegenproben vor dem Eintragen: `isSeparated`-Riegel aus electMainDeviceId
  # entfernt -> 2 rot; `isStorageDevice`-Riegel entfernt -> 2 rot; deviceId-
  # Tiebreak entfernt -> 1 rot. (Mit dem alten Spiegel-Test: alle drei gruen.)
  tests/main-device-election.smoke.mjs
  # KONTO-GERAETE (1131b, S6) — „Dieses Geraet steht nicht in der Geraete-Liste".
  # Ein aus dem Konto entferntes Geraet merkte davon nichts: die sichtbare Spur
  # (removed-devices.ts) entsteht nur auf den VERBLEIBENDEN Geraeten, und das
  # signierte Widerruf-Flag greift nicht, wenn es nicht durchkam oder der
  # Aussteller nicht im Roster des Ziels steht. Der Hinweis ist abgeleitet und
  # sperrt nichts — die eigentliche Arbeit ist die ENTPRELLUNG: ein Fehlalarm
  # bewegt einen Nutzer zum Neu-Koppeln oder lokalen Loeschen, ein Schaden, den
  # wir selbst ausgeloest haetten. Der Test faehrt das ECHTE Modul ueber eine
  # gestellte Uhr: eine einzelne Antwort, zehn Abrufe im 60-s-Takt, zwei
  # Sitzungen ueber 25 h, ausgebliebene/leere Antworten (S10), zurueckgesprungene
  # Uhr und ein Neustart mitten in der Entprellung reichen alle NICHT; und der
  # Hinweis endet von selbst, sobald das Geraet wieder in der Antwort steht.
  # Gegenproben vor dem Eintragen: Mindest-Abstand raus -> 1 rot; Mindest-Spanne
  # raus -> 3 rot; Bestaetigungs-Zahl auf 1 -> 1 rot; `unanswered` zaehlt mit ->
  # 3 rot; `listed` loescht nicht -> 3 rot; Uhr-Rueckwaerts-Riegel raus -> 3 rot;
  # Uhr-Rueckwaerts als Neuanfang statt Verwerfen -> 2 rot (das war der erste
  # Entwurf: der Anfang landete in der Vergangenheit, und mit korrigierter Uhr
  # ging der Hinweis nach zwei Stunden auf).
  tests/device-unlisted.smoke.mjs
  # VERZEICHNIS-FREIGABE GEHOERT DEM KONTO, NICHT DEM GERAET (1253) — der
  # Schalter „Was in der Suche von dir sichtbar ist" (Vorname/Nachname/Spitzname/
  # kurze AL-ID) lag je GERAET im lokalen Speicher. Solange die Suche eine Zeile
  # je Geraet lieferte, fiel das kaum auf. Seit sie je Konto nur noch EINE Zeile
  # ausliefert (Card 2.4.6), entscheidet allein das kanonische Geraet, was
  # sichtbar ist — und welches das ist, sagt dem Menschen niemand: ein hier
  # abgeschaltetes Feld blieb ueber das andere Geraet sichtbar (S7).
  #
  # Warum das ins Gate gehoert und nicht nur in den Ordner: der Bruch ist
  # UNSICHTBAR. Auf dem eigenen Geraet sieht alles richtig aus, keine Datei
  # sieht falsch aus, und die falsche Richtung ist die BEQUEME — aus dem
  # schuetzenden `&&` wird beim Umbauen leicht ein `||`, und dann schaltet der
  # Abgleich Felder wieder EIN, die jemand bewusst abgeschaltet hat. Genau das
  # lag am 30.08. im Arbeitsordner (Schritt P): der Stand trug diesen `||` und
  # niemand haette es gemerkt.
  #
  # Gegenproben vor dem Eintragen, jede einzeln gesetzt, als gelandet geprueft
  # und wieder zurueckgedreht: Aenderungs-Ereignis aus `saveDiscoverableFields`
  # entfernt -> 1 rot; Erst-Zusammenfuehrung `&&` -> `||` -> 4 rot; Gleichstands-
  # Regel -> „immer der Fern-Wert" -> 1 rot; Erst-Zusammenfuehrung IMMER statt
  # nur beim ersten Abgleich -> 1 rot; leeren Fern-Wert durch
  # `loadDiscoverableFields` gedreht (leer => ALLES an) -> 2 rot.
  # Gegen den heilen Stand 5 von 5 Laeufen gruen, ~2,7 s, rein rechnerisch
  # (kein Netz, keine Uhr, kein Browser) — nichts, was flackern kann.
  tests/discoverable-fields-account-wide.smoke.mjs
  # EIN KIND, MEHRERE GERAETE (941F) — `loadLinkedChildren()` liefert eine Zeile
  # pro GERAET. Wer daraus eine KINDER-Liste zeichnet, macht aus einem Kind mit
  # zwei Geraeten zwei Kinder, beide mit derselben AL-ID (die gehoert der Person,
  # nicht dem Geraet) — genau Aras' Befund „Emmas zweites Geraet … als drittes
  # Kind". `loadLinkedChildPersons()` ist die Quelle jeder Kinder-Liste und
  # fasst zusammen. Der Test haelt drei Dinge fest: zwei Geraete = ein Eintrag
  # mit beiden Geraete-IDs, der echte Name gewinnt ueber die AL-ID egal in
  # welcher Reihenfolge die Geraete liegen, und ein Alt-Cache OHNE Gruppen-
  # Kennung wirft niemals fremde Kinder zusammen. Gegenproben vor dem Eintragen:
  # Gruppierung raus -> 8 rot; Namens-Suche nur am Repraesentanten -> 1 rot;
  # hoechste FSK der Gruppe raus -> 1 rot.
  tests/linked-child-persons.smoke.mjs
  # KINDERSCHUTZ/ANZEIGE — heisst ein Kind auf einmal anders, muss der Verwalter
  # das sehen (1042a). Ein Kind ohne Namen heisst bei ihm wie seine AL-ID; loest
  # es einen AL-ID-Gutschein ein, liefert der Server die neue mit. Trotzdem stand
  # dort fuer immer die alte: `saveLinkedChildrenFromServer` haelt einen schon
  # gecachten Namen fest, damit ein ECHTER nicht zurueckgestuft wird (448bd) —
  # und als „echt" galt alles ausser der Geraete-ID, die AL-ID also auch, obwohl
  # sie selbst nur der Rueckfall ist. Sie fror sich beim ersten Mal ein. Der Test
  # haelt beide Richtungen fest: neue AL-ID zieht durch, echter Name bleibt.
  # Gegenprobe vor dem Eintragen: `prev.alId`-Ausschluss raus -> 2 rot.
  tests/linked-child-al-id-refresh.smoke.mjs
  tests/guardian-delivery-selfprune.smoke.mjs
  # EINE ANTWORT AUF „GEHOERT DIESER SCHLUESSEL ZU DIESER KENNUNG?" (1949) —
  #        beim Verwalter standen 17 wortgleiche Zeilen „Schluessel passt nicht
  #        zum Kind - verworfen": die Quittung des Kindes kam an und wurde beim
  #        Eigentums-Nachweis weggeworfen. Die Ursache war kein fremder
  #        Schluessel, sondern eine SCHREIBWEISE — die Pruefung verglich
  #        `deriveDeviceIdFromJwk(jwk) !== childId` Zeichen fuer Zeichen, waehrend
  #        eine Bestands-Kennung dieselben 12 Hash-Bytes in `AC-`-Gruppen traegt.
  #        Fuer Kalender-Abos, Haus- und Gruppen-Beitritte und die Verlaufs-
  #        Notizen ist diese Quittung der EINZIGE Raeum-Weg (1949c); dort waere es
  #        still und dauerhaft haengen geblieben. Dritte Runde an derselben
  #        Mechanik, darum Bauform statt Bolzen (**A20**): die kanonische Antwort
  #        (`isKeySelfCertifying`) ist jetzt der einzige Weg, die Frage zu
  #        stellen, und dieser Lauf haelt das fest. Unmoeglich MACHEN geht hier
  #        nicht ehrlich - `deriveDeviceIdFromJwk` rechnet auch aus, was niemand
  #        behauptet hat (Konto-Anker, Fingerabdruck-Memo); der Grund steht im
  #        Kopf der Datei. Rein rechnerisch, kein Browser, kein Netz.
  #        Gemessen vor dem Eintragen: 10 Laeufe gegen den heilen Stand -> 10x
  #        gruen, 0x falsch-rot, langsamster Lauf 6,3 s. Gegenprobe - 5 Mutanten,
  #        jeder einzeln zurueckgedreht und byte-gleich wiederhergestellt: roher
  #        Vergleich ueber eine Zwischen-Variable (die gemessene Bauform,
  #        guardian-delivery-outbox) -> 1 rot; roher Vergleich direkt im Ausdruck
  #        (contact-device-rosters) -> 1; die 24-Hex-Arithmetik ein zweites Mal,
  #        richtig abgeschrieben (account-devices) -> 1; die Heimat zieht um
  #        (`isKeySelfCertifying` umbenannt) -> 1; Zwischen-Variable ueber zwei
  #        Zeilen (space-chats) -> 1. Der Block-Zuschnitt in Punkt 2 ist selbst
  #        gemessen: ohne ihn meldete der Lauf 8 Fehlalarme (u.a.
  #        `d.deviceId === self` in identity.ts, eine EIGENSCHAFT ohne Bezug).
  tests/id-key-binding-one-door.smoke.mjs
  # KINDERSCHUTZ — Replay-Schutz für Verwalter-Freigaben/-Widerrufe (835,
  # guardian-grant-ledger.ts). Der offene Inbox-Relay authentifiziert den Absender
  # nicht: der Server kann eine ECHT signierte, aber längst WIDERRUFENE Freigabe
  # später erneut ans Kind einspielen — die Signaturprüfung merkt davon nichts, sie
  # ist ja echt. Ein weggenommener Kontakt käme zurück. Der Riegel ist ein rein
  # lokaler High-Water-Merker pro Subjekt („neuester Stand gewinnt"), der Kontakt-
  # (835b) und Kalender-Freigaben (835c) gemeinsam trägt und das Entfernen des
  # Kontakts überlebt. Der Test treibt das ECHTE Modul über einen localStorage-Shim.
  # Gegenproben vor dem Eintragen: Älter-Riegel aus admitGuardianGrant entfernt →
  # 5 rot; fail-closed bei unparsbarem Zeitstempel auf `return true` gedreht → 1 rot.
  tests/guardian-grant-replay.smoke.mjs

  # ANRUF — Anrufverlauf-/In-Chat-Anruf-Logik
  tests/call-log.smoke.mjs
  # ANRUF + CHAT — Takt der Wiederbelebungs-Treppe (renegotiate-ladder.ts, 896).
  # Traegt die Schicht, auf der BEIDES haengt: bricht die WebRTC-Verbindung, waehrend
  # die Signaling-Leitung offen bleibt, holt nur diese Treppe sie zurueck. Sie hoerte
  # nach fuenf Stufen GANZ auf — die Anruf-Diagnose aus Support-Ticket #89 (Deckblatt
  # 874, echtes Handy) zeigt danach Loecher von 6 bis 90 Minuten ohne einen einzigen
  # Versuch; in dieser Zeit klingelt kein Anruf und kommt keine Nachricht an. Der Test
  # faehrt den Takt ueber 24 h simulierter Zeit ab und nagelt beide Seiten fest: es
  # hoert nie auf, und es haemmert nicht (Akku/TURN). Gegenproben stehen im Kopf der
  # Datei — vier Stueck, jede einzeln nachgestellt und rot gesehen.
  tests/renegotiate-ladder.smoke.mjs
  # ENTWUERFE + STELLE — Support #91: Android raeumt eine App im Hintergrund ab
  #       und baut die Oberflaeche beim Zurueckkommen neu auf; ein Anruf mitten
  #       im Tippen kostete so den halben Text UND die Stelle. Dieser Test haelt
  #       die reine Speicher-Logik beider Module fest (drafts.ts, ui-restore.ts):
  #       Abgeschicktes verschwindet wirklich, Liegengebliebenes verfaellt, eine
  #       zu alte Stelle gibt den eingestellten Startbildschirm frei, und ein
  #       Chat-Merker ohne Chat-Daten wird verworfen statt auf einem leeren
  #       Bildschirm zu landen. Gegenproben vor dem Eintragen: Alters-Grenze
  #       ausgehebelt und das Loeschen-bei-leer entfernt → je rot, zurueck →
  #       gruen. Ohne Browser → unter einer Sekunde.
  tests/drafts-and-spot.smoke.mjs
  # SUPPORT + DIAGNOSE — Takt des Antwort-Abrufs (supportTickets.ts, 924). Der
  #       Hintergrund-Abruf fragte JEDE Minute ALLE gemerkten Anliegen gleichzeitig
  #       ab; auf Aras' Handy (~90 Anliegen) waren das ~90 parallele Anfragen pro
  #       Minute, die sich gegenseitig stauten. Teuer wurde es an einer Stelle, die
  #       niemand erwartet: der Diagnose-Ring fasst 240 Eintraege und war damit nach
  #       DREI Minuten voll — die Ferndiagnose eines echten Fehlers (923) lief ins
  #       Leere, weil vom Vorfall nichts mehr drinstand. Der Test nagelt den Deckel
  #       fest (hoechstens ein Abruf pro Takt, egal wie viele Anliegen), die Vorfahrt
  #       fuer frisch bewegte Anliegen und das Verstummen eines Anliegens, das der
  #       Server nicht mehr kennt (lief vorher endlos in denselben 404). Gegenproben
  #       vor dem Eintragen: Deckel entfernt, 404-Bremse entfernt, Vorfahrt entfernt,
  #       Wiederbelebungs-Schutz entfernt → je rot, zurueckgedreht → gruen.
  tests/support-poll.smoke.mjs
  # ABGELAUFENER ANTWORT-SCHLUESSEL (1018l): Seit 1018d hat der Antwort-Schluessel
  #       eines Support-Anliegens eine Frist (30 Tage). Was vorher ein Sonderfall war
  #       — /support/replies antwortet 404 — ist damit der Regelfall. Zwei Dinge
  #       daran waren nicht in Ordnung: der Nutzer erfuhr nichts (die Uebersicht
  #       zeigte weiter "Wartet auf Antwort" fuer einen Faden, auf dem nie wieder
  #       eine ankommen konnte), und Schreiben heilte den Faden NICHT — der
  #       Text-Sende-Weg warf den frisch vergebenen Schluessel weg und uebergab hart
  #       `null`, das Anliegen blieb dauerhaft einseitig. Der Test nagelt die
  #       Schwelle fest, trennt echten Schluessel-Ablauf von Funkloch/Bremse (sonst
  #       meldet ein Netz-Aussetzer einen gerissenen Faden), prueft die Heilung und
  #       haelt die beiden Aufrufstellen fest. Gegenproben vor dem Eintragen:
  #       Schluessel wieder weggeworfen, misses-Reset entfernt, Uebersicht-Reihenfolge
  #       gedreht, Schwelle um eins verschoben → je rot, zurueckgedreht → gruen.
  tests/support-key-expiry.smoke.mjs
  # EINSTELLUNGS-SAMMLER am Support-Anliegen (959): Der Nutzer kann seine
  #       Schalter-Stellungen beilegen, damit der Support sieht, dass z.B. die
  #       Nachrichten-Meldungen aus sind. Was mitgeht, ist eine POSITIV-LISTE im
  #       Code — und genau die ist still brechbar: Jede Einstellung, die der
  #       Sammler anfasst, liegt in einem Objekt, das nebenan Kennungen und
  #       Freitext fuehrt (Haus-Name neben der Haus-id, Cloud-Konto+URL neben der
  #       Anbieter-Art, eigene Kachel-Beschriftung neben der Modul-id, EUDI-Hash
  #       neben der FSK-Stufe). Ein Feld zu viel gelesen, und persoenliche Daten
  #       stehen im Anliegen — ohne dass irgendetwas kaputt AUSSIEHT. Der Test
  #       fuellt darum jede dieser Einstellungen mit Gift-Werten und prueft, dass
  #       keiner im Block auftaucht; dazu die "(Standard)"-Marke, ohne die der
  #       Support ein gewolltes "aus" nicht von einem nie eingeschalteten Schalter
  #       unterscheiden kann. Gegenproben vor dem Eintragen: Anbieter-Konto statt
  #       Anbieter-Art, Haus-Namen statt Anzahl, Standard-Marke immer an, eigene
  #       Kachel-Beschriftung statt Modul-Name → je rot, zurueckgedreht → gruen.
  tests/settings-info.smoke.mjs
  # AUSKUNFT NACH ART. 15 — DER EXPORT SELBST (2.6, Deckblatt 1256): das, was
  #       ein Betroffener in die Hand bekommt, wenn er seine Daten anfordert.
  #       Zwei Ebenen, beide still brechbar, und beide fallen beim Klicken
  #       niemandem auf.
  #       (1) Der ZIP-Schreiber ist Eigenbau (P2). Ein falsch gesetztes Laengen-
  #       oder Pruefsummen-Feld, und kein Programm bekommt das Archiv mehr auf:
  #       die Auskunft ist erteilt und trotzdem nicht lesbar. Geprueft wird gegen
  #       einen UNABHAENGIGEN Parser im Test, nicht gegen unseren eigenen Leser —
  #       der machte denselben Fehler zweimal und faende ihn nie.
  #       (2) Der Sammler laeuft die Medien-Verweise der Chats ab. Ein Verweis
  #       ohne Bytes MUSS sichtbar in `fehlende-medien.txt` landen statt still zu
  #       verschwinden; abgewaehlte Fotos duerfen fehlen, Sprachnachrichten und
  #       Anhaenge nie. Genau hier sitzt die Rechtspflicht: ein Export, dem still
  #       etwas fehlt, ist keine unvollstaendige Auskunft, sondern eine FALSCHE —
  #       und die Datei sieht dabei vollstaendig aus. Dazu der Rueckweg
  #       (Wieder-Einlesen), damit ein Archiv nicht nur schreibbar, sondern auch
  #       wieder brauchbar ist (Art. 20).
  #       (3) Seit 1272 auch der ZUSCHNITT beider Listen — was hinausgeht und was
  #       zurueckkommt. Die Auskunft fuehrt jetzt den Weg INS Haus (eigene
  #       Anfrage, Bitte des Kindes an seine Verwalter, zurueckgehaltene Zusage);
  #       zurueckgespielt wird davon nur die Anfrage-Marke. Beide Richtungen
  #       brechen still: faellt ein Schluessel aus der Export-Liste, sieht das
  #       Archiv weiter vollstaendig aus (dieselbe falsche Auskunft wie bei (2));
  #       kommt einer zurueck, der nicht darf, steht die Haus-Kachel dauerhaft auf
  #       "Verwalter gefragt" oder eine gehaltene Zusage wird wieder scharf. Der
  #       Riegel dagegen ist `gdprUnhandledExportKeys()`: zu JEDEM exportierten
  #       Schluessel muss eine Antwort dastehen — zurueck (GDPR_KEY_MAP) oder
  #       ausgeschlossen mit Grund (GDPR_IMPORT_EXCLUDED). Genau dieses Vergessen
  #       ist 1375j passiert und lief zwei Aufgaben lang mit, ohne dass irgendwo
  #       etwas rot wurde.
  #       Rein rechnerisch, kein Browser (~1 s zusammen). Gegenprobe vor dem
  #       Eintragen (jeweils zurueckgedreht -> gruen): CRC im Zentralverzeichnis
  #       auf 0 gesetzt -> gdpr-zip 2x rot; die Zeile, die `fehlende-medien.txt`
  #       ins Archiv legt, entfernt -> gdpr-export 5x rot.
  #       Gegenproben zu (3), jeder Mutant vorher im Baum belegt, heiler Stand
  #       0 rot: gehaltene Zusage aus der Export-Liste -> 3 rot; gehaltene Zusage
  #       doch zurueckgespielt -> 1 rot; `verwalter_verlauf` wieder aus
  #       GDPR_KEY_MAP -> 2 rot; ein Ausschluss-Grund geloescht -> 3 rot;
  #       `Object.hasOwn` zurueck auf den nackten Zugriff -> 1 rot; das Sammeln
  #       der Ausschluesse entfernt (stilles Weglassen) -> 4 rot. Faelschlich rot
  #       wird er nicht: 20 von 20 Laeufen gegen den heilen Stand gruen.
  tests/gdpr-zip.smoke.mjs
  tests/gdpr-export.smoke.mjs
  # AUSKUNFT GEGEN SICHERUNG (1726): Die App fuehrte ZWEI Listen, die beide "die
  #       Daten dieses Menschen" meinen — `CATEGORY_SOURCES`
  #       (cloud-backup-engine.ts, gepflegt und kommentiert) und `EXPORT_KEYS`
  #       (gdpr-export.ts). Niemand hielt sie gegeneinander, und sie sind auf 28
  #       Schluessel auseinandergelaufen: Tagebuch, Aufgaben, Momente,
  #       Taschengeld, Welt-Listen, sechs von sieben Kalender-Schluesseln und der
  #       ganze Wolke-Index standen in der Sicherung und nicht in der Auskunft.
  #       Zwoelf davon hat der Pruefer als echten Inhalt angelegt und im Archiv
  #       nicht wiedergefunden (1714m). Nichts davon war je rot geworden — und
  #       das Archiv sah dabei vollstaendig aus, waehrend auf dem Knopf "Alle
  #       Daten exportieren" stand (S7, P16).
  #       Ein einmaliges Nachtragen haelt nicht; genau so sind die Listen ja
  #       auseinandergelaufen. Dieser Lauf verlangt zu JEDEM gesicherten
  #       Schluessel eine Einordnung — im Export ODER mit Grund in
  #       GDPR_EXPORT_OMISSIONS —, dieselbe Bauform, die die Server-Haelfte seit
  #       1550b hat (account-export-scope-guard.mjs). Wer einen Schluessel zur
  #       Sicherung hinzufuegt und den Export vergisst, wird rot statt still
  #       (S12: unmoeglich machen statt verbieten).
  #       Reine Rechnung: kein Server, kein Browser, kein Netz.
  #       GEMESSEN VOR DEM EINTRAGEN, auf dem Bau-Server (Node v22.23.2, WO DAS
  #       GATE LAEUFT — Checkout ef2e3103, die vier geaenderten Dateien
  #       voruebergehend eingespielt und danach zurueckgesetzt) und hier
  #       (v22.22.1, gegen faf777a9): je 5 von 5 gruen am heilen Stand.
  #       Die Mutanten liefen HIER, nicht dort — sie messen den Lauf, nicht die
  #       Laufzeit. Faengt er den Rueckfall? Acht Mutanten, jeder
  #       vor dem Ablesen als im Baum stehend belegt, jeder 5/5 rot und jeder an
  #       einem ANDEREN Halt: `aregoland_diary_entries` aus EXPORT_KEYS;
  #       erfundener Schluessel in CATEGORY_SOURCES; Ausschluss auf einen
  #       Schluessel, den die Sicherung gar nicht fuehrt; Ausschluss-Grund
  #       verkuerzt; Feld-Ausschluss ohne `keepFields`; Entkernung in
  #       `sanitizeExport` ausgebaut; Praefix `aregoland_msg_` aus EXPORT_KEYS;
  #       und — fuer die Vorbedingung — alle `keys`-Listen in CATEGORY_SOURCES
  #       geleert: dabei ist der Kern-Halt GRUEN ("0 geprueft, 0 offen") und
  #       allein die Vorbedingung faengt es. Der neunte blieb absichtlich gruen:
  #       Kategorie `wolke` in `cloud` umbenannt -> 0/5 rot, der Lauf haengt an
  #       den Schluesseln, nicht an Kategorie-Namen.
  tests/gdpr-export-scope.smoke.mjs
  # GERAETE-SPERRE (1029): Wird ein Geraet aus dem Konto entfernt, legt es sich
  #       still — "gar keine Verbindung mit Internet oder Funktionen" (Aras
  #       1018b). Das ist genau die Sorte Versprechen, die still brechen kann:
  #       Der Riegel haengt an ZWEI Tueren (window.fetch und der
  #       WebSocket-Konstruktor), und faellt nur eine weg, laeuft das Signaling
  #       weiter — die App sieht gesperrt aus und telefoniert trotzdem. Die
  #       Gegenrichtung ist genauso wichtig: ein kaputter oder halber
  #       Speicher-Eintrag darf NIE sperren, sonst sperrt ein Schreibfehler
  #       jemanden dauerhaft aus seinem eigenen Konto aus. Dazu, dass der Riegel
  #       im Speicher liegt (ein Neuladen darf nicht daran vorbeifuehren) und
  #       dass die WebSocket-Konstanten unveraendert bleiben (der Riegel haelt
  #       zu, er baut nichts um). Gegenproben vor dem Eintragen:
  #       WebSocket-Riegel entfernt, fetch-Riegel entfernt, unbekannter Grund als
  #       gueltig akzeptiert → je rot, zurueckgedreht → gruen.
  tests/device-lock.smoke.mjs
  # FERN-STILLLEGUNG (1159): Ein eigenes Geraet aus der Ferne zumachen, ohne es
  #       aus dem Konto zu werfen — Aras (1108c): "was ist wenn ich das da offen
  #       irgendwo gelassen habe und jetzt fummelt da jemand einfach dran?"
  #       Aufgemacht wird NUR vor Ort und NUR mit dem EUDI-Nachweis (1108h: "das
  #       wars dann"). Genau daran haengt alles: der Vergleichswert ist ein
  #       Fingerabdruck, den das signierte Flag mitbringt und der neben dem Riegel
  #       liegt — faellt er weg, ist die Sperre kein Schutz mehr, sondern ein
  #       Ziegelstein, den NIEMAND je wieder aufmacht (auch wir nicht, S11). Der
  #       Riegel muss einen solchen Eintrag darum als NICHT gesperrt lesen.
  #       Zweite stille Bruchstelle: der Merker, der eine aufgesperrte
  #       Stilllegung als erledigt vermerkt. Aufgesperrt wird ohne Netz, das Flag
  #       liegt danach weiter im Briefkasten — faellt der Merker weg oder laesst
  #       er sich zurueckdrehen, sperrt sich das Geraet beim naechsten Kontakt
  #       sofort wieder zu, und aus "kurz zugemacht" wird eine Dauersperre.
  #       Dazu die Abtipp-Schreibweise (der Nachweis wird von Hand abgeschrieben)
  #       und dass eine SPAETERE Stilllegung wieder greift.
  #       Gegenproben vor dem Eintragen: Fingerabdruck-Pruefung im Riegel
  #       entfernt, Rueckdreh-Schutz des Merkers entfernt → je rot,
  #       zurueckgedreht → gruen.
  tests/device-suspension.smoke.mjs
  # ENTSPERR-GEHEIMNIS (1061): Der Wert, mit dem ein Geraet wieder aufsperrt
  #       (Sperrbildschirm, Notknopf, "Geraet entfernt", verstecktes Profil), war
  #       bis hierher der `eudi_hash` — und der liegt im Klartext beim Server
  #       (`user_auth`, `eudi_identity_link`). Der Server kannte also den
  #       Tuer-Oeffner, waehrend die Texte "da kommt niemand rein, auch wir nicht"
  #       versprachen. Diese Trennung kann still zurueckfallen: ein `||` zuviel in
  #       `verifyUnlockInput`, und der Anker sperrt wieder mit auf — von aussen
  #       sieht alles gleich aus, denn beide Wege enden im offenen Konto.
  #       Die Gegenrichtung ist genauso wichtig: solange ein Bestandsgeraet noch
  #       kein eigenes Geheimnis hat, MUSS der alte Anker weiter oeffnen, sonst
  #       sperrt das Update Menschen aus ihrem eigenen Konto aus (harte Bedingung
  #       aus 1061a). Dazu, dass Abtippen nicht an Gross/klein, Leerzeichen oder
  #       Bindestrichen scheitert (der Wert wird von Hand abgeschrieben), und dass
  #       der Nest-Nachweis — gleiche Schreibweise, ganz andere Macht — hier NICHT
  #       aufsperrt. Gegenproben vor dem Eintragen: Vorrang des eigenen
  #       Geheimnisses entfernt, Uebergangs-Weg entfernt, Vereinheitlichung beim
  #       Vergleich entfernt → je rot, zurueckgedreht → gruen.
  tests/unlock-secret.smoke.mjs
  # NEST-SPEICHERGERAET (1052c): die neun `nest-*`-Pruefungen um `daemon/nest/`
  #       liefen bis hierher in KEINER Phase — 1b sammelt nur `signaling-server/`,
  #       1c nur `daemon/*smoke.mjs` (der Unterordner `nest/` faellt aus dem Glob),
  #       und in dieser kuratierten Liste standen sie nie. Dieselbe Luecke, wegen
  #       der `daemon/smoke.mjs` lange leise rot war (Deckblatt 1052).
  #       Warum sie hier hingehoeren: das Nest ist die Stelle, an der
  #       Browser-Krypto (`src/app/lib/nest/…`, Web Crypto) und Geraete-Krypto
  #       (`daemon/nest/…`, Node) aus DEMSELBEN Konto-Geheimnis dasselbe Material
  #       ableiten muessen — Bearer-Token, AES-GCM-Schluessel, Byte-Layout
  #       (iv||ct||tag). Laeuft eine Seite weg, sieht nichts kaputt aus: die App
  #       laedt weiter hoch, und erst beim Rausholen ist der Bestand unlesbar —
  #       auf dem EIGENEN Geraet des Nutzers, wo es keinen zweiten Abzug gibt.
  #       Dazu die beiden Tueren, die dicht bleiben muessen (Bearer aus dem
  #       Konto-Geheimnis fuers Hochladen/Lesen; die Rettungs-Marke, mit der ein
  #       Konto zurueckgeholt wird, OHNE dass das Nest den Tresor je oeffnen kann)
  #       und die Limit-Mathematik, ohne die die Platte volllaeuft.
  #       Gegenproben vor dem Eintragen (jede einzeln gebrochen, danach
  #       zurueckgedreht): HKDF-Salz des Byte-Schluessels verdreht -> byte-crypto
  #       rot; `tokenMatches` am Byte-Server auf `true` -> byte-retrieval rot;
  #       Rettungs-Marke ungeprueft -> recovery rot; eingetipptes Limit ignoriert
  #       -> fs-storage rot.
  #       Feste Horch-Ports: 18765 (settings) und 18767 (recovery) — unter 32768
  #       und repo-weit einmalig; byte-retrieval holt sich einen freien vom OS.
  #       Voraussetzung steht seit 1052b: better-sqlite3 loest ueber
  #       `daemon/nest/*.js` nach `daemon/node_modules` auf, und diesen Ordner
  #       legt der selbstheilende `npm ci`-Block weiter unten an — deshalb gab es
  #       fuer diese Tests frueher kein npm-Skript und keinen Gate-Platz.
  tests/nest-account-crypto.smoke.mjs
  tests/nest-byte-crypto.smoke.mjs
  tests/nest-byte-retrieval.smoke.mjs
  # NEST-VERTEILUNG (577a) — welches Geraet die Daten eines Bereichs HAELT, an wen
  # es sie schiebt und ob es sie danach lokal loescht. Drei Optionen pro Bereich
  # (`all`/`only-this`/`not-this`); jedes Geraet rechnet dieselbe reine Funktion
  # ueber dieselbe abgeglichene Wahl-Tabelle. Kippt die Wahrheits-Tabelle, loescht
  # ein Geraet still Daten weg, die sonst niemand haelt — `anyHolder` ist genau die
  # Schwelle dafuer. Seit 1257p faehrt der Test das ECHTE Modul; vorher bildete er
  # es im Testfile nach und konnte gar nicht rot werden.
  # Gegenproben vor dem Eintragen: `holdsLocally` auf nur `all` verkuerzt -> 1 rot;
  # `emits` auf `true` festgenagelt -> 1 rot; `holderDeviceIds` zaehlt `only-this`
  # mit -> 1 rot.
  tests/nest-distribution.smoke.mjs
  # WOLKE AUSLAGERN (577d) — welche Dateien der Auslagern-Filter trifft und was
  # „Bereinigen" lokal wirklich loeschen darf. Der Bereinigen-Plan ist die
  # gefaehrliche Haelfte: `cleanable` sind Dateien, die lokal WEGGELOESCHT werden,
  # weil sie in der Wolke liegen. Faellt die `inCloud`-Unterscheidung, loescht die
  # App Bytes, die es sonst nirgends mehr gibt. Der Filter selbst trifft ueber
  # Vorlage (Foto/Video/Dokument aus dem MIME) ODER Endung — zwei Wege, die beide
  # einzeln tragen muessen. Seit 1257t faehrt der Test das ECHTE Modul; vorher
  # bildete er es im Testfile nach und konnte gar nicht rot werden, und er lief
  # ausserdem in KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Vorlagen-Treffer aus `fileMatchesOffloadFilter`
  # entfernt -> 3 rot; `cachedLocally`-Unterscheidung in `planOffloadCleanup`
  # ignoriert -> 5 rot.
  tests/cloud-offload.smoke.mjs
  # DATEN-VERTEILER (717 Welle A) — der gemeinsame Unterbau, ueber den JEDER
  # Topf zwischen den eigenen Geraeten abgeglichen wird (Aufgaben, Kontakte,
  # Termine, Chat-Spiegel …). Vier Regeln tragen alles darauf: pro Topf+ID bleibt
  # nur der neueste Stand; „was kam seit X?" liefert Neues UND Loeschungen, und
  # faellt auf den VOLL-Stand zurueck, wenn der Frager vor dem Horizont liegt
  # (sonst bleibt ein lange abwesendes Geraet still fuer immer unvollstaendig);
  # LWW nimmt nur echt Juengeres an; und eine Loeschung wird von einem gleich
  # alten oder aelteren Stand NICHT wiederbelebt. Dazu der Pruef-Haken `accept`,
  # an dem die Toepfe ihre eigenen Riegel haengen (Selbst-Zertifizierung,
  # Absender-Autoritaet) — faellt er, greifen die alle nicht mehr.
  # Seit 1257s faehrt der Test das ECHTE Modul ueber seine oeffentliche Flaeche.
  # Vorher bildete er die Regeln im Testfile nach — und war der Test, auf den
  # sich die anderen Sync-Smokes zur Begruendung beriefen. Er lief ausserdem in
  # KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Wiederbelebungs-Riegel raus -> rot;
  # `accept`-Pruefhaken raus -> rot; Delta-Filter „nur Neueres" raus -> rot;
  # Horizont-Rueckfall auf den Voll-Stand raus -> rot (lief zunaechst gruen
  # durch, dafuer fehlte der Fall).
  tests/sync-engine.smoke.mjs
  # ANBIETER-GEHEIMNISSE DER NUTZER-WOLKE (524ax) — die Zugangsdaten zum
  # Speicher-Anbieter (S3-Secret, WebDAV-Passwort) liegen in einem EIGENEN Topf,
  # getrennt von der Klartext-Config. Zwei Dinge muessen dabei halten: (1) die
  # Trennung selbst — was `stripProviderSecretFields` in der offenen Haelfte
  # stehen laesst, reist unverschluesselt mit, ein dort vergessenes Passwort waere
  # also ein echtes Leck; (2) ein LEERES Feld ist kein Geheimnis. Faellt das,
  # raeumt ein Formular, in dem der Nutzer das Passwort-Feld leer laesst, seinen
  # Zugang weg — und das faellt erst beim naechsten Upload auf. Dazu
  # Prune-on-shorten mit Ordner-Grenze: eine gekuerzte Kette darf nur ihre EIGENEN
  # Geheimnisse verlieren, nicht die eines Nachbar-Ordners.
  # Seit 1257u faehrt der Test das ECHTE Modul; vorher baute er
  # `extractProviderSecrets` und einen Mini-Store im Testfile nach und lief in
  # KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Leer-Wert zaehlt als Geheimnis -> rot; `strip`
  # laesst das Geheimnis in der offenen Config -> rot; unbekannter Anbieter: alles
  # gilt als geheim -> rot; Prune ignoriert die Ordner-Grenze -> rot.
  tests/cloud-folder-secret-sync.smoke.mjs
  # ANBIETER-WALLET (548g) — die zentral angelegten Speicher-Konten (NextCloud,
  # S3, WebDAV). Ihr Zugang zerfaellt in zwei Haelften: die offene Config wandert
  # in den `providerAccountRef`-Index, der P2P zwischen den eigenen Geraeten
  # reist; das Geheimnis bleibt im getrennten Geheimnis-Topf. Bleibt das Passwort
  # im Index stehen, reist es mit — der Test prueft darum ausdruecklich, dass es
  # im serialisierten Index-Speicher NIRGENDS vorkommt. Beim Loeschen muessen
  # BEIDE Haelften verschwinden: ein zurueckbleibendes Geheimnis waere ein Zugang
  # ohne sichtbares Konto, den niemand mehr findet. Dazu die Belegt-Rechnung, die
  # die Unterordner der Kette mitzaehlt (die Anbieter-Kette vererbt sich nach
  # unten) — sonst zeigt die Oberflaeche zu wenig an und ein Konto laeuft
  # unbemerkt voll.
  # Seit 1257w faehrt der Test das ECHTE Modul; vorher baute er die Trennung und
  # die Belegt-Rechnung im Testfile nach und lief in KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Geheimnis bleibt im P2P-Index -> rot; Loeschen
  # laesst das Geheimnis liegen -> rot; Belegt zaehlt Unterordner nicht mit ->
  # rot; Wallet-Geheimnis wird gar nicht abgelegt -> rot; es kommt leer zurueck
  # -> rot.
  tests/cloud-wallet-accounts.smoke.mjs
  # NUTZER-WOLKE, CLIENT-SEITIGES SEEDING (524 A6b-pre) — beim Hochladen baut der
  # Client den Schreibweg SELBST aus dem lokalen Ordner-Index, statt ihn beim
  # Server zu holen. Der tragende Riegel ist die Doppel-Bedingung: eine Position
  # wird nur dann Kandidat, wenn ihr Anbieter direkt-faehig ist UND sich ein
  # Adapter wirklich aufloesen laesst. Faellt die zweite Haelfte, gilt eine
  # Position mit noch nicht angekommenem Geheimnis als gangbar — der Client
  # schriebe ins Leere, statt sauber auf den Server-Weg zurueckzufallen. Dazu:
  # der storage_key folgt dem Server-Muster und ist fuer ALLE Kandidaten
  # derselbe (eine Datei an mehreren Orten, nicht mehrere Dateien), und ein
  # Unterordner erbt die Kette vom Top-Ordner.
  # ACHTUNG beim Erweitern: Der Zyklus-Fall im Ordner-Baum laeuft gegen ein
  # LESE-BUDGET im Testfile. Ohne den `seen`-Schutz im Modul haengt die Schleife
  # endlos — gemessen: der Test lief in den Gate-Timeout statt rot zu werden, und
  # ein Haenger meldet sich hier als „nicht widerlegt, einfach neu anstossen".
  # Genau das tarnt einen echten Rueckfall als Flackern. Mit Budget: 1 rot.
  # Seit 1257x faehrt der Test das ECHTE Modul; vorher baute er Diskriminator,
  # Top-Ordner-Suche und Kandidaten-Auswahl im Testfile nach und lief in KEINEM
  # Workflow. `topFolderIdLocal`/`seedFolderUploadLocally` sind dafuer exportiert
  # worden (kein Aufrufer ausserhalb von cloud-api.ts).
  # Gegenproben vor dem Eintragen, je gegen den heilen Stand (3 Laeufe gruen) und
  # gegen den Mutanten: Adapter-Pruefung raus -> 1 rot; Direkt-Faehigkeit raus ->
  # 2 rot; onedrive gilt als direkt-faehig -> 2 rot; Top-Ordner-Aufstieg raus ->
  # 4 rot; storage_key-Muster veraendert -> 1 rot; Zyklus-Schutz raus -> 1 rot.
  # Laufzeit ~3 s.
  tests/cloud-user-index-seed.smoke.mjs
  # CROSS-OWNER-ZUSTELLUNG (548l) — eine Kopie aus dem Haus in die EIGENE Wolke
  # des Mitglieds, P2P ueber den Haus-Sync (Angebot -> Annahme -> Chunks ->
  # Bestaetigung). Zwei Dinge haengen daran, und beide verlieren still, wenn sie
  # brechen: der OUTBOX-REDUCER (ein Auftrag darf nie verschwinden, solange er
  # nicht bestaetigt ist — offline bleibt er 'pending', ohne Wolke beim
  # Empfaenger 'no_cloud', erst ein `ack` raeumt ihn weg) und der IDEMPOTENTE
  # EMPFANG (ein verlorenes `ack` darf keine zweite Datei erzeugen).
  # Gefahren wird der ECHTE Weg bis in den eigenen Index: Chunks in VERDREHTER
  # Reihenfolge rein, Datei mit Herkunfts-Markern raus.
  # ACHTUNG beim Erweitern: der fruehe no_cloud-Riegel ist am ERGEBNIS nicht
  # messbar. Faellt er weg, sagt der Empfaenger zu, nimmt die ganze Datei
  # entgegen und meldet DANN den Fehlschlag — abgelegt wird auch dann nichts,
  # und der Test blieb gruen. Gemessen wird darum, WIE OFT der Empfaenger
  # antwortet: einmal (Absage) statt zweimal (Zusage + Fehlschlag). Erst damit
  # faellt der Mutant.
  # Seit 1257aa faehrt der Test das ECHTE Modul; vorher importierte er NULL
  # Zeilen App-Code (Chunking und Reducer im Testfile nachgebaut) und lief in
  # KEINEM Workflow.
  # Gegenproben vor dem Eintragen, je gegen den heilen Stand (3 Laeufe gruen) und
  # gegen den Mutanten: no_cloud-Riegel raus -> 1 rot; Idempotenz-Riegel raus ->
  # 1 rot; Vollstaendigkeits-Riegel raus -> 1 rot; reject/no_cloud loescht den
  # Auftrag -> 2 rot; offline loescht den Auftrag -> 2 rot; Diskriminator
  # akzeptiert alles -> 1 rot.
  # Laufzeit ~12,5 s — davon 8 s der ECHTE Angebots-Timeout im Offline-Fall.
  tests/space-cloud-cross-owner.smoke.mjs
  # LOESCH-ANTRAG AN DAS ABSENDER-HAUS (548f, DSGVO) — der Patient beantragt,
  # das Haus entscheidet. Der Antrag ist ein normaler Haus-Index-Record, der
  # P2P wandert. Der tragende Riegel ist die HAUS-BINDUNG beim Entscheiden:
  # `decideSpaceCloudFileDeleteRequest` nimmt nur Antraege des Hauses an, aus
  # dem heraus entschieden wird. Faellt sie, entscheidet ein Admin ueber
  # Antraege eines fremden Hauses. Dazu die beiden Wirkungen, die auseinander
  # gehalten werden muessen: `accept` loescht die beantragte Datei (und NUR sie),
  # `reject` loescht nichts — und in beiden Faellen bleibt der Antrag als
  # NACHWEIS liegen, mit Entscheider, Grund und Zeitpunkt.
  # Seit 1257ab faehrt der Test das ECHTE Modul; vorher importierte er NULL
  # Zeilen App-Code (Create/List/Decide im Testfile nachgebaut) und lief in
  # KEINEM Workflow.
  # ACHTUNG beim Erweitern: der Test wartet zwischen Anlegen und Entscheiden
  # bewusst auf die naechste Millisekunde. Das ist keine Bequemlichkeit, sondern
  # die Umgehung eines gemeldeten Fehlers (`updatedAt` in ms + `>=` im
  # LWW-Riegel: eine Entscheidung in derselben Millisekunde wird still
  # verworfen, waehrend die Datei trotzdem geloescht wird). Wer das Warten
  # herausnimmt, bekommt einen von der Maschinen-Geschwindigkeit abhaengigen
  # Test — genau so ist der Fehler aufgefallen.
  # NICHT gedeckt: die Haus-Trennung im Index selbst (1051a) — die haengt an
  # `space-cloud-index-sync` und wird dort geprueft. Nachgemessen: der Ausbau
  # dieses Riegels laesst DIESEN Test gruen.
  # Gegenproben vor dem Eintragen, je gegen den heilen Stand (5 Laeufe gruen) und
  # gegen den Mutanten: Haus-Bindung raus -> 2 rot; accept loescht nicht -> 1 rot;
  # reject loescht auch -> 2 rot; Status wird nicht gestempelt -> 2 rot;
  # pending-Filter raus -> 2 rot.
  tests/space-cloud-delete-request.smoke.mjs
  # HAUS-WOLKE, CLIENT-SEITIGES SEEDING (524ck A6b-pre) — der tragende Riegel ist
  # das BRUECKEN-GATE: nur ein Geraet, das die Speicher-Geheimnisse des Ordners
  # haelt, baut die Kandidaten-Kette. Ein normales Mitglied bekommt keine — es
  # mintet nur die IDs und relayt die Bytes ueber die Bruecke. Faellt das Gate,
  # baut ein Mitglied eine Kette aus Geheimnissen, die es nicht hat, und schiebt
  # die Bytes an der Bruecke vorbei ins Leere. Dazu der commit-Diskriminator:
  # ein client-seitiger Anbieter schreibt index-only (KEIN Server), onedrive
  # geht weiter ueber den Server.
  # ACHTUNG beim Erweitern: das Gate hat ZWEI Haelften, und ein Fall misst nur
  # eine. „Mitglied ohne Slots" faellt schon daran durch, dass die Geheimnis-
  # Liste leer ist — der ADAPTER-Riegel wurde dabei ausgebaut und der Test blieb
  # gruen. Erst der Fall „Slot ist da, Adapter loest nicht auf" (Geheimnis noch
  # nicht angekommen) trifft ihn. Ebenso redundant: die Direkt-Faehigkeits-
  # Pruefung im selben Filter — `buildSpaceDirectAdapter` lehnt onedrive ohnehin
  # ab, ihr Ausbau allein macht nichts rot.
  # `fetch` ist hier UMGEBUNG (Speicher und Server), nicht der Beweis; beobachtet
  # wird, WELCHE Adresse angefasst wird.
  # Seit 1257ac faehrt der Test das ECHTE Modul; vorher importierte er NULL
  # Zeilen App-Code (Entscheidungs-Logik im Testfile nachgebaut) und lief in
  # KEINEM Workflow.
  # Gegenproben vor dem Eintragen, je gegen den heilen Stand (3 Laeufe gruen) und
  # gegen den Mutanten: Adapter-Pruefung beim Seeden raus -> 2 rot; Bruecke
  # seedet nie -> 4 rot; Positions-Sortierung umgedreht -> 1 rot;
  # commit-Diskriminator auf „alles ueber den Server" -> 2 rot, auf „alles
  # index-only" -> 1 rot; storage_key-Muster veraendert -> 2 rot.
  # Laufzeit ~4 s.
  tests/space-cloud-a6b-pre.smoke.mjs
  # ANBIETER-GEHEIMNISSE DER HAUS-WOLKE (524bi/524bw) — dasselbe wie oben, aber
  # haus-skopiert, und mit einem zusaetzlichen Riegel, an dem echte Zugangsdaten
  # haengen. Drei Dinge muessen halten: (1) die id traegt das HAUS mit — zwei
  # Haeuser mit gleichem Ordner und gleicher Position duerfen sich nicht
  # ueberschreiben, sonst bekommt Haus A den Speicher-Zugang von Haus B; (2) beim
  # Zusammensetzen fuer den Adapter gewinnt das GEHEIMNIS ueber die offene Config
  # — die offene Haelfte wird verteilt und koennte den echten Zugang sonst mit
  # einem Platzhalter ueberschreiben; (3) der Catch-up: einen Geheimnis-Snapshot
  # bekommt NUR ein bevollmaechtigtes Bruecken-Geraet mit noch gueltigem Grant,
  # und nur der Gruender antwortet ueberhaupt. Faellt einer dieser drei Riegel,
  # gibt ein Geraet die Zugangsdaten der Haus-Wolke an jemanden heraus, der sie
  # nicht haben darf — lautlos.
  # Seit 1257v faehrt der Test das ECHTE Modul; vorher baute er id-Bildung,
  # Extraktion und einen Mini-Store im Testfile nach und lief in KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Haus faellt aus der id -> rot; offene Config
  # gewinnt ueber das Geheimnis -> rot; Bevollmaechtigten-Liste raus -> rot;
  # Ablauf-Riegel raus -> rot; Nur-der-Gruender-Riegel raus -> rot; Prune
  # ignoriert die Haus-/Ordner-Grenze -> rot.
  tests/space-cloud-folder-secret-sync.smoke.mjs
  # HAUS-WOLKE DIREKT-ADAPTER (524bv) — wer die Bytes selbst bewegen darf. Ein
  # Adapter entsteht NUR fuer einen direkt-faehigen Anbieter, dessen Slot an
  # diesem Geraet wirklich liegt UND dessen Zugang hier vollstaendig ist. Der
  # gefaehrlichste Fehler ist nicht ein fehlender Adapter (dann faellt der
  # Transfer auf Server/Relay zurueck), sondern ein Adapter aus FREMDER Config:
  # „eigener PC" braucht gar keine Config, also nimmt sein Adapter alles, was man
  # ihm gibt — die Bytes laegen dann woanders, als die Datei-Zeile behauptet, und
  # nichts meldet sich. Der Test faehrt darum genau diesen Fall (S3-Slot, gefragt
  # wird nach „eigener PC").
  # Seit 1257ad faehrt er das ECHTE Modul; vorher baute er die drei Funktionen im
  # Testfile nach und lief in KEINEM Workflow.
  # Gegenproben vor dem Eintragen: Haus faellt aus dem Praefix -> rot; Haus
  # faellt aus der slotId -> rot; `extractNonSecretConfig` behaelt das Geheimnis
  # -> rot; BEIDE Anbieter-Filter (aussen in `buildSpaceDirectAdapterByProvider`
  # + innen in `buildSpaceDirectAdapter`) zugleich raus -> rot.
  # WISSENSWERT: die beiden Anbieter-Filter sind ein DOPPELTER Riegel — jeder
  # einzeln entfernt bleibt gruen, weil der andere greift. Das ist Absicht (S12),
  # aber es heisst: eine rote Zeile hier bedeutet, dass BEIDE weg sind. Ebenso
  # nicht festnagelbar: der Zweig „Anbieter nicht direkt-faehig" (onedrive) —
  # `resolveStorageAdapter` gibt fuer ihn ohnehin null zurueck, die Gegenprobe
  # bleibt also gruen. Und `webdav` taugt in Node NICHT als Gegen-Anbieter: es
  # scheitert schon an `isNativeHttpAvailable()`, die Zeile praefte dann nichts
  # (genau der Fehler, den 1257ad in der ersten Fassung hatte).
  tests/space-cloud-direct-transfer.smoke.mjs
  tests/nest-fs-storage.smoke.mjs
  # CORS AM NEST (2098br) — die Klasse „neben dem Browser sieht alles gesund aus".
  # Die Oberflaeche ist ein Browser; vor jedem `fetch` mit eigenen Kopfzeilen
  # (hier alle, schon wegen `Authorization`) schickt er eine Vorabfrage
  # (`OPTIONS`) OHNE Anmeldung. Der Nest-Server liess sie durch die Bearer-
  # Pruefung laufen und antwortete 401 — die eigentliche Anfrage ging nie los.
  # Dazu trug keine Antwort eine `Access-Control-*`-Zeile. In der App stand
  # „Nicht erreichbar", waehrend `curl` und PowerShell (die keine Vorabfrage
  # schicken und keiner CORS-Regel unterliegen) sauber antworteten: JEDER Weg
  # neben dem Browser meldete „gesund", nur der Weg der App war zu. Genau dafuer
  # faehrt der Test die Vorabfrage ausdruecklich, mit dem Kopfzeilen-Satz, den
  # `uploadToNestDevice` wirklich schickt.
  # Gegenproben vor dem Eintragen (acht Stueck, jede einzeln gebrochen und
  # danach zurueckgedreht, Reset per `diff` geprueft): OPTIONS wieder durch die
  # Auth -> rot; Allow-Origin-Zeile weg -> rot; jeder Origin erlaubt (das
  # bequeme `*`) -> rot; `x-nest-hash` faellt aus Allow-Headers -> rot;
  # Allow-Methods weg -> rot; `Vary: Origin` weg -> rot; Max-Age weg -> rot;
  # abgelehnter Origin ohne Grund im Log (P14) -> rot.
  # WISSENSWERT: der Test macht Server UND Store im `finally` zu. Ohne das wird
  # aus einer roten Zeile ein HAENGER — der Server horcht weiter, der Prozess
  # endet nie, und der Ausfall sieht aus wie „laeuft noch" statt wie „kaputt".
  tests/nest-cors.smoke.mjs
  # CODE A AUS EINER DATEI (2098bq) — ein zweiter EINGABE-Weg fuer den
  # gegenseitigen Kopplungs-Beweis. In einem Container gibt es kein Terminal, und
  # ein Argument hilft nicht: die App zeigt Code A erst, NACHDEM Code S
  # eingeloest ist. Eine Datei schon. Weil der Weg an einem Sicherheits-Beweis
  # haengt, wird er gefahren statt behauptet — besonders die Gegenrichtung.
  # Gegenproben vor dem Eintragen (fuenf Stueck, jede einzeln gebrochen und
  # danach zurueckgedreht, Reset per `diff` geprueft): jeder Code wird
  # angenommen -> rot; Vergleich nicht mehr normalisiert -> rot; der Einmal-Code
  # bleibt liegen -> rot; die Frist wird ignoriert -> rot; die fuenf Fehlversuche
  # werden nicht gedeckelt -> rot.
  # WISSENSWERT: die letzten beiden Gegenproben waren zuerst ein HAENGER bzw.
  # GRUEN — der Test sagte blind `await`, und ohne Deckel lief der Versuch
  # einfach bis zur Frist und kam trotzdem mit „nein" heraus. Die Frist steht
  # darum jetzt weit und wird MITGEMESSEN (`finished(...)`), nicht nur das
  # Ergebnis. NICHT geprueft, mit Absicht: der Weg OHNE Datei-Pfad — der greift
  # auf `/dev/tty` und wartet, wo ein Terminal da ist, auf eine Eingabe, die nie
  # kommt.
  tests/nest-pair-code-a-file.smoke.mjs
  tests/nest-recovery.smoke.mjs
  tests/nest-settings.smoke.mjs
  tests/nest-storage-quota.smoke.mjs
  # ZEIT-ANKER (1203) in `nest-sync-store`: die Zeit-Achse `t(n)` steht relativ zur
  # echten Uhr (`t(0)` = 10 Tage zurueck) und muss es bleiben — festes
  # Kalender-Datum verboten. Die Loesch-Notizen im Speicher werden nach 180 Tagen
  # geraeumt (daemon/nest/sync-store.js, TOMBSTONE_RETENTION_MS, gegen
  # `Date.now()`); auf festen Daten lebt der geloeschte Eintrag danach wieder auf
  # und die Pruefung wird von selbst rot (Klasse Fehler #81). Ein Waechter-Check
  # ganz oben in der Datei faengt einen Rueckfall ab.
  tests/nest-sync-store.smoke.mjs
  # MELDE-STELLE DER CI-LAEUFE (1119): der Waechter ueber dem Waechter. Seit
  #       1119 kann `report-failure.py` eine Meldung auch BEWUSST unterdruecken —
  #       naemlich wenn der Lauf einen laengst ueberholten Stand geprueft hat.
  #       Eine Unterdrueckung ist die gefaehrlichste Aenderung, die man an einem
  #       Sicherheitsnetz machen kann: greift sie zu weit (Forgejo benennt ein
  #       Feld um, der Token verliert ein Recht, ein Antwort-Format aendert sich),
  #       macht ein roter Kern-Ablauf keine Aufgabe mehr auf und NIEMAND merkt es
  #       — es passiert ja nichts. Genau die "leise kaputt"-Klasse, gegen die
  #       dieses Gate gebaut ist, nur eine Ebene hoeher: hier faellt das Netz
  #       selbst aus, nicht der Code darunter.
  #       Geprueft wird das Verhalten, nicht der Quelltext — das echte Skript
  #       laeuft gegen einen gestellten Forgejo-Server, und der Test schaut nach,
  #       was gepostet wurde. Der Schwerpunkt liegt auf der Gegenrichtung: jede
  #       Unsicherheit (Spitze nicht abrufbar, Laufliste unlesbar oder in
  #       fremdem Format, Lauf der Spitze abgebrochen/uebersprungen/auf Freigabe
  #       wartend, fremder Workflow, `head_sha` vom Server ignoriert, Pruefung
  #       gestolpert) MUSS melden. Dazu die unveraenderte Doppel-Sperre.
  #       Gegenproben vor dem Eintragen (zehn Stueck, jede einzeln gebrochen und
  #       danach zurueckgedreht): commit_sha-Nachpruefung entfernt,
  #       Abbruch-Zustaende ignoriert, Freigabe-Vorbehalt ignoriert, workflow_id
  #       ignoriert, Pruefung ganz abgeschaltet, anonymes Nachfassen entfernt,
  #       und die vier Unsicherheiten je auf "schweigen" gedreht → je rot.
  #       Kein fester Horch-Port: der gestellte Server nimmt Port 0, das
  #       Betriebssystem sucht einen freien — kollidieren kann er also nie.
  tests/report-failure-outdated.smoke.mjs
  # ROTE PRUEFUNG IM KOPF (2329): Die Deploy-Failure-Meldung nennt die rote
  #       Pruefung in einem eigenen Feld, gelesen aus dem GANZEN Protokoll —
  #       fuer Smoke (✗/FAIL), node --test (TAP), Playwright (Zusammenfassung
  #       und globaler Fehler) und Phase 0 — und sagt „nicht ablesbar", wo sie
  #       nichts findet. Anlass: 34 von 59 Meldungen trugen keine Fehler-Zeile.
  #       Mutanten (2329): TAP-Muster entfernt → rot; Phase-2-Abschnitt ab dem
  #       LETZTEN statt dem ersten Kopf (globaler Fehler steht davor) → rot.
  tests/report-failure-befund.smoke.mjs
  # VOLLER GERAETESPEICHER (1445): Was bei vollem localStorage NICHT passieren
  #       darf. Gemessen wurde (1445b), dass ein volles Handy einem GESUNDEN
  #       Tablet Daten wegnimmt: der Verteiler las "steht in der Historie, fehlt
  #       im Bestand" grundsaetzlich als "geloescht" und erfand dafuer notfalls
  #       einen Lösch-Zeitpunkt. Dazu meldete die Zustell-Warteschlange ans Kind
  #       "leer", weil das Einreihen scheiterte, und ein Topf quittierte eine
  #       Fern-Aenderung mit "uebernommen", obwohl nichts lag.
  #
  #       Warum das ins Netz gehoert: Diese Klasse zeigt sich NUR, wenn ein
  #       Geraet wirklich voll ist — im Alltag der Entwicklung also nie. Faellt
  #       eine der Reparaturen wieder heraus, merkt es kein Mensch, bis auf
  #       einem echten Geraet Daten verschwinden, und dann sieht niemand die
  #       Ursache. Genau die "leise kaputt"-Klasse, gegen die dieses Netz gebaut
  #       ist. Und die Gegenrichtung ist genauso empfindlich: eine echte
  #       Loeschung MUSS weiterhin ankommen, sonst waere die Reparatur nur ein
  #       Tausch des einen Datenverlusts gegen den anderen — der Test nagelt
  #       beide Richtungen fest.
  #
  #       Seit 1445r zaehlt derselbe Lauf zusaetzlich die SPEICHER-ANZEIGE nach:
  #       `estimate()` sieht den Schluessel-Speicher gar nicht, die Seite meldete
  #       darum „0 B belegt von 480 MB", waehrend nichts mehr hineinging. Geprueft
  #       wird, dass abgezaehlt statt geschaetzt wird, dass die Aufschluesselung
  #       dieselbe Summe ergibt (nichts faellt unter den Tisch) — und dass „voll"
  #       NUR nach einem WIRKLICH abgelehnten Schreibvorgang gilt, nie gegen einen
  #       geratenen Deckel (**A17**).
  #
  #       Seit 1445ac prueft derselbe Lauf zusaetzlich, dass der HINWEIS haelt,
  #       solange der Grund besteht (**P14**). Anlass: ein gelungener
  #       Schreibvorgang loeschte jeden Merker bis zu seiner eigenen Groesse —
  #       nach der Annahme „es gingen N Zeichen durch, also sind N frei". Das
  #       gilt nur bei einem NEUEN Schluessel; beim Ueberschreiben eines
  #       bestehenden gibt der Browser den alten Wert im selben Zug frei, noetig
  #       ist bloss die Differenz. Ein gleich grosses Ueberschreiben braucht also
  #       NULL Platz, gelingt auch randvoll — und raeumte dabei alle Merker weg.
  #       Es traf ausgerechnet den Kinderschutz, weil die Bedingung an der
  #       Groesse hing: je KLEINER der abgelehnte Schreibvorgang, desto leichter
  #       fiel sein Merker — und klein sind genau die Warteschlangen.
  #       Geprueft wird beides: der Merker haelt beim gleich grossen
  #       Ueberschreiben, UND er geht weg, sobald wirklich Platz da ist. Die
  #       Zusage ist dabei nicht „er bleibt immer", sondern: er geht nur weg,
  #       wenn der abgelehnte Stand auch WIRKLICH liegt — verdient statt geraten.
  #
  #       Gemessen vor dem Eintragen, nach dem Zubau von 1445ac neu erhoben:
  #       30 Laeufe gegen den heilen Stand -> 30x gruen, 0x falsch-rot,
  #       langsamster Lauf 1717 ms (kein Browser, kein Netz, kein Server — nur
  #       ein localStorage-Ersatz mit echtem Kontingent; er bildet ab, dass ein
  #       Ueberschreiben den alten Wert freigibt — sonst traefe die Probe nichts).
  #       Gegen kaputte Staende (je eine Reparatur zurueckgedreht, danach wieder
  #       hergestellt) -> rot bei allen zwoelf: Lösch-Zeitpunkt wieder erfunden;
  #       Verteiler glaubt einem Topf blind; Zustell-Warteschlange schluckt
  #       wieder; Raum-Liste laeuft nur den localStorage ab; Nachhol-Brett
  #       entfernt; `writeLocal` wirft wieder durch; Kind quittiert blind;
  #       `isDeviceStorageTight` ignoriert den Schluessel-Speicher wieder;
  #       `measureLocalStore` zaehlt den Schluessel nicht mit; Erfolg beweist
  #       wieder seine volle Groesse; unbekannte Vorgroesse gilt als neuer
  #       Schluessel; Ueberschreiben beweist die volle neue Groesse.
  #
  #       1409 haengt elf weitere Mutationen daran, je 3 von 3 Laeufen rot:
  #       FSK-Ruecksperre nimmt den lockereren Satz nicht mehr weg; Wert-Topf
  #       sendet ohne Stempel; Wert-Topf laesst sich vom aelteren Fern-Stand
  #       ueberschreiben; `readValueAt` liest wieder am Nachhol-Brett vorbei;
  #       Einkauf kuendigt ohne Ablage an; Taschengeld-Buchung gilt als
  #       getaetigt; Tagebuch-Eintrag gilt als gespeichert; Neuverbinden-Phase
  #       springt ohne Wahl auf „chosen"; Welt-Filter gilt als uebernommen;
  #       Verwalter-Freigabe ohne Replay-Merker zugelassen; Einmal-Teil gilt als
  #       eingeloest.
  #       Dazu zwei aus 1409z, je 3 von 3 Laeufen rot: Anker-Satz und
  #       Konto-Geraete-Liste wieder ueber das Nachhol-Brett gelesen. Beides ist
  #       eine ERLAUBNIS, keine Warteschlange — ein Satz, den der Speicher nicht
  #       angenommen hat, darf nichts freischalten (R1). Der Lese-Riegel faengt
  #       genau die zwei NICHT; er sortiert nach „hat einen Topf".
  #       Der Satz „`registerJsonArrayPot` gibt sein Schreib-Ergebnis nicht
  #       weiter" stand hier bis 1409b und stimmt nicht mehr: der Helfer prueft
  #       es seit 1445 in BEIDEN Zweigen. Was der Lauf nicht unterscheiden kann,
  #       ist WELCHER der beiden Riegel greift — darum steht im Lauf ein Topf,
  #       der absichtlich luegt; der hat nur den zweiten.
  tests/voller-speicher.smoke.mjs
  # 2117: A refused write is never followed by removing what it was meant to
  #       preserve. Measured before the repair in a real browser: on a full
  #       device a profile switch removed each original after an ignored copy,
  #       and a value above the shelf's ceiling was then nowhere — both the
  #       profile left and the profile entered. Same shape at an approved house
  #       join (acknowledged away, „angenommen" shown) and four migrations.
  #       Measured before entering it here: 30 runs against the healthy state
  #       -> 30x green, 0x false red, slowest run 3558 ms (no browser, no
  #       network — a localStorage stand-in with a real quota).
  #       Against broken states, each red in its own block: move removes the
  #       source regardless; move counts `shelved` as moved; a failed entry
  #       does not put the left profile back; `storeApprovedSpace` answers true
  #       regardless; the hook settles without asking `held`; legacy rename,
  #       group-event queue, support ticket and old requests each remove their
  #       source regardless.
  tests/write-before-remove.smoke.mjs
  # 1409w: Der Riegel fuer die LESE-Seite. Schadensklasse in einem Satz: eine
  #        Datei registriert einen Topf am Daten-Verteiler UND liest einen ihrer
  #        eigenen `writeLocal`-Schluessel roh am `localStorage`. Dann laufen
  #        zwei Sichten auf denselben Schluessel auseinander — `readState()`
  #        sieht das Nachhol-Brett, der Inhalts-Leser daneben nicht, und der
  #        Abgleich bietet einem Geschwistergeraet an, was der Mensch auf seinem
  #        eigenen Schirm nicht hat. Genau das trug beide nachgestellten Faelle
  #        aus 1409k.
  #        KEIN Linter-Fall: die Regel verknuepft ZWEI Stellen ueber den
  #        Schluessel (Topf hier, roher Leser dort); eslint sieht jede Zeile fuer
  #        sich. Der zeilen-lokale Schreib-Riegel steht in `eslint.config.js`.
  #        Die Klasse ist seit 1409n leer; dieser Lauf haelt sie leer. Ein Satz
  #        in der Doku waere eine Bitte an den naechsten Bauenden und kein Schutz
  #        (**S12**) — dasselbe Argument wie beim Schreib-Riegel.
  #        Gemessen vor dem Eintragen: 30 Laeufe gegen den heilen Stand -> 30x
  #        gruen, 0x falsch-rot, langsamster Lauf 910 ms (kein Browser, kein
  #        Netz — nur ein Verzeichnis-Durchlauf ueber `src/`).
  #        Gegen kaputte Staende, je 3 von 3 Laeufen rot: ein Inhalts-Leser im
  #        Baum wieder roh (`loadShoppingItems`), und — der wichtigere — ein
  #        TOTES Suchmuster (umbenannter Verteiler-Griff). Der zweite faellt nur
  #        auf, weil der Lauf zusaetzlich festhaelt, dass er ueberhaupt Dateien
  #        mit einem Topf gefunden hat: „0 Funde" darf nicht heissen koennen,
  #        dass das Muster nicht mehr trifft.
  tests/lese-seite.smoke.mjs
  # 1545m: MITGEBRACHTE HAUS-ADRESSEN — der Abgleich, der je nachgewiesener
  #        Adresse ein eigenes Zertifikat holt und ihren nginx-Block schreibt
  #        (`deploy/space-domains/space-domains.sh`).
  #        Schadensklasse in einem Satz: ein erzeugter server-Block, der MEHR
  #        Namen einfaengt als seinen eigenen, bekommt jede Anfrage an einen
  #        unbekannten Namen — also unsere eigenen Adressen, sobald dort etwas
  #        nicht stimmt. Ein einzelnes fremdes Haus stuende dann vor Aras'
  #        eigener Seite. Zweite Klasse: der Abgleich raeumt weg, was nicht auf
  #        der Ziel-Liste steht — eine unvollstaendig gelesene Liste nimmt
  #        darum Seiten vom Netz, die stehen sollen. Dritte Klasse (1545ah):
  #        der erzeugte Block traegt nur noch Port 443, Ausstellung und
  #        Erneuerung haengen damit daran, dass unser Port-80-Block der
  #        Default-Server bleibt — kippt das, ist es 90 Tage lang unsichtbar
  #        und dann sind die Zertifikate abgelaufen.
  #        WAS ER ZUSICHERT, ist unser Skript: welche Dateien es schreibt, was
  #        darin steht, was es wegraeumt, wann es zurueckdreht, wann es lieber
  #        gar nichts tut, und dass es die ACME-Erreichbarkeit bei jedem Lauf
  #        selbst misst. NICHT zugesichert ist, dass nginx die Datei annimmt —
  #        nginx und certbot sind hier nicht installiert (gemessen 02.09.2026)
  #        und laufen als Attrappe. Der echte Parser laeuft auf dem App-Server
  #        als `nginx -t` VOR jedem Reload; genau diesen Griff misst Punkt 6
  #        mitsamt der Ruecknahme. Eine Zusicherung ueber die Laufzeit waere
  #        hier keine ueber unseren Code.
  #        Gemessen auf der Laufzeit, auf der das Gate WIRKLICH laeuft: nach
  #        dem Wechsel aus 1577 ist das Node v22.23.2 auf dem Bau-Server —
  #        12 von 12 Laeufen gruen, 0 falsch-rot. Dazu AL v22.22.1 8 von 8, und
  #        VOR dem Wechsel auf v24.18.0 ebenfalls 12 von 12. Der Lauf haelt also
  #        ueber den Fassungswechsel hinweg, in beide Richtungen gemessen.
  #        DIESER LAUF IST VOM FASSUNGSWECHSEL NICHT BETROFFEN: er laedt kein
  #        natives Modul (nur child_process, http, fs, os, path, url). Die
  #        V8-ABI-Bindung, die better_sqlite3.node beim Wechsel unbrauchbar
  #        macht (1577), kann ihn nicht treffen.
  #        Hermetisch (eigener Sandkasten unter /tmp, eigener HTTP-Server auf
  #        zufaelligem Port, kein Netz).
  #        Gegenproben, je einzeln gesetzt und danach zurueckgedreht — 21 rot:
  #        `default_server` im erzeugten Block (auf dem Bau-Server nachgemessen,
  #        3 von 3 rot); ein zweiter Name im `server_name`; `nginx -t`-Riegel
  #        weg (laedt dann auf einer abgelehnten Konfiguration neu); include-
  #        Zeile an den DATEIANFANG (dann kann ein erzeugter Block Default-
  #        Server werden); Kopfzeilen-Pruefung der Antwort weg; HTTP-Status-
  #        Pruefung weg; Aufraeumen weg; Block auch OHNE Zertifikat; Token nicht
  #        mitgeschickt; Zertifikat IMMER wegwerfen (auch bei blossem Ruhen —
  #        das fuehrt bei einem Haus, das mehrfach ruht und aufwacht, an die
  #        Ausstellungs-Grenzen); Zertifikat NIE wegwerfen (dann haelt der
  #        Erneuerungs-Timer es fuer eine Adresse am Leben, die uns nichts mehr
  #        angeht — R6); Bremse nach einem gescheiterten Zertifikats-Versuch
  #        weg (klopft dann viermal pro Stunde bei der Zertifikats-Stelle an,
  #        fuer immer); Bremse laeuft nie ab; ACME-Selbsttest ganz weg;
  #        Selbsttest misst, aber ohne Folgen; Probe-Datei bleibt liegen;
  #        Selbsttest fragt unter UNSEREM Namen statt unter einem fremden (dann
  #        prueft er den Weg, den eine Kundenadresse gar nicht nimmt); IMMER
  #        neu laden (dann bekommt nginx 96-mal am Tag einen Reload fuer nichts
  #        — beim ersten echten Lauf auf dem App-Server so gemessen); NIE neu
  #        laden; Block immer schreiben statt nur bei Unterschied; Entfernen
  #        zaehlt nicht als Aenderung.
  #        Und einer, der GRUEN bleiben MUSS: eine reine Umbenennung im Skript
  #        (`acme_erreichbar`, `sicher_neu_laden`, `fehlversuch_frisch`,
  #        Log-Vorspann) — alles weiter gruen. Der Lauf haengt also an der FORM
  #        des Erzeugten und an der Wirkung, nicht an unseren Namen; sonst hielte
  #        er beim naechsten Umbau alle auf, ohne dass etwas kaputt waere.
  tests/space-domains-nginx.smoke.mjs
  # DER AUSGESPERRTE HAEMMERT NICHT MEHR (Deckblatt 1535, Schritte K und L).
  #        1535 haengt den Zutritt zur MLS- und zur Meta-Leitung an die
  #        Zugehoerigkeit. Wer nicht (mehr) dazugehoert, bekommt am Beitritt
  #        einen 4001-Rahmen — bewusst denselben wie eine nie angemeldete
  #        Leitung und wie ein Haus, das es gar nicht gibt. Der Rahmen ist der
  #        RUECKWEG: der MLS-Empfaenger haengt seinen Wiederaufbau daran.
  #        Genau das hatte eine Kehrseite: der Wiederaufbau lief mit einem
  #        FESTEN Takt von 3 s, ohne Ende — ein dauerhaft Ausgeschlossener mit
  #        offener App klopfte zwanzigmal je Minute an, unbegrenzt.
  #        „Bei 4001 aufgeben" taugt NICHT: es gibt zwei Sorten 4001, und sie
  #        sehen fuer den Client gleich aus (das ist Absicht — sonst waere die
  #        Abweisung der Existenz-Melder). Ein reiner Zaehler liesse das frisch
  #        aufgenommene Mitglied draussen, bis es die App neu startet; und in
  #        1672 ist gemessen, dass der Ausschluss DAUERHAFT sein kann. Gebaut
  #        ist darum ein wachsender Abstand mit Deckel: nachlassen, ohne
  #        aufzugeben.
  #        Geprueft wird gegen einen ECHTEN Signaling-Server, mit virtueller
  #        Uhr (der Zeitgeber feuert sofort, gezaehlt wird der VERLANGTE
  #        Abstand) — sonst liefe der Lauf ueber eine Stunde. Die Uhr hat ein
  #        BUDGET, und das ist kein Komfort: wer „aufgeben" als sehr grossen
  #        Abstand ausdrueckt, kaeme sonst durch, weil die verlangte Zahl
  #        weggeworfen wird.
  #        Gemessen: 5 von 5 Laeufen gruen (19 Pruefungen), langsamster 9 s.
  #        Gegen acht Mutanten je 3 Laeufe, jeder vor dem Lauf im Baum
  #        nachgewiesen, jedes Mal dieselbe Zahl — und jeder stirbt an einem
  #        ANDEREN Halt: Deckel weg -> 5 rot (H2 fester Takt); Wachstum weg ->
  #        4 (H3); Ruecksetzen weg -> 1 (H4); Aufgeben nach 5 Versuchen -> 1
  #        (Aufbau-Waechter H2); Wiederaufbau ganz weg -> 2 (H1); Stabil-
  #        Schwelle auf 50 ms -> 1 (H1); Wiederaufbau am FALSCHEN Raum -> 3
  #        (H5); Klammer um den gescheiterten Aufbau weg -> 1 (H6, als
  #        Abbruch). Und einer, der GRUEN bleiben MUSS: drei Namen durchgaengig
  #        umbenannt -> 3 von 3 gruen.
  #        ZWEI DAVON KAMEN ERST IM ZWEITEN ANLAUF, und beide gehoeren
  #        hierher: „Aufgeben nach 5 Versuchen" sah aus wie der Mutant fuer die
  #        Fenster-Pruefung — er stirbt aber schon an H2, weil die Reihe dort
  #        21 Versuche braucht; H5 waere damit UNBELEGT geblieben, und die
  #        Zahl „1 rot" daneben haette das verdeckt. Und der Raum-Mutant griff
  #        beim zweiten Durchgang GAR NICHT mehr (die Einrueckung hatte sich
  #        durch die Klammer geaendert) — er meldete nichts und fehlte still
  #        in der Tabelle. Ein Mutant, der nicht greift, sieht aus wie einer,
  #        der nichts findet.
  #        Warum kuratiert und nicht im 1b-Glob: er laedt App-Code und braucht
  #        darum tsx; der Glob sammelt nur signaling-server/*.smoke.mjs.
  tests/mls-wiederverbinden.smoke.mjs
  # DIE LEITUNG, DIE STEHEN BLEIBT (1671, Card 6.116 — P14). Der Takt aus
  #        1535l sagt, WIE LANG zwischen zwei Versuchen gewartet wird; wie er an
  #        einen Socket gehaengt wird, stand nirgends — und genau darin liegen
  #        die vier Entscheidungen, die man beim Nachbauen uebersieht. Die
  #        Haus-Meta-Leitung hatte keine davon: gemessen (Tester, 1671c) ein
  #        Versuch vor dem Abbruch und einer danach, tot bis der Mensch das Haus
  #        neu oeffnete, und auf dem Schirm stand nichts. Seit 1671 steht das
  #        Anhaengen EINMAL (`src/app/lib/persistent-socket.ts`); die MLS-Leitung
  #        faehrt seitdem dasselbe Stueck Code, die Kanal-Leitung (1684) wird die
  #        dritte.
  #        DIE ZUSICHERUNGEN, die hier niemand sonst traegt: sie kommt von selbst
  #        zurueck und erst nach der verlangten Wartezeit (H1); nach dreissig
  #        Abweisungen kommt der einunddreissigste Versuch, unter dem Deckel (H2);
  #        der Zustand wird gemeldet — `down`, sobald sie weg ist, `up` erst nach
  #        einer Leitung, die wirklich gestanden hat, und eine abgewiesene (stirbt
  #        in ~90 ms) macht KEIN `up`, sonst blinkte die Anzeige statt zu stehen
  #        (H3, **P14**); `close()` beendet wirklich — der Riegel, an dem am Haus
  #        alles haengt, weil „abbauen" dort sonst genau den Wiederaufbau
  #        ausloeste, den es beenden soll (H4); ein geworfener AUFBAU toetet nicht
  #        alles still (H5); eine ersetzte Leitung loest keinen zweiten Strang aus
  #        (H6); und ohne Zustands-Rueckruf wird KEIN Stabil-Zeitgeber gestellt —
  #        sonst zaehlte er in der virtuellen Uhr von `mls-wiederverbinden` als
  #        verlangter Abstand mit und verfaelschte genau die Zahlen, an denen der
  #        Takt gemessen wird (H7).
  #        KEIN Server: der Pruefling kennt weder MLS noch Haus. Was am echten
  #        Draht passiert, misst `mls-wiederverbinden.smoke.mjs` — hier stuende
  #        es ein zweites Mal und beide koennten auseinanderlaufen. Die Uhr
  #        stellt der Lauf selbst; nur so laesst sich „steht seit 12 Sekunden"
  #        herstellen, ohne zwoelf Sekunden zu warten.
  #        Gemessen (Node v22.22.1): heil 32 Pruefungen gruen. Acht Mutanten,
  #        jeder vor dem Lauf im Baum nachgewiesen, und jeder stirbt an einem
  #        ANDEREN Halt: Wiederaufbau weg -> H1 (Abbruch bei H2); kein
  #        `down`-Zustand -> 5 rot (H3); `up` sofort statt auf der Schwelle -> 6
  #        rot (H3); `close()` beendet nicht -> 2 rot (H4); Klammer um den
  #        Aufbau weg -> Absturz (H5); Riegel gegen die ersetzte Leitung weg -> 2
  #        rot (H6); Stabil-Zeitgeber immer gestellt -> H7; Aufgeben nach 5
  #        Versuchen -> Abbruch bei H2. Und einer, der GRUEN bleiben MUSS: vier
  #        innere Namen durchgaengig umbenannt -> 32 von 32 gruen. Nach jedem
  #        Mutanten wurde der Rueckbau mit `diff` gegen die heile Fassung
  #        geprueft, nicht angenommen.
  #        DASS DER UMBAU DIE MLS-SEITE NICHT VERSTELLT HAT, steht nicht hier,
  #        sondern im Lauf darueber: `mls-wiederverbinden.smoke.mjs` ist
  #        UNVERAENDERT geblieben und faehrt nach dem Umbau 19 von 19 gruen
  #        gegen einen echten Signaling-Server.
  #        Warum kuratiert und nicht im 1b-Glob: er laedt App-Code und braucht
  #        darum tsx; der Glob sammelt nur signaling-server/*.smoke.mjs.
  tests/persistent-socket.smoke.mjs
  # THE CHANNEL LINE THAT STAYS UP (1684, Card 6.130 — P14, P16, S12). The run
  #        above measures the rebuild ITSELF; this one measures the WIRING of its
  #        third caller, and nothing of the first is repeated. The gap it closes:
  #        `connectToChannel` had no rebuild at all — the chat of a member who
  #        lost the network for a moment stood still until they closed the channel
  #        and opened it again, and NOTHING said so (measured 1684c: 0 hits on
  #        `onclose` and on every `'close'` listener form, against 10 on
  #        `metaWsRef` as the counter-probe).
  #        WHY IT IS READ OFF THE SOURCE: `connectToChannel` is 800 lines inside a
  #        15k-line screen, reachable from node through neither an import nor a
  #        render. Same line as `space-stub-state.smoke.mjs` — what is real logic
  #        is DRIVEN (the cap, H7), the wiring is held down by reading the one
  #        file it lives in. And because that file is a `.tsx` full of German
  #        comments and German UI strings, everything is counted over CODE with
  #        comments and string literals stripped; the stripper is not assumed to
  #        work but PROVEN on this very file (H0), on a call that stands once in
  #        the prose and nowhere in the code.
  #        THE ASSURANCES nobody else carries: the line is kept open by the
  #        SHARED rebuild and only once (H1); no bare `wsRef.current.close()`
  #        survives anywhere — with a rebuild behind it that call STARTS the line
  #        instead of ending it, and all five teardown places take the one grip
  #        (H2, **S12**); the state reaches the screen and the branch can be
  #        switched off to prove it (H3, **P14**); no handler of the line reads
  #        `selectedSpace` out of its closure, which after the third rebuild
  #        answers from a state of an hour ago (H4); the three brakes, the socket
  #        and the file transport are rebuilt WITH the line while the SeenSet is
  #        NOT — a fresh one would put every backfilled message into the channel a
  #        second time (H5/H6); and the channel's own cap is shorter than the
  #        shared five minutes, because this is the only one of the three lines a
  #        person LOOKS AT while it is gone (H7, driven against
  #        `reconnect-plan.ts`: 60 attempts an hour instead of 1200, first wait
  #        unchanged, and a line that really stood still starts over). H8 holds
  #        down the sentence that BECAME untrue with this change — „Schließ den
  #        Kanal und öffne ihn wieder" — in German and in all 26 others.
  #        Measured: healthy 60 checks green. Eleven mutants, each reverted and
  #        the reset checked with `diff`, each dying at its OWN check: no rebuild
  #        -> H1; one teardown place keeps the bare close -> H2; state callback
  #        dropped -> H3; `false &&` in front of the notice -> H3; one handler
  #        back on the closure -> H4; a per-line brake hoisted out -> H5; SeenSet
  #        moved in -> H6; cap set back to five minutes -> H7; cap declared but
  #        not handed over -> H7; the untrue sentence back -> H8; and the
  #        stripper made a no-op -> H0. One that MUST stay green: four inner
  #        names renamed throughout the builder -> 60 of 60 green.
  #        Warum kuratiert und nicht im 1b-Glob: er laedt App-Code und braucht
  #        darum tsx; der Glob sammelt nur signaling-server/*.smoke.mjs.
  tests/kanal-leitung-wiederaufbau.smoke.mjs
  # DIE SONDE AN DER ZUSTELL-TUER (1825, Card 0.68 — P16, R10, S14). Die Tuer
  #        (`delivery-pipeline.ts`; ihre Antworten misst
  #        `delivery-pipeline.smoke.mjs`, ihre Benutzung
  #        `delivery-pipeline-wired.smoke.mjs` — beide BEIM NAMEN, damit ein
  #        spaeter eingeschobener Eintrag keinen Verweis still umbiegt) meldet
  #        jede Zustellung an die Diagnose, freiwillig und auf dem Geraet.
  #        DIE ZUSICHERUNGEN, die hier niemand sonst traegt: aus heisst aus
  #        (keine Zeile, keine Leitung gefragt); jede Sorte der Tuer meldet
  #        dieselben Felder; „Notweg: JA" NUR aus dem GEWAEHLTEN Kandidatenpaar
  #        — ein gesammelter, nominierter, erfolgreicher Relay-Kandidat daneben
  #        zaehlt nicht, kein Paar heisst „unbekannt"; keine Adresse im
  #        Mitschnitt; die Weckruf-Antwort beim richtigen Ziel; die Quittung an
  #        der richtigen Kennung im richtigen Raum; der Support-Ausgang ohne
  #        Geraete- und Raum-Kennung; und die Tuer tut mit Sonde dasselbe und
  #        wartet auf nichts von ihr.
  #        GEMESSEN gegen 0ffb62b2 plus Umbau: hier (Node v22.22.1) heil 3/3
  #        gruen, auf der Gate-Maschine (v22.23.2, eigene Buehne, einzeln) heil
  #        3/3 gruen und M2a 3/3 rot. 41 Mutanten je 3 Laeufe, jeder mit dem
  #        Halt, an dem er stirbt, im Kopf der Datei. Die zwei, die GRUEN
  #        bleiben muessen (alle Wendungen umformuliert, innere Namen
  #        umbenannt), sind es geblieben — der Lauf fragt nach den Wendungen
  #        aus `PROBE_TEXT`, nicht nach einem Wortlaut (1575c).
  #        SEIT 1825d AUCH DAS NACHSENDEN: jede Wiederholung aus einer
  #        Warteschlange geht durch die Nachsende-Tuer (`delivery-resend.ts`) und
  #        meldet mit denselben Feldern (Versuchs-Nummer aus dem Zaehler der
  #        Warteschlange, Notweg aus dem gewaehlten Paar); die WELLE zaehlt, was
  #        ein Wiederverbinden auf einmal nachsendet und wie viel davon ueber den
  #        Notweg lief; zwei echte Flush-Ketten (Aufgaben, Termine) sind
  #        gefahren. Dass KEIN Nachsende-Weg an ihr vorbeigeht, haelt seit
  #        1825p der Manager selbst (`send-room-ausweis.smoke.mjs`); der
  #        nachgebaute Manager hier fragt fuer die Wege mit Ausweis dasselbe
  #        Register. Gemessen gegen 738c6f97 plus Umbau: hier heil gruen (196
  #        Pruefungen), Gate-Maschine heil 3/3 gruen. SEIT 1825p, gegen
  #        50866bcb: hier 204 Pruefungen gruen, Gate-Maschine 3/3 gruen; ein
  #        Termin-Flush, der an der Nachsende-Tuer vorbei sendet (per Cast oder
  #        ueber einen generischen Helfer), ist hier 3/3 rot.
  #        SEIT 1825y/z steht dort auch, WER EINEN AUSWEIS BEKOMMT (der
  #        Live-Fanout der zwei Sorten ohne Tuer) und WARUM nichts hinausging:
  #        eine Nachsende-Zeile, deren Rueckruf den Ausweis nie vorgelegt hat,
  #        sagt das — vorher stand dort wortgleich dasselbe wie bei einer
  #        Leitung, die die Bytes nicht nahm (1825z). Gegen dd17198c plus Umbau:
  #        hier 209 Pruefungen gruen, vier Mutanten der neuen Haelfte je 3/3 rot;
  #        Gate-Maschine heil 3/3 gruen.
  #        SEIT 1825ai prueft der nachgebaute Manager in Abschnitt 14 mit der
  #        ECHTEN Zuordnung Weg -> Zeile aus dem Manager: eine Tuer, die die
  #        falsche Zeile ausstellt, und ein falscher Eintrag in der Zuordnung
  #        sind hier je 3/3 rot — beides sieht der Ausweis-Lauf nicht.
  #        SEIT DER NACHMESSUNG (1825i/k): nur eine angenommene Sendung hat
  #        einen Weg, die Welle nennt vorn, was hinausging, und ein Anstoss ohne
  #        Wartendes schreibt keine Zeile. Gegen d2862103: hier 203 Pruefungen
  #        gruen, Gate-Maschine 3/3 gruen, I1 („der Weg zaehlt auch fuer
  #        abgewiesene Versuche") 3/3 rot.
  #        Warum kuratiert und nicht im 1b-Glob: er laedt App-Code und braucht
  #        darum tsx. Dauer ~20 s (er liest den Mitschnitt so, wie er im
  #        Speicher liegt, und der schreibt gebuendelt nach 250 ms).
  tests/delivery-diag.smoke.mjs
  # DIE EINE STAFFEL (Card 4.115, Deckblatt 1826): Kaltstart und Rueckkehr
  #        (online / sichtbar / entsperrt) ziehen ihre Paar-Raeume ueber
  #        DIESELBE Funktion hoch (`connect-stagger.ts`). Hier steht die REGEL,
  #        mit Attrappen-Zeitgebern gerechnet statt gewartet: erster Raum
  #        synchron, 150 ms je Platz, der letzte spaetestens nach 2,5 s, kein
  #        Raum spaeter als unter der alten Kaltstart-Formel und keine zwei im
  #        selben Moment (die alte stapelte ab dem 18. auf 2,5 s), Doppelte
  #        einmal, `cancel` haelt auch einen schon faelligen Zeitgeber an, ein
  #        werfender Raum haelt die uebrigen nicht auf, der offene Chat vorn.
  #        GEMESSEN gegen 2a290897 plus Umbau: hier (Node v22.22.1) gruen, auf
  #        der Gate-Maschine (v22.23.2, eigene Buehne) 3/3 gruen. Neun
  #        Mutanten, deterministisch, je ein Lauf, jeder rot — und jeder Halt
  #        hat einen, der an ihm stirbt (manche sterben an mehreren; genannt
  #        ist der, fuer den sie gesetzt sind): alte Formel -> „keine zwei im selben Moment"; erster Raum per
  #        Zeitgeber -> „genau EINER sofort"; keine Entdoppelung -> „doppelte
  #        zaehlen einmal"; kein cancelled-Merker -> „auch ein schon faelliger";
  #        kein try/catch -> „ein Raum, der wirft"; kein 2,5-s-Fenster ->
  #        „spaetestens nach 2,5 s"; kein Vorrang -> „bevorzugter Raum vorn";
  #        cancel ohne Abraeumen -> „cancel raeumt ab"; alle Verzuege 0 ->
  #        „je 150 ms versetzt". Modul und Exporte durchgehend umbenannt ->
  #        gruen (der Lauf fragt nach dem Verhalten, nicht nach Namen).
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer < 1 s.
  tests/connect-stagger.smoke.mjs
  # FRAGEN STATT NEU SENDEN (1816, Card 0.69 — P9, P16, S10, S17). Bevor eine
  #        Warteschlange nachsendet, fragt sie die Gegenseite, was dort schon
  #        QUITTIERT ist; die Antwort ersetzt die verlorene Quittung. DIE
  #        ZUSICHERUNGEN, die hier niemand sonst traegt: die Spalte `ask` der
  #        Zustell-Tuer faellt mit „hat einen Quittungs-Weg" zusammen, und SIE
  #        entscheidet (zur Laufzeit umgedreht wird der Kreis-Eintrag
  #        gefragt); Eintraege ohne Zeile werden nie gefragt; die Antwort ist
  #        eine Teilmenge der Frage, allein aus dem Quittungs-Gedaechtnis —
  #        NICHT aus dem Verlauf, auch nicht nach dem Chat-Leeren (sonst ein
  #        Orakel ueber Loeschen und Kind-Konten); feste 30-Tage-Frist; der
  #        Absender raeumt nur, wonach er gefragt hat; der ECHTE Aufgaben-Flush
  #        sendet danach genau, was fehlt, und ohne Antwort alles wie vorher;
  #        eine Frage je Raum; frische Leitung wartet auf die Faehigkeit; ein
  #        haengendes Raeumen haelt nichts an; beide Nachsende-Wege im Hook
  #        fragen VOR dem Lesen und setzen die Drossel VOR dem Senden. Die
  #        Leitung selbst misst `delivery-ask-wire.spec.ts` (Phase 2, BEIM
  #        NAMEN).
  #        GEMESSEN gegen f762cdc3 plus Umbau: hier (Node v22.22.1) heil 5/5
  #        gruen; auf der Gate-Maschine (v22.23.2, eigene Buehne, einzeln) heil
  #        3/3 gruen und M7 (Chat-Leeren raeumt das Gedaechtnis) 3/3 rot. Die
  #        Mutanten je 3 Laeufe samt Halt stehen in Card 0.69, hier bewusst
  #        ohne Zahl. Durchgehende Umbenennung der Frage-Funktion -> 0/3 rot.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~5 s.
  tests/delivery-ask.smoke.mjs
  # QUITTUNG NUR FUER EIN ABGELEGTES PAKET (1844, Card 4.77 — P16, P9, P14,
  #        S12). Die Empfangs-Quittung stand hinter dem AUFRUF des
  #        Empfangs-Handlers, nicht hinter seinem ERGEBNIS: sie ging auch fuer
  #        ein verworfenes Paket hinaus (Card 0.69 fuehrte das als „benannten
  #        Rest") und bei einem `async` Handler auch fuer eines, das noch gar
  #        nicht abgelegt WAR (1818c). Der Absender raeumt darauf Warteschlange
  #        UND Sende-Historie — das Paket kommt danach nie wieder.
  #        DIE ZUSICHERUNGEN, die hier niemand sonst traegt: abgelegt und
  #        endgueltig-verworfen quittieren, „noch nicht" schweigt (ein
  #        Nicht-Quittieren darf nichts verraten, was eine Quittung nicht auch
  #        verraet — das Schweigen sieht aus wie offline, der Kind-Schirm
  #        quittiert darum weiter); das Quittungs-Gedaechtnis von 1816 waechst
  #        im SELBEN Takt (sonst antwortete die Nachfrage „liegt hier" fuer
  #        etwas, das nie abgelegt wurde); ein geworfener Handler und ein gar
  #        nicht angemeldeter quittieren nicht; solange der Handler laeuft, geht
  #        nichts hinaus; und der Struktur-Riegel: EINE Tuer statt fuenfzehn
  #        Quittungs-Stellen, kein nacktes `return;` in den quittierten
  #        Handlern. Gefahren wird die ECHTE Tuer am Prototyp des `P2PManager`
  #        (nur die beiden Rahmen-Sender abgefangen), nicht ein Nachbau.
  #        GEMESSEN gegen 82b3b0c3 plus Umbau: heil 3/3 gruen. Fuenf Mutanten je
  #        3 Laeufe, jeder 3/3 rot: Tuer quittiert immer -> 4 Halte; Quittung vor
  #        dem Urteil -> 5 Halte; ein Zweig quittiert wieder roh -> der
  #        Struktur-Halt; ein Handler mit nacktem `return;` -> der Hook-Halt
  #        (und `tsc` rot, der Rueckgabetyp ist Pflicht); Gedaechtnis auch ohne
  #        Quittung -> 2 Halte. Durchgehende Umbenennung der Tuer -> 0/3 rot
  #        (Name aus der eigenen Deklaration gelesen, nicht abgeschrieben).
  #        Die LEITUNG misst `delivery-ask-wire.spec.ts` (Phase 2, BEIM NAMEN).
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~2 s.
  tests/quittung-abgelegt.smoke.mjs
  # DIE FRIST DER ZUSTELL-TUER (1831, Card 0.80 — S2, P16, P9, A20). Eine
  #        Sendung, die nicht ankommt, wartet nicht mehr endlos und verschwindet
  #        nicht mehr still: die siebte Spalte `expiry` sagt je Sorte, WANN das
  #        Versuchen endet, und danach bleibt die Sendung beim Absender liegen —
  #        bei einer Datei samt Bytes. DIE ZUSICHERUNGEN, die hier niemand sonst
  #        traegt: die Spalte passt zur Haltbarkeit (wer nicht wartet, hat keine
  #        Frist; wer keinen Quittungs-Weg hat, keinen Deckel — der Uebersetzer
  #        erzwingt nur, dass sie DASTEHT); gestempelt wird beim Vormerken und
  #        EINMAL (ein zweites Vormerken verlaengert nicht, sonst liefe sie nie
  #        ab); abgelaufen heisst am ECHTEN Flush gemessen „nichts geht mehr
  #        hinaus" UND „der Eintrag liegt noch da"; das Nein einer Sperre
  #        beendet das Versuchen in ALLEN vier Warteschlangen sofort und nimmt
  #        nichts weg; der ABWESENDE kippt dagegen nicht vor der Frist (ohne
  #        diese Gegenprobe hiesse das Nein nur „irgendwann endet irgendwas");
  #        kein Feld benennt hinterher den Grund (**P9**); und statisch: keine
  #        Warteschlange faellt aus dem Nein heraus — beide Seiten aus dem
  #        Quelltext ABGELEITET, nicht abgeschrieben. Die Server-Haelfte des
  #        Neins misst `signaling-server/paar-raum-abweisung.smoke.mjs`
  #        (Phase 1b, per Glob).
  #        GEMESSEN gegen d4e19030 plus Umbau: heil 3/3 gruen. Fuenf Mutanten je
  #        3 Laeufe, jeder 3/3 rot an einem eigenen Halt: `tryingEnded` immer
  #        `false` -> 3 Halte; das Nein zieht die Frist HINAUS statt herunter
  #        (`Math.max`) -> der Nein-Halt; das Nein vergisst die
  #        Datei-Warteschlange -> der Nein-Halt UND der statische; ein
  #        abgelaufener Eintrag wird trotzdem gesendet -> der Flush-Halt; eine
  #        wartende Zeile bekommt `nothing-waits` -> 6 Halte.
  #        SEIT 1831n HAT DAS NEIN MEHR ALS EINE QUELLE, und der Lauf misst sie
  #        mit: ein GELOESCHTES KONTO (gefahren ueber den Stau-Lauf, drei
  #        Kontakte in EINEM Durchgang — 404, Netzfehler, 410 —, weil die
  #        Wieder-Frage-Sperre genau so lang ist wie die Frist selbst und ein
  #        Lauf mit vorgeschobener Uhr am Ende die Uhr messen wuerde), ein
  #        AUSGETRETENES MITGLIED und die eigenen WEGGEFALLENEN BYTES
  #        (Quelltext-Halte: beide liegen im Nachsende-Zweig des Hakens und sind
  #        von hier nicht aufrufbar — dieselbe Form wie in
  #        `kreis-haltbarkeit.smoke.mjs`, **A13**; das steht auch im Kopf des
  #        Laufs, damit niemand den Halt fuer eine Runde haelt). Der Halt haengt
  #        an der MITGLIEDS-PRUEFUNG und am `!source`-Zweig selbst, nicht am
  #        Namen der danach gerufenen Funktion — eine reine Umbenennung bleibt
  #        gruen. Mitgemessen wird die Bedingung, ohne die das gefaehrlich waere:
  #        nur ein EINDEUTIGES Nein (410) zaehlt, 404 und Netzfehler lassen die
  #        Sendung weiter warten (**P16**).
  #        Vier weitere Mutanten je 3/3 rot: gegen ein geloeschtes Konto wird
  #        weiterversucht -> der Konto-Halt; jede Antwort kippt statt nur der
  #        eindeutigen -> der 404-Halt; ein ausgetretenes Mitglied fuellt wieder
  #        eine Entfern-Liste -> 2 Halte; eine Datei ohne Bytes fliegt wieder
  #        still weg -> 2 Halte. Heil weiter 0/3 rot.
  #        SEIT 1831r HAELT ER AUCH DAS WIEDER-EINREIHEN. Zwei Wege reihen
  #        wieder ein, und nur einer laesst die Frist stehen: `enqueueOrder`
  #        ruehrt einen stehenden Auftrag nicht an, `addCalendarPending` /
  #        `addTaskPending` loeschen und legen neu an. Das ist richtig, WEIL eine
  #        Bearbeitung ein neuer Versand ist (**S2**) — gaebe es aber einen Weg,
  #        der einen GESPEICHERTEN Eintrag unveraendert wieder einreiht und dabei
  #        jedes Mal durchlaeuft, liefen die sieben Tage nie ab. Der Lauf leitet
  #        die Aufrufstellen aus dem Quelltext ab (heute 20 in 732 Dateien) und
  #        haelt daneben eine kurze, benannte Liste der zwei Orte, an denen sie
  #        stehen duerfen: die Sende-Haken (jeder Aufruf haengt dort an einer
  #        Menschen-Handlung) und die zwei EINMALIGEN Umzuege der alten
  #        Warteschlangen. Dazu die Gegenprobe, ohne die „erlaubt" ein Freibrief
  #        fuer die ganze Datei waere (in den zwei Bibliotheks-Dateien darf NUR
  #        der Umzug wieder einreihen, nicht der Nachsende-Lauf daneben) und die
  #        eine Zusicherung, die sich wirklich fahren laesst: der Weg, der einen
  #        stehenden Auftrag nicht anruehrt, laesst auch seine Frist stehen.
  #        WAS ER NICHT KANN, steht in seinem Kopf: ob ein Aufrufer etwas
  #        GEAENDERT hat, weiss nur der Mensch am Speichern-Knopf.
  #        Drei weitere Mutanten je 3/3 rot: ein neuer Wieder-Einreih-Weg im
  #        Nachsende-Haken -> der Aufrufstellen-Halt; der Nachsende-Lauf neben
  #        dem Umzug reiht wieder ein -> die Gegenprobe; `enqueueOrder` stempelt
  #        einen stehenden Auftrag neu -> 3 Halte. Heil weiter 0/3 rot.
  #        UND SEIT 1831t: EIN UMZUG IST KEIN NEUER VERSAND. Die drei einmaligen
  #        Umzuege der alten, geraete-lokalen Warteschlangen tragen die schon
  #        gestempelte Frist hinueber, genau wie den Versuchs-Zaehler — sonst
  #        hiesse die oeffentliche Zusage „sieben Tage, plus sieben bei jedem
  #        Umbau" (**R6**, **P16**). GEFAHREN ueber die echten Umzugs-Funktionen,
  #        je Warteschlange drei Faelle: eine laufende Frist zieht mit; eine
  #        weiter entfernte wird NICHT uebernommen (nur herunter, nie darueber
  #        hinaus); und ein Bestands-Eintrag OHNE Frist bekommt seine ab jetzt
  #        (**S15**) — die Gegenprobe, ohne die der erste Fall nur hiesse
  #        „irgendeine Zahl steht da".
  #        Drei weitere Mutanten je 3/3 rot: alle drei Umzuege lassen die Frist
  #        fallen -> 3 Halte; eine mitgezogene Frist wird nach hinten geschoben
  #        (`Math.max` statt `Math.min` im Setzer) -> 4 Halte, darunter das Nein
  #        selbst; und NUR der Text-Umzug laesst sie fallen -> genau 1 Halt, der
  #        Beleg, dass der Lauf jede Warteschlange einzeln deckt. Heil 0/3 rot.
  #        Er liest mit `readFileSync`, NICHT mit einer baumweiten Suche: ein
  #        NUL-Byte macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (0.56).
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~2 s.
  tests/delivery-frist.smoke.mjs
  # DER ZUSTAND EINER SENDUNG (1834, Card 0.89 — P16, P9, S2, A20). Der Absender
  #        sieht an jeder eigenen Sendung Uhr, Haken oder X — und nie „gelesen",
  #        nie einen Grund, nie einen Zaehlerstand. Die Zusicherungen, die sonst
  #        niemand haelt: (1) DREI Zustaende, kein vierter, kein Grund-Feld — die
  #        Union wird aus dem Quelltext gelesen, und das Sendungs-Buch nimmt kein
  #        Feld ausser seiner geschlossenen Liste an. (2) EIN HAKEN NUR AUF EINE
  #        ECHTE QUITTUNG: die Schreib-Stellen fuer „erreicht" werden
  #        ABGELEITET und muessen im Rumpf der zwei Quittungs-Handler stehen;
  #        kein Zeichen liest `StoredMessage.status` (das steht an drei Stellen
  #        ohne Quittung auf „delivered"). (3) Die Schwelle aus 1834ad samt
  #        „erreicht bleibt erreicht". (4)+(5) Buch und Frist ueber zwei Geraete:
  #        eine Quittung vom Schwestergeraet geht nicht verloren, ein Nein wird
  #        nicht zurueck auf die Uhr gehoben, ein „erneut senden" nicht
  #        zurueckgenommen. (6) Die Ausladung raeumt die liegengebliebene
  #        Einladung. (7) Nur die Datei ohne Bytes traegt einen Grund.
  #        Elf Mutanten im Kopf des Laufs, je von Hand rot gefahren. ~3 s.
  tests/sending-state.smoke.mjs
  # DAS ENDE AM GEGENSTAND IN DER VERWALTER-BRIDGE (1874 G, Card 0.80 — S2, P16,
  #        P14, R2, A13, A17). Die Kind->Verwalter-Warteschlange hatte GAR KEIN
  #        Ende: gemessen (1874c) lag dieselbe Meldung nach zehn Jahren und zwei
  #        echten Laeufen unveraendert da. Eine UHR bekommt sie bewusst nicht —
  #        sie entsteht genau einmal, niemand sieht sie, ein „erneut senden" gibt
  #        es nicht, und die sieben Tage der Tabelle stehen auf „keiner bleibt so
  #        lange offline", was ein Kind-Geraet gerade tut. Was sie bekommen hat,
  #        ist das Ende, das zu ihr passt: FAELLT WEG, WORUM EINE MELDUNG BITTET,
  #        GEHT DIE MELDUNG MIT.
  #        DIE ZUSICHERUNGEN, die sonst niemand haelt:
  #        (1) JEDE SORTE IST BEANTWORTET. Die Sorten werden aus `parent-inbox.ts`
  #        ABGELEITET, nicht abgeschrieben; jede muss in `relayObjectGone`
  #        vorkommen — als eigener Fall oder namentlich in der Begruendung, warum
  #        sie behalten wird. Ohne diesen Halt faellt eine neue Sorte still in den
  #        `default` und wartet wieder ewig; kein Uebersetzer sieht das, weil die
  #        Nutzdaten ein `Record<string, unknown>` sind und es keine Union gibt,
  #        ueber die er erschoepfend pruefen koennte.
  #        (2) DIE ZWEI ECHTEN ENDEN WERDEN GEFAHREN, am echten Flush: eine
  #        zurueckgezogene Haus-Bitte und eine erfuellte Stufen-Bitte verschwinden.
  #        (3) DIE VIER GEGENPROBEN, ohne die (2) nichts hiesse — und sie sind die
  #        sicherheitsrelevante Haelfte, weil die Voreinstellung BEHALTEN ist und
  #        nur aus einer Richtung falsch sein darf (ein Eintrag zu viel kostet
  #        einen Umschlag, einer zu wenig heisst, dass der Verwalter nie erfaehrt,
  #        worum sein Kind gebeten hat, **P16**): eine laufende Bitte bleibt; eine
  #        Bitte OHNE Wunsch-Eintrag bleibt (das ist auch der Fall „voller
  #        Speicher, das Merken hat `false` gegeben"); eine Bitte um eine
  #        NIEDRIGERE Stufe bleibt (`===` statt `>=` — sonst waere sie in
  #        demselben Atemzug weg, in dem sie entsteht); und die reinen MELDUNGEN
  #        bleiben immer.
  #        (4) BEIDE RICHTUNGEN SAGEN, WANN SCHLUSS IST: `ends: "event"` samt dem
  #        Ereignis und dem Grund — ein „hat keine Frist" ohne Grund ist keine
  #        Antwort (**P14**).
  #        GRUEN GESEHEN, WO DAS GATE LAEUFT: auf dem Bau-Server (`ssh forgejo`,
  #        AregolandForgejo, Node v22.23.2), Stand ec865045, auf einer EIGENEN
  #        Buehne (`git clone --no-hardlinks` + eigene Paket-Kopie, NICHT im
  #        geteilten Checkout — der haelt den Build-Lock). 3 von 3 Laeufen gruen,
  #        je 20 Halte, 1–2 s. Drei Mutanten dort je 3/3 rot: `relayObjectGone`
  #        sagt immer nein -> 5 Halte; die Stufe mit `>=` statt `===` -> 1 Halt
  #        (genau die Gegenprobe); eine Sorte aus der Begruendung genommen ->
  #        1 Halt (die Ableitung). Heil danach wieder gruen, 20 Halte — das Rot
  #        ist also echt und kein Geist der Kopie. Buehne danach abgeraeumt, der
  #        geteilte Checkout unveraendert.
  #        Kein Netz, kein Browser, keine echte Uhr noetig.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx.
  tests/guardian-relay-gegenstand.smoke.mjs
  # 1824: ZUGESTELLT HEISST QUITTIERT — die Kind->Verwalter-Warteschlange
  #        (`guardian-relay-outbox.ts`, P16, S17, S10, P9).
  #        ANLASS (gemessen 1824b): das Kind meldet sich versteckt an und bekommt
  #        zwischen zwei Momentaufnahmen nichts. Ging ein Verwalter-Geraet
  #        dazwischen offline, schickte das Kind trotzdem, trug es als bedient
  #        ein und warf die Meldung weg — bei einem Verwalter mit einem Geraet
  #        ganz weg, still und dauerhaft, auf dem Kinderschutz-Meldeweg.
  #        WAS SIE HALTEN: erst die unterschriebene Quittung des Geraets macht
  #        eine Meldung fuer dieses Geraet zugestellt; ohne sie bleibt sie
  #        liegen, das Geraet wird geweckt, und sie geht wieder raus, sobald es
  #        zurueck ist — ueber die Neuverbindung des Kindes ODER den
  #        Anmelde-Rahmen des Verwalter-Geraets, auch waehrend seine Quittung
  #        noch aussteht. Falsche Quittungen (Fremd-Geraet, fremde Unterschrift,
  #        anderer Stand, anderes Kind) machen nichts zugestellt.
  #        UND DIE QUITTUNG HAENGT AM ABLEGEN (1824i, aus der Gegenmessung
  #        1824h): `handleGuardianRelay` quittierte nach dem `switch`, auch wenn
  #        der Unter-Handler vorher ausgestiegen war — eine unbekannte Sorte und
  #        eine unzulaessige Stufen-Bitte wurden quittiert, es lag nichts, und
  #        die Warteschlange des Kindes war leer. Jetzt antwortet jeder der zehn
  #        Zweige selbst, ob er abgelegt hat; wer nicht antwortet, faellt in den
  #        `default` und der sagt NEIN (der Uebersetzer haelt das, nicht die
  #        Aufmerksamkeit). Dazu drei Wege, auf denen eine wartende Meldung ein
  #        zurueckgekommenes Geraet verlaesslich erreicht: eine neue Leitung
  #        raeumt, was als „Quittung unterwegs" galt (1824h/15a); die Anmeldung
  #        des Verwalter-Geraets kommt einmal je LEITUNG statt einmal je Minute
  #        (vorher `PULL_GAP_MS`, und wer binnen 60 s zurueckkam, meldete sich
  #        gar nicht); und ein von der 20-s-Drossel geschluckter Weck-Ruf wird
  #        einmal nachgeholt, statt ganz auszufallen.
  #        `guardian-relay-outbox.smoke.mjs` misst das Modul allein, auch
  #        1584c F2 (Zeile „Verwalter offline" wartet jetzt den Lauf ab);
  #        `guardian-relay-quittung.smoke.mjs` faehrt die ECHTE Empfangs-
  #        Verdrahtung des Verwalter-Geraets (`createChildActionHandlers(...)
  #        .handleGuardianRelay` ohne React) — genau die Haelfte, die bis 1824i
  #        kein Test fuhr; `guardian-relay-zustellung.smoke.mjs` faehrt die
  #        Faelle 1, 4, 6, 8, 13 samt Gegenproben und Kontrolle 3 gegen den
  #        ECHTEN Server (echtes /child-link, echtes Zweitgeraet, echte Sender,
  #        Bitte UND Info-Meldung).
  #        1989 KAM DAZU: „nicht leer" war nicht „vollstaendig". Der Verwalter
  #        koppelt ein zweites Geraet; ueber den Server erfaehrt das Kind davon
  #        nichts (die Geraete-Liste reist nur ueber die P2P-Linie, und das
  #        versteckte Kind hat oft keine). Der Server faechert den Umschlag
  #        trotzdem an das neue Geraet auf, es kann ihn nicht oeffnen und
  #        quittiert nicht — das erste Geraet quittierte, und die
  #        Kinderschutz-Meldung war weg, still und ohne Frist, die sie heilt.
  #        Jetzt sagt das Verwalter-Geraet in seiner Quittung, wie viele Geraete
  #        sein Konto fuehrt; kennt das Kind weniger, bleibt die Meldung liegen,
  #        bis es das fehlende kennt. Die Zahl hat einen EIGENEN unterschriebenen
  #        Abschnitt — an ihr drehen kann der vermittelnde Server also nicht, und
  #        die Haupt-Unterschrift bleibt genau die alte Form, sonst raeumte ein
  #        Kind-Geraet mit aelterer App gar nichts mehr und dieselbe Meldung
  #        ginge bei jedem Anlass erneut raus (**S15**, **P18**, dieselbe
  #        Bauform wie 941/1500 an der Geraete-Liste). Die Zahl wird ersetzt
  #        statt hochgehalten (verliert der Verwalter ein Geraet, wird die
  #        Meldung fertig).
  #        1989f SCHLOSS ZWEI RESTE, beide vom Tester gemessen (1989d/1989e).
  #        (1) Die Zahl kam aus der eigenen Konto-Liste des quittierenden
  #        Geraets — und die ist direkt nach dem Koppeln selbst veraltet: A
  #        sagte wahrheitsgemaess „1", die Rechnung beim Kind ging auf, und die
  #        Meldung war weg, die B nie hatte. Sie kommt jetzt aus der eigenen
  #        Liste UND der Server-Antwort ueber den EIGENEN Cluster
  #        (`/identity/list`, ausgewiesen, vom Server auf den eigenen Cluster
  #        zugeschnitten); wer keinen Grund hat, seine Konto-Groesse zu kennen,
  #        nennt keine. Speicher-Geraete zaehlen nicht mit — dorthin faechert der
  #        Server gar nicht auf.
  #        (2) Der Rueckfall „keine Zahl = aeltere App, also raeumen wie vor
  #        1989" ist WEG. Er war keine S9-Lage, sondern die Tuer des ganz
  #        gewoehnlichen Vermittlers: die Quittung reist als offenes JSON ueber
  #        die Signaling-Leitung, zwei Felder zu streichen kostet weder Schluessel
  #        noch Unterschrift. Ohne Zahl wird nicht geraeumt; die Quittung gilt
  #        trotzdem als zugestellt (**P18**), und von einem Geraet, das die Zahl
  #        schon einmal genannt hat, zaehlt eine Quittung ohne sie gar nicht.
  #        Was das Warten kostet, ist gemessen (1989e): null Umschlaege, null
  #        Weck-Rufe, ~272 Zeichen je Eintrag (**G1**, **P16**).
  #        Gemessen als Faelle 11 und 11b gegen den echten Server, als Abschnitte
  #        12 und 13 am Modul allein. Rot gegen 13b8abe8: Fall 11 mit 5 Halten;
  #        rot gegen a1fd38f0 (der Rest): Fall 11b mit 4 Halten. 11 Mutanten je
  #        an IHREM Halt gefangen: „nicht leer" gilt wieder als vollstaendig
  #        (Fall 11 + 11b, 8 Halte); der eigene Abschnitt wird nicht geprueft
  #        (10 Halte); die Zahl haengt doch an der Haupt-Unterschrift (der
  #        Alt-Geraete-Halt); Maximum ueber die Zeit statt Ersetzen (2 Halte);
  #        Zahl eine Zeile zu spaet verbucht (6 Halte am Modul); Verwalter-Geraet
  #        nennt nie eine Zahl (17 bzw. 12 Halte); Zahl wieder aus der eigenen
  #        Liste allein (Fall 11b + 13d); Rueckfall zurueck (13a); Entscheidung
  #        „wer schon gesprochen hat, verstummt nicht" raus (13c); eine Antwort,
  #        die nicht von uns handelt, zaehlt trotzdem (13a + 13c);
  #        Speicher-Geraete mitgezaehlt (13e).
  #        1989m NAHM DEM VERMITTLER DIE ZAHL AUS DER HAND. Der Tester hat sie
  #        ihm zweimal in die Hand gegeben (1989l): die Antwort auf
  #        `/identity/list` ist unsigniertes JSON, und wer das frisch gekoppelte
  #        Geraet daraus WEGLAESST oder es als Speicher-Geraet AUSWEIST, macht
  #        die Zahl kleiner und die wartende Kinderschutz-Meldung wird geloescht
  #        — ohne Uebernahme, vom ganz gewoehnlichen Relay, zum Zeitpunkt seiner
  #        Wahl. Geschlossen an der Wurzel statt an der Zahl: das KOPPELNDE
  #        Geraet schreibt das neue in seine EIGENE Konto-Liste, aus dem selbst
  #        gescannten und per Fingerabdruck geprueften Schluessel, und nur gegen
  #        die BEWIESENE Bestaetigung der Gegenseite. Die eigene Liste wird nie
  #        subtrahiert — die Server-Antwort kann seitdem nur noch addieren, und
  #        beide Wege des Testers tragen nicht mehr (Faelle 11c/11d, je mit der
  #        Gegenprobe OHNE Koppel-Eintrag, die dieselbe Luege treffen sieht).
  #        DAZU DIE COMMONERE STRASSE (1989l Q9): ein Konto-Anker, den der
  #        Server nie erfuhr (`registerEudiHash` meldet ihn einmal best-effort,
  #        Support #88). Dann antwortet `/identity/list` nie, die Quittung nennt
  #        nie eine Zahl, und die Warteschlange des Kindes wird nie wieder leer.
  #        Repariert an der Ursache: der App-Start meldet den Anker fuer JEDES
  #        Konto nach, nicht nur fuer Kinder (Fall 11e fuehrt die echte
  #        `ensureEudiHashRegistered`).
  #        1989s: UND DIE NACHMELDUNG STIEG NICHT MEHR UEBER SICH SELBST. Sie
  #        entschied an `recoverByEudiHash(...).found`, und dessen `catch`
  #        antwortet aus rein LOKALEN Daten — absichtlich, fuer den Offline-Weg.
  #        Ein Geraet ONLINE hinter einer Fehlerseite (200 ohne JSON, Portal,
  #        Proxy) faellt in genau denselben Zweig, und die Reparatur uebersprang
  #        sich still in dem Zustand, fuer den es sie gibt. Repariert an der
  #        Stelle, wo die zwei Bedeutungen zusammenfielen: die Antwort sagt
  #        jetzt, WER geantwortet hat (`RecoverSource`), und nachgemeldet wird,
  #        solange der SERVER es nicht selbst bestaetigt hat. Fall 11f faehrt es
  #        gegen den echten Server mit genau dieser Antwort.
  #        WAS SIE NICHT DECKEN: echte Browser und React-Montage — DASS der
  #        App-Start die Nachmeldung ruft, steht im Code und ist nicht gefahren
  #        (nur WAS sie tut); ob und wie oft die P2P-Linie zwischen Kind und
  #        Verwalter im Alltag zustande kommt, wovon abhaengt, wie LANGE eine so
  #        gehaltene Meldung liegt; und was ein Mensch davon SIEHT: die drei
  #        Sonden-Woerter aus 1989f (`held_no_account_size`,
  #        `held_devices_missing`, `ack_without_size`) stehen im Code und im
  #        Kartentext, gefahren ist ihr Text nicht.
  #        WAS MIT EINEM SCHON GESCHRIEBENEN PHANTOM PASSIERT, gemessen statt
  #        angenommen (Abschnitt 14 im Modul-Lauf, plus die Messung des Testers
  #        am App-Start): es verlaesst die eigene Liste beim naechsten Start, die
  #        KUERZERE geteilte Liste ersetzt beim Kind die laengere, die Meldung
  #        raeumt zwischendurch nie faelschlich — sie wartet danach auf das
  #        ECHTE zweite Geraet — und geht mit dessen Quittung. Keine Wanderung
  #        noetig, keine Spur.
  #        DIE REST-FLAECHE, gemessen und benannt (Card 4.38): `pruneUnlinked`
  #        streicht beim App-Start aus der eigenen Liste, was die Server-Antwort
  #        nicht nennt — damit kann derselbe Vermittler den Koppel-Eintrag wieder
  #        heraustreiben. Das ist der EINZIGE Weg, auf dem ein entferntes Geraet
  #        heute ueberhaupt aus einer Konto-Liste verschwindet
  #        (`applyRemove: () => false`), also liegt die Entscheidung beim CEO und
  #        nicht hier. Der Weg ist eng: er braucht einen App-Start genau waehrend
  #        der Luege, und der naechste Geraete-Abgleich stellt den Eintrag wieder
  #        her.
  #        GRUEN GESEHEN, WO DAS GATE LAEUFT: Bau-Server (AregolandForgejo, Node
  #        v22.23.2), eigene Buehne unter /root (Stand b4d3f768 plus Umbau), je
  #        3 von 3 gruen (50 bzw. 42 Halte); dort der Mutant „verschickt =
  #        zugestellt" -> 16 Halte rot, heil danach gruen; Buehne abgeraeumt.
  #        Hier (Node v22.22.1) zusaetzlich 3/3 gruen unter Voll-Last auf allen
  #        16 Kernen. Mutanten hier je rot an ihrem Halt: Praesenz-Riegel raus;
  #        verschickt = zugestellt; Unterschrift ungeprueft; Anmelde-Rahmen
  #        wirkungslos; kein Weck-Ruf nach ausbleibender Quittung; Alt-Eintrag
  #        behaelt seine Liste; zurueckgekehrtes Geraet mit ausstehender
  #        Quittung nie erneut bedient.
  #        Fuer 1824i hier (Node v22.22.1) je 3/3 gruen, dazu Mutanten je rot an
  #        IHREM Halt: quittieren ohne Ablage (der Befund) -> 4 Halte im
  #        Quittungs-Lauf; Quittung wieder vierfach -> 1; Anmelde-Kennung
  #        ignoriert -> 3 bzw. Fall 13 (4 Umschlaege statt 1); neue Leitung
  #        raeumt nichts -> 5g und Fall 8'; Weck-Nachschlag ausgebaut -> 11;
  #        Anmeldung bedient kein wartendes Geraet -> 4 Halte.
  #        Dauer ~27 s (davon 20 s echtes Warten auf die Weck-Drossel), ~3 s und
  #        ~33 s (echter Server, echte Wartezeit auf Quittungen). Die Wartezeiten
  #        sind echt: eine gestellte Uhr wuerde ueber die echte nichts sagen.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx.
  tests/guardian-relay-outbox.smoke.mjs
  tests/guardian-relay-quittung.smoke.mjs
  tests/guardian-relay-zustellung.smoke.mjs
  # DER HALT BEIM ERSTEN BELEG (1818, Card 0.81 — P16, P5, P14, S10, A13). Der
  #        Absender hoert auf zu senden, sobald EIN Geraet des Empfaengers belegt
  #        hat; die uebrigen Geraete DESSELBEN Menschen bekommen es ueber dessen
  #        eigenen Abgleich. Gespart sind die N-1 Paar-Raeume samt
  #        Sitzungs-Aufbau am Geraet des Absenders — nicht Bytes im Netz: der
  #        Spiegel des empfangenden Geraets lief ohnehin, jedes weitere Geraet
  #        bekam den Text ZWEIMAL und warf das zweite an der Entdopplung weg.
  #        DIE ZUSICHERUNGEN, die sonst niemand haelt: (1) die Spalte passt zu
  #        ZWEI ANDEREN Spalten derselben Zeile — ein „ja" nur bei
  #        `anchor-fanout` (die Ziel-Liste ist EIN Mensch) UND vollem eigenem
  #        Spiegel; der Uebersetzer erzwingt, dass die Spalte dasteht, eine
  #        Beziehung zwischen Feldern kann er nicht. (2) Zurueckgehalten heisst
  #        nichts angestossen/gesendet/geweckt — aber VORGEMERKT (**P16**:
  #        stuerbe die App mitten im Halt, laege die Sendung noch da). (3) Mit
  #        Beleg faellt der Eintrag in BEIDEN Toepfen weg, Warteschlange UND
  #        Sende-Historie — bleibt einer stehen, schickt ihn der Flush bzw. der
  #        Delta-Nachlieferer doch noch hinaus, und der Halt waere nur eine
  #        Verzoegerung. (4) Ohne Beleg der heutige Zustand, samt Weckruf
  #        (**S10**). (5) NIE ueber Menschen hinweg — gefahren in der einzigen
  #        Verfassung, die das trennt: zwei Anker, nur EINER nimmt die Bytes;
  #        bei zwei erfolgreichen waeren „je Mensch" und „alles hinter dem
  #        ersten" gleich, und der Lauf saehe den Unterschied nicht.
  #        (6) Ohne die Griffe kein Halt und kein stilles Ja. (7) „Von hier geht
  #        es weiter" ist am ECHTEN Verteiler gemessen: nicht angemeldeter Topf
  #        und „Bleibt nur auf diesem Geraet" sagen beide NEIN.
  #        Abschnitt 8 faehrt den ECHTEN Aufrufer (`fanOutText`) gegen einen
  #        Manager-Doppelgaenger — ohne ihn maesse der Lauf nur seinen eigenen
  #        Draht gegen sich selbst, und genau daran ist sein erster M5 gruen
  #        geblieben (s.u.).
  #        MUTANTEN, je 3/3 rot, jeder mit dem Halt, an dem er stirbt:
  #          M1  `message` haelt nicht mehr        -> „es gibt ueberhaupt eine haltende Zeile"
  #          M2  die Datei haelt doch              -> „nur eine Zeile mit vollem Spiegel haelt"
  #          M3  die Kreis-Nachricht haelt doch    -> „nur eine Zeile mit EINEM Menschen haelt"
  #          M4  die Leitung des Gehaltenen wird doch angestossen -> Abschnitt 2
  #          M5  `unpark` vergisst die Historie nicht -> Abschnitt 8 (der echte Draht)
  #          M5b `unpark` raeumt NUR die Historie     -> Abschnitt 8
  #          M6  der Halt greift ueber Menschen hinweg -> Abschnitt 5
  #          M7  ohne Beleg wird nicht nachgesendet    -> Abschnitt 4
  #          M10 die Quittungs-Gestalt geht ohne Ansage hinaus -> Abschnitt 9
  #          M11 `potTravels` ignoriert den Drueck-Filter      -> Abschnitt 7
  #          M8  durchgehende Umbenennung          -> GRUEN GEBLIEBEN 0/3
  #        M5 WAR IN DER ERSTEN FASSUNG GRUEN, und das ist der lehrreiche: die
  #        Abschnitte davor fahren die TUER mit einem Draht, den der Lauf selbst
  #        schreibt — eine Mutation im Feature kam dort gar nicht vor. Erst
  #        Abschnitt 8 macht sie lesbar (1375: ein Halt, den nichts erreicht,
  #        sieht wie ein Beleg aus).
  #        Er liest mit `readFileSync`, NICHT mit einer baumweiten Suche: ein
  #        NUL-Byte macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (0.56).
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~3,5 s.
  tests/stopp-beim-beleg.smoke.mjs
  # DER SCHLANKE UMSCHLAG AM DATENKANAL (1835, Card 0.70 — S1, P16). Ein Foto
  #        kostete auf der Leitung das 2,776-fache seiner Groesse: Datei-Stuecke
  #        als Base64 im Klartext (4/3), der Chiffretext als Binaer-Zeichenkette
  #        in JSON (2,05). Jetzt Binaer-Rahmen, Base64-Strecken als Bytes. DIE
  #        ZUSICHERUNG, die hier niemand sonst traegt: das Format ist
  #        VERLUSTFREI fuer jede Zeichenkette — Rundlauf Zeichen fuer Zeichen
  #        ueber erzeugte Datei-Stuecke und die Grenzfaelle der Strecken-Suche
  #        (Laengen um die Schwelle, `=`/`==`, nicht-kanonische Fuellbits, ein
  #        Escape direkt vor einer Strecke, U+FEFF am Abschnitts-Anfang, eine
  #        einzelne UTF-16-Haelfte), die Probe am Ganzen nimmt jeden echten
  #        Klartext an, es wird wirklich gespart, Kurzes bleibt Text, Kaputtes
  #        wird abgewiesen. Die Leitung selbst misst `wire-envelope.spec.ts`
  #        (Phase 2, BEIM NAMEN).
  #        GEMESSEN gegen e59f1d59 plus Umbau: hier (Node v22.22.1) und auf der
  #        Gate-Maschine (v22.23.2, eigene Buehne) gruen, 3 921 Pruefungen.
  #        Zehn Mutanten je 3/3 rot an zehn verschiedenen Halten (Tabelle in
  #        Card 0.70); Schwelle 128 statt 64 und durchgehende Umbenennung der
  #        inneren Namen -> je 0/3 rot. Deterministisch (fester Zufall).
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~3 s.
  tests/wire-frame.smoke.mjs

  # 1301a: DER INBOX-RIEGEL — was ein Zweig an ABSENDER-NACHWEIS verlangt, steht
  #        an einer Stelle, und ein Zweig ohne Eintrag laeuft nicht.
  #        ANLASS (gemessen, 1298 Schritt C): der Inbox-Socket nimmt jeden Rahmen
  #        an, den irgendwer in `inbox:<Geraete-ID>` hineinrelayt — der Raum steht
  #        jedem offen, das ist die Bauform (S2) und die eigene App braucht sie.
  #        4 von 4 Angriffen einer ROHEN Verbindung ohne jede Anmeldung gingen
  #        durch: Konto fern-loeschen (S4, gegen Aras 1131q), FSK eines Kindes auf
  #        18 (R1), Kind von seinen Verwaltern loesen (R2), Fremd-Haus einspielen.
  #        WAS ER HAELT: die BAUFORM, nicht die einzelnen Loecher. Jeden
  #        `msg.type`-Zweig des Listeners gegen die Tabelle, in beiden Richtungen;
  #        dass der Riegel VOR dem ersten Zweig laeuft; dass ein Typ ohne Eintrag
  #        zu ist (S12); und dass die noch offene Liste schrumpfen, aber nicht
  #        wachsen darf. Die Zweig-Arbeit selbst laeuft in 1301b-e und 1301i.
  #        WAS ER NICHT DECKT: einen ZWEITEN message-Zuhoerer an derselben
  #        Leitung — er zaehlt die Zweige INNERHALB von `handleMessage`. Genau so
  #        eine zweite Tuer war `installDesktopRelayHandler` (tauri-bridge.ts,
  #        Befund 1301h Position 2); sie ist mit 1301o AUSGEBAUT, weil es keinen
  #        Sender mehr gab. Wer eine neue aufmacht, bleibt hier gruen.
  #        GEMESSEN gegen 923673ad plus Umbau: hier (Node v22.22.1) und auf der
  #        Gate-Maschine (v22.23.2, eigene Buehne unter /var/tmp) gruen, 19 Halte.
  #        16 Mutanten je 5/5 rot, jeder an SEINEM eigenen Halt (Tabelle in
  #        Card 0.73); die durchgehende Umbenennung von Datei, beiden Exporten,
  #        Listener und Pruefstand -> 0/5 rot. Deterministisch, kein Netz, ~1 s.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx.
  tests/inbox-sender-proof.smoke.mjs

  # 1859: WARUM EIN RAHMEN BLEIBENDEN ZUSTAND AENDERN DARF. Ein Fremder trug sich
  #        ueber den offenen Relay als GEGENSEITIGER Kontakt eines Erwachsenen ein
  #        (Paar-Raum inklusive) und schrieb einem Kind das Profil — die App
  #        konnte einen hineinrelayten Rahmen nicht von einem unterscheiden, den
  #        der Server nach einer Pruefung baut. Der Lauf rechnet die Beglaubigung
  #        des Servers (`attestFrame`) gegen die Pruefung der App
  #        (`isServerFrame`) und misst den Kopplungs-Beleg (`judgePairing`):
  #        Code-Geheimnis gebunden an Absender, Ziel und ersten Beweiser; eigene
  #        Anfrage nur fuer genau dieses Ziel; alles andere `none`.
  #        Gegenproben je rot an ihrem Halt: Bindung an den ersten Beweiser raus
  #        -> 2h; MAC nicht mehr gerechnet -> 1d/1e/1f. Der Server-Teil laeuft im
  #        1b-Glob (`signaling-server/server-frame-proof.smoke.mjs`).
  #        Echte WebCrypto, kein Netz, ~1 s. Kuratiert: laedt App-Code, braucht tsx.
  tests/pairing-evidence.smoke.mjs

  # 1301b: DIE WAHRHEIT UEBER DAS EIGENE KONTO HOLT MAN, MAN LAESST SIE SICH
  #        NICHT SAGEN. `account-truth.ts` ersetzt vier Zweige, die eine Aussage
  #        ueber das eigene Konto aus dem Rumpf einer relayfaehigen Nachricht
  #        nahmen: Konto geloescht, Stufe ist N, du bist von deinen Verwaltern
  #        geloest. Der Rahmen ist jetzt ein reiner Weckruf; gefragt wird der
  #        Server ueber den zweiten Kanal (/whoami ueber HTTPS, mit
  #        Eigentuemer-Nachweis in der Adresse) — dieselbe Bauform, die
  #        `device_revoked`/`device_suspended` seit 685/1159 haben.
  #        WARUM EIN EIGENER LAUF: an einer Zeile haengt jetzt, ob ein Geraet sich
  #        LOESCHT. Gaebe die Funktion bei einem Netz-Fehler 'deleted' zurueck,
  #        haetten wir statt des alten Lochs eine Fern-Loeschung gebaut, die jeder
  #        durch Stoeren der Leitung ausloest — und der gute Fall bliebe dabei
  #        gruen. Abschnitt 3 misst genau das: JEDE Unsicherheit ergibt 'unknown',
  #        und der ECHTE Grabstein kommt trotzdem durch.
  #        WAS ER NICHT DECKT: die Verdrahtung im Listener — dass die vier Zweige
  #        wirklich fragen und dem Urteil folgen. Das misst der Tester (1301f).
  #        GEMESSEN gegen 923673ad plus Umbau: hier (Node v22.22.1) und auf der
  #        Gate-Maschine (v22.23.2, eigene Buehne) gruen, 25 Halte. 13 Mutanten je
  #        5/5 rot (Tabelle in Card 0.74); durchgehende Umbenennung beider
  #        Exporte -> 0/5 rot. Kein Netz (fetch gestubbt), deterministisch, ~1 s.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx.
  tests/account-truth.smoke.mjs

  # 1301i: WER DARF EINEN VERWALTER-SCHALTER AM KIND-GERAET UMLEGEN.
  #        ANLASS (gemessen, 1301h): `child_settings_update` HATTE eine Pruefung,
  #        sie fragte nur das Falsche — uebernommen wurde, was sich
  #        ENTSCHLUESSELN liess. Der PWCv1/ECIES-Umschlag haengt allein am
  #        OEFFENTLICHEN Schluessel des Kindes (halb-oeffentlich, er traegt die
  #        Kennung). Eine ROHE Verbindung ohne jede Anmeldung legte damit mit frei
  #        erfundenem guardian_id „Links oeffnen" von Default-AUS auf true — und
  #        die App sagte dem Kind dazu „Dein Verwalter hat …". Wirksam UND
  #        glaubhaft. ENTSCHLUESSELN-KOENNEN IST NICHT „DARF SETZEN" (S13).
  #        Gebaut werden musste nichts Neues: die Verwalter-Unterschrift reist seit
  #        1375h mit und wurde geprueft — nur um ueber einen VERLAUFS-EINTRAG zu
  #        entscheiden. Sie ist jetzt vor die Uebernahme gewandert.
  #        1855: Seitdem bindet die Unterschrift auch den WERT (Umschlag und
  #        blanke Stufe) — Abschnitt 5 misst fremden Umschlag, fremde Stufe und
  #        die alte Fassung ohne Wert als abgewiesen. Gegenproben je an ihrem
  #        Halt rot: Umschlag aus dem String -> 5a+5e; Stufe aus dem String ->
  #        5b+5e; Stufe nicht normalisiert -> 5e; Kind prueft festen leeren
  #        Umschlag -> 0a (8 Halte); Kind ignoriert die Stufe -> 5c. Die
  #        Server-Seite: signaling-server/child-setting-value-signature.smoke.mjs
  #        (Phase 1b, per Glob). Die Verdrahtung im Hook misst der Tester.
  #        GEMESSEN gegen 923673ad plus Umbau: hier (Node v22.22.1) und auf der
  #        Gate-Maschine (v22.23.2, eigene Buehne) gruen, 17 Halte. 13 Mutanten je
  #        5/5 rot (Tabelle in Card 0.75); durchgehende Umbenennung -> 0/5 rot.
  #        Echte WebCrypto, kein Browser, kein Netz, ~1 s.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx.
  tests/guardian-setting-admission.smoke.mjs

  # 1774: DIE KALENDER-EBENEN, DIE EIN VERWALTER FREIGIBT.
  #        ANLASS (gemessen, Tester 1774): „Alle auswaehlen" schickte die volle
  #        Liste der eigenen Haeuser statt „keine Auswahl" — einmal angefasst,
  #        hatte das Kind fuer immer eine Liste, und jedes Haus ausserhalb fiel
  #        aus seinem Kalender. Der Lauf haelt den Rueckweg auf allen vier
  #        Stationen: Auswahl-Regel, Kind-Geraet (samt Hinweis), Verwalter-
  #        Spiegel unter jeder Kind-Kennung, zweites eigenes Geraet per Voll-Stand.
  #        Gegenproben, je an IHREM Halt rot: Regel gibt nie null -> 1a; Kind
  #        nimmt null nicht an -> 1b; Hinweis am Merker statt am Wert -> 1b;
  #        Voll-Stand ohne Ruecknahme -> 1d; nur eine Kennung geraeumt -> 1c;
  #        Topf weist null ab -> 1d. Seit 1774h auch die Regel „nur gemeinsame
  #        Haeuser" (Teil 2): Haeuser ohne Verwalter nicht zugefuegt -> 2a+2b;
  #        Geschwister-Geraete ignoriert -> 2a+2c; Kind-Filter roh -> 2b;
  #        Angebot als eigene Menge -> 2d. Teil 3 (1774f): der Hinweis steht nur,
  #        wenn ein gemeinsames Haus wirklich fehlt — auch ungeteilte Haeuser als
  #        fehlend gezaehlt -> 3a+3b.
  #        Kuratiert statt 1b-Glob: laedt App-Code, braucht tsx. Dauer ~1 s.
  tests/kalender-ebenen-verwalter.smoke.mjs

  # 1301w: DER KIND-HOLT-AB-WEG SCHICKT NUR, WAS OHNEHIN FUER DIESES KIND WAR.
  #        `child_pull_contact_revokes` und `child_pull_guardian_settings` kommen
  #        ueber den offenen Relay mit frei gewaehlter `child_id` und tragen keinen
  #        Absender-Nachweis. Sie brauchen keinen, und DAS nagelt dieser Lauf
  #        fest: gegen die echten `flushGuardianDeliveries` /
  #        `flushPendingContactRevokes` mit mitschreibendem WebSocket — fremde
  #        Kennung sendet nichts, echtes Kind nur an sich, und `child_id: ""`
  #        (faellt in den Kein-Filter-Zweig) schickt jedes Paket nur an sein
  #        eigenes Kind. Zugleich die Funktions-Probe fuer 1301f: fuer das echte
  #        Kind MUSS etwas hinausgehen, das ist der Abhol-Weg der eigenen App.
  #        GEMESSEN gegen 518c690a plus Umbau, je 3 Laeufe: Filter der Zustellungen
  #        raus -> 3/3 rot @1a; Versand an fremdes Ziel -> 3/3 rot @1b; Filter der
  #        Widerrufe raus -> 3/3 rot @2a; Umbenennung -> 0/3 rot. Kein Netz, ~1 s.
  tests/guardian-pull-scope.smoke.mjs

  # 1301u/1301aq: DIE KOPPLUNGS-BESTAETIGUNG TRAEGT EINEN BEWEIS, DEN NUR DAS
  #        ZIEL FUEHREN KANN — und ohne ihn gibt es keinen Erfolg. Der Koppler
  #        legt `ack_nonce` in den versiegelten Anker, das Ziel schickt
  #        HMAC(nonce, domain|koppler|ziel) zurueck. Festgenagelt (1301aq, seit
  #        der Beweis im eingebauten Buendel der zuletzt veroeffentlichten
  #        Releases gemessen ist): `judgeAck` nimmt nur einen Beweis zu einer
  #        hier gemerkten Zahl an; fehlender Beweis und unbekannte Zahl werden
  #        verworfen; ein zweiter Versuch an dasselbe Ziel behaelt beide Zahlen
  #        bis zum Deckel. Dazu: App (TypeScript) und Nest-Knoten (`daemon/`,
  #        Node) rechnen denselben Wert, und die echten Warter. NICHT gedeckt:
  #        dass die Gegenseite den Beweis mitschickt (misst der Tester).
  #        Mutanten je an SEINEM Halt, Liste im Kopf der Datei; Umbenennung
  #        gruen. Kein Netz, ~1 s.
  #        1989m HAENGT EINE ZWEITE AUSSAGE AN DIESE BESTAETIGUNG: sie ist der
  #        Moment, in dem das koppelnde Geraet das neue in seine EIGENE
  #        Konto-Liste schreibt. Daran haengt, ob ein Vermittler die Zahl in der
  #        Kind→Verwalter-Quittung kleinrechnen kann (Deckblatt 1989): die
  #        eigene Liste wird nie subtrahiert.
  #        1989s BRACHTE DEN TAUSCH ANS LICHT, den keine Buehne modellierte: das
  #        beitretende Geraet WIRFT die Kennung aus dem QR weg
  #        (`addThisDeviceToEudi` legt ihm eine neue an). Aufgeschrieben wurde
  #        aber die gescannte — also ein Geraet, das es unter dem Konto nie gibt:
  #        Zahl 3 bei zwei Geraeten, ein Umschlag des Kindes fuer ein Phantom,
  #        und EIN ehrlicher App-Start raeumte den Eintrag wieder weg, womit die
  #        Reparatur von 1989m dahin war. Jetzt nennt die Bestaetigung die
  #        BEIGETRETENE Kennung, mit eigenem Beweis ueber dieselbe Zahl aus dem
  #        Anker (der Haupt-Beweis deckt sie nicht, ein Vermittler koennte sie
  #        sonst tauschen); der Schluessel braucht keinen eigenen Schutz, weil
  #        die Kennung sein Fingerabdruck ist. Die Buehne gibt dem neuen Geraet
  #        darum ZWEI echte Identitaeten und faehrt BEIDE Haelften — den echten
  #        Sender ueber eine WebSocket-Attrappe und den echten Warter.
  #        1989y FAND DIE VERDRAHTUNG DAZWISCHEN. Der Inbox-Listener baute das
  #        Ereignis, das die Bestaetigung weitertraegt, aus einer Weiss-Liste mit
  #        zwei Schluesseln — das dritte Feld aus 1989s fiel im letzten Schritt
  #        vor dem Code heraus, der es braucht. Unterschrieben, geprueft, den
  #        ganzen Weg getragen und weggeworfen; beide Haelften stimmten einzeln,
  #        die Kopplung meldete Erfolg, und die eigene Konto-Liste blieb leer —
  #        also der Stand VOR 1989m, mit der Subtraktion aus 1989l wieder offen.
  #        Die Abbildung liegt jetzt neben Sender und Verbraucher
  #        (`deviceAddAckDetail`), und der Lauf faehrt sie statt eines Nachbaus.
  #        DAZU DIE BINDUNG (1989y, zweiter Befund): wer die Zahl aus dem Anker
  #        hat, durfte JEDE selbst-zertifizierende Kennung nennen — auch eine
  #        fremde, deren Kennung und Schluessel oeffentlich sind. Der Verwalter
  #        teilt sie dann seinem Kind, das Kind verschliesst seine
  #        Kinderschutz-Meldungen dafuer, und wer den privaten Schluessel haelt,
  #        oeffnet sie. Die genannte Kennung traegt darum eine Unterschrift mit
  #        IHREM eigenen Schluessel; eine fremde zu nennen braucht seitdem deren
  #        privaten Schluessel.
  #        Elf Halte, sieben Mutanten je an ihrem: kein Eintrag; Eintrag an der
  #        Selbst-Zertifizierung vorbei; die GESCANNTE Kennung eintragen (der
  #        Stand von 1989m — 5 Halte rot); der Sender schickt die beigetretene
  #        Kennung nicht mit; ihr Beweis wird nicht geprueft; die Abbildung wirft
  #        das Feld weg (der Befund — 4 Halte rot); der Besitz-Nachweis wird
  #        nicht geprueft; der Sender leistet ihn nicht.
  tests/pairing-ack-proof.smoke.mjs
  # 1301ab: EIN GERAET TRITT KEINEM KONTO BEI, DESSEN KOPPLER DEN KURZCODE NICHT
  #        KENNT. Bis hierher gewann der erste versiegelte Anker — von jedem, der
  #        den QR gesehen hatte. Jetzt legt der Koppler einen Kurzcode IN den
  #        Anker und zeigt ihn nur auf seinem Schirm; das neue Geraet sammelt
  #        Anker (`AnchorInbox`) und laesst nur den mit dem getippten Code wirken.
  #        Festgenagelt: die Wahl in allen Lagen, das Rennen (fremder Anker zuerst,
  #        echter gewaehlt), kein weicher Uebergang (ein Anker ohne Code wirkt
  #        nie, auch nicht neben einem mit Code), ein gefaelschtes `from` raeumt
  #        nichts ab, der Deckel — und die Rundreise durch die ECHTEN Sender und
  #        den Decoder: angezeigter Code = Code im Anker, nicht im Klartext am
  #        Relay. NICHT gedeckt: der Schirm selbst (misst der Tester, 1301ac).
  #        Mutanten je an SEINEM Halt, Liste im Kopf der Datei; Umbenennung
  #        gruen. Kein Netz, ~2 s.
  tests/pairing-code-gate.smoke.mjs
  # 1951b: EIN WEITERES GERAET EINES KINDES UNTER 12 BEKOMMT VOR DEM JA DES
  #        VERWALTERS NICHTS VOM KONTO. Den Halt am Server misst
  #        signaling-server/child-device-hold.smoke.mjs (per GLOB); den Anker sieht
  #        der Server aber nie — ob er das neue Geraet erreicht, entscheidet der
  #        Sender. Festgenagelt an den echten Sende-Funktionen: `pending` und keine
  #        Antwort -> kein `device_add_anchor`/`nest_pair_anchor`, der Hinweis ans
  #        neue Geraet traegt nur Namen; nach `approved` geht der Anker; das
  #        wartende Geraet uebernimmt den Hinweis nur mit Bestaetigung des Servers
  #        und loescht ihn bei `none`. Mutanten im Kopf der Datei. Kein Netz, ~2 s.
  tests/device-hold-sender.smoke.mjs
)

# ── Daemon-Abhaengigkeiten VOR Phase 1c sicherstellen ───────────────────────
# Gleiche Bruchart und gleiche Selbstheilung wie beim signaling-server, dessen
# Block seit 1550b schon in Phase 0 steht (volle Begruendung dort): eigene
# Manifest-Insel mit eigenem node_modules, ebenfalls git-ignoriert.
# `daemon/smoke.mjs` startet Signaling-Server UND Daemon als Sub-Prozesse und
# liest den Daemon-Store per better-sqlite3 — ohne diesen Ordner faellt die ganze
# Phase um.
# Eine Definition der Selbstheilung, nicht zwei: `ensure_native_dep` steht in
# Phase 0 (dort auch, warum die Sonde LAEDT statt nur zu schauen, ob der Ordner
# da ist). Zwei Fassungen derselben Heilung laufen auseinander — dieselbe
# Begruendung, mit der `pnpm lint` weiter oben nur an einer Stelle definiert ist.
ensure_native_dep daemon better-sqlite3 'new (require("better-sqlite3"))(":memory:")'

# ── Playwright-Browser VOR Phase 1 sicherstellen ────────────────────────────
# Dieselbe Bruchart wie die beiden node_modules-Bloecke darueber: eine
# Voraussetzung, die NICHT in Forgejo liegt (der Browser wohnt im geteilten
# Zwischenspeicher /root/.cache/ms-playwright), die keinem Checkout gehoert und
# deren Fehlen das Gate dauerhaft rot macht, bis sich jemand per SSH einloggt.
#
# Anlass 1459: Auf dieser Maschine (Ubuntu 26.04) lehnt `playwright install` ab —
# `ERROR: Playwright does not support chromium on ubuntu26.04-x64`. Grund ist eine
# Versionsgrenze in playwright-core 1.58.2 (lib/server/utils/hostPlatform.js):
# unter Ubuntu 26 faellt die Erkennung auf `ubuntu24.04` zurueck, ab 26 gibt sie
# `ubuntu26.04` aus — und fuer diesen Namen kennt 1.58.2 keinen Download. Erst
# Playwright 1.62 zieht die Grenze nach. Bis wir dort sind, hilft Playwrights
# eigener Schalter PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: er laedt den ubuntu24.04-Bau
# DERSELBEN Revision, also genau den Browser, den dieser Stand erwartet.
#
# Warum das hier haengt und nicht bloss eine Notiz irgendwo ist: Ohne Browser
# laeuft KEIN Playwright-Test. Wer sich dann mit einem Symlink behilft, der den
# erwarteten Bau auf einen fremden zeigen laesst (1459: chromium-1208 ->
# chromium-1234, aus AL's eigenem Playwright 1.62.1 im geteilten Cache), bekommt
# etwas Schlimmeres als einen Abbruch: 16 Tests mit echtem WebRTC fallen um
# (`Anrufer-P2P verbindet -> false`) — und zwar so, dass jeder sie zuerst der
# eigenen Arbeit zuschreibt statt dem Browser. Gemessen, im selben Arbeitsordner
# nur den Bau getauscht: mit 1234 5/5 rot, mit 1208 5/5 gruen; voller Satz
# (call-2ctx-e2e + p2p-renegotiate + group-call-seal) 16/16 gruen. Ein Browser,
# der nur fast passt, ist darum schaedlicher als gar keiner — er meldet sich
# nicht ab, er laesst die Pruefung LEISE falsch antworten.
#
# Darum zwei Schritte. Erst der Verweis: playwright legt in diesem Ordner
# ausschliesslich echte Verzeichnisse an, ein Symlink stammt IMMER aus einer
# Handreparatur und zeigt auf einen fremden Bau. Er bleibt weg — sonst haelt ihn
# der Installer fuer den fertigen Browser und ueberspringt den Download.
PW_CACHE="${PLAYWRIGHT_BROWSERS_PATH:-${HOME:-/root}/.cache/ms-playwright}"
if [ -n "$(find "$PW_CACHE" -maxdepth 1 -type l -name 'chromium*' 2>/dev/null)" ]; then
  echo "→ Fremde Browser-Verweise im Zwischenspeicher — entferne (Anlass 1459) ..."
  find "$PW_CACHE" -maxdepth 1 -type l -name 'chromium*' -delete
fi
# Dann der Browser. Erst ohne Schalter versuchen, dann mit: auf einer
# OS/Playwright-Kombination, die Playwright selbst kennt, gewinnt der erste
# Aufruf — der Notnagel verschwindet also von allein, sobald wir den
# Playwright-Stand heben, und zementiert nichts. Welcher Bau noetig ist,
# entscheidet playwright selbst; wir rechnen ihm die Revision NICHT nach, sonst
# zeigt die Sonde nach dem naechsten Versions-Sprung leise auf den falschen
# Ordner. Ist alles schon da, kostet der Lauf ~2 s und fasst das Netz nicht an.
if ! npx playwright install chromium chromium-headless-shell >/dev/null 2>&1; then
  echo "→ Playwright-Browser sicherstellen (Plattform-Notnagel, siehe oben) ..."
  PLAYWRIGHT_HOST_PLATFORM_OVERRIDE="ubuntu24.04-$(node -p 'require("os").arch()')" \
    npx playwright install chromium chromium-headless-shell
fi

# ── Haenger-Bremse: jeder Einzeltest bekommt eine harte Obergrenze ──────────
# Anlass (Fehler #66): `task-revoke-keep-delete.smoke.mjs` hing 4 h 15 min. Nicht
# der Test war kaputt — er laeuft in 0,7 s. Der esbuild-Unterprozess, mit dem tsx
# den Test uebersetzt, war gestorben (Zombie), und node wartete seitdem in
# `futex_wait` auf eine Antwort, die nie kam. Ohne Obergrenze wartet es ewig.
#
# Warum das so teuer war: dieses Gate laeuft unter dem GETEILTEN Build-Lock
# (/root/.aregoland-build.lock, siehe deploy.yml). Ein Haenger blockiert damit
# nicht nur sich selbst, sondern JEDEN folgenden Bau — Deploy, Desktop, Android.
# Die liefen alle in ihre Lock-Wartezeit (heute 5400 s) und meldeten "anderer
# Build haengt". Ein einziger toter Unterprozess legte so die ganze Auslieferung
# lahm, und im Fehlerbild stand nichts vom eigentlichen Schuldigen. Inzwischen
# hat JEDE Stelle, die den Lock nimmt, eine Obergrenze, und wer den Lock haelt,
# steht in /root/.aregoland-build.owner.
#
# 300 s sind mit Absicht sehr grosszuegig: der langsamste Smoke im Bestand
# braucht ~1,2 s, das ist Faktor ~250. Ein gesunder Test kann diese Grenze auch
# unter voller Gate-Last nicht reissen — sie trifft ausschliesslich echte Haenger.
#
# `timeout` OHNE `--foreground` ist hier der Punkt: so laeuft das Kommando in
# einer EIGENEN Prozessgruppe und das Signal geht an die ganze Gruppe. Bei
# `npx tsx` haengen vier Glieder ineinander (npx → sh → tsx-cli → node) und
# gehangen hat der ENKEL — ein Signal nur an den direkten Sohn haette die Waise
# stehen lassen. Nachgestellt und geprueft: die ganze Kette geht sauber weg.
# `-k 30s` setzt hinterher SIGKILL nach, falls SIGTERM ignoriert wird.
SMOKE_TIMEOUT="${SMOKE_TIMEOUT:-300s}"

# Faengt einen haengenden Einzeltest ab und sagt beim Abbruch KLAR, dass er hing
# (Ausgang 124) statt nur "rot" — sonst sucht der naechste Developer den Fehler
# im Test statt in der Umgebung, so wie bei Fehler #66.
run_guarded() {
  local label="$1"; shift
  local rc=0
  timeout -k 30s "$SMOKE_TIMEOUT" "$@" || rc=$?
  if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    echo
    echo "   ⏱ HAENGER: '$label' lief laenger als $SMOKE_TIMEOUT und wurde abgebrochen."
    echo "     Der Test selbst ist damit NICHT widerlegt — er hat gar nicht geantwortet."
    echo "     Typische Ursache: gestorbener tsx/esbuild-Unterprozess (Fehler #66)."
    echo "     Einfach neu anstossen; kommt es wieder, den Test einzeln laufen lassen."
  fi
  return "$rc"
}

echo
echo "── Phase 1: Smoke-Tests (Node) ─────────────────────────────────────"
for t in "${SMOKE_TESTS[@]}"; do
  echo ">>> $t"
  run_guarded "$t" npx tsx "$t"
done
echo "Phase 1 gruen."

# ── Phase 1b: ALLE Signaling-Server-Smokes — per GLOB, bewusst nicht kuratiert ─
# Anlass 930 (Bestandsaufnahme 930b/930d): die ~70 Server-Smokes liefen in KEINEM
# Workflow. Sie verrotteten unbemerkt — `space-cross-owner` (872),
# `desktop-cross-device` (930a) und `al-id-profile` (930c) waren alle drei laengst
# kaputt, ohne dass je etwas rot wurde. Gefunden nur, weil zufaellig jemand
# hinsah. Eine Pruefung, die niemand laufen laesst, beweist nichts.
#
# WARUM HIER EIN GLOB, obwohl die Liste oben ausdruecklich KURATIERT ist:
# Das ist kein Widerspruch, sondern zwei verschiedene Lagen. In `tests/` liegen
# auch veraltete Tests (Test-Rot aus alten Refactors) — ein Glob machte das Gate
# dort dauerhaft rot und damit wertlos. Der Ordner `signaling-server/` ist anders:
# jeder Smoke dort startet einen echten Server und klopft ihn ab, und der ganze
# Bestand ist verifiziert gruen (alle einzeln durchgelaufen, ~81 s zusammen).
# Eine feste Liste wuerde hier genau den Fehler wiederholen, gegen den die Phase
# gebaut ist: der NAECHSTE neu angelegte Smoke fiele wieder aus dem Netz. Der
# Glob ist der Zweck, nicht die Bequemlichkeit.
#
# Nacheinander, nie parallel: jeder Smoke bootet seinen eigenen Server auf einem
# FESTEN Port — parallel gibt es Port-Kollisionen (Befund 930b). Die Server-
# Abhaengigkeiten (`npm ci`) stellt der Block oben schon sicher.
#
# Fehlschlaege werden GESAMMELT statt beim ersten abzubrechen: bricht etwas im
# Server, faellt meist ein ganzes Buendel — dann will man alle Namen auf einmal
# sehen, nicht einen pro Deploy-Versuch. Die Phase kostet ohnehin nur ~81 s.
echo
# Zweiter Blick auf /tmp — und dieser ist der wichtigere.
#
# Die Wache ganz oben faengt nur ein /tmp, das schon beim START zu voll war. Der
# Fall, der 1461 wirklich passiert ist, sieht anders aus: der Lauf beginnt auf
# gesunder Maschine und /tmp laeuft WAEHREND der ~37 Minuten voll, weil ein
# anderer Arbeitsplatz daneben etwas Grosses hineinlegt (dort ein Browser-Bau von
# ~450 MB). Ein Blick nur am Anfang haette genau diesen Lauf durchgewunken.
#
# Und er gehoert genau HIERHIN: Phase 1b ist die Phase, die daran stirbt — ihre
# 130 Smokes legen jeder eine SQLite-Datenbank nach /tmp. Ein Abbruch mit
# Klartext kostet hier die schon gelaufenen Minuten, ist aber allemal besser als
# ein `SqliteError: database or disk is full`, den der naechste Leser dem Code
# zuschreibt. Kostet einen `df`, also Millisekunden.
bash tests/tmp-space-guard.sh
echo "── Phase 1b: Signaling-Server-Smokes (alle, per Glob) ──────────────"

# Die drei Port-Wachen — kein Smoke sucht sich seine Horch-Port-Nummer selbst aus.
#
# Sie stehen seit 1269 in einem eigenen Skript, damit ein Selbsttest sie gegen
# einen kuenstlichen Baum laufen lassen kann (tests/port-waechter-selftest.sh,
# in Phase 0). Vorher standen sie hier inline und waren damit nicht pruefbar:
# eine Wache, die im Gutfall nichts tut, sieht man nicht an, ob sie noch richtig
# urteilt — genau die Klasse, gegen die tmp-space-guard-selftest.sh gebaut ist.
# Begruendung jeder einzelnen Wache steht im Kopf des Skripts.
#
# Und sie gehoeren genau HIERHIN, vor den ersten Smoke: sie sind eine reine
# Textpruefung (Millisekunden), und ihr Befund macht jeden folgenden Smoke-Lauf
# unzuverlaessig. Erst pruefen, dann 127 Server starten.
bash tests/port-waechter.sh

# Die Ablage-Wache — kein Smoke schreibt an einen festen Pfad unter /tmp.
#
# Steht neben den Port-Wachen und aus demselben Grund: eine reine Textpruefung
# (Millisekunden), deren Befund JEDEN folgenden Smoke-Lauf unzuverlaessig macht.
# Erst pruefen, dann 130 Server starten. Die Begruendung samt Messung steht im
# Kopf des Skripts; der Selbsttest dazu laeuft in Phase 0.
bash tests/smoke-tmp-waechter.sh

SIGNALING_RED=()
SIGNALING_RUN=0
for f in signaling-server/*.smoke.mjs; do
  # Die paar Server-Smokes, die oben schon einzeln (mit Begruendung) in der
  # kuratierten Liste stehen, laufen nicht zweimal.
  already=0
  for t in "${SMOKE_TESTS[@]}"; do
    if [ "$t" = "$f" ]; then already=1; break; fi
  done
  if [ "$already" = "1" ]; then
    echo "--- $f (lief schon in Phase 1)"
    continue
  fi
  echo ">>> $f"
  # Gleiche Haenger-Bremse wie Phase 1 (Begruendung dort). Hier zusaetzlich
  # wichtig, weil jeder dieser Smokes einen echten Server auf einem festen Port
  # bootet: bleibt einer haengen, haelt er den Port und die folgenden fielen
  # reihenweise mit EADDRINUSE — ein Haenger saehe dann wie ein Server-Bruch aus.
  if run_guarded "$f" node "$f"; then
    SIGNALING_RUN=$((SIGNALING_RUN + 1))
  else
    SIGNALING_RED+=("$f")
  fi
done
if [ ${#SIGNALING_RED[@]} -gt 0 ]; then
  echo
  echo "Phase 1b ROT — diese Server-Smokes sind fehlgeschlagen:"
  for f in "${SIGNALING_RED[@]}"; do echo "   ✗ $f"; done
  exit 1
fi
echo "Phase 1b gruen (${SIGNALING_RUN} Server-Smokes)."

# ── Phase 1c: ALLE Daemon-Smokes — per GLOB, gleiche Begruendung wie 1b ──────
# Anlass 1052: `daemon/smoke.mjs` war LEISE rot und blieb es. Er haengt in keinem
# Workflow und keinem Gate — Phase 1b sammelt ausdruecklich nur `signaling-server/`.
# Aufgefallen ist es nur, weil bei 991c zufaellig jemand den Prueflauf von Hand
# anstiess. Das ist wortwoertlich der Befund von 930, einen Ordner weiter: damals
# wurden die Server-Smokes eingesammelt, die Daemon-Smokes blieben liegen.
#
# Der Bestand ist verifiziert gruen (alle vier einzeln durchgelaufen, zusammen
# ~2 s), darum wie in 1b ein GLOB statt einer Liste: der naechste neu angelegte
# Daemon-Smoke haengt sofort im Netz, statt wieder durchs Raster zu fallen.
#
# `daemon/*smoke.mjs`, NICHT `daemon/*.smoke.mjs`: der Haupt-Smoke heisst schlicht
# `smoke.mjs` ohne Praefix und faellt aus dem Punkt-Glob heraus — ausgerechnet der
# Test, dessentwegen diese Phase existiert, waere sonst wieder draussen.
#
# `node` statt `npx tsx`: der Daemon ist reines JavaScript, kein TypeScript.
#
# Nacheinander wie 1b: `smoke.mjs` bootet einen echten Signaling-Server auf einem
# festen Port. Fehlschlaege werden gesammelt, gleiche Begruendung wie dort.
echo
echo "── Phase 1c: Daemon-Smokes (alle, per Glob) ────────────────────────"
DAEMON_RED=()
DAEMON_RUN=0
for f in daemon/*smoke.mjs; do
  echo ">>> $f"
  if run_guarded "$f" node "$f"; then
    DAEMON_RUN=$((DAEMON_RUN + 1))
  else
    DAEMON_RED+=("$f")
  fi
done
if [ ${#DAEMON_RED[@]} -gt 0 ]; then
  echo
  echo "Phase 1c ROT — diese Daemon-Smokes sind fehlgeschlagen:"
  for f in "${DAEMON_RED[@]}"; do echo "   ✗ $f"; done
  exit 1
fi
echo "Phase 1c gruen (${DAEMON_RUN} Daemon-Smokes)."

# ── Phase 2: Browser-E2E (Playwright) ────────────────────────────────────────
# Deterministische Specs + die echten WebRTC-Anruf-Tests. Die WebRTC-Tests bauen
# ECHTE Verbindungen ueber einen eigenen Signaling-Server-Subprozess auf — das ist
# genau die Schicht, in der Szenario 1 real brach und die ein reiner Logik-Test
# umgeht. Retries (CI) fangen Rest-Flaky; ein echter Bruch faellt 3x durch → rot.
PLAYWRIGHT_TESTS=(
  # DIE QUITTUNG DES KINDES KOMMT AN UND WIRD ANGENOMMEN (1949) — die
  # Browser-Haelfte zum Waechter oben. Gemessen wird der ECHTE Rahmen: das Kind
  # sendet ueber `sendGuardianDeliveryAck` durch `relayToInbox`, die WebSocket ist
  # ein Stub, und was der Stub faengt, geht unveraendert in
  # `handleGuardianDeliveryAck`. Nichts nachgebaut.
  #
  # Beide Richtungen stehen darin, und das ist der Punkt: die Bestands-Kennung im
  # `AC-`-Format raeumt (der Befund), der ECHT fremde Schluessel (`AC-TEST-…`,
  # wie `tests/accounts/factory.ts` ihn legt) wird weiter abgewiesen. Dazu die
  # fuenf Sorten OHNE zweiten Raeum-Weg einzeln (calendar, spacejoin, groupjoin,
  # groupcreate, Verlaufs-Notiz) und der NACHLAUF: ein Eintrag, der die ganze Zeit
  # lag, WEIL seine Quittung verworfen wurde, faellt bei der naechsten von allein.
  # Der Lauf startet dazu im kaputten Zustand (drei Quittungen durch die
  # Arithmetik des Befunds weggeworfen) statt sich erst in einen heilen zu
  # drehen, misst dazwischen, dass ein neuer Quittungs-Anlass ueberhaupt
  # wiederkehrt (der Flush stellt erneut zu), und prueft am Ende den GANZEN
  # Zustand - der Eintrag des zweiten Kindes, das niemand quittiert hat, liegt
  # unangetastet da.
  #
  # Gemessen vor dem Eintragen: 3 Laeufe gegen den heilen Stand -> 3x gruen
  # (15 Tests), langsamster 1,1 min mit einem Worker. Gegenprobe - 2 Mutanten,
  # jeder byte-gleich zurueckgedreht: der rohe Vergleich wieder drin (der
  # ungeflickte Baum) -> 7 rot (alle fuenf AC-Sorten, die AC-Grundmessung und der
  # Nachlauf; `real` und `handmade` bleiben gruen, wie sie sollen); die
  # Eigentums-Pruefung ganz raus -> 1 rot (die hand-gelegte Kennung kommt durch).
  # Ohne den zweiten waere das gruene Abweisen nichts wert.
  tests/ack-ownership.spec.ts
  # A HOUSE CHANGE CLOSES THE OPEN CHANNEL (2134). Channel open in house A, a
  # deep link to house B on the standing screen: house A's channel must not
  # render in house B (it showed with a write field judged by B's roles and
  # sent into A's room), and A's channel line must end instead of rebuilding in
  # a house nobody looks at (1684K). Each test starts in the broken state.
  # Measured before entering: 4 green. Counter-probe — the unfixed screen -> 3
  # red (line, role half, blocked content), the send counter-probe stays green;
  # only the teardown effect disabled -> 2 red (both line checks), the role half
  # stays green because the render guard holds it on its own.
  tests/t2134-house-change.spec.ts
  # ANRUF — Smoke (ein Kontext) + Edge-Cases + UI + Signal-Konvergenz
  tests/call-e2e.spec.ts
  tests/call-manager.spec.ts
  tests/call-edge-cases.spec.ts
  # ANRUF-UI — die Oberflaeche, die der Nutzer beim Anruf SIEHT: Annehmen/
  # Ablehnen, Auflegen, Stummschalten, Timer, das Remote-<video>. Mountet die
  # ECHTE CallOverlay-Komponente (tests/harness/call-overlay-harness.ts) mit
  # echtem i18n und echten Stilen; ohne WebRTC → ~17 s, deterministisch.
  #
  # Warum der Hinweis hier steht: An dieser Stelle standen ZWEI Dateien, die ihr
  # eigenes Handwerk prueften — sie bauten das Overlay per document.createElement
  # nach und sicherten es zurueck; video-call-ui.spec.ts endete auf
  # `expect(true).toBe(true)`. CallOverlay.tsx war in keiner von beiden geladen:
  # mit der auf `return null` ausgebauten Komponente blieben alle sechs Tests
  # gruen. Das Gate haette einen Totalausfall der Anruf-UI durchgewinkt. Die
  # Logik darunter faengt das NICHT — call-2ctx-e2e prueft Verbindung und
  # Audio-Pakete, aber kein einziger Anruf-Test fasst DOM an.
  #
  # Gegenprobe vor dem Eintragen (drei Mal Quelltext gebrochen, jedes Mal rot):
  # CallOverlay auf `return null` ausgebaut → 16 von 17 rot (der 17. ist die
  # CallManager-Gegenprobe, die bewusst ohne Overlay auskommt); srcObject-Bindung
  # entfernt (die echte 504g-Regression) → rot; Groesse der Knoepfe ausgebaut
  # (`icon-lg` von 56 auf 24 px) → alle drei Touch-Ziel-Tests rot.
  #
  # Touch-Ziele werden NUR in Zustaenden mit stabiler Steuerleiste gemessen: im
  # aktiven Video-Anruf blendet sie nach 3 s aus, ein Messen im Rennen gegen diese
  # Frist waere unter Gate-Last falsch rot. Der Ausblend-Weg hat einen eigenen
  # Test, dessen Zusicherungen last-fest in die sichere Richtung warten.
  tests/call-overlay-ui.spec.ts
  # GRUPPE ENTFERNEN: DER KLICKPFAD (11.26, Support #111) — der Befund war nicht
  # „die Funktion fehlt", sondern „ich finde sie nicht": es GAB einen Weg
  # (Gruppen-Profil → „Gruppe verlassen"), vier Tipps tief. Was hier gehalten
  # wird, sieht ein Smoke-Test nicht — dass der Knopf im Verwalten-Blatt steht,
  # dass die Rueckfrage UEBER dem Blatt liegt (ohne `layer="stacked"` liegt sie
  # darunter und ist untippbar) und dass die Kette Knopf → Prop → App.tsx →
  # Aufraeum-Stelle wirklich haengt. Eine vergessene Prop waere ein stiller
  # Klick ins Leere: nichts stuerzt ab, es passiert nur nichts. Zum Schluss
  # liest der Test den Speicher — die Karte verschwindet auch dann, wenn nur
  # der Chat-Eintrag faellt und der Inhalt liegen bleibt (R6), darum wird ein
  # Pinnwand-Eintrag mitgeprueft. ~3 s, ein Browser-Kontext. Gegenprobe vor dem
  # Eintragen: die Prop-Kette im Blatt gekappt (`onRemoveGroup` ruft nur noch
  # `setAreaManagerGroup(null)`) -> das Blatt schliesst wie gewohnt, die Karte
  # bleibt stehen und die Gruppen-Meta liegt weiter da -> rot; zurueckgedreht
  # gruen. Genau dieser Fehler ist von Hand nicht zu sehen: es sieht aus, als
  # haette man abgebrochen.
  #
  # NICHT gehalten wird die Stapel-Ebene der Rueckfrage: ohne `layer="stacked"`
  # laeuft der Test trotzdem gruen (Playwright kommt an den Dialog heran, auch
  # wenn er im Stapel falsch sitzt). Das ist eine Augen-Sache und bleibt beim
  # UI-Standard-Pruefer (`ui-standard-audit.kreis.spec.ts`, Fall
  # `kreis/gruppe-verwalten`) — dort ist mit einem 20-px-Knopf nachgewiesen,
  # dass der Fall wirklich gemessen wird.
  #
  # ZWEI WEITERE TESTS IN DERSELBEN DATEI (1325): die Bereiche im selben Blatt
  # per Ziehen & Ablegen SORTIEREN — einmal per Tastatur, einmal per Maus. Kein
  # eigener Eintrag noetig, die Datei steht ja schon hier. Gehalten wird die
  # Verdrahtung, die kein Smoke-Test sieht: dass JEDE der neun Zeilen einen
  # Griff hat (eine halbe Liste hiesse, man kann einen Bereich nicht ueberall
  # hin schieben), dass ein Zug wirklich in der gespeicherten Reihenfolge landet
  # statt nur im Bild zu verrutschen, und dass die Gruppen-Karte danach dieser
  # Reihenfolge folgt — ein Sortieren ohne Wirkung waere von Hand kaum zu
  # bemerken.
  #
  # Warum ZWEI Wege und nicht einer: sie pruefen Verschiedenes. Die Tastatur
  # (Griff fokussieren, Space, Pfeil, Space) ruft die Sortier-Logik direkt und
  # haelt nebenbei WCAG 2.1.1; die Maus muss erst durch Aktivierungs-Schwelle,
  # Treffer-Erkennung und Ablegen — und genau das hat Aras erbeten. Der
  # Maus-Test faellt auch dann, wenn nur die Schwelle verstellt ist, wovon der
  # Tastatur-Test nichts merkt. Die generische Zeiger-Mechanik hat ihren
  # eigenen Ort (`drag-drop.spec.ts`), die Speicher-Logik ebenfalls
  # (`group-areas.smoke.mjs`, oben) — hier zaehlt nur, dass beides IM BLATT
  # greift, mit seinem Scroll-Bereich und dem Schalter direkt neben dem Griff.
  #
  # DREI FALLEN fuer den, der hier etwas anbaut — alle drei haben unter Last
  # echte Laeufe rot gemacht, KEINE davon lag am Produkt:
  #   1. `page.mouse` rechnet in Fenster-Koordinaten und scrollt — anders als
  #      `.click()` — nichts heran. Der Griff sitzt im Blatt bei y≈849 und damit
  #      ausserhalb des 720-px-Fensters; ohne `scrollIntoViewIfNeeded` drueckt
  #      der Zug daneben, es passiert nichts, und es sieht aus wie ein kaputter
  #      Griff.
  #   2. `.click()` wartet selbst darauf, dass der Kasten zur Ruhe kommt,
  #      `page.mouse` nicht. Faellt das Messen in eine laufende Bewegung, beginnt
  #      der Zug neben dem Griff — dafuer steht `ruhigerKasten`.
  #   3. Und selbst dann liefert der Browser einen synthetischen Zug unter
  #      schwerer Last gelegentlich gar nicht aus. Darum wird der Zug
  #      wiederholt, aber NUR solange sich nichts geruehrt hat: ein gelungener
  #      Zug wird nie ein zweites Mal gezogen (sonst wanderte „Termine" weiter
  #      nach unten), und ein Griff, der gar nicht ziehen KANN, laeuft in den
  #      Zeitablauf und faellt.
  # Dieselbe verschluckte-Klick-Falle traf den Entfernen-Test darueber: er
  # klickte „Gruppe verwalten" frueher blind an und war 2 von 20 Laeufen rot.
  # Beide gehen jetzt ueber `oeffneBlatt`.
  #
  # Gegenprobe vor dem Eintragen (jede Mutation einzeln, Rest heil, danach
  # zurueckgedreht; „heil" ist 3 von 3 gruen):
  #   • `visibleGroupAreas` wieder auf `GROUP_AREA_KEYS` statt auf meine
  #     Reihenfolge          -> 2 rot (Tastatur + Maus)
  #   • `{...handleProps}` am Griff entfernt   -> 2 rot
  #   • `setGroupAreaOrder` speichert nicht    -> 2 rot
  #   • „Reihenfolge zuruecksetzen" versteckt  -> 1 rot (nur Tastatur)
  #   • Zeiger-Schwelle von 6 auf 600 px       -> 1 rot (nur Maus)
  # Die letzten beiden sind der Beleg, dass die zwei Wege wirklich
  # Verschiedenes halten — wer einen davon spart, verliert eine ganze Zeile.
  #
  # Verlaesslichkeit GEMESSEN, nicht geschaetzt: 120 von 120 Laeufen gruen
  # (zweimal alle drei Tests je 20-fach) unter kuenstlicher CPU-Last — sechs
  # Dauerlast-Prozesse neben den Playwright-Workern, also deutlich haerter als
  # das Gate mit seinen zwei Workern. Zum Vergleich der Weg dorthin, mit
  # denselben sechs Prozessen: erste Fassung 6 von 60 rot, nach dem
  # Blatt-Anker 3 von 60, nach `ruhigerKasten` 2 von 60, danach keiner mehr.
  tests/group-remove-kreis.spec.ts
  # DER AUSTRITT VERLAESST DAS GERAET — KLICKPFAD (11.26, Deckblatt 1484) — die
  #       Ergaenzung zum Node-Lauf `group-leave-fanout.smoke.mjs` in Phase 1.
  #       Der kann eines nicht: die Huelle in `App.tsx` ausfuehren. Dort wird der
  #       Absender herausgesucht und der Fanout gerufen, und weil sie bewusst
  #       nicht `async` ist, haelt sie die Kette synchron bis in die Lese-Zeile.
  #       Im Node-Lauf haengt das nur an einem Quelltext-Anker — hier laeuft es
  #       wirklich, ueber BEIDE Einstiege (Kreis-Blatt und Gruppen-Profil), mit
  #       echter Identitaet, echter Krypto und echter Outbox.
  #
  #       Hinter der Test-Adresse steht nur Vite, der Versand erreicht also
  #       niemanden -> jedes Ereignis MUSS in der Outbox landen. Das ist der
  #       Beweis, dass es das Geraet verlassen wollte. Mitgemessen wird die
  #       Gegenrichtung im selben Speicher: das aeltere Wartende DIESER Gruppe
  #       ist weg (541a wirkt weiter), das einer ANDEREN Gruppe im selben Room
  #       steht noch da. Dazu der Rauswurf (der gerade Entfernte hat sein Paket)
  #       und eine gebundene Gruppe mit echtem Gruender-Nachweis.
  #
  #       DIE GEGENPROBEN LAUFEN MIT, statt einmal von Hand gemacht worden zu
  #       sein: drei Tests schreiben das Modul auf dem Weg zum Browser um und
  #       behaupten den KAPUTTEN Ausgang. Jede Ersetzung muss treffen, sonst
  #       wirft der Helfer — ein Mutant, der nicht greift, meldete sonst „alles
  #       gruen" und waere bloss ein Tippfehler. Damit haelt der Lauf dauerhaft,
  #       dass die Messung wirklich an der Outbox haengt und dass der verworfene
  #       Entwurf (die Raeumung wartet auf den Versand) das `left` frisst.
  #
  #       Verlaesslichkeit gemessen, nicht geschaetzt — und die Bedingung zaehlt
  #       hier mehr als die Zahl:
  #         * unbelastet: 10 von 10 gruen, gesamt 108,4 s, langsamster 16,7 s.
  #         * UNTER LAST (32 Rechen-Schleifen auf 16 Kernen, load average bis 46):
  #           3 Laeufe, 3 mal 10 von 10 gruen.
  #       DIE FRUEHERE GRENZE IST BEHOBEN, nicht bloss beschrieben — und die
  #       Ursache lag bei uns: jeder Test hat aus `playwright.config.ts` nur 30 s,
  #       diese Tests haben aber MEHR GEDULD ANGEMELDET, als ihr Budget zulaesst
  #       (Kreis 40 s, Leitung 95 s, Reconnect 90 s — darunter ein `expect.poll`
  #       ueber 40 s, das nie ablaufen konnte). Unter Last starben sie darum AM
  #       BUDGET statt an einer Zusicherung: gemessen 30,9 / 30,0 / 30,1 s, also
  #       exakt an der Wand. Seit 1484 setzt jeder Test hier sein Budget selbst
  #       (`test.setTimeout`, Hausmuster — u. a. im Geschwister-Lauf
  #       `device-sync-mesh-2ctx.spec.ts`, dort als erste Zeile im Testblock).
  #       ALLE Tests dieser Datei bekommen
  #       DASSELBE Budget (90 s), obwohl der erste rund doppelt so lange braucht
  #       wie die uebrigen: die Mehrzeit ist nicht sein Gewicht, sondern seine
  #       POSITION — wer zuerst laeuft, zahlt den App- und Vite-Warmlauf.
  #       Gemessen: `Gruppen-Profil` braucht an Position 2 8,4 s, allein (= als
  #       erster) 13,2 s. Wer den ersten Test darum teilt, verschiebt die Mehrzeit
  #       nur auf den naechsten. Beleg, dass es das Budget war und
  #       kein Haenger: dieselben Tests laufen unter derselben Last jetzt DURCH,
  #       und zwar in 43,7 s bzw. 35,9 s — beides oberhalb der alten Wand. Sie
  #       wurden also abgeschnitten, nicht kaputt. Normale Laufzeit unveraendert
  #       (108,6 s vorher, 108,4 s nachher): das groessere Budget kostet nichts,
  #       es hebt nur die Decke.
  #       WAS ES NICHT IST, damit es niemand neu „entdeckt": die Worker-Zahl. Auf
  #       EINER Datei ist `--workers` wirkungslos, weil `fullyParallel` nirgends
  #       gesetzt ist und keine der beiden Dateien `describe.configure` benutzt —
  #       Playwright faehrt die Tests einer Datei seriell in EINEM Worker und sagt
  #       es selbst („Running 7 tests using 1 worker", auch mit `--workers=4`).
  #       Hier stand bis 1484 „mit 4 Workern fiel er 5 von 5" und „mit
  #       `--workers=1` laeuft dieselbe Datei unter derselben Last gruen": das
  #       erste war eine echte Beobachtung mit falscher Ursache, das zweite ist
  #       widerlegt (gemessen vom Tester, also nicht von dem, der den Lauf gebaut
  #       hat — A9). Im Gate wirkt die Worker-Zahl nur mittelbar: sie entscheidet,
  #       wie viele DATEIEN gleichzeitig laufen, ist also ein Beitrag zur Last.
  #       Gegen kaputte Staende (Reparatur von 1484 zurueckgedreht, Mutant zuvor
  #       als im Baum belegt, danach wieder hergestellt): 6 von 10 rot — die vier
  #       echten Klickpfade UND beide echten Leitungs-Tests; die vier Gegenproben
  #       bleiben richtigerweise gruen, sie behaupten ja den kaputten Ausgang.
  #       Das groessere Budget deckt einen Rueckfall also NICHT zu.
  #       Ein Mutant, der nur `export function` -> `export async function` macht,
  #       ist dabei ein Blindgaenger: der synchrone Teil einer async-Funktion
  #       laeuft weiter synchron, der Defekt entsteht gar nicht — er zerschiesst
  #       nur den Anker der Gegenproben, die daraufhin (richtig) werfen. Wer hier
  #       mutiert, muss das LESEN DER LISTE hinter einen Microtask schieben.
  tests/group-leave-fanout-ui.spec.ts
  # WEM GEHOERT DIE GRUPPE — IM SCHIRM (1450, Card 11.41).
  #       Die zweite Haelfte zu `group-ownership.smoke.mjs` in Phase 1: der
  #       Smoke nagelt die ANTWORT fest, dieser hier, dass der Schirm sie liest.
  #       Beides ist noetig, weil die zwei Fehler entgegengesetzt aussehen und
  #       ein Lauf, der nur eine Richtung misst, sie nicht unterscheiden kann:
  #       ein **P14**-Grund, den niemand ausloest, ist derselbe wortlos
  #       fehlende Knopf wie vorher — und einer, der immer steht, ist Laerm bei
  #       jeder Gruppe eines Kontakts (**P13**). Darum vier Lagen.
  #
  #       Drei Mutanten, jeder vor dem Ablesen im Baum belegt: Hinweis nie
  #       gerendert, Hinweis IMMER gerendert, `iAmOwner` zurueck auf
  #       geraete-genau (der Stand von vor 1450) — alle drei rot, heiler Baum
  #       gruen. Zahlen im Kopf der Datei.
  #
  #       Kein `waitForTimeout` und kein Umzug im Aufbau: keine der vier Lagen
  #       ist geraete-exakt gegruendet, also laeuft der Umzug (11.36) nicht.
  #       Der Aufbau PRUEFT das sogar und bricht laut ab, statt zu warten —
  #       zoege er doch, zeigte der Schirm auf eine Gruppe, die es nicht mehr
  #       gibt (die 1472-Falle), und der Lauf waere aus dem falschen Grund rot.
  tests/group-ownership-notice.spec.ts
  # DIE ABSAGE EINER UMZUGS-ANKUENDIGUNG — IM SCHIRM (1705, Card 0.1.80).
  #       Die zweite Haelfte zu Abschnitt 8o in `group-move.smoke.mjs`: der
  #       misst, WAS gemerkt wird und welcher Satz folgt, dieser hier, dass der
  #       Schirm ihn liest. Zwei Lagen, weil die zwei Fehler entgegengesetzt
  #       aussehen — eine Zeile, die nie erscheint, ist dasselbe wortlose
  #       „geht nicht" wie vorher (**P14**), eine, die immer steht, ist Laerm
  #       (**P13**). Der zweite Lauf steht auf Stufe 6: nur dort WARTET eine
  #       Einladung wirklich (ein erwachsenes Konto nimmt sie beim Start an),
  #       und er belegt zugleich, dass ein Kind unter 12 denselben Satz liest.
  #
  #       Drei Mutanten, jeder vor dem Ablesen im Baum belegt: Zeile nie
  #       gerendert (beide rot), Zeile immer gerendert (der Zahl-Halt rot),
  #       Satz-Wahl festgenagelt (der Gestalt-Halt rot). Zahlen im Kopf der
  #       Datei.
  #
  #       Der Satz wird NICHT eingetippt, sondern zur Laufzeit aus dem
  #       Sprach-Schluessel gelesen: eine Umformulierung durch den Designer
  #       macht niemandem etwas kaputt und darf nicht rot werden.
  tests/group-move-refused-row.spec.ts
  # MODERATION AM ERSATZGERAET — IM SCHIRM (1673, Card 11.27).
  #       Die zweite Haelfte zu `moment-moderation-founder.smoke.mjs`: dass die
  #       Vollansicht des Moments die Antwort liest. Vier Lagen (Knopf am
  #       Ersatzgeraet · Grund mit Beglaubigungs-Geste · P14-Grund bei alter
  #       Kennung · nichts bei fremder Gruppe), vier Mutanten, alle rot.
  tests/moment-moderation-founder.spec.ts
  # DER AUSTRITT AUF DER ECHTEN LEITUNG (11.26, Deckblatt 1484) — die dritte und
  #       letzte Ebene: zwei echte Browser-Kontexte (= zwei Geraete) ueber einen
  #       ECHTEN Signaling-Server und echtes WebRTC. Die beiden Laeufe darueber
  #       messen bis zur Outbox; hier steht die Frage dahinter — kommt das `left`
  #       beim anderen Geraet AN, obwohl die Gruppe beim Absender in derselben
  #       Zeile schon geloescht wird? Im selben Lauf wird mitgemessen, dass sie
  #       beim Absender wirklich schon weg ist.
  #
  #       Dazu der Weg, den man ohne zweites Geraet gar nicht sehen kann: der
  #       Empfaenger ist beim Austritt OFFLINE, das `left` wird geparkt, und der
  #       Flush reicht es beim Online-Werden nach — ausgeloest von der App selbst
  #       (`online` -> `flushAllPending`), nicht vom Test. Ohne diesen Fall waere
  #       „liegt in der Outbox" eine Zusage, die niemand einloest.
  #
  #       Harness woertlich aus `call-2ctx-e2e.spec.ts` (eigener Port, eigene DB,
  #       WS-Shim, STUN-only) — uebernommen, nicht neu erfunden. Port-Band
  #       9000-10999, keins der schon belegten (12/15/18/21/24/27k).
  #
  #       Verlaesslichkeit gemessen: unbelastet 3 von 3 gruen; unter Last
  #       (32 Rechen-Schleifen auf 16 Kernen, load bis 46) 3 Laeufe je 3 von 3.
  #       Die frueher hier beschriebene Grenze ist behoben, nicht bloss notiert:
  #       beide echten Tests dieser Datei haben MEHR GEDULD ANGEMELDET, als die
  #       30 s aus `playwright.config.ts` zulassen (Leitung 95 s, Gegenprobe 60 s, Reconnect 90 s —
  #       darunter ein `expect.poll` ueber 40 s, das nie ablaufen konnte), und
  #       starben unter Last darum AM BUDGET (30,0 / 30,1 s). Seit 1484 setzt
  #       jeder Test sein Budget selbst, und zwar nach EINER Regel: das Budget
  #       muss ueber der angemeldeten Geduld liegen, sonst kann die laengste
  #       Wartung nie ablaufen. Daraus: 120 s fuer Leitung (95 s angemeldet) und
  #       Reconnect (90 s), 90 s fuer die Gegenprobe (60 s) — Hausmuster wie im
  #       Geschwister-Lauf `device-sync-mesh-2ctx.spec.ts`, dort als erste Zeile
  #       im Testblock.
  #
  #       DER VERWEIS NENNT KEINE ZEILENNUMMER, und das ist Absicht: hier stand
  #       zweimal `:103`, und 1378 hat die Spec umgebaut — `test.setTimeout`
  #       wanderte auf 149, auf 103 steht seitdem `};`. Der Symbolname trug die
  #       Angabe ohnehin schon; die Zahl daneben war die einzige Haelfte, die
  #       falsch werden konnte (Meldung des Deckblatts 1378, `CC Contents.md` →
  #       Raus-Liste). Wer hier wieder eine Nummer eintraegt, baut die Falle neu
  #       ein.
  #
  #       NICHT GEMEINT sind die Datei:Zeile-Angaben weiter unten in den
  #       Vorfall-Protokollen (`call-edge-cases.spec.ts:162`,
  #       `KreisScreen.tsx:2392` und die anderen): die ZEIGEN nicht irgendwohin,
  #       sie geben wieder, was ein bestimmter Lauf ausgegeben hat. Sie
  #       nachzuziehen hiesse eine Messung faelschen — dieselbe Trennung wie in
  #       der Doku zwischen „wann" (raus) und „woher" (bleibt).
  #       WER DIE SUMME NACHRECHNET, hat zwei Fallen vor sich, beide gemessen:
  #       (a) Ein Teil der Geduld steht NICHT im Testblock, sondern in geteilten
  #           Helfern — `oeffneBlatt` traegt seine 20 s, `warteSignal` seine 30 s.
  #           Wer nur den Block liest, kommt fuer Kreis auf 20 s statt 40 s, also
  #           auf die Haelfte. Eine Pruefung, die den Helfern nicht folgt, meldet
  #           „alles im Rahmen" und hat nichts gemessen.
  #       (b) Verschachtelte Grenzen addieren sich NICHT: das
  #           `toBeVisible({timeout: 2000})` laeuft INNERHALB des
  #           `toPass({timeout: 20_000})`, die 20 s decken es. Wer beide addiert,
  #           zaehlt zu hoch. Hier stand darum kurz 92 s statt 90 s fuer den
  #           Reconnect (Tester, 1484) — ungefaehrlich, weil Ueberzaehlen die
  #           Regel strenger macht und nie schwaecher, aber nicht nachrechenbar.
  #       (c) Der Testblock endet am `});`, NICHT am naechsten `test(`. Zwischen
  #           den Tests stehen Helfer-DEFINITIONEN, und die tragen selbst
  #           Wartezeiten: `kreisAustritt` ruft in seinem Rumpf `oeffneBlatt`.
  #           Wer bis zum naechsten `test(` liest, schluckt sie mit — fuer
  #           „Gebundene Gruppe" kommen so 50 s heraus statt 30 s (gemessen:
  #           30 = 20(oeffneBlatt@313) + 10@319, die dritte Zahl ist
  #           oeffneBlatt@379 aus `kreisAustritt` und gehoert einem anderen
  #           Test). Gemeldet vom Tester, der beim Nachrechnen selbst
  #           hineinlief und die 50 s fast als Abweichung meldete (1484ae).
  #       (a) UND (c) ziehen in ENTGEGENGESETZTE Richtungen — (a) zu wenig,
  #       (c) zu viel —, und beide Zahlen sehen sauber aus. Wer die Regel je
  #       automatisch prueft, muss also beides tun: am `});` enden UND den
  #       Helfern in ihre Rumpfe folgen. Textuell allein geht es schief, nur in
  #       verschiedene Richtungen. Der wire-Lauf zeigt, dass (c) an der FORM
  #       haengt und nicht an heutigen Zahlen: dort steht `volleApp` genauso
  #       zwischen zwei Tests, traegt aber momentan keine Wartezeit — die Falle
  #       liegt scharf da und schlaegt zu, sobald jemand eine einbaut.
  #       Die Regel ist nicht theoretisch: nach der ersten Reparatur stand hier
  #       fuer Leitung 90 s gegen 95 s angemeldete Geduld — derselbe Defekt,
  #       kleiner. Wer eine Wartezeit erhoeht, rechnet die Summe neu. Beleg: derselbe Reconnect laeuft unter derselben Last
  #       jetzt in 35,9 s DURCH — oberhalb der alten Wand.
  #       Gegen kaputte Staende (Reparatur zurueckgedreht, Mutant zuvor als im
  #       Baum belegt): 2 von 3 rot — die Leitung und der Reconnect; die
  #       Gegenprobe bleibt richtig gruen. Das groessere Budget deckt einen
  #       Rueckfall also nicht zu.
  tests/group-leave-fanout-wire.spec.ts
  # THE GROUP INVITATION OVER THE REAL WIRE (1970, 11.46). Two full apps as
  #       two devices, real signaling server, real WebRTC; the owner creates
  #       the group through the Kreis sheet, the guest's own `onGroupEvent`
  #       files it. The smokes feed that handler directly — this is the piece
  #       between the sender's `dispatchGroupEvent` and it: the line, the
  #       outbox, the flush. (1) Guest online: the group stands on the guest
  #       (meta, owner role, chat, card), the owner reads `arrived`.
  #       (2) Guest away: the invitation parks, the owner reads `on-the-way`
  #       and the Kreis row says so; after the guest's app restarts the owner's
  #       app hands it on by itself, the guest holds the group, the owner's
  #       state turns to `arrived` and the row goes.
  #       Why in the gate: a group invitation that does not arrive is a
  #       message between people that does not arrive — and ~41 s is the cost
  #       of its siblings here, not a nightly's. Port ALLOCATED.
  #       Budget 480 s over 400 s declared (sum in the test block).
  #       MEASURED against 829db335 plus the run: healthy 4 of 4 green
  #       (40-45 s). Two mutants, each red at exactly one stop: guard in
  #       `flushGroupEvents` flipped -> red at case 2's arrival, case 1 green;
  #       live send in `dispatchGroupEvent` skipped while reporting success ->
  #       red at case 1's arrival.
  tests/group-invite-wire.spec.ts
  # FRAGEN STATT NEU SENDEN UEBER DIE ECHTE LEITUNG (1816, Card 0.69). Zwei
  #       echte Geraete, echter Signaling-Server, echtes WebRTC auf der
  #       geprueften Signal-Linie. Was nur zwischen zwei Geraeten zu sehen ist:
  #       die Faehigkeit im Handshake; eine ECHT verlorene Aufgaben-Quittung
  #       wird erfragt, und der echte Aufgaben-Flush schickt die Aufgabe NICHT
  #       noch einmal (die fehlende daneben schon); eine live uebertragene
  #       Datei mit echt verlorener Quittung kostet danach eine Frage statt der
  #       Datei — auch nachdem der Empfaenger den Chat geleert hat (P9) —, und
  #       eine nie uebertragene heisst „fehlt"; wer blockiert ist, bekommt GAR
  #       KEINE Antwort, und die Frage erreicht nicht einmal den Antwort-Weg.
  #       Harness aus `group-leave-fanout-wire.spec.ts`; der Port wird
  #       VERGEBEN (`signaling-server/test-port.mjs`), kein neues festes Band.
  #       Budget je Test 150 s ueber angemeldeten 125,5 / 100 / 87,5 s (Summe
  #       bis zum `});` und in die Helfer hinein, Regel oben).
  #       GEMESSEN gegen f762cdc3 plus Umbau: hier (Node v22.22.1) heil gruen,
  #       auf der Gate-Maschine (v22.23.2, eigene Buehne, einzeln) heil 3/3
  #       gruen und W1b (kein Gedaechtnis fuer die Datei-Quittung) 3/3 rot.
  #       Messung dort: Frage+Antwort 709-735 Byte gegen 2 201 082-2 204 395
  #       Byte fuer die Uebertragung derselben 1-MiB-Datei. Mutanten samt Halt
  #       in Card 0.69. Der Block-Fall wartet die Antwort-Drossel (2 s) ab —
  #       ohne das blieb der Mutant „Block-Riegel im Empfang ausgebaut" 0/3
  #       gruen, weil die Drossel die zweite Frage verschluckte.
  #       Seit dem schlanken Umschlag (1835, Card 0.70) zaehlt der Hook einen
  #       Binaer-Rahmen in Bytes; nachgemessen hier und auf der Gate-Maschine
  #       3/3 gruen, 345 Byte gegen 1 061 900-1 061 981 Byte in 101 Rahmen.
  tests/delivery-ask-wire.spec.ts
  # WAS EIN FOTO AUF DER LEITUNG KOSTET (1835, Card 0.70 — S1, P5, P16). Zwei
  #       echte Geraete, echte Signal-Linie; gezaehlt an `RTCDataChannel.send`
  #       UND am Browser-Zaehler `getStats` (beide muessen uebereinstimmen),
  #       Gegenprobe: 100 000 rohe Bytes kommen als 100 000 an. Drei Faelle:
  #       (1) 1-MiB-Foto hoechstens 5 % ueber seiner Groesse, 1000 Zeichen Text
  #       hoechstens 250 Byte darueber, das Foto kommt Byte fuer Byte gleich an
  #       (SHA-256); (2) eine Gegenseite, die den Umschlag NICHT ansagt (ein
  #       aelteres Geraet — es verwuerfe einen Binaer-Rahmen still), bekommt
  #       keinen einzigen, und in die Gegenrichtung geht er trotzdem;
  #       (3) nach einem Abriss gilt die alte Ansage nicht mehr.
  #       GEMESSEN gegen e59f1d59 plus Umbau: hier (Node v22.22.1) heil 5/5,
  #       auf der Gate-Maschine (v22.23.2, eigene Buehne, CI=1) heil 5/5 —
  #       das Foto kostet in JEDEM Lauf 1 061 657 Byte (vorher 2 910 370).
  #       Acht Mutanten je 3/3 rot, sieben Halte (Tabelle in Card 0.70); dort
  #       auch W2/W3/W5 3/3 rot am selben Halt. Durchgehende Umbenennung von
  #       Ansage-Feld, Merker und Fassungs-Konstante -> 0/3 rot. Budget je
  #       Test 200/220/190 s ueber angemeldeten 165/180/150 s. Dauer ~13 s.
  tests/wire-envelope.spec.ts
  # ERST-ABGLEICH EINES FRISCH GEKOPPELTEN GERAETS (1840, Card 2.7.2). Drei
  #       echte Geraete, echter Signaling-Server, echte Kopplung (Umschlag +
  #       Bestaetigung), echtes WebRTC. Ein Kontakt des bestehenden Geraets muss
  #       binnen 25 s auf dem neuen stehen — heil nach ~1 s. Zwei Faelle:
  #       (1) Erstgeraet OHNE Neustart nach „Neues Konto anlegen" (der Abgleich
  #       startete vorher erst beim naechsten App-Start); (2) Drittgeraet, das
  #       Zweitgeraet ist zu (das neue Geraet fragte die Geraete-Liste mit dem
  #       Token seiner Kennung von VOR der Kopplung ab, das bestehende lernte
  #       das neue erst im 60-s-Heiltakt). Warum im Gate: nur zwischen echten
  #       Geraeten zu sehen, jede der drei Stellen ist einzeln unauffaellig.
  #       Port VERGEBEN (`signaling-server/test-port.mjs`).
  #       Budget je Test 270 / 520 s ueber angemeldeten 243 / 486 s (Summe bis
  #       zum `});` und in die Helfer hinein).
  #       GEMESSEN gegen 59ee449c plus Umbau, hier (Node v22.22.1, 2 Worker):
  #       heil 4 von 4 gruen, je ~60 s fuer beide. Drei Mutanten, je einzeln:
  #       Anker-Hoerer in App.tsx weg -> nur (1) rot; Nachladen nach der
  #       Bestaetigung weg -> beide rot; Token-Hoerer in device-sync weg ->
  #       beide rot. Jeweils am Halt „Kontakt auf B binnen 25 s".
  tests/device-sync-first-pairing.spec.ts
  # KREIS -> ANLEGEN -> ZURUECK IN DEN KREIS (11.29, Aufgabe 1326a) — der Befund
  # war „nach dem erstellen lande ich im Alltag". Der Alltag ist auf diesem Weg
  # nur die Durchreise: er haelt die Maske, die im Kreis angestossen wurde.
  # Faellt sie zu, gehoert der Nutzer zurueck auf seine Gruppen-Karte.
  #
  # Warum im Gate: die Zusicherung haengt an einer Kette ueber DREI Dateien
  # (KreisScreen -> App.tsx -> CalendarScreen -> App.tsx -> KreisScreen). Jedes
  # Glied ist fuer sich unauffaellig — eine vergessene Gruppen-Kennung in
  # App.tsx ist kein Absturz und keine Fehlermeldung, der Nutzer steht nur
  # wieder falsch. Genau deshalb misst der letzte Fall den Weg in der laufenden
  # App und nicht nur die beiden Schirme einzeln: die fuenf Einzel-Faelle
  # bleiben bei gekappter Verdrahtung gruen.
  #
  # Zwei Gegenproben tragen den Test, sonst waere „meldet immer" die einfachste
  # Art gruen zu werden: ein ohne Kreis-Auftrag betretener Alltag darf beim
  # Schliessen einer Maske NICHT in den Kreis werfen, und ein normal betretener
  # Kreis darf keine Karte von selbst aufklappen.
  #
  # Gemessen, nicht geschaetzt — 8 Faelle, ~14 s, ein Browser-Kontext.
  # Verlaesslichkeit: 10 Laeufe gegen den heilen Stand (5x workers=1, 3x mit
  # Standard-Workern, 2x im CI-Modus) — 10 von 10 gruen, kein einziger flaky.
  # Gegenprobe vor dem Eintragen, jede Mutation einzeln, Rest heil, jedes Mal
  # rot: Meldung ausgebaut (`onCircleCreateDone?.()` gestrichen — der Rueckfall
  # selbst) 5 von 8 rot; `opened`-Sperre im Waechter entfernt (meldet schon beim
  # Aufbau, bevor die Maske aufgeht) 4 rot; meldet auch ohne Kreis-Auftrag
  # 1 rot; Karte klappt nach der Rueckkehr nicht auf 2 rot; Karten klappen IMMER
  # auf 1 rot; Vorbelegung wird nie verbraucht 1 rot; in App.tsx die
  # Gruppen-Kennung beim Termin nicht mitgegeben 1 rot — und das sieht NUR der
  # ganze Weg, die Einzel-Faelle blieben alle gruen. Zurueckgedreht jedes Mal
  # wieder 8 von 8 gruen.
  tests/kreis-anlegen-rueckkehr.spec.ts
  # KREIS -> EINE ZEILE DER GRUPPEN-KARTE OEFFNET IHREN EINTRAG (Deckblatt 1329)
  # — der Befund war „ich habe mehrere Termine in der Gruppe erstellt, aber ich
  # kann die nicht bearbeiten; wenn ein Termin nicht an mich zugewiesen ist,
  # kann ich das nicht mehr anklicken". Die Zeile WAR ein Knopf und hiess
  # „Termin … oeffnen" — sie oeffnete aber nur den Kalender, und der stand auf
  # HEUTE. Ein Termin an einem anderen Tag war ueber die Gruppe damit gar nicht
  # erreichbar: kein Detail, kein Bearbeiten, kein Entfernen. Wer einen Termin
  # nur fuers Kind stellt, hat ausser dieser Zeile keinen Weg dorthin.
  #
  # Warum im Gate: dieselbe Bruchart wie die beiden Eintraege darueber — eine
  # Kette ueber DREI Dateien (KreisScreen -> App.tsx -> CalendarScreen), deren
  # Glieder einzeln unauffaellig sind. Ein weggefallenes Ziel ist kein Absturz
  # und keine Fehlermeldung: der Knopf faerbt sich, ein Schirm wechselt, und
  # der Eintrag ist trotzdem nicht da. Von Hand sieht das aus wie „hat wohl
  # nicht geladen". Die Zeilen-Arten stehen einzeln drin, weil sie
  # verschiedene Wege nehmen: Termin und Einladung ueber den Termin-Deep-Link
  # (Tag + Detail), Aufgabe und Liste ueber den Eintrags-Deep-Link. Die
  # Einladung liegt NICHT in den eigenen Terminen, sie wird erst aus
  # `invitations` aufgeloest — faellt diese Aufloesung weg, bleibt genau diese
  # eine Zeile stumm und die drei anderen gehen weiter.
  #
  # Der erste Fall hoert nicht beim geoeffneten Detail auf, sondern aendert den
  # Titel und liest ihn aus dem Speicher zurueck: „ich kann die nicht
  # bearbeiten" ist erst dann beantwortet, wenn die Aenderung liegen bleibt.
  #
  # Gemessen, nicht geschaetzt — 5 Faelle, ~13 s. Verlaesslichkeit: 16 Laeufe
  # gegen den heilen Stand, 16 von 16 gruen, kein einziger flaky; gegen den
  # kaputten Stand (Termin-Zeile ohne Ziel = der Rueckfall selbst) 8 von 8
  # gefangen. Gegenprobe vor dem Eintragen, jede Mutation einzeln, Rest heil:
  # Termin-Zeile ohne Ziel 2 von 5 rot; Aufgaben-Zeile ohne Ziel 1 rot;
  # Listen-Zeile ohne Ziel 1 rot; Sammel-Link „+N weitere" ohne Ziel 1 rot;
  # Eintrags-Deep-Link in App.tsx gekappt 2 rot; Termin-Deep-Link in App.tsx
  # gekappt 3 rot; Einladungs-Aufloesung im CalendarScreen entfernt 1 rot.
  # Jedes Mal zurueckgedreht wieder 5 von 5 gruen.
  tests/kreis-eintrag-oeffnen.spec.ts
  # STUNDENPLAN-BEREICH IM KREIS (11.28): Der Bereich zeigt den heutigen Tag —
  # und darunter, WAS MIT MUSS. Genau diese Verbindung ist die, die man
  # verlieren kann, ohne dass irgendwo etwas rot wird: die Pack-Posten haengen
  # an der STUNDE, nicht am Tag. Loest sich das, stehen die Faecher weiter
  # richtig da und nur der Turnbeutel bleibt zu Hause. Das ist der Grund, aus
  # dem Aras den Bereich ueberhaupt wollte, und der Smoke erreicht es nicht: er
  # kennt `bringForDay`, aber nicht, ob die Oberflaeche es auch zeigt.
  #
  # Dazu zwei Zusicherungen, die nur an der Oberflaeche haengen: eine
  # eingetragene Stunde erscheint SOFORT im Plan UND wird verteilt (ohne den
  # zweiten Teil steht sie nur auf einem Geraet), und wer nichts aendern darf,
  # sieht den Plan trotzdem — aber keine Knoepfe, die nichts tun (R5: ein
  # Bedienelement ohne Wirkung ist fuer die Sprachausgabe eine Sackgasse).
  #
  # Der Wirt ist ein eigenes Scroll-Fenster (`position:fixed;inset:0`), kein
  # angehaengtes div: die App nagelt das Dokument fest (app-lock.css, 501c),
  # `body` scrollt nicht, und ohne das lief jeder Klick unterhalb des ersten
  # Schirms in „element is outside of the viewport" statt in eine Aussage.
  #
  # Gemessen, nicht geschaetzt — 6 Faelle, ~8 s. Verlaesslichkeit: 8 Laeufe
  # gegen den heilen Stand, 0 von 8 rot. Gegenprobe vor dem Eintragen, jede
  # Mutation einzeln, Rest heil, danach zurueckgedreht — 9 von 10 rot:
  # Pack-Kasten umgangen 1 rot; Morgen-Zeile ohne Posten 1 rot; Raum/Lehrkraft
  # nicht gezeigt 1 rot; Eintrag-Knopf trotz fehlendem Recht 1 rot;
  # Stunden-Zeile auch ohne Recht ein Knopf 1 rot; eingetragene Stunde wird
  # nicht verteilt 1 rot; leerer Bereich sagt nichts 1 rot; Zellen-Hoehe unter
  # 44 px 1 rot; Ausblenden-Knopf ohne Namen 1 rot. Die zehnte (`bringForDay`
  # liefert Doppelte) bleibt hier gruen — sie ist Lib-Logik und liegt beim
  # Smoke (`group-timetable.smoke.mjs`), der sie faengt. Bewusst nicht doppelt
  # geprueft.
  #
  # DREI QUELLEN (Schritt I): 8 weitere Faelle (19 gesamt, ~25 s), 0 von 8 rot
  # gegen den heilen Stand. Gegenprobe 19 Mutationen einzeln, alle 19 rot —
  # Bild ohne Namen (fuer die Sprachausgabe IST der Name das Bild, R5); Raster
  # auch bei Bild-Quelle; Wochentage nicht antippbar; Haus-Zellen doch
  # antippbar; Ausfall-Schildchen bzw. -Grund weg; Hinweis auf die leere
  # Quelle weg; Herkunfts-Zeile weg; Quellen-Umschalter weg; Bild-Ansicht weg;
  # Lehrkraft ohne Schalter mitgereist; Tages-Posten am Plan statt am Tag;
  # der Details-Schalter wird nicht weitergereicht; Speichern nie gesperrt;
  # `announceAttachment` weg; Blob ohne Gruppen-Kennung; Fanout an niemanden;
  # Haus-Blatt ohne Kandidaten; PDF-Weg-Hinweis weg.
  #
  # Die letzten sechs treffen die ZWEI Faelle, die den Weg KLICKEN statt ihn
  # aufzubauen (Blatt „Aus einem Haus holen", Blatt „Bild des Plans"). Ohne sie
  # blieb die Haelfte des Wegs ungeprueft: der Zustand wurde im Pruefstand
  # gesetzt, die Blaetter selbst nie bedient.
  #
  # Zwei stille Fehler haengen daran, die man am eigenen Geraet NIE saehe:
  # ein fehlendes `announceAttachment` (der Plan kommt beim anderen an, das
  # Bild nie — dort steht dauerhaft „Das Bild ist noch unterwegs.") und ein
  # Blob ohne Gruppen-Kennung (der Austritt raeumt ihn nicht mit weg, R6).
  # Die Kennung wird am GESPEICHERTEN Blob gemessen, nicht am Fanout-Ereignis:
  # das traegt seine eigene Kopie und sah auch dann richtig aus, wenn im
  # Speicher eine Waise lag — die Mutation war so nachweislich gruen.
  #
  # Zwei Prueffallen, beide erst durch die Gegenprobe sichtbar: „Was muss mit"
  # muss am HEUTIGEN Tag gemessen werden (sonst bleibt „nimm irgendeinen Tag"
  # gruen — und der Kasten sagte an jedem Wochentag dasselbe, das Gegenteil
  # von Aras' „morgen ist was anders drin"); und beim Haus-Raster braucht es
  # die Gegenprobe am eigenen Plan, sonst waere „keine antippbare Zelle" auch
  # dann gruen, wenn das Raster gar keine Zellen mehr zeichnete.
  #
  # PACK-LISTE (Schritt J): 4 weitere Faelle (23 gesamt, ~28 s), 0 von 8 rot.
  # 8 Mutationen einzeln, alle 8 rot — Haekchen wieder gespiegelt (siehe
  # unten); Zustand nicht ansagbar (kein `aria-checked`); Abhaken tut nichts
  # bzw. laesst sich nicht abwaehlen; offener Posten rot eingefaerbt;
  # Fortschritts-Zaehler im Kasten; Abhaken verteilt den Plan; Antipp-Ziel
  # unter 44 px.
  #
  # DER SPIEGEL IST DIE FALLE. `PackListe` haelt KEINEN eigenen Zustand — die
  # Haekchen werden bei jedem Zeichnen frisch gelesen. Mit Spiegel ging genau
  # die Zusicherung kaputt, auf die es Aras ankommt: liegt die App ueber
  # Mitternacht offen, kennt der Spiegel den Tageswechsel nicht und zeigt
  # weiter die Haekchen von gestern („morgen ist was anders drin"). Der
  # Prueflauf hat das gefunden, nicht das Auge.
  #
  # Und P9 wird an der ECHTEN Leitung gemessen (`aregoland-send-timetable`),
  # nicht am `onAnnounce`-Rueckruf des Pruefstands: wer am Rueckruf vorbei
  # feuert, geht trotzdem hinaus — auch das war nachweislich gruen, bevor der
  # Mitschnitt dazukam.
  #
  # LEERER PLAN IST NICHT SCHULFREI (24. Fall, 3 Mutationen, alle 3 rot): beim
  # Abklicken des Wegs fuer Aras aufgefallen — ein frisch angelegter Plan sagte
  # an JEDEM Wochentag „schulfrei". Das ist keine leere Anzeige, sondern eine
  # Falschaussage: der Tag ist nicht frei, es steht nur noch nichts drin. Im
  # Code sind beide Faelle „keine Stunde an diesem Tag", am Bildschirm sind es
  # zwei Saetze. Der dritte Mutant deckt den Rueckweg: wer seine einzige Stunde
  # wieder streicht, hat wieder einen leeren Plan — die `removed`-Marke bleibt
  # aber liegen, also haelt „Liste nicht leer" den Plan faelschlich fuer
  # gefuellt.
  tests/group-timetable-ui.spec.ts
  # ZUWEISUNGS-BLATT IM KREIS: MENSCHEN, NICHT GERAETE (11.30, Aufgabe 1326b) —
  # der Befund kam mit einem Bild: neben „Ich selbst" stand nochmal der eigene
  # Klarname, ein Mensch stand zweimal da, und eine Zeile trug statt eines
  # Namens eine nackte Kennung. Alle drei kamen aus EINER Stelle: die Liste
  # wurde roh aus `loadGroupMembers()` gebaut — ein Eintrag pro GERAET, Name so
  # wie beim Beitritt festgehalten.
  #
  # Warum im Gate: das ist keine Logik, die ein Smoke-Test sieht. Die Liste
  # entsteht in einem `useMemo` des Schirms und fuehrt drei Quellen zusammen
  # (Konto-Liste = meine Geraete, Personen-Index = fremde Zweitgeraete,
  # Namens-Kaskade = wie der Mensch heisst). Faellt eine davon weg, stuerzt
  # nichts ab — es steht nur wieder Unsinn in der Auswahl, mit der der Nutzer
  # dann einen Termin verteilt.
  #
  # Der Aufbau steckt alle vier Fallen in EINE Gruppe, damit ein Lauf jeden Weg
  # durch dieselbe Liste misst. Die vierte ist eine Gegenprobe nach unten und
  # der eigentliche Grund fuer ihre Existenz: ein Mensch, den ich AUSSCHLIESS-
  # LICH aus dieser Gruppe kenne, muss seinen Gruppen-Namen behalten. Die
  # Namens-Kaskade kennt ihn nicht (sie kennt Kontakte, verknuepfte Kinder,
  # geteilte Steckbriefe, 1:1-Chats) — ohne den Rueckfall auf die
  # Mitglieder-Liste haette das Aufraeumen aus einem gut lesbaren Namen ein
  # „Unbekannt" gemacht. Diese Verschlimmbesserung meldet niemand.
  #
  # Zwei Faelle kamen mit Aras' Antwort dazu (1326d): sein Wunsch ist, dass hier
  # steht, was der Betrachter SELBST ueber den Menschen gespeichert hat — „in
  # der Gruppe darf jeder den Anderen umbenennen, aber fuer sich selbst, nicht
  # fuer alle … von Kontakt der bei einem liegt". Das leistet die
  # Namens-Kaskade; gehalten wird, dass sie in DIESER Liste auch greift, und
  # dass der Name am MENSCHEN gesucht wird statt an einer einzelnen Kennung
  # (mein Kontakt-Eintrag haengt an der Kennung, unter der ich ihn aufgenommen
  # habe — die muss weder die kanonische noch die aus dieser Gruppe sein).
  #
  # Gemessen, nicht geschaetzt — 7 Faelle, ~11 s, ein Browser-Kontext.
  # Verlaesslichkeit: 10 Laeufe gegen den heilen Stand (6x workers=1, 2x mit
  # Standard-Workern, 2x im CI-Modus) — 10 von 10 gruen, kein einziger flaky.
  # Gegenprobe vor dem Eintragen, jede Mutation einzeln, Rest heil, jedes Mal
  # rot: eigene Geraete nur am aktuellen gefiltert 4 von 7 rot; Faltung auf die
  # Person entfernt 4 rot; Name wieder roh aus der Mitglieder-Liste 4 rot;
  # Rueckfall auf die Mitglieder-Liste entfernt 2 rot; Namenssuche nur an der
  # kanonischen Kennung 1 rot; nur an der Gruppen-Kennung 1 rot; Kaskade ganz
  # weg 2 rot; die ganze Liste zurueck auf den gemeldeten Stand 6 von 7 rot.
  # Zurueckgedreht jedes Mal wieder 7 von 7 gruen.
  #
  # Zu den beiden 1-rot-Mutationen: die Geraete-Suche war beim ersten Anlauf
  # NICHT gehalten (0 rot gemessen) — die Mitglieder-Liste lieferte denselben
  # Namen als Rueckfall, der Fall waere also auch ohne sie gruen geblieben. Der
  # Aufbau gibt dem Hauptgeraet darum jetzt eine Kennung als „Name", die die
  # Liste abweist; erst damit ist der Kontakt am Zweitgeraet die einzige Quelle.
  # Wer den Aufbau anfasst: das muss so bleiben, sonst prueft der Fall nichts.
  tests/kreis-zuweisen-personen.spec.ts
  # HAUS — alle Knoepfe im Kanal-Kopf (SpacesScreen), EAA: Zurueck, Sprach-
  # anruf, Videoanruf, Rollen-Uebersicht. Dieselbe Luecke wie bei
  # call-overlay-ui, nur eine Ebene hoeher: den Kopf, der den Haus-Anruf
  # STARTET, hatte kein Test je angefasst. Die Knoepfe sassen auf 30–34 px
  # statt 44, trugen teils nur `title` (bei den Anruf-Knoepfen fuer beide
  # denselben Text, also fuer einen Screenreader nicht unterscheidbar) und
  # keinen eigenen Fokus-Ring; der Schild-Knopf klappte die Rollen-Uebersicht
  # auf, ohne den Zustand anzusagen.
  #
  # Der Selektor greift bewusst den GANZEN Kopf (`space-channel-header`), nicht
  # nur die Anruf-Gruppe darin: so faellt jeder Knopf, der spaeter dazukommt,
  # von selbst unter dieselben Zusicherungen. Wer ihn wieder verengt, nimmt
  # genau diesen Schutz raus.
  #
  # Gegenprobe vor dem Eintragen (jeder Punkt einzeln gebrochen, Rest heil,
  # jedes Mal rot): am Zurueck-Knopf `size="icon"` → `p-1.5 w-auto h-auto` →
  # „Touch-Ziele unter 44 px — Zurueck 30x30" (faellt NUR auf, weil der Selektor
  # den ganzen Kopf greift; an der Anruf-Gruppe allein lief das durch);
  # `aria-label` am Schild-Knopf entfernt → „Knoepfe ohne zugaenglichen Namen";
  # `focus-visible:ring-0` am Schild-Knopf → „Knoepfe ohne sichtbaren
  # Fokus-Ring"; `tabIndex={-1}` am Schild-Knopf → „nicht alle Knoepfe im Kopf
  # per Tab erreicht"; `aria-expanded` am Schild-Knopf entfernt → „Schild-Knopf
  # sagt den Auf-/Zu-Zustand nicht an". Zurueckgebaut jedes Mal wieder gruen.
  #
  # Der Fokus-Ring wird auf PIXELN geprueft (Ruhebild gegen Bild im Fokus), nicht
  # am berechneten Stil: `ring-0` malt einen box-shadow mit Breite 0, den ein
  # Stil-Vergleich als „hat Ring" durchwinkt. Wer die Spec anfasst: das muss so
  # bleiben, sonst prueft der Fokus-Teil nichts.
  tests/space-call-buttons.spec.ts
  # HAUS — derselbe Kanal-Kopf, andere Frage: bleibt er auf Handy-Breite EINE
  # Zeile, und endet der Kanalname mit „…"? Im Kopf standen zwei Hinweistexte,
  # die im schmalen Mittelteil umbrachen; gemessen wuchs er dadurch auf 261 px
  # (390 px Schirm) bzw. 453 px (320 px Schirm) — rund ein Drittel des Schirms,
  # bevor die erste Nachricht kam. Beide Texte stehen jetzt dort, wo sie wirken
  # (Schluessel-Hinweis als NoticeBox ueber der Liste, Schreibrecht-Regel am
  # gesperrten Schreibfeld). Der Name wiederum trug `truncate` auf dem
  # FLEX-CONTAINER, wo `text-overflow` nicht greift — er brach ohne
  # Auslassungszeichen hart ab.
  #
  # Der Test prueft beide Haelften: „nicht mehr im Kopf" UND „am neuen Platz
  # wirklich da". Ohne die zweite Haelfte waere schlichtes Loeschen auch gruen.
  #
  # Dazu: NoticeBox UND Schloss haengen daran, dass es ueberhaupt ANDERE
  # Mitglieder gibt. Beide sagen etwas ueber andere aus — die Box, dass sie erst
  # nach dem Austausch mitlesen koennen; das Schloss, wie eine Nachricht auf dem
  # Weg zu ihnen geschuetzt ist. Im frisch angelegten Haus (nur der Gruender)
  # kippt `isChannelEncryptedReady` nie auf ready (`others.length === 0` →
  # Plaintext): die Box spraeche dort dauerhaft von Mitgliedern, die es nicht
  # gibt, und das Schloss behauptete „Verschluesselt", wo der Code Klartext
  # faehrt — darum dort beides weg, am Schloss ohne Ersatztext. Beim Beitritt von
  # einem Nicht-Hauptgeraet stimmt beides und bleibt. `isChannelEncryptedReady`
  # selbst ist unberuehrt; es haengt nur die Anzeige daran.
  #
  # Gegenprobe vor dem Eintragen (jeder Punkt einzeln zurueckgebaut, Rest heil,
  # jedes Mal rot, zurueckgebaut wieder gruen): `truncate` zurueck auf den `<h3>`
  # → „Kanalname hat keinen eigenen truncate-Knoten im <h3>"; Schluessel-Hinweis
  # zurueck in den Kopf → „Schluessel-Hinweis steht wieder im Kopf"; NoticeBox
  # ersatzlos entfernt → „Schluessel-Hinweis ist nirgends zu sehen"; am
  # Schreibfeld `globalChatHint` → `readOnlyChat` → „Grund fuer die Sperre fehlt
  # am Schreibfeld"; neutraler Umbruch-Text in den Kopf (bricht keine Text-
  # Pruefung, nur die Hoehe) → „Kopf waechst auf schmalem Schirm (320 px)",
  # 145 statt 69 px — ohne diese letzte Gegenprobe waere offen, ob die
  # Hoehen-Grenze ueberhaupt je anschlaegt; `hasOtherMembers` aus der
  # Box-Bedingung entfernt → „Schluessel-Hinweis steht im 1-Mitglied-Haus, wo er
  # nicht stimmt"; Box unbedingt versteckt → „Schluessel-Hinweis ist nirgends zu
  # sehen" (nagelt die Bedingung von der anderen Seite fest); dasselbe Paar am
  # Schloss → „Offenes Schloss steht im 1-Mitglied-Haus, wo es Klartext
  # behauptet-zu-verschluesseln" bzw. „Schloss fehlt im Kopf, wo es hingehoert".
  tests/space-channel-header-slim.spec.ts
  # HAUS — Mitglieder-Tab rendert nie die rohe Geraete-ID als Name (Support #89).
  # Die Rechen-Regel haengt am schnellen space-member-name.smoke.mjs; dieser Lauf
  # sichert, dass die ECHTE Liste sie auch rendert — beide Richtungen: namenloses
  # Fremd-Mitglied → Platzhalter PLUS beschriftete Kennung darunter (sonst waere
  # "ID weg" auch durch schlichtes Weglassen erfuellt und zwei Namenlose waeren
  # nicht mehr unterscheidbar), Kontakt-aufloesbares Mitglied → Kontakt-Name und
  # KEINE Kennungs-Zeile. Gegenprobe vor dem Eintragen: alten Fallback
  # (displayName || deviceId) wiederhergestellt → beide Tests rot.
  tests/space-member-name.spec.ts
  tests/signal-call-convergence.spec.ts
  # ANRUF — Beschaffung der TURN-Zugangsdaten im Aufbau (Zeitlimit, Fehler-
  # Gedaechtnis, Vorabruf). Ohne Zeitlimit wartete der Aufbau unbegrenzt aufs
  # Netz und der Anruf starb an der Klingel-Frist, statt es ohne TURN zu
  # versuchen. Ohne echtes WebRTC → schnell und deterministisch.
  tests/turn-credentials-fetch.spec.ts
  # ANRUF — echte Zwei-Kontext-/Gruppen-/Reconnect-Anrufe (Signaling+WebRTC)
  tests/call-2ctx-e2e.spec.ts
  tests/group-call-seal.spec.ts
  tests/space-call-reconnect.spec.ts
  # ANRUF + CHAT — die Wiederbelebungs-Treppe an ECHTEN Verbindungen (zwei Browser-
  # Kontexte, echter Signaling-Server-Subprozess, echtes WebRTC). Der Smoke-Test in
  # Phase 1 prueft den TAKT, dieser hier prueft, dass der P2PManager ihn wirklich
  # abfaehrt: Kanal-Abbruch heilt sich selbst und die gestaute Nachricht kommt an,
  # beide Rollen (Re-Offer-Seite und die per `reoffer` bittende Seite) wachen auf,
  # in einen LEEREN Room feuert die Treppe nicht, und ein abgewiesener Dritt-Joiner
  # vergiftet die Anwesenheit nicht.
  #
  # Die Datei stand seit 680 da, lief aber in KEINEM Gate — genau die Lage, aus der
  # in diesem Repo schon mehrfach ein still verrotteter Test wurde. Sie deckt die
  # Bruchklasse ab, wegen der 1:1-Chat und Anruf nach einem Netz-Blip beidseitig tot
  # blieben (Forgejo #49), und laeuft in ~24 s.
  tests/p2p-renegotiate.spec.ts
  # CHAT — die gepruefte Leitung nach einem Neuladen, wenn die Leitung VOR dem
  #        Signal-Store steht (1852). Ein Senden im ersten Moment nach dem Start
  #        zieht die Leitung hoch, bevor `initializeKeyManager` fertig ist; die
  #        Vorstellung der Gegenseite kam dann vor dem Store an, ging verloren und
  #        wird nie wiederholt — der Chat blieb fail-closed auf ECDH, bis die
  #        Gegenseite zufaellig schrieb. Zweiter Fall: der Store kommt erst nach
  #        der Wartezeit — dann baut der Store die Leitung neu auf, und beide
  #        stellen sich neu vor. Echte Zwei-Kontext-Leitung, ~36 s fuer beide.
  #        Dritter Fall: abgeschickt wird VOR der Konvergenz, wie ein Mensch es
  #        nach dem Neuladen tut — die Tuer merkt vor, und nach dem Neuaufbau geht
  #        es von selbst hinaus. Dazu der Satz darunter: eine `connected`-Meldung
  #        meint eine Leitung, die Bytes nimmt (offener Kanal) — eine zu fruehe
  #        Meldung kostet das Nachsenden und verdraengt die richtige.
  #        Gegenproben: ohne Reparatur rot (Linie UND Faehigkeiten fehlen), ohne
  #        das Warten der Signal-Rahmen rot (Faehigkeiten fehlen), ohne den
  #        Neuaufbau nach der Wartezeit rot (Faehigkeiten fehlen), mit der fruehen
  #        `connected`-Meldung rot (die wartende Nachricht kommt nie an).
  tests/signal-store-late-wire.spec.ts
  # CHAT — der Hoer-Riegel (1966, Card 0.35): gespannt und zu, baut die gemeinsame
  #        Leitung keinen Socket — weder fuer Beitritte noch fuer das Anruf-Wecken —,
  #        und genau einen, sobald der Riegel aufgeht; ungespannt (ohne App.tsx)
  #        wie vorher. Dazu der Rueckstand frueher Ereignisse: je Hoer-Stelle
  #        einmal, in Reihenfolge, entdoppelt, begrenzt, und das Ueberlaufen wird
  #        gemeldet. Unechter Socket, ~14 s. Gegenprobe: Riegel-Pruefung in der
  #        Leitung entfernt → rot.
  tests/listen-latch.spec.ts
  # CHAT — der Hinweis bei zugem Riegel steht dort, wo der Mensch ist (1966r):
  #        eigene Zeile ueber dem Bildschirm-Bereich, auch im offenen Chat. Zwei
  #        Faelle bis in den Chat gefahren — das Stueck kommt nicht (Text nennt
  #        auch die fehlenden Fenster), und die Einrichtung meldet einen Fehler.
  #        Geprueft wird Sichtbarkeit im Bild UND dass nichts darueber liegt.
  #        Dazu 1966z: bei bekannt ausgefallenem Empfang scheitert ein Sprach-
  #        und Videoanruf sofort mit dem Grund des Hinweises (kein Wahl-Fenster,
  #        kein „nicht erreicht"); bei offenem Riegel bleibt der alte Text.
  #        ~70 s. Gegenproben: Hinweis zurueck zwischen die Bildschirm-Hinweise
  #        → beide Platz-Faelle rot; Riegel-Frage im Chat entfernt → Anruf rot.
  #        1966ad: ein im ersten Augenblick getippter Anruf wartet — faellt der
  #        Riegel dabei aus, endet er sofort mit dem Grund; geht er normal auf,
  #        wartet er weiter wie bisher. 1966ae: die Anruf-Knoepfe im
  #        Gruppen-Profil sagen den Grund, statt nichts zu tun.
  tests/listen-latch-banner.spec.ts
  # CHAT/ALLE ANSICHTEN — der Hinweis bei zugem Riegel bleibt im Bild und oben
  #        (1966af/1966aj): jeder Bildschirm aus SCREEN_CHUNKS plus Startseite,
  #        dazu Chat und Haus-Kanal, ueber die gemerkte Stelle geoeffnet; je
  #        Ansicht: im Bild, nichts darueber, jeder Vorfahr des Hinweises
  #        gerollt + scrollIntoView + Fenster gerollt → keine Bewegung, keine
  #        feste Flaeche schneidet ihn. Dazu jede feste Flaechen-Form aus der
  #        Quelle im echten CSS mit 300vh Inhalt gerendert → beginnt unter dem
  #        Hinweis. Gegenproben: `#root` nur `hidden` → Haus-Kanal rot;
  #        `inset-visible` oben auf 0 → Formen rot.
  tests/listen-notice-views.spec.ts
  # REFLOW BEI 400 % — die Banner-Zeile der Schale nimmt hoechstens ihren Anteil
  #        am Fenster, der Rest bleibt dem Bildschirm (1966an, R5/WCAG 1.4.10).
  #        Vorher: bei 320 x 256 CSS-px war der Riegel-Hinweis allein 423 px hoch,
  #        der Bildschirm-Bereich 0 px auf ALLEN 19 Ansichten — nichts erreichbar,
  #        und der Hinweis selbst abgeschnitten und nicht zu rollen (P14 dazu).
  #        Geprueft je Ansicht: Zeile <= Anteil, Bereich >= Rest, letztes Element
  #        der Ansicht erreichbar; dazu Text bis zum Ende lesbar, „Neu laden"
  #        drueckbar, Konto-Menue zu oeffnen und sein Eintrag erreichbar, und ein
  #        5000-px-Banner in der Zeile haelt dieselbe Grenze — die Zusage haengt
  #        also nicht an den heutigen Texten. Gegenproben: Grenze aus der Zeile
  #        genommen → drei Faelle rot (Menue nicht einmal antippbar); nur das
  #        Rollen in der Zeile genommen → Text-Fall rot.
  tests/banner-row-reflow.spec.ts
  # JEDER STEHENDE HINWEIS IST AUFFINDBAR — egal wie viele stehen (1966au,
  #        Card 0.1.79). Vorher: bei drei stehenden Zustaenden war der dritte bei
  #        1280 x 720 zu 0 % sichtbar, bei 320 x 256 schon der zweite, und nichts
  #        wies auf sie hin — einer davon der fehlende Eigentums-Nachweis (S6).
  #        Geprueft bei EINEM, ZWEI und ALLEN SECHS Zustaenden, an drei
  #        Fenstergroessen: der Deckel haelt, der oberste steht offen (ganz, wo
  #        Platz ist; als Streifen, wo keiner ist — dann als benannter,
  #        fokussierbarer Rollbereich), und jeder weitere ist ueber die
  #        angeheftete Zeile erreichbar: sichtbar, >= 44 px, mit der Tastatur
  #        fokussierbar, im Namen die Titel dahinter, und sie oeffnet auf jeden
  #        einzelnen. Bei genau einem Zustand steht keine Zeile. Dazu die leere
  #        Zeile: 0 px, keine Polsterung, kein Haarstrich, kein geschriebener
  #        Wert. Die Zustaende kommen aus `tests/banner-row.mount.ts` (echte
  #        Zeile, echte Eintraege), weil ein Browser nicht alle sechs erzeugen
  #        kann — das PC-Update braucht Tauri, die Konto-Beglaubigung ein
  #        Fingerabdruck-Konto mit Zweitgeraet; ein letzter Fall faehrt die ECHTE
  #        App mit zwei echten Zustaenden. Gegenproben: angeheftete Zeile
  #        entfernt bzw. in die Rollflaeche gelegt -> rot.
  #        1966bb: der gedeckelte Zustand ist im ZUGAENGLICHKEITS-BAUM ein
  #        benannter Bereich (`region`), nicht nur ein Knoten mit Namen — den
  #        gaebe keine Sprachausgabe weiter —, und die Tastatur rollt ihn bis an
  #        sein Ende. 1966az: eine Aufschrift, die laenger ist als die Spalte,
  #        bricht, statt ueberzustehen oder etwas zu verschieben; eine
  #        gewoehnliche bleibt einzeilig bei 44 px. Gegenproben: Rolle entfernt
  #        -> Baum-Fall rot; Umbruch-Griff entfernt -> 320-px-Fall rot.
  tests/banner-row-count.spec.ts
  # CHAT — Signal-Protokoll, Signal-QA (X3DH/Double-Ratchet/Forward-Secrecy/
  #        TOFU/Identitaets-Stabilitaet), Avatar-Transport,
  #        Kontakt-Teilen-Payload (Unicode-Roundtrip)
  tests/signal-protocol.spec.ts
  tests/signal-qa.spec.ts
  tests/avatar-chunk-transport.spec.ts
  # CHAT — der Gruppen-Verlauf ueberlebt den Neustart (am ECHT gemounteten
  # ChatScreen, Mount-Helfer group-chat-persist.mount.ts): normale Gruppe UND
  # Familien-Gruppe (fg-…), Chat-Wechsel ohne Verlaufs-Ueberschreiben, „Nur
  # lokal loeschen" raeumt wirklich, „Fuer beide loeschen" nur im 1:1, mit
  # 1:1-Gegenprobe. Genau die „leise kaputt"-Klasse: der Verlust fiel erst
  # beim Hand-Test auf, kein Test rief die Persist-Kette je auf. Gegenproben
  # (dokumentiert in Card 4.76): beide ChatScreen-Gates auf den Doppelpunkt
  # zurueckgedreht → 4 rot bei gruener 1:1-Gegenprobe; Raum-Weiche (room-id.ts)
  # auf nur-`group-` gedreht → Familien-Fall rot. Ohne WebRTC → deterministisch.
  tests/group-chat-persist.spec.ts
  # CHAT — die Rueckhol-Frage steht IM CHAT und braucht ein ausdrueckliches Ja
  # (901, am ECHT gemounteten ChatScreen). Genau die „leise kaputt"-Klasse:
  # Rutscht die Frage je aus dem Chat oder erteilt schon das Anzeigen die
  # Zustimmung, gibt ein Geraet den ganzen gemeinsamen Verlauf heraus, ohne dass
  # jemand zugestimmt hat — und man sieht es der Oberflaeche nicht an. Geprueft:
  # Frage sichtbar mit Ja UND Nein, ohne Tippen ist NICHTS erteilt, „Nein"
  # erteilt nichts, „Ja" erteilt genau diese eine Anfrage. Dazu EAA: beide
  # Knoepfe >= 44x44 px mit vorlesbarem Namen, der die Handlung nennt („Nein"
  # allein sagt nichts). Ohne WebRTC → deterministisch, ~7 s.
  tests/history-restore-ui.spec.ts
  tests/app-runtime.spec.ts
  # EAA — Dokument-Basics: Pinch-Zoom erlaubt, <html lang/dir>, beide
  #       reduced-motion-Wege, sichtbarer Fokus auf jedem Tab-Ziel. Kein
  #       Kern-Ablauf, aber dieselbe Bruchart: alle vier sind Zusicherungen, die
  #       der Quelltext ausdruecklich gibt (Kommentare in index.html, i18n.ts,
  #       theme.css) und die niemand bemerkt, wenn sie brechen — bis eine
  #       Handy-Version draussen ist, die niemand mehr bedienen kann. Ohne
  #       Browser-Anmeldung und ohne WebRTC → ~10 s, deterministisch.
  tests/eaa-basics.spec.ts
  # EAA — der Knopf haelt sein Tap-Ziel (1172o). Dieselbe Klasse wie
  #       eaa-basics, nur breiter: dort bricht eine Stelle, hier JEDER Knopf der
  #       App auf einmal. Die 44 x 44 stehen seit 1172a im Baustein selbst
  #       (`TAP_ZIEL` in Button.tsx) und ALS LETZTES Argument in `cn` — `cn` ist
  #       tailwind-merge, dort gewinnt je Eigenschaft der letzte Treffer, und nur
  #       darum kann eine Aufrufstelle die Untergrenze nicht mehr unterschreiten.
  #       Genau das ist die Zerbrechlichkeit: die REIHENFOLGE zweier Argumente
  #       kippt die Zusage lautlos, ohne dass der Typcheck oder der Linter etwas
  #       merkt. Wir haben den Fehler unmoeglich gemacht (S12) — eine
  #       Absicherung, die niemand nachprueft, ist selbst wieder nur ein
  #       Schalter. Geprueft: alle fuenf Groessen und vier absichtlich boesartige
  #       Aufrufstellen (`min-h-0 min-w-0 w-7 h-7 px-0`), je in Hell und Dunkel.
  #       Gegenprobe (1172a): `TAP_ZIEL` vor `className` geschoben -> rot;
  #       `min-w` entfernt -> rot mit „sm — Breite (40x…)", genau dem Wert aus
  #       dem Befund. Der UI-Standard-Pruefer, der so etwas sonst faende, laeuft
  #       bewusst NICHT im Gate. Ohne WebRTC, ~5 s, deterministisch.
  tests/button-tap-target.spec.ts
  # SPERR-GRUND an der Aktions-Zeile (1347b, 0.1.14 / P14) — dieselbe Bruchart
  #       wie das Tap-Ziel darueber: eine Zusage, die an EINEM Baustein haengt
  #       und an ueber einem Dutzend Aufrufstellen wirkt. `disabledHint` lag
  #       allein im `title` des Knopfs, also hinter einem Mauszeiger, den es auf
  #       einem Finger-Geraet nicht gibt — jede gesperrte Aktion war damit ein
  #       wortloses „geht nicht". Aras stand genau davor: „Konto zuruecksetzen"
  #       war auf dem Geraet seines Kindes gesperrt und nichts sagte es ihm
  #       (1336b). Geprueft in beide Richtungen: gesperrt -> der Grund hat eine
  #       Flaeche und haengt per aria-describedby am Knopf; OFFEN -> derselbe
  #       Aufruf zeigt ihn NICHT (ohne diese Gegenrichtung waere „rendere ihn
  #       immer" gruen). Je in Hell und Dunkel. Gegenproben: Grund nur im title,
  #       aria-describedby weg, Grund immer sichtbar, title weg — 4 von 4 rot.
  #       Ohne WebRTC, ~5 s, deterministisch.
  tests/action-row-disabled-reason.spec.ts
  # ENTFERNEN-KNOPF UEBERLEBT DEN ABGLEICH (0.1.36, Deckblatt 1292 / P11, P14) —
  #       dieselbe Bruchart wie die zwei Eintraege darueber: eine Zusage, die an
  #       EINEM Baustein haengt (`EntityManagerRow`) und an sieben Aufrufstellen
  #       wirkt (Haus-Mitglieder, Haus-Termine, Raum-Aufgaben, Kochbuch,
  #       Geburtstage, zwei Termin-Anfrage-Listen). Der Knopf ist zweistufig;
  #       der Merker „scharf" lag bis 1292 IM Zustand der Zeile und war damit
  #       genau so lange scharf, wie die Liste die Zeile stehen liess. Baut der
  #       laufende Abgleich sie ab und neu auf, war die begonnene Bestaetigung
  #       weg — der Knopf stand wieder grau da, der zweite Druck machte ihn nur
  #       wieder scharf, und es wurde NIE jemand entfernt. Der Gruender konnte
  #       sein Hausrecht nicht ausueben und bekam nicht einmal ein „geht nicht"
  #       (Tester 1197ad: bei 400 ms Abstand vier Runden lang gar keine Reaktion).
  #       Seit 1292 haengt der Merker an der Kennung des EINTRAGS (`entryId`)
  #       statt am Leben der Zeile; die Frist blieb bei 3 s und wurde ausdruecklich
  #       NICHT hochgedreht — der Riegel gehoert an die Stelle, an der der Zustand
  #       verlorenging. Dass jede Zeile eine `entryId` mitgibt, erzwingt der
  #       Typcheck (Pflichtfeld, gemessen: Feld an EINER Aufrufstelle entfernt ->
  #       TS2741) — eine neue Liste kann nicht stillschweigend zurueckfallen (S12).
  #       Gemessen wird das ERGEBNIS (Mitglied ist aus dem Haus), nicht die
  #       Beschriftung: ein Lauf am Knopftext waere rot geworden, sobald jemand
  #       umbenennt, obwohl die Zusage haelt.
  #       GEMESSEN gegen b311c21f (eigene Buehne auf dem Bau-Server, nicht im
  #       geteilten Checkout): heiler Stand 12/12 gruen unter Gate-Bedingungen
  #       (CI=1), davon 4 unter load average 12,5 — ~30 s, unter Last ~58 s, in
  #       keinem Lauf ein Retry noetig. Auf dem Arbeitsplatz zusaetzlich 5/5.
  #       Gegenproben, jeder Mutant vorher im Baum belegt und danach
  #       zurueckgedreht: Rueckfall auf den Zustand IN der Zeile (der Stand vor
  #       1292) -> 2/2 rot, und zwar beide Neuaufbau-Pruefungen; Merker global
  #       statt am Eintrag (fester Schluessel) -> rot genau bei „Scharf ist immer
  #       nur die eine Zeile"; Frist laeuft nie ab (`CONFIRM_MS * 1000`) -> rot
  #       genau bei „Nach der Frist". REINE UMBENENNUNG, muss GRUEN bleiben:
  #       Sprach-Schluessel des Knopfes getauscht -> 6/6 gruen, und der Mutant
  #       griff nachweislich (der Papierkorb trug im DOM „Weg damit").
  #       NACHGEMESSEN, zweimal, weil je ein fremder Commit ein Modul angefasst
  #       hat, durch das dieser Lauf geht — je auf eigener Buehne an DEM Stand:
  #       nach 69a009c8 (SpacesScreen.tsx) heiler Stand 3/3 gruen und der Mutant
  #       „Rueckfall auf den Zustand in der Zeile" wieder rot mit denselben zwei
  #       Pruefungen; gegen 5ef1526c, den heutigen Stamm (App.tsx durch 856beaf9
  #       angefasst — der Lauf geht durch die App-Wurzel), heiler Stand 3/3 gruen
  #       je ~31 s und derselbe Mutant rot, vorher im Baum belegt
  #       (`setConfirmingDelete` 4x, `armedTimers`/`useSyncExternalStore` je 0x):
  #       genau die zwei Neuaufbau-Pruefungen rot, die vier uebrigen gruen.
  #       Rot war er beide Male durch alle DREI CI-Versuche — die Gate-Retries
  #       decken einen echten Bruch also nicht zu.
  #       EHRLICH DAZU: die erste Pruefung (zwei Druecke im 400-ms-Abstand) ist
  #       KEIN Unterscheider — sie ist auch mit dem kaputten Stand gruen, weil im
  #       Aufbau in diesem Fenster nichts neu gezeichnet wird. Sie steht als
  #       Wache gegen einen anderen Rueckfall (Knopf verlangt einen echten
  #       Doppelklick); gemessen wird der Befund von 1292 durch die beiden
  #       Neuaufbau-Pruefungen.
  #       UND WARUM DER EINTRAG CI=1 BRAUCHT: ohne die Gate-Retries fiel der Lauf
  #       auf dem Bau-Server 2 von 21 Mal um — beide Male ein Zeitablauf im
  #       GEMEINSAMEN Seed-Helfer (`waitForSeededSpace`, 20 s auf die
  #       Uebersichts-Kachel) auf einem langsamen Lauf, kein Befund ueber diesen
  #       Knopf. Das Gate setzt CI=1 selbst (oben in dieser Datei); wer die Datei
  #       von Hand faehrt, braucht es davor. Ohne WebRTC, ohne Signaling.
  tests/entfernen-bestaetigung.spec.ts
  # AENDERUNGSVERLAUF am Schirm (1180) — die Gegenstelle zum statischen
  #       Waechter oben: der misst, dass es fuer jede Art eine Beschriftung GIBT,
  #       dieser, dass beim Menschen auch die richtige ANKOMMT. Zwei Zusagen
  #       derselben Bruchart wie eaa-basics/tap-target: der Quelltext gibt sie
  #       ausdruecklich, und ihr Bruch faellt erst auf einer Handy-Version auf.
  #       (1) Keine rohe Kennung in der Liste — Vorrat und Sollwerte kommen aus
  #       dem Einhaeng-Helfer, der die elf Verwalter-Einstellungen aus
  #       GUARDIAN_SETTING_CATEGORIES ERZEUGT; eine neue steht damit von selbst
  #       im gemessenen Verlauf. (2) Der Handelnde stimmt: der Server liefert nur
  #       `guardian_id` und KEIN `child_id`, die Zeilen des Kindes tragen dort
  #       seine eigene Kennung — vorher stand unter jeder Selbst-Handlung des
  #       Kindes „von einem anderen Verwalter", eine Handlung zugeschrieben an
  #       einen Menschen, der sie nicht getan hat. Dazu R5: WCAG-AA-Kontrast
  #       hell wie dunkel (ueber Canvas gemessen, weil die App in `oklch` rechnet
  #       und die halbdurchsichtige Flaeche sonst falsch herauskommt) und kein
  #       abgeschnittener Text. Gegenproben: Fix der Zuschreibung
  #       zurueckgedreht -> alle 6 rot; eigene Zweitgeraete aus dem Vergleich
  #       genommen -> 1 rot. Mount statt Anmeldung, kein Signaling, kein WebRTC
  #       -> ~9 s, deterministisch.
  #       1375h/i: Der Verlauf kommt NICHT mehr vom Server (`guardian_audit_log`
  #       faellt, Aras 1375g: keine Listen auf dem Server) — der Lauf liest jetzt
  #       den lokalen Topf. Dazu ein achter Fall: die KIND-Sicht, ab Stufe 6
  #       statt erst ab 12, und ohne dass der Server dafuer gefragt wird.
  tests/child-audit-entries.spec.ts
  # A VALUE THIS DEVICE DOES NOT KNOW (0.1.65) — the Family tab showed a
  #       guardian built-in defaults where his device knew nothing: „Links
  #       erlauben — Aus" while the child could open links, and the switch could
  #       only send the opposite of what it showed, so „Aus" was not sendable at
  #       all. Measured on the REAL FamilyTab (mount, child at level 0 with a real
  #       key, network stubbed): (1) empty mirror -> each choice row says „Auf
  #       diesem Geraet nicht bekannt" and no pill is checked; (2) from there BOTH
  #       directions go out — checked by the value this device then holds and the
  #       request to /child-settings/update, not by the label; (3) counter-check:
  #       known values light exactly the right pill, an unknown row beside them
  #       stays unknown, and tapping the lit pill sends nothing.
  #       Counter-checks, each mutant applied and reverted: default read as known
  #       (`v === true`) -> 2 red; „Aus" from unknown swallowed -> the dead-end
  #       case red; pills never light (`value={null}`) -> 3 red; FamilyTab and
  #       ChoicePills as before the fix (671091bd^) -> 4/4 red. Healthy: 3/3
  #       green under CI=1, ~30 s. No signaling, no WebRTC.
  tests/child-value-unknown.spec.ts
  # DER KALENDER-AUSSCHNITT DES VERWALTERS (1774) — am echt gerenderten
  #       Familien-Reiter und Kalender. Der Verwalter bestimmt nur ueber Haeuser,
  #       in denen er UND das Kind sind (Aras 1774g); ein Haus ohne Verwalter
  #       faellt nie aus dem Kalender des Kindes. Gemessen hatte der Pruefer das
  #       Gegenteil: der Reiter bot die eigenen Haeuser an, und beim ersten Tipp
  #       verschwanden Schulklasse und Verein. Faelle: nur das gemeinsame Haus
  #       wird angeboten, alles gewaehlt heisst keine Liste (Spiegel), ohne
  #       gemeinsames Haus sagt der Reiter es; beim Kind stehen in der Verfassung
  #       der Messung beide Termine wieder, die Gegenprobe (Verwalterin in der
  #       Schulklasse) blendet genau den einen aus. Dazu der Grund beim Kind
  #       (P14): im Kalender nennt ein Hinweis das ausgeblendete Haus und wer es
  #       einblenden kann, und fehlt, wenn nichts fehlt; in den Einstellungen
  #       steht er statt „Keine Haus-Termine", wenn nur der Filter die Liste
  #       leert. Gegenproben: Kind-Filter roh -> 2 rot; Angebot aus allen
  #       Verwalter-Haeusern -> 1 rot; Hinweis im Kalender entfernt -> 1 rot;
  #       Leer-Text ohne Filter-Pruefung -> 1 rot. ~50 s.
  tests/kalender-verwalter-ausschnitt.spec.ts
  # EIN LESE-WEG LOESCHT NICHTS (1775) — der Kalender-Filter wirkt nur auf die
  #       Anzeige, die Ebenen-Eintraege des Kindes samt Wahl bleiben liegen. Seit
  #       1774 sind die Haeuser im Einhaeng-Helfer gemeinsame (die Verwalterin
  #       ist Mitglied), sonst gaebe es nichts einzuengen: ohne das -> 2 rot.
  tests/kalender-ebenen-filter.spec.ts
  # DER NAME IN DER VERWALTER-INBOX (1714bt, Fall C) — dieselbe Bruchart wie
  #       der Verlauf darueber, eine Zeile hoeher: die Karte nannte den
  #       Anklopfenden mit dem ROHEN Leitungs-Namen. Faellt der leer aus, setzt
  #       das Anlegen in `use-child-actions.ts` die Geraete-Kennung ein — und die
  #       stand als Name da, ihr erster Buchstabe im Kreis. Das ist NICHT der
  #       Randfall: das Onboarding fragt nicht nach einem Namen, und
  #       `createSharePayload` LEERT den Namen sogar absichtlich, wenn er die
  #       Kennung waere (711/Forgejo #59) — genau damit ihn niemand als Namen
  #       speichert. Die Inbox baute aus dieser Absicht die Kennung wieder auf.
  #       Dazu die zweite Haelfte, die schwerere: ohne AL-ID stand darunter
  #       „Wird geladen …" (`profile.idPending`) — eine Unwahrheit (P16),
  #       `resolveContactAlId` sieht nur in verknuepften Kindern und im
  #       Kontaktspeicher nach, bei einem FREMDEN ist die Antwort immer null. Es
  #       laedt nichts und es kommt nichts nach. Warum ein Lauf und kein
  #       Code-Blick: die Zeile SIEHT in jedem Fall vollstaendig und freundlich
  #       aus — es hat niemand bemerkt, und drei Menschen haben den Wortlaut der
  #       ID-Zeile davor ungeprueft weitergereicht.
  #       Gemessen werden fuenf Verfassungen an ZWEI Karten (offene Anfrage und
  #       Entscheidungs-Protokoll — dieselbe Form zweimal in derselben Datei; am
  #       Protokoll stand die Kennung sogar dauerhaft).
  #       MUTANTEN (je 1 Lauf, gegen 460f800d): 10 gesetzt, 9 rot an je eigenem
  #       Halt — Karte-1-Name roh -> 6 rot; Karte-2-Name roh -> dieselben 6, aber
  #       an der ZWEITEN Karte (ohne diesen waere sie unbelegt); Kreis auf den
  #       ersten Buchstaben zurueck -> nur „C: Fragezeichen"; ID-Text zurueck auf
  #       idPending -> nur „C: ID-Zeile"; `font-mono` immer -> derselbe Test,
  #       anderer Halt; `font-mono` nie -> nur die Gegenprobe; displayName aus der
  #       Kette -> nur „D"; Kennung als Rueckfall statt null -> „unbekannt" +
  #       „C". Der zehnte MUSSTE gruen bleiben und blieb es: durchgaengige
  #       Umbenennung aller vier Bezeichner -> 12 von 12 gruen. Der Lauf zeigt
  #       damit auf die Zusicherung, nicht auf Namen.
  #       UND EIN MUTANT BLIEB ZUERST FAELSCHLICH GRUEN, darum steht Fall A+D
  #       ueberhaupt drin: die Spitznamen-Zeile aus der Kette genommen (732,
  #       Forgejo #70) faellt an Fall A NICHT auf — `resolveKnownSenderName`
  #       findet den Spitznamen dort trotzdem, nur eine Stufe spaeter. Der
  #       Schaden entsteht erst, wenn der Absender AUCH einen Selbst-Namen
  #       schickt. Mit dem Fall: rot an genau diesem Halt.
  #       Mount statt Anmeldung, kein Signaling, kein WebRTC -> ~40 s.
  tests/verwalter-inbox-name.spec.ts
  # KIND-VERLAUF: DIE TUER (1375h) — wer darf in den Verlauf eines Kindes
  #       schreiben. Der Verlauf ist seit 1375h die EINZIGE Stelle, an der ein
  #       Kind erfaehrt, was Verwalter an seinem Konto getan haben; er kommt
  #       ueber den offenen Inbox-Relay, und der authentifiziert seinen Absender
  #       nicht. Ein Verlauf, in den Fremde schreiben koennen, ist schlimmer als
  #       keiner: er sieht vollstaendig aus und ist es nicht — und der
  #       Anzeige-Lauf darueber merkt davon NICHTS, er schiebt den fertigen
  #       Verlauf unter. Hier laeuft die echte Empfangsseite mit echten
  #       Schluesseln im Browser: echte Notiz kommt an, verbogene Unterschrift /
  #       Fremder / fremde Unterschrift unter fremder Kennung (S17) / kein
  #       Schluessel / fremdes Konto / Art mit eigenem Zustellweg /
  #       umetikettierte echte Unterschrift bleiben draussen, der EX-Verwalter
  #       darf sein eigenes Loesen noch melden (sonst verschwiege der Verlauf
  #       ausgerechnet sein Ende), und dieselbe Notiz zweimal ergibt EINEN
  #       Eintrag. Gegenproben gemessen — jeder Mutant faerbt GENAU einen Lauf
  #       rot: Signaturpruefung festgenagelt, Verwalter-Riegel entfernt,
  #       `wasEverVerwalter` weggelassen, `noteSignedData` mit Rueckfall statt
  #       `null`. Verlaesslichkeit gemessen: 5 von 5 Laeufen gruen (zusammen mit
  #       dem Lauf darueber, 18/18). Kein Signaling, kein WebRTC -> ~9 s.
  tests/child-audit-note.spec.ts
  # KIND-VERLAUF: WIE VIELE GERAETE BEKOMMEN DIE NOTIZ (1375o) — gezaehlt, nicht
  #       gelesen. Bis 1375o ging die Verlaufs-Notiz an genau EINE Kennung: die,
  #       mit der die Verwalter-Handlung aufgerufen wurde. Keiner der drei
  #       Aufrufer gab die Geraete-Liste mit. Meistens faellt das nicht auf — das
  #       angesprochene Geraet schreibt den Eintrag, der Topf-Abgleich traegt ihn
  #       zu den Geschwistern. Einmal faellt es sehr wohl auf, und ausgerechnet
  #       beim wichtigsten Eintrag: Der Konto-Anker wird ueber „Geraet meines
  #       Kindes ersetzen" mit der Kennung des VERLORENEN Handys geholt; die
  #       Notiz ging an ein Geraet, das nie wieder online geht, und die Outbox
  #       filtert hart auf die Ziel-Kennung — ein Ersatzgeraet holt daraus
  #       nichts nach. Ein Blick auf den Code haette das nicht gezeigt: der
  #       Aufruf sah an allen drei Stellen richtig aus, es fehlte ein Argument
  #       mit Vorgabewert. Darum ZAEHLT dieser Lauf die Ziele in der echten
  #       Outbox: zwei Geraete/ein Kind -> beide (egal mit welcher der beiden
  #       Kennungen die Handlung lief), Ein-Geraet-Kind -> genau eines,
  #       unbekannte Kennung -> Rueckfall auf eines statt keines, ausdrueckliche
  #       Ziel-Liste sticht die Aufloesung. Gegenprobe gemessen: die Aufloesung
  #       in `noteGuardianAction` zurueck auf `[childAccountId]` -> genau Fall 1
  #       rot. Verlaesslichkeit gemessen: 5 von 5 Laeufen gruen. Kein Signaling,
  #       kein WebRTC -> ~6 s.
  tests/guardian-audit-fanout.spec.ts
  # KIND-VERLAUF: UMHAENGEN ANS ERSATZGERAET (1375r) — der Rest, den der Fan-out
  #       nicht erreicht. Eine Notiz kommt nur bei dem Geraet an, fuer das sie
  #       unterschrieben wurde: die Kennung steckt im signierten String der
  #       HANDLUNG, und das Kind nimmt nur an, was auf seine eigene lautet. Hat
  #       ein Kind nur EIN Geraet und geht genau das verloren, kommt sie
  #       nirgends an — beim Konto-Anker ist das der Regelfall („Geraet meines
  #       Kindes ersetzen" holt ihn mit der Kennung des verlorenen Handys), und
  #       der Anker sperrt Konto und Nest-Tresor auf. Der Verwalter bindet die
  #       offenen Notizen darum beim KOPPELN eines neuen Geraets neu, mit EINER
  #       Unterschrift ueber die ganze Liste (ein Dialog, nicht einer je Notiz).
  #       WARUM EINE EIGENE SIGNATUR-DOMAENE: die Handlungs-Unterschrift fuer die
  #       neue Kennung neu zu erzeugen hiesse, eine echte, einloesbare Vollmacht
  #       fuer ein Geraet zu praegen, an dem nie jemand gehandelt hat — und sie
  #       ueber einen offenen Relay zu schicken. Geprueft (26 Faelle): Paket
  #       entsteht mit dem haengengebliebenen Vorgang; nichts offen -> kein
  #       Paket, Merker trotzdem weg; Unterschrift scheitert -> Merker BLEIBT
  #       (P16); das Ersatzgeraet nimmt an, mit der Zeit des ECHTEN Vorgangs;
  #       fremdes Konto raus; ein nach dem Unterschreiben angehaengter Eintrag
  #       reisst die GANZE Liste mit; steht der Vorgang schon da, bleibt es bei
  #       EINEM Eintrag.
  #       DREI FAELLE ZUR CACHE-ABFOLGE, und die sind der eigentliche Grund, warum
  #       dieser Lauf im Gate steht: `aregoland_linked_children` fuellt sich NUR
  #       aus `auth_ok` — es gibt keinen Einzel-Schreiber, der beim
  #       `child_linked`-Push eine Zeile nachtraegt. Direkt nach dem Koppeln kennt
  #       der Verwalter das frische Geraet also noch nicht, und weil er schon an
  #       einer offenen Verbindung haengt, kommt vor dem naechsten Reconnect auch
  #       kein neues `auth_ok`. Wird das mit „nichts umzuhaengen" verwechselt,
  #       raeumt der Hintergrund-Takt den Merker binnen 30 s ab und die Notizen
  #       sind FUER IMMER verwaist — ausgerechnet im Ein-Geraete-Fall, fuer den
  #       der ganze Weg gebaut ist (gemessen vor dem Fix: 0 Pakete, Merker weg,
  #       Notiz liegt weiter fuer das tote Geraet). Geprueft: unbekanntes Geraet
  #       -> Merker BLEIBT; Cache holt auf -> Umhaengen laeuft nach; unbekanntes
  #       Geraet UND gar nichts offen -> Merker darf weg (sonst unsterblich).
  #       Gegenproben gemessen — jeder Mutant faerbt GENAU die genannten Laeufe
  #       rot: Signaturpruefung festgenagelt -> der untergeschobene Eintrag kommt
  #       durch (1 Lauf); Merker im `catch` abgeraeumt -> der Fehlschlag-Fall
  #       (1 Lauf); Original-Zeitpunkt durch `new Date()` ersetzt -> der Zeit-Fall
  #       (1 Lauf); `null` wieder als `[]` ausgelegt (der Fix zurueckgenommen) ->
  #       GENAU die zwei Cache-Faelle. Ehrlich dazu: den Zeitpunkt-Mutanten faengt
  #       der Dedupe-Fall NICHT — die Vorgangs-Kennung rechnet sich weiter aus dem
  #       echten Zeitpunkt, der Eintrag staende nur mit falscher Zeit da; genau
  #       darum prueft der Empfangs-Fall die Zeit ausdruecklich mit.
  #       VIER FAELLE ZUM AUSLOESER (1375w): Der Merker hing an genau einem
  #       Ereignis, dem `child_linked`-Push — und der ist live-only. Kommt er
  #       nicht an, sendet der Server nur einen inhaltslosen Weck-Ruf (gedrosselt,
  #       ohne Push-Token gar nichts) und puffert nichts; verpasst ihn das Geraet,
  #       das die Notiz HAELT, entstand nie ein Merker und es gab keinen naechsten
  #       Anlass. Verschaerft dadurch, dass die Outbox geraete-lokal ist, der Push
  #       aber an ALLE Verwalter-Geraete geht: das Tablet merkt vor und findet
  #       nichts, das Handy mit der Notiz erfaehrt es nie. Darum wird der Auftrag
  #       jetzt aus dem ZUSTAND abgeleitet (`syncAuditRebindFromState`), gerufen
  #       nach `auth_ok` und beim Kind-Pull — letzterer stoesst das KIND an, kommt
  #       also ohne Push aus. Dieselbe Kur wie 448ax eine Person weiter. Geprueft:
  #       Push verloren -> auth_ok holt es nach; ganz ohne Push -> Kind-Pull holt
  #       es nach; zweiter Abgleich unterschreibt NICHT nochmal (sonst ein
  #       Fingerabdruck-Dialog je Verbindungsaufbau, denn die Notiz des toten
  #       Geraets bleibt ewig liegen); zwei LEBENDE Geraete loesen nichts aus
  #       (beide haben aus dem Fan-out ihre eigene Notiz).
  #       Gegenproben gemessen: Ableitung ausgebaut -> GENAU die drei Push-losen
  #       Faelle rot; Filter der eigenen Notizen entfernt -> GENAU der Fall mit
  #       zwei lebenden Geraeten rot.
  #       DREI FAELLE ZUM ANGELEITETEN ABLAUF (1375aa): Nach dem Koppeln raet die
  #       App SELBST, das alte Geraet zu entfernen (`childDeviceReplaceOldHint`),
  #       und der Knopf liegt im selben Bild. Das Entfernen raeumt die Outbox
  #       dieses Geraets (`clearGuardianDeliveriesForChild`, 483h) — richtig fuer
  #       Einstellungen und Freigaben, die auf eine tote Kennung zeigen, FALSCH
  #       fuer eine Verlaufs-Notiz: die gehoert dem KIND, nicht dem Geraet.
  #       Gemessen vor dem Fix: Anker -> koppeln -> Takt -> entfernen -> Takt
  #       ergab 0 Notizen, 0 Merker, 0 Pakete; das Kind erfuhr nie, dass jemand
  #       seinen Konto-Anker gelesen hat. Darum rettet
  #       `rescueAuditNotesBeforeDeviceRemoval` die Beschreibungen VOR dem
  #       Raeumen in einen Waisen-Speicher, und zwar nach KIND-GRUPPE statt nach
  #       Geschwister-Geraet: beim Entfernen kennt der Cache das frisch
  #       gekoppelte Ersatzgeraet oft noch gar nicht, ein Ziel liesse sich also
  #       nicht benennen. Dass ueberhaupt eines uebrig bleibt, sichert der Server
  #       (`last_device` wird abgewiesen). Geprueft: der ganze Ablauf in dieser
  #       Reihenfolge; Entfernen mit schon bekanntem Ersatz; Fehlschlag NACH dem
  #       Entfernen verliert die geretteten Notizen nicht (P16 — hier besonders,
  #       weil die Outbox-Kopie zu dem Zeitpunkt schon weg ist).
  #       Gegenprobe gemessen: die Rettung ausgebaut (Stand vor 1375aa) -> GENAU
  #       diese drei Faelle rot.
  #       VIER FAELLE ZUM SCHLUESSEL (1375ad) — der erste Anlauf lag hier falsch:
  #       Die Waisen lagen unter der `group_id` des entfernten Geraets, mit der
  #       Begruendung, der Server vergebe sie nicht neu. Er speichert sie gar
  #       nicht: `repByHash` rechnet sie bei JEDEM auth_ok als das AELTESTE noch
  #       vorhandene Geraet des Kontos. Beim Ersatz ist das alte Geraet das
  #       aeltere, also der Repraesentant — nach dem Entfernen wandert die
  #       Kennung auf das Ersatzgeraet, und darunter Abgelegtes ist unauffindbar.
  #       Stabil ist die AL-ID: sie haengt am Konto-Anker
  #       (`al_id_account_anchor`, Schluessel eudi_hash), nicht am Geraet.
  #       Geprueft: auth_ok nach dem Entfernen trotz wandernder Gruppe; Ersatz
  #       beim Entfernen noch nicht im Cache; das ENTFERNTE Geraet wird nie Ziel
  #       (sonst wird an ein Geraet zugestellt, das nicht mehr zum Konto gehoert,
  #       und der Rueckhalt ist danach weg); zwei verbliebene Geraete bekommen
  #       BEIDE ein Paket (der Sofort-Abwurf nach dem ersten Erfolg engte auf
  #       eines ein und machte zugleich den Zustell-Schluessel
  #       `audit-rebind:<kind>` gefaehrlich — er ersetzt, und ein geschrumpftes
  #       Paket waere stiller Verlust).
  #       Gegenproben gemessen: nur den alten Gruppen-Weg gelassen -> 6 rot; das
  #       entfernte Geraet wieder als Ziel -> genau der L4-Fall rot; Waisen
  #       sofort nach dem ersten Erfolg weggeworfen -> genau der Zwei-Geraete-
  #       Fall rot.
  #       ZWEI FAELLE ZUM LOESEN (1375af): Beim Loesen warf das Raeumen die noch
  #       offene Verlaufs-Notiz weg. Fuer Einstellungen und Freigaben ist das
  #       richtig — die Beziehung ist vorbei. Fuer eine Verlaufs-Notiz nicht:
  #       danach erreicht sie niemand mehr, weil der Weg zum Umhaengen allein
  #       ueber die Kind-Liste geht (gemessen 1375ae). Also unzustellbar statt
  #       unzugestellt — P16 traegt dort nicht mehr, R6 trifft voll. Jetzt gilt
  #       erst zustellen, dann raeumen; die geretteten Waisen reisen mit, und der
  #       Verwalter haelt danach nichts mehr. Die Reihenfolge steckt in EINER
  #       Funktion (`farewellAuditAndClear`), nicht in drei Aufrufstellen — und
  #       ihr synchroner Teil laeuft fertig, bevor die Aufrufer ihren Cache
  #       abbauen, sonst liessen sich Geraete und AL-ID nicht mehr aufloesen.
  #       Gegenprobe gemessen: den Abschied auf blosses Raeumen zurueckgedreht ->
  #       GENAU diese zwei Faelle rot.
  #       ZWEI FAELLE ZUM ABSCHIED-FENSTER (1375aj): Der Abschied raeumte VOR
  #       dem `await signData`. Zwischen „geraeumt" und „gesendet" existierten die
  #       Eintraege nur noch in einer lokalen Variablen — ein Absturz, ein
  #       Schliessen der App oder ein Neuladen in diesem Fenster nahm beides mit,
  #       und es gibt keinen Merker, aus dem ein naechster Anlauf sie holen
  #       koennte. Ohne Absturz genauso: Scheiterte die Unterschrift, war schon
  #       alles weg (0 Notizen, 0 Waisen, 0 Pakete) und der `catch` schrieb nur in
  #       die Konsole. Bei einem schluessel-gebundenen Konto ist das kein
  #       Randfall, sondern ein Fingerabdruck-Dialog, den man wegdrueckt.
  #       Behoben durch UMDREHEN: einsammeln -> unterschreiben -> raeumen ->
  #       senden. Die Unterschrift haengt an nichts, was das Raeumen aendert;
  #       scheitert sie, ist NICHTS angefasst und die gehaltenen Notizen bleiben
  #       ganz gewoehnlich zustellbar (das Kind nimmt sie ueber `wasEverVerwalter`
  #       auch nach dem Loesen an). Raeumen und Senden liegen danach ohne `await`
  #       nebeneinander — das Fenster gibt es nicht mehr.
  #       Gegenprobe gemessen: das Raeumen wieder vor die Unterschrift gezogen ->
  #       GENAU diese zwei Faelle rot.
  #       EIN FALL ZUM DIALOG (1375al): Der Abschied rief `getSigningKey` ohne
  #       Pruefung des Schluessel-Typs. Bei `webauthn`/`android-keystore` ist das
  #       ein Hardware-Touch — im `child_unlinked`-Zweig also ein
  #       Fingerabdruck-Dialog, den EIN ANDERER MENSCH ausloest: das Kind, das
  #       den Verwalter gerade entfernt hat. Einen Prompt, den ein Dritter aus
  #       der Ferne ausloesen kann, fangen wir gar nicht erst an; dieselbe Bremse
  #       steht im Hintergrund-Takt (`App.tsx`). Bei schluessel-gebundenen Konten
  #       wird beim Abschied darum NICHT unterschrieben. Die gehaltenen Notizen
  #       BLEIBEN dabei liegen (sie tragen ihre Handlungs-Unterschrift und reisen
  #       ueber `wasEverVerwalter` gewoehnlich weiter); nur die Waisen fallen,
  #       weil ohne Unterschrift kein Paket entsteht und nach dem Loesen niemand
  #       mehr nach ihnen sucht. Alles andere fuer das Geraet wird geraeumt (483h).
  #       Der Prueflauf unterscheidet die beiden Wege hart: er gibt einen KAPUTTEN
  #       Schluessel mit. Wuerde `signData` laufen, wuerfe es und die Waisen
  #       blieben liegen (der 1375aj-Weg) — sie sind weg, also lief es nicht.
  #       Gegenprobe gemessen: die Bremse entfernt -> GENAU dieser Fall rot.
  #       SECHS FAELLE ZU DEN WAISEN OHNE ABHOLER (1375ao): Ein Waisen-Satz wurde
  #       NUR beim Abschied verworfen, und der haengt am `child_unlinked`-Push —
  #       live-only, nicht gepuffert. Geht er verloren, laeuft der Abschied nie
  #       und der Satz bleibt bis zur Konto-Loeschung liegen, ohne dass ihn je
  #       wieder jemand ansieht: Jeder Weg, der Waisen anfasst, braucht eine
  #       Person aus `loadLinkedChildPersons()`, und das Kind steht dort nicht
  #       mehr (**R6**). Zweiter Weg ins selbe Ende: Der Abschied LAEUFT, aber das
  #       Kind ist nicht im Cache — Einsammeln und Verwerfen hingen beide an
  #       `if (person)` und taten dann gar nichts.
  #       Behoben mit derselben Kur wie 1375w: aus dem ZUSTAND ableiten. Das
  #       Verwerfen laeuft NUR unmittelbar nach `saveLinkedChildrenFromServer` im
  #       `auth_ok`-Zweig — die einzige Stelle mit frischer, server-autoritaerer
  #       Liste (fehlt das Feld, laeuft der ganze Zweig nicht: der Server liefert
  #       es nur an den nachgewiesenen Eigentuemer, 287). Der Hintergrund-Takt und
  #       der Kind-Pull rufen es NICHT; genau davor steht ein eigener Lauf, der
  #       den ganzen `src/`-Baum nach Aufrufern absucht.
  #       Die Gegenrichtung ist gleichberechtigt gemessen, weil sie die
  #       gefaehrlichere ist: ein ENTFERNTES Geraet ist kein geloestes Kind, und
  #       eine fremde Kopplung laesst die Waise eines anderen Kindes in Ruhe.
  #       Ausgesprochen statt weggelassen: Es GIBT eine Verfassung, in der
  #       verworfen wird, obwohl das Kind noch verknuepft ist (beim Retten war
  #       weder AL-ID noch Geschwister bekannt — dann fehlt lokal jede Klammer
  #       zwischen altem und neuem Geraet). Der Lauf dazu misst in dieser
  #       Reihenfolge: ERST zustellen versuchen -> 0 Pakete, der Satz war schon
  #       unzustellbar; DANN verwerfen. Verworfen wird also nichts, was der
  #       Zustellweg noch gefunden haette — beide fragen dieselbe Erkennung
  #       (`waisenPassenZu`).
  #       DAZU EIN BLINDER RIEGEL, beim Bauen aufgefallen: `irgendeineNotizOffen`
  #       zaehlte die Waisen NICHT mit. Die Zeile stand noch in der Form aus
  #       1375aa, als der Speicher eine Map war (`Object.values(...).some(l =>
  #       Array.isArray(l) && ...)`); seit 1375ag ist es eine Liste von Saetzen,
  #       und `Array.isArray` auf einen Satz ist immer false. Der Merker fiel
  #       also, obwohl ein Waisen-Satz wartete. Folgenlos blieb das nur, weil die
  #       Zustands-Ableitung ihn beim naechsten `auth_ok` neu erzeugt — genau
  #       darum bekam ihn auch kein Lauf rot. Der neue Lauf misst deshalb den
  #       MERKER und nicht das Ergebnis (die Paket-Zahl ist in beiden Fassungen 1).
  #       Gegenproben gemessen: das Verwerfen zum No-op -> GENAU die zwei Laeufe
  #       rot, die es benutzen; den Abschieds-Rueckfall ohne Person entfernt ->
  #       GENAU die zwei Abschieds-Laeufe rot; den Aufruf aus dem `auth_ok`-Zweig
  #       in den Kind-Pull verschoben -> GENAU der Riegel-Lauf rot; den blinden
  #       Waisen-Zweig zurueckgedreht -> GENAU der Merker-Lauf rot; den Fail-safe
  #       entfernt -> GENAU der Lesefehler-Lauf rot.
  #       EIN FAIL-SAFE, weil das hier ein WEGWERF-Weg ist: `loadLinkedChildren()`
  #       liefert bei jedem Lesefehler `[]` — ein gesperrter oder voller Speicher
  #       sieht also aus wie „kein Kind mehr verknuepft". Bei vollem Speicher ist
  #       das kein Gedankenspiel: der frische Stand landet auf dem Nachhol-Brett
  #       (`local-store.ts`), waehrend `loadLinkedChildren` den `localStorage`
  #       direkt liest und leer ausgeht. Darum reicht der Aufrufer die Zahl mit,
  #       die der SERVER gemeldet hat; widersprechen sich beide, wird nichts
  #       verworfen. Nur eine vom Server selbst leere Liste ist eine Aussage.
  #       ZWEI FAELLE ZUM WEG NACH DEM LOESEN (1375aq): Dass die liegengebliebenen
  #       Notizen nach dem Loesen nicht nur liegen bleiben, sondern WEITER
  #       zugestellt werden, ist die unausgesprochene Annahme unter 1375af und
  #       unter der ganzen Kostenrechnung von 1375al. Zwei Stellen tragen sie, und
  #       beide sehen fuer sich harmlos aus: der Hintergrund-Takt ruft
  #       `flushGuardianDeliveries()` OHNE Einschraenkung (wer ihn spaeter auf die
  #       aktuellen Kinder einengt, was aufgeraeumt aussieht, macht den Abschied
  #       still kaputt), und das Kind nimmt ueber `wasEverVerwalter` auch von
  #       einem Ex-Verwalter an. Der Kind-Pull faellt weg — das Kind fragt nur
  #       seine AKTUELLEN Verwalter —, der Takt ist danach der einzige Weg.
  #       Gegenproben gemessen: den Takt auf ein Kind eingeengt -> GENAU der
  #       Takt-Lauf rot; `wasEverVerwalter` aus der Annahme entfernt -> GENAU der
  #       Ex-Verwalter-Lauf rot.
  #       ZWEI LAEUFE LESEN DEN QUELLTEXT, NICHT DAS VERHALTEN — und koennen
  #       darum FALSCH ROT werden. Das sind „das Verwerfen haengt am frischen
  #       Server-Stand, nicht am Takt" (1375ao; sucht den `linked_children`-Zweig
  #       mit einem EINRUECKUNGS-empfindlichen Muster `\n {10}\}` und laeuft
  #       danach den ganzen `src/`-Baum nach Aufrufern ab) und „der Hintergrund-
  #       Takt stellt ohne Einschraenkung zu" (1375aq; sucht zwei woertliche
  #       Zeichenketten in `App.tsx` und `guardian-delivery-outbox.ts`). Beide
  #       fallen also auch um, wenn jemand die Stelle bloss UMFORMATIERT, ohne
  #       etwas kaputtzumachen. Wird einer rot: erst nachsehen, ob die BAUFORM
  #       noch stimmt — ruft der Takt weiter ohne Argument, steht das Verwerfen
  #       weiter allein im `auth_ok`-Zweig? Wenn ja, ist es ein Fehlalarm und das
  #       MUSTER wird nachgezogen; der Lauf wird NICHT ausgebaut. Der Tausch ist
  #       bewusst: was sie sichern, ist eine Zusage ueber die Bauform, und die
  #       laesst sich am Verhalten nicht fassen — ein Verhaltens-Lauf faengt
  #       genau den Fall nicht, um den es geht (jemand „raeumt" den Takt spaeter
  #       auf). Der dritte 1375aq-Lauf, „das Kind nimmt die Notiz auch von einem
  #       Ex-Verwalter an", ist dagegen ein echter Verhaltens-Lauf im Browser und
  #       hat dieses Risiko nicht.
  #       Verlaesslichkeit gemessen: 5 von 5 Laeufen gruen. Kein Signaling ->
  #       ~42-54 s gemessen (37 Faelle, 6 Laeufe frei); laeuft parallel das ganze
  #       Gate, mehr.
  tests/guardian-audit-rebind.spec.ts
  # SPRACHE OHNE NETZ — die Zusage hinter Card 0.30: einmal geladen, dann fuer
  #       immer. Die Sprach-Stuecke liegen bewusst NICHT im Vorrat des Service
  #       Workers (sonst laedt jeder wieder alle 27 vorab); dass die App trotzdem
  #       in ihrer Sprache startet, haengt allein daran, dass der Lader sie in
  #       einer eigenen IndexedDB ablegt. Faellt das weg, merkt es niemand,
  #       solange Netz da ist — und ohne Netz staende die App in rohen
  #       Schluesselnamen da. Geprueft: die geladene Sprache liegt danach da (und
  #       NUR sie — sonst sammeln sich ueber die Jahre wieder 27 an), der zweite
  #       Start geht gar nicht mehr ans Netz, ein abgeschnittenes Sprach-Stueck
  #       faellt auf das Abgelegte zurueck, und eine nie geladene Sprache ohne
  #       Netz zeigt einen lesbaren Text statt `settings.appSettings` (R5).
  #       Gegenprobe: Ablegen abgeschaltet -> 3 von 4 rot. Ohne WebRTC, ~11 s.
  tests/i18n-offline-locale.spec.ts
  # EMOJI-WAEHLER OHNE FREMDEN SERVER (1063) — der Waehler bekam `locale="de"`,
  #       aber keine `i18n`-Texte. Genau dann holt emoji-mart die Beschriftungen
  #       selbst von `cdn.jsdelivr.net/npm/@emoji-mart/data@latest/i18n/de.json`:
  #       beim Antippen des Smiley-Knopfes ging eine Anfrage an einen fremden
  #       Server raus, die der Nutzer nicht veranlasst hat — der CDN-Betreiber
  #       sah IP und Zeitpunkt und wusste, dass dort jemand Aregoland benutzt
  #       (R7). Ohne Netz schlug sie fehl und der Waehler stand auf Englisch da,
  #       obwohl sonst alles offline geht. Und `@latest` heisst: der Inhalt kann
  #       sich jederzeit aendern, ohne dass wir etwas tun (S8).
  #       Am Code sieht man das NICHT — die App laeuft, der Waehler ist deutsch.
  #       Nur am Verkehr faellt auf, woher die Texte kommen; genau so ist der
  #       Zustand jahrelang unbemerkt geblieben. Ein Rueckfall kostet nur eine
  #       geloeschte Zeile.
  #       Geprueft mit dichter Tuer nach draussen (jede fremde Anfrage wird
  #       mitgeschrieben UND geblockt): kein jsdelivr, ueberhaupt kein fremder
  #       Host — und die Beschriftungen sind trotzdem deutsch, auch die
  #       `aria-label` der Kategorie-Reiter, die ein Screenreader vorliest (R5).
  #       Beide Haelften zusammen sind der Beleg: „keine Anfrage" allein
  #       bestuende auch ein Waehler, der gar nichts anzeigt.
  #       Gegenproben: `i18n`-Prop entfernt (= der alte Zustand) -> beide rot,
  #       und im offenen Mitschnitt steht die jsdelivr-Anfrage; `data`/`i18n`
  #       vertauscht -> beide rot; Rueckruf falsch verdrahtet -> nur der zweite
  #       rot. Ohne WebRTC, ~5 s.
  tests/emoji-picker-offline.spec.ts
  # SPRACHWAHL BEIM ERSTSTART (888d, Card 0.31) — der Bildschirm, an dem
  #       ueberhaupt entschieden wird, welche Sprache geladen wird. Bricht er,
  #       kommt ein NEUES Geraet gar nicht erst in die App: entweder ohne
  #       Sprache oder ohne Weg zu einer. Geprueft: die Wahl kommt beim ersten
  #       Start, jede Sprache traegt ihre ECHTE Groesse (aus der Bau-Liste, nicht
  #       eingetippt), vorausgewaehlt ist die Geraete-Sprache (auch `nb` → `no`),
  #       eine unbekannte Geraete-Sprache landet auf Englisch, nach der Wahl
  #       liegt genau EINE Sprache auf dem Geraet und der zweite Start fragt
  #       nicht mehr. Dazu der bewusst in Kauf genommene Fall ohne Netz:
  #       sichtbarer Hinweis statt stiller Ersatz-Sprache — und der zweite
  #       Anlauf ueber einen frischen Start, weil der Browser einen
  #       gescheiterten dynamischen Import in derselben Sitzung NIE wiederholt
  #       (eigener Pruefpunkt: ohne ihn waere „Nochmal versuchen" ein Knopf ohne
  #       Wirkung). Gegenproben: Vorauswahl auf fest `de` gedreht, Groesse
  #       weggelassen, Fehlschlag verschluckt → jeweils rot.
  tests/language-setup.spec.ts
  # SPRACHWECHSEL IN DEN EINSTELLUNGEN (888d) — dasselbe am echt gerenderten
  #       `AppSettingsTab`: Groesse vor dem Laden, „Auf diesem Geraet" an der
  #       aktiven Sprache, und bei fehlendem Netz ein Hinweis statt einer
  #       Auswahl, die kommentarlos zurueckspringt. Gegenproben: Ruecksprung
  #       entfernt, Ruecksprung auf die alte Sprache in `setLanguage` entfernt,
  #       Groesse weggelassen → jeweils rot.
  tests/language-settings.spec.ts
  # LANGUAGE ARRIVES ON A COLD START (2079, Support #129 and #135) — the start
  #       bound the language EXACTLY ONCE, in the body of `i18n.ts`, with a raw
  #       `localStorage.getItem`. That is the one read which does not see the
  #       catch-up shelf: what the full key store refused lies there (1445t) and
  #       only comes back with `restoreShelf()` — that is, AFTER that body. So
  #       the start read empty and bound the first-start vocabulary, while
  #       `hasChosenLanguage()`, read later at render time, found the choice and
  #       let the app through. Two raw reads of one key, disagreeing. The screen
  #       was half German, half the humanised key name — `common.retry` came out
  #       as "Retry" instead of "Erneut versuchen", and that very word stands in
  #       both reports. Nothing said so; both people found the cure themselves
  #       by picking the same language again, and it survived no restart.
  #       THE RUN STARTS IN THE BROKEN STATE: the choice lies on the shelf and
  #       NOT in the store before the first app module.
  #       IT ALSO HOLDS THE WINDOW OPEN, AND THAT IS THE POINT. Whether the
  #       reported screen appears at all depends on where the shelf restore
  #       lands between the two reads. In a browser the boot is instant and it
  #       lands after both -> the language chooser comes, not the mixed screen.
  #       On the Android shell the boot waits in between at
  #       `drainNativeColdStartCalls(...)`, and there the restore lands between
  #       them. That is why both reports come from Android. Measured: in a
  #       browser nothing on the product side can be held in that gap, so the
  #       run INSERTS one line into `main-app.tsx` at the place the shell waits
  #       — declared as what it is, and with NO clock: it ends on the event of
  #       the restore writing the choice back (the cap beside it is a dead-man,
  #       not a duration). The injection certifies itself: anchor not found, or
  #       wait never reached -> the run fails and says which, instead of passing
  #       while measuring the state the bug cannot live in.
  #       Checked: the app runs on `de` afterwards, the language chooser does
  #       NOT come, the texts come out of the language file and not out of the
  #       first-start vocabulary, and the whole first screen carries no
  #       humanised key name. Plus two rows of the settings dump, which is what
  #       a person sends us from this state: "Sprache laeuft auf" in BOTH its
  #       states (choice never applied, and — 2079i — choice applied but its
  #       file missing, where the language codes agree and the row used to stay
  #       silent), and "Schluessel-Speicher" in both directions (2079l — whether
  #       the key store refused anything; `navigator.storage.estimate()` does
  #       not count that store at all, so the dump in #135 could neither confirm
  #       nor refute our own explanation).
  #       Counter-check on the TRUE pre-fix tree (`590b33ad^`, whole tree as a
  #       stage copy under /var/tmp, not a mutant of the repair's own line):
  #       red with the reported picture — `i18n.language=boot` with `de` stored,
  #       `common.retry`="Retry", first screen "Welcome title / Dev phase
  #       welcome hint / Consent read link ... Menschen / Calendar / Kreis /
  #       World". Green on `main`. The earlier counter-check (repair's check
  #       replaced by a fixed "ok") measured a mutant of the repair, not the
  #       defect: on the real tree before it, the same starting position shows
  #       the chooser, not "halb DE halb EN". Without WebRTC, ~30 s.
  tests/language-cold-start.spec.ts
  # Sprache spaet — der erste Bildschirm haengt an keinem Speicher, der nicht
  #       antwortet (2079p). Die Reparatur von 2079a hielt den Start auf, bis
  #       das Nachhol-Brett eingelesen war. Gemessen (2079o, Buehnen-Kopie mit
  #       nie aufloesendem Brett-Versprechen): das Warten dauerte 8000,2 ms,
  #       der erste Bildschirm kam bei 10,0 s und 13,1 s statt ~1,8 s, und in
  #       einem dritten Lauf nahm der Totmann den Splash bei 9,1 s weg, WAEHREND
  #       gar nichts gerendert war — ein Mensch vor einer leeren Seite. Gesund
  #       kosteten dieselben Zeilen 0-0,1 ms; kaputt ist nur der seltene Weg,
  #       und genau darauf steht, wer den Sprach-Fehler ueberhaupt trifft.
  #       Also wartet der Start nicht mehr, und die Antwort des Bretts wird
  #       SPAETER angewandt (`language-late-choice.ts`). Drei Haelften dieser
  #       Entscheidung: (1) Brett antwortet nie -> der erste Bildschirm kommt
  #       trotzdem, vor dem Totmann, in der gewaehlten Sprache; (2) Brett
  #       antwortet spaet -> die Sprache folgt ihr noch, und die Sprachwahl
  #       weicht der App, statt jemanden ein zweites Mal waehlen zu lassen;
  #       (3) der Start wird gar nicht fertig -> der Startbildschirm sagt den
  #       Grund mit dem Weg hinaus, statt das leere `#root` freizulegen (P14).
  #       Die Zahlen darin sind Trenner, keine Ziele: getrennt werden 1,8 s
  #       gegen 10-13 s, und der Halt zertifiziert sich selbst — hat die App das
  #       Brett nie geoeffnet oder ist es durchgerutscht, faellt der Lauf und
  #       sagt welches von beidem. Nur die BRETT-Datenbank wird abgefangen, der
  #       Tresor behaelt sein echtes IndexedDB: gemessen wird ein Speicher, der
  #       nicht antwortet, nicht ein Geraet ohne IndexedDB. Ohne WebRTC, ~30 s.
  tests/language-late-choice.spec.ts
  # Seitenrand — Kopf, Leiste und Inhalt auf DERSELBEN senkrechten Linie
  #       (0 App Module.md 0.1.50). Gemessen wird die gezeichnete Kante
  #       (`padding-inline` aus getComputedStyle), nicht der Klassenname: `p-4`
  #       und `px-4` sind dasselbe, und derselbe Klassenname ergibt in zwei
  #       Elternteilen zwei Kanten. Dieselbe Bruchart wie die EAA-Basics — den
  #       Ausloeser (Such-Leisten auf 12 zwischen Kopf und Liste auf 16) hat
  #       monatelang niemand gemeldet, bis Aras die App durchgegangen ist.
  #       Dazu die Kalender-Werkzeugleiste: ab welcher Fensterbreite sie
  #       einzeilig bleibt (seit 1388 412 px statt 360 — der „Heute"-Knopf ist
  #       zurueck in der Leiste, Aras kennt den Preis) und dass Datums-Pfeile
  #       UND „Heute" dabei ihre 44x44 px halten. Die zweite Haelfte ist
  #       Pflicht: der Breiten-Lauf belohnt jedes Pixel, das aus der Leiste
  #       verschwindet, und das billigste Pixel ist immer das der Trefferflaeche
  #       (so waren die Pfeile bei 36 px gelandet, 1050). Gemessen wird der
  #       Tap-Ziel-Teil auf 360 px, nicht auf der Ein-Zeilen-Schwelle — dort
  #       waere es bequem. Ohne WebRTC, 13 Faelle, ~27 s.
  #       Gegenproben zum Rueckbau, gemessen: Heute-Tap-Ziel gestaucht -> rot
  #       (22 px hoch); Leiste um 12 px verbreitert (Reserve 8) -> rot (passt am
  #       breitesten Tag des Jahres nicht mehr). 12 Laeufe gegen den heilen
  #       Stand: 12 von 12 gruen, kein Flaky.
  tests/seitenrand.spec.ts
  # EAA — Toast mit Aktions-Knoepfen an der Tastatur. Der Toast-Baustein
  #       (0 App Module.md 0.1.20) traegt die Antwort-Knoepfe auf Anfragen, die
  #       eine Antwort brauchen: „Annehmen"/„Ablehnen" einer Haus-Beitrittsanfrage,
  #       „Zulassen"/„Ablehnen" der Kind-Aktionsanfrage. Trug derselbe Toast
  #       zusaetzlich ein Antipp-Ziel, fing der Rahmen als Knopf das Enter/Space
  #       der inneren Knoepfe ab — mit der Maus kam „Annehmen", mit der Tastatur
  #       etwas anderes. Genau die „leise kaputt"-Klasse: mit Maus getestet faellt
  #       es nie auf, wer nicht tippen kann, kommt an die Antwort nicht heran
  #       (WCAG 2.1.1) und ein Knopf im Knopf ist ungueltiges ARIA. Gegenprobe vor
  #       dem Eintragen: Rahmen wieder bedingungslos zum Knopf gemacht → 5 der 9
  #       Tests rot, zurueckgedreht → gruen. Ohne Browser-Anmeldung und ohne
  #       WebRTC → ~15 s, deterministisch.
  tests/app-toast-keyboard.spec.ts
  # EAA — Bildschirm-Tastatur verdeckt kein Eingabefeld (1043a). Die App-Schale
  #       ist an die Layout-Flaeche genagelt (app-lock.css) und jedes Blatt ist
  #       `position: fixed` — also ebenfalls daran. Die Tastatur verkleinert diese
  #       Flaeche aber nicht, sie legt sich darueber: das Blatt blieb am unteren
  #       Rand stehen, hinter der Tastatur. Aras beim Momente-Teilen: „ich sehe
  #       nicht, was ich eintippe." Betrifft JEDE Tipp-Stelle der App gleichzeitig
  #       (Momente, Pinnwand, Abstimmung, Kosten, Chat-Eingabe, Arego-Code) — und
  #       am Bildschirmrand des Entwickler-Rechners faellt es nie auf, weil dort
  #       nie eine Bildschirm-Tastatur aufgeht. Der Test ersetzt
  #       `window.visualViewport` vor dem App-Start durch eine steuerbare
  #       Nachbildung und misst danach den echten Baustein, das echte CSS und die
  #       echten Blaetter. Geprueft: Blatt endet ueber der Tastatur, Schale
  #       schrumpft mit, zentrierte Karte rueckt in die sichtbare Flaeche,
  #       Zuruecksetzen ohne Rest-Versatz, und die drei Faelle, die KEINE Tastatur
  #       sind (Pinch-Zoom — Zoomen bleibt erlaubt, WCAG 1.4.4 —, die
  #       ein-/ausfahrende Adresszeile, kein Schreib-Fokus). Dazu die geteilte
  #       Klasse `inset-visible`, an der sieben Vollbild-Flaechen haengen — die
  #       sind `position: fixed` und haengen NICHT am Body, denen hilft das
  #       Schrumpfen der Schale nicht. Gegenprobe vor dem Eintragen:
  #       `bottom`/`top` der Blaetter und die Schalen-Hoehe auf die alten Werte
  #       zurueckgedreht -> 3 Tests rot, zurueckgedreht -> gruen.
  #       Ohne Browser-Anmeldung und ohne WebRTC -> ~20 s, deterministisch.
  tests/keyboard-inset.spec.ts
  # EAA — Auswahl-Feld (0.1.32), Menue (0.1.33), Mehrfachauswahl (0.1.38) und
  #       der Aufklapp-Bereich Variante `inline` (0.1.36). Beim frueheren
  #       nativen <select> erledigte der Browser Tastatur, Auswahl und
  #       Antipp-Groesse von selbst; seit beides Eigenbau ist (die System-Liste
  #       ignoriert das Erscheinungsbild), muss der Baustein das leisten — und am
  #       Code sieht man nicht, ob es im echten DOM greift. Die zwei Bausteine
  #       tragen inzwischen ~35 Auswahl-Stellen und jedes Menue der App, also
  #       faellt ein Bruch ueberall gleichzeitig an. Genau die „leise kaputt"-
  #       Klasse: mit der Maus getestet faellt nichts auf, wer nicht tippen kann
  #       kommt an die Auswahl nicht heran (WCAG 2.1.1). Geprueft: oeffnen per
  #       Maus UND Tastatur, Pfeile+Enter waehlen, Escape schliesst folgenlos,
  #       gesperrte Moeglichkeiten sind nicht waehlbar, mehrere Haken stehen
  #       gleichzeitig und die letzte Wahl bleibt stehen, der Aufklapper meldet
  #       Auf/Zu und nennt seinen Inhalt, alles >= 44x44 px, Gefahr-Eintraege in
  #       der Gefahr-Rolle. Gegenprobe vor dem Eintragen: Touch-Ziel auf 20 px,
  #       Sperre der gesperrten Moeglichkeit entfernt, Sperre der letzten Wahl
  #       entfernt, Verbindung Kopf->Inhalt entfernt -> jeweils genau die
  #       zugehoerigen Tests rot, zurueckgedreht -> gruen. Ohne
  #       Browser-Anmeldung und ohne WebRTC -> ~23 s, deterministisch.
  tests/select-menu.spec.ts
  # DER ZUSTAND EINER SENDUNG IM ECHTEN DOM (1834, 0.1.68, Card 0.89). Am Code
  #       sieht man nicht, ob ein Zeichen vorgelesen wird, ob der gesperrte
  #       Grund-Satz lesbar bleibt, ob kurzes Tippen das Menue oeffnet und ob ein
  #       Bild in der Blase sein Tippen behaelt. Echte Bausteine, echte Leser,
  #       Speicher ueber die echten Schreib-Griffe belegt. Geprueft: Uhr/Haken/X
  #       mit unsichtbarem Wort und `aria-hidden`-Zeichen, ohne Wissen keines ·
  #       Tippen oeffnet NUR bei X, „Erneut senden" zuoberst, das Bild behaelt
  #       sein Tippen · Datei ohne Bytes: Grund zuoberst, gesperrt, Deckung 1 ·
  #       die Uhr kippt auf X, wenn die Frist ablaeuft, ohne Schreiben · Termin:
  #       eine Zeile mit Wort, erneut senden nur an den Beendeten; Antwort: vor
  #       der ersten keine Zeile. Gegenprobe vor dem Eintragen: `opacity-50`
  #       zurueck am gesperrten Eintrag und `img` aus der Tipp-Ausnahme -> genau
  #       die zwei zugehoerigen Tests rot, zurueckgedreht -> gruen. ~45 s.
  tests/sending-state-ui.spec.ts
  # EAA — GESPERRTER MENUE-EINTRAG AN DER TASTATUR (0 App Module.md 0.1.33).
  #       Bei einem gesperrten Eintrag IST die Aufschrift der Grund (P14,
  #       „Nur Gruender und Admins koennen Raeume anlegen"). Ein Eintrag, der nie
  #       scharf wird, wird in einem `role="menu"` nie vorgelesen — fuer Tastatur
  #       und Sprachausgabe war der Grund schlicht nicht da (R5). Mit der Maus
  #       faellt das nie auf. Geprueft am echten AppMenu: Pfeile halten auf ihm,
  #       Name = Grund, `aria-disabled` bleibt · Enter/Leertaste/Klick loesen
  #       nichts aus und lassen das Menue offen · scharf in `bg-surface-2` +
  #       Akzent-Ring, nie in der Akzent-Flaeche · Pos1/Ende und
  #       Anfangsbuchstabe ueber dieselbe Menge, mit der Tastatur geoeffnet steht
  #       der erste auch gesperrt scharf · die Maus hebt ihn ebenso hervor · Tab
  #       verlaesst das Menue. Gegenprobe am Auswahl-Feld (0.1.32): die gesperrte
  #       Moeglichkeit bleibt fuer Pfeile, Anfangsbuchstabe und Maus
  #       uebersprungen. Gegen kaputte Staende gefahren (danach zurueckgedreht)
  #       -> jeweils rot: gesperrte Eintraege wieder aus der Menge geworfen;
  #       erreichbar UND ausloesbar (beide Riegel raus); nur der Klick-Riegel
  #       in AppMenu raus; Enter auf gesperrt klappt zu; Akzent-Flaeche statt
  #       Anhebung; Ring weg; Anfangsbuchstabe ueber die gefilterte Menge;
  #       Pos1 ueber die gefilterte Menge; Maus ueberspringt gesperrt;
  #       Auswahl-Feld auf `reachable` (dort auch select-menu.spec rot).
  #       Ohne Browser-Anmeldung und ohne WebRTC -> ~55 s, deterministisch.
  tests/menu-locked-entry.spec.ts
  # EAA — Rand-Kontrast der Bedienelemente (0 App Module.md 0.1.2 →
  #       --line-strong). Ein Feld hebt sich vom Seitengrund weder durch seine
  #       Flaeche (1,04:1) noch durch seinen Rand ab, solange der Rand aus
  #       --line kommt (1,4:1 hell / 1,5:1 dunkel) — wer schlecht sieht, erkennt
  #       nicht, wo das Feld anfaengt und aufhoert. WCAG 1.4.11 verlangt fuer die
  #       Begrenzung eines Bedienelements 3:1; --line-strong sitzt auf dem
  #       knappsten Wert, der das haelt (50 %, hell 3,03:1 ueber --surface-2).
  #       Genau die „leise kaputt"-Klasse: die Zusicherung steht als Kommentar in
  #       theme.css, aber ein gesenkter Prozentwert oder ein `border-line` statt
  #       `border-line-strong` in einem der vier Bausteine sieht fuer den
  #       Sehenden unveraendert aus — nur wer schwache Augen hat, findet die
  #       Felder nicht mehr. Gemessen wird an den ECHT gerenderten Bausteinen
  #       (Eingabefeld 0.1.37, Auswahl-Feld 0.1.32, Zahlen-Feld 0.1.31, Dauer
  #       0.1.18), in beiden Erscheinungsbildern ueber allen drei Flaechen.
  #       Gegenprobe vor dem Eintragen: --line-strong zurueck auf 16 % → beide
  #       rot; auf 49 % (ein Punkt unter dem Wert) → hell rot, dunkel gruen (dort
  #       reichen 40 %); TextField zurueck auf `border-line` → beide rot;
  #       zurueckgedreht → gruen. Ohne Browser-Anmeldung und ohne WebRTC → ~4 s,
  #       deterministisch.
  tests/field-border-contrast.spec.ts
  # SCHRIFTFARBE DES HAUSES (0 App Module.md 0.1.42) — die Flaeche gehoert dem
  #       Nutzer, also auch die Aufschrift darauf. Gemessen wird die FARBE am
  #       Bildpunkt der echten Haus-Kachel, nicht der Klassen-Name: ein
  #       `text-white` neben einer Text-Rolle im selben Attribut sieht richtig
  #       aus und verliert trotzdem, weil ueber die Reihenfolge im ERZEUGTEN
  #       Stylesheet entschieden wird und nicht ueber die im class-Attribut —
  #       am JSX sieht man davon nichts. Geprueft in beiden Erscheinungsbildern
  #       (die Aufschrift darf NICHT mitkippen, der Grund darunter ist ein
  #       fester Mittelton), dazu der Bestandsschutz: ohne eigene Wahl bleibt
  #       die Kachel bei der Text-Rolle, sonst faerbt sich jedes Haus um, das
  #       die Einstellung nie angefasst hat. Gegenprobe vor dem Eintragen:
  #       Aufschrift-Klasse in `renderSpaceCard` entfernt → beide rot;
  #       zurueckgedreht → gruen. Ohne Anmeldung und ohne WebRTC → ~12 s.
  tests/space-text-color.spec.ts
  # HAUS-LOOK (0 App Module.md 0.1.54, 6.86) — die REICHWEITE, die kein Smoke
  #       sieht. Gemessen werden die Farb-Kanaele an `<html>` (dort sitzt das
  #       Erscheinungsbild): im Haus die des HAUSES, davor und danach die des
  #       NUTZERS. Der Rueckfall ist der eigentliche Grund fuer den Test —
  #       bliebe ein Kanal stehen, traegt ein Haus seine Farbe in die ganze
  #       uebrige App, sichtbar erst irgendwann spaeter und ohne Zusammenhang.
  #       Beide Auswege sind drin: „zurueck" (der Schirm bleibt stehen) UND der
  #       Modul-Wechsel (der Schirm wird abgebaut) — nur der zweite faellt auf
  #       das Aufraeumen beim Abbau zurueck. Dazu der Bestandsschutz (Haus ohne
  #       Look aendert nichts), Ebene 3 (das Mitglied schaltet ihn fuer sich ab)
  #       und der Weg des Gruenders (Schalter + Grundfarbe, Wirkung sofort).
  #       Gegenproben vor dem Eintragen: Aufraeumen beim Abbau raus → 1 rot
  #       (und NUR der Modul-Wechsel, der Zurueck-Weg bleibt gruen — genau
  #       darum steht er extra drin); Abschalter des Mitglieds ignoriert → 1
  #       rot; zurueckgedreht → gruen. Ohne Anmeldung und ohne WebRTC → ~12 s.
  tests/space-look.spec.ts
  # HAUS-STUFEN BEANTRAGEN (1156, Card 6.49) — der Schutz-Antrag waehlt eine
  #       MENGE statt eines Zielwerts, und was ueber der Obergrenze des Hauses
  #       liegt, ERSCHEINT GAR NICHT. Beides sieht kein Smoke: die Obergrenze
  #       rechnet der Server (dafuer gibt es `fsk-space-floor.smoke.mjs`), was
  #       davon ANGEBOTEN wird, entscheidet die Oberflaeche. Gemessen werden
  #       die angebotenen Stufen (0/6/12 an einem Zwoelfer-Haus, 16/18 nirgends
  #       — auch nicht als Satz), die Mehrfachwahl, der Sammel-Schalter („alle
  #       auf einmal"), der gesperrte Absende-Knopf ohne Wahl und der Rueckfall
  #       ohne Anker-Antwort (dann nur, was das Haus schon hat — „alle fuenf"
  #       boete in diesem Fenster einem Kind FSK 18 an, S10). Dazu EAA: 44 px,
  #       benannte Gruppe, Tastatur. Gegenprobe vor dem Eintragen: Angebot fest
  #       auf alle fuenf → 3 rot (darunter der S10-Rueckfall); zurueckgedreht →
  #       gruen. Ohne Anmeldung und ohne WebRTC → ~17 s.
  tests/space-fsk-antrag.spec.ts
  # KALENDER-FEED: DER ZUSTAND KOMMT VOM SERVER (1182, Card 5.54) — der
  #       Abschnitt „Externer Kalender-Feed" las seinen Zustand nur aus
  #       `sessionStorage`. Der endet mit dem Tab: in jedem neuen Tab und auf
  #       jedem anderen Geraet stand der Feed auf „aus" und zeigte
  #       „Aktivieren", obwohl er lief und die alte Adresse weiter auslieferte
  #       — der Gruender sah einen offenen Dauer-Lesezugang auf seinen
  #       Haus-Kalender nicht und kam an den Abschalt-Knopf nicht heran (S6).
  #       Kein Server-Smoke sieht das: der Endpoint war in Ordnung, die
  #       Oberflaeche fragte ihn nur nie. Geprueft wird darum genau das
  #       Aufklappen — es ruft GET und NIE POST (der POST LEGT bei fehlendem
  #       Token einen Feed AN, das ist die Falle), ein laufender Feed zeigt
  #       Adresse und Abschalt-Knopf ohne jeden Zwischenspeicher, und ist der
  #       Server nicht erreichbar, steht dort „wissen wir nicht" plus
  #       „Nochmal nachsehen" statt „aus" (P14, 44 px). Gegenprobe vor dem
  #       Eintragen (jedes Mal rot, dann zurueckgedreht): Lese-Effekt
  #       stillgelegt, Fehlschlag wieder als „aus" gezeigt, Aufklappen wieder
  #       auf den POST gelegt. Netz vollstaendig abgefangen, kein WebRTC → ~12 s.
  tests/caldav-feed-state.spec.ts
  # ZAHLEN-FELD OHNE NATIVE FORM (0 App Module.md 0.1.31) — der stille
  #       Zahlendreher beim Geld. Solange das Feld ein `<input type="number">`
  #       war, raeumte der BROWSER den getippten Wert auf, bevor der Baustein
  #       ihn sah: ob „2,50" eingebbar ist, entschied damit die Sprache des
  #       Browsers und nicht die eingestellte App-Sprache, die den Platzhalter
  #       „2,50" hinschreibt. Passte beides nicht zusammen, wurde aus „2,50"
  #       ein „250" — unter jeder Obergrenze durch und so gespeichert. Dazu
  #       verstellten Mausrad und Pfeiltasten den Wert bei Fokus, und die
  #       Geld-Boegen sind scrollbar. Am JSX sieht man von beidem nichts; nur
  #       der echt gerenderte Baustein zeigt es. Geprueft: kein `type="number"`
  #       und kein `spinbutton`, „2,50" bleibt 2,5 (der Testbrowser laeuft auf
  #       Englisch), Punkt und Komma gelten beide, ohne `decimal` kommt gar kein
  #       Trenner ins Feld, Rad und Pfeile aendern nichts, angezeigt wird im
  #       Trenner der App-Sprache (de „2,5" / en „2.5"), `min` >= 0 nimmt kein
  #       Minus, leer meldet `null`, dazu Name + Antipp-Groesse >= 44 px +
  #       sichtbarer Fokus. Ein zweiter Abschnitt prueft dasselbe am Dauer-Feld
  #       (0.1.18), das den Baustein einhaengt statt ein zweites Zahlen-Feld
  #       danebenzustellen: kein `type="number"`, Rad und Pfeile aendern nichts,
  #       die Flaeche ist wirklich `--surface-2` (daran haengt die engste
  #       Rand-Kontrast-Messung in 0.1.2), Einheiten-Wechsel deutet die Zahl neu
  #       (30 + Stunden = 30 Stunden), leeres Feld springt beim Verlassen auf den
  #       Mindestwert. Gegenprobe vor dem Eintragen: `type` zurueck auf `number`
  #       → 10 von 13 rot (darunter der Geld-Test und beide Rad-Tests);
  #       Trenner-Filter und Vorzeichen-Filter ausgehebelt → die zugehoerigen
  #       2 rot; `surface` weggelassen und der Einheiten-Wechsel auf die alte
  #       Einheit gerechnet → die zugehoerigen 2 rot; zurueckgedreht → gruen.
  #       Ohne Browser-Anmeldung und ohne WebRTC → ~18 s, deterministisch.
  tests/number-field.spec.ts
  # HILFE-VERWEIS, SPRUNG INS KAPITEL (0 App Module.md 0.1.34) — die Haelfte, die
  #       man am Code NICHT sieht. Der Verweis loest die dauersichtbaren
  #       Erklaer-Boxen ab; die Erklaerung steht nur noch in der Anleitung. Damit
  #       haengt alles daran, dass der Sprung im ECHTEN Aufbau sitzt: die
  #       Anleitung wird nachgeladen, die Hilfe-Seite reicht Datei und Kapitel
  #       erst beim Einhaengen weiter, und gesprungen werden darf genau einmal —
  #       nicht zu frueh (Text noch nicht da), nicht zu spaet (Auftrag schon
  #       abgeraeumt). Genau dort war die erste Fassung falsch: ein Aufraeumer
  #       brach den Sprung ab, den er ausloesen sollte. Beim Klicken sieht man
  #       davon nichts — die Seite geht auf, nur eben oben. Geprueft: Kapitel
  #       steht im Sichtfeld und der Anfang der Anleitung ist rausgescrollt, der
  #       Fokus sitzt auf der Ueberschrift (EAA), Verweis ohne Kapitel oeffnet
  #       oben, umbenanntes Kapitel fuehrt nicht ins Leere. Gegenprobe vor dem
  #       Eintragen: Sprung ausgebaut -> rot; Marken-Format geaendert -> rot;
  #       zurueckgedreht -> gruen. Ohne WebRTC -> ~12 s, deterministisch.
  tests/help-link-jump.spec.ts
  # MELDE-WEG der oeffentlichen Haus-Seite (1421, Card 6.103). DSA Art. 16
  #       verlangt fuer Hosting-Dienste ein Melde- und Abhilfeverfahren, OHNE
  #       Groessen-Ausnahme — die Ausnahme aus Art. 19 deckt Art. 19-28, nicht
  #       16-18. Bis 1421 hatte die Seite keines: kein Knopf, kein Hinweis, kein
  #       Wort. Die Zusicherung ist keine Server-Frage (die haengt in
  #       signaling-server/public-space-report.smoke.mjs), sondern eine des
  #       Bildschirms: ob der Weg wirklich DASTEHT, auch auf der fast leeren
  #       Seite, ob er ohne Konto geht und ob er bedienbar ist, sieht man erst
  #       im echten DOM. Gemessen wird darum auf einer Seite, auf der FAST
  #       NICHTS eingeschaltet ist — der Normalfall am ersten Tag und genau der
  #       Fall, in dem so ein Weg leicht verlorengeht.
  #       Geprueft: der Knopf steht da; kein Feld fragt nach dem Alter (R12);
  #       jedes Bedienelement ist benannt und hoch genug (R5); die Bestaetigung
  #       erscheint ERST, wenn die Meldung wirklich angekommen ist, sonst die
  #       Absage unter dem Knopf (P16); Grund und Text gehen wirklich raus.
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Fusszeile
  #       ausgebaut -> rot; Bestaetigung auch ohne Erfolg -> rot; Absende-Knopf
  #       nie gesperrt -> rot; Grund nicht mitgeschickt -> rot. 4 von 4
  #       gefangen. Gegen den heilen Stand 5 von 5 Laeufe gruen, ~7 s, kein
  #       WebRTC, deterministisch.
  tests/public-space-report.spec.ts
  # OEFFENTLICHE HAUS-SEITE nach Entwurf A (1421j, Card 6.102). Die
  #       Zusicherungen dieses Umbaus sind alle welche des BILDSCHIRMS, keine
  #       des Servers: ob ein ausgeschalteter Baustein wirklich nicht dasteht,
  #       ob eine fast leere Seite vollstaendig aussieht statt nach Baustelle,
  #       und ob am Datei-Siegel das HAUS steht und nicht ein Mensch. Am Server
  #       sieht man davon nichts — die Antwort ist in allen Faellen dieselbe.
  #       Bis 1421 standen dort vier Kacheln mit „0 oeffentlich"/„0 zum Laden"
  #       und ein fest verdrahtetes „wird noch nicht synchronisiert"; das konnte
  #       niemand abschalten, und genau der Zustand ist am ersten Tag der
  #       Normalfall. Im Siegel stand die GERAETE-Kennung des Gruenders unter
  #       dem Satz „Signiert vom Haus" — der einzige Mensch auf der ganzen Seite.
  #       Geprueft in beiden Zustaenden: fast leer -> GENAU EIN Abschnitt
  #       (Impressum), keine Reiter, keine Mitglieder-Zahl, kein Verweis auf
  #       einen Abschnitt, den es nicht gibt (P14); alles an -> feste
  #       Reihenfolge der acht Ueberschriften, AL-H-ID statt Geraete-Kennung,
  #       langer Text angerissen mit Zeichenzahl und aufklappbar.
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Mitglieder-Zahl
  #       immer -> rot; Siegel zeigt die Geraete-Kennung -> rot;
  #       Datenschutz-Verweis immer -> rot; langer Text nie angerissen -> rot;
  #       leerer Abschnitt trotzdem gerendert -> rot. 5 von 5 gefangen.
  #       Seit 1420am zusaetzlich die KUERZEL-ZEILE im Kopf: sie steht auf der
  #       eigenen Kuerzel-Adresse und faellt auf einer WURZEL-Domain weg. Dort
  #       zeigte sie dem Besucher eine ANDERE Adresse als die aufgerufene
  #       ("aregoland.eu/manoland" auf aregoland.de) und legte ein Kuerzel
  #       offen, das er nach unserer eigenen Zusage nie sieht (1420s). Beide
  #       Richtungen stehen drin — ohne den Gegenfall ginge auch ein Umbau
  #       durch, der die Zeile UEBERALL entfernt. Dazu der Fall, der beim Umbau
  #       leicht uebrig bleibt: ohne Mitglieder-Zahl UND ohne Kuerzel darf kein
  #       leerer Absatz stehenbleiben (gemessen am ELEMENT, nicht am Text).
  #       Gegenprobe: Zeile steht wieder immer -> 2 rot; Zeile ueberall weg ->
  #       1 rot; leerer Absatz bleibt -> 1 rot.
  #       Seit 1435 dazu die UMSATZSTEUER-UEBERSCHRIFT im Impressum: die
  #       haeufigste wahre Angabe eines kleinen Hauses ist eine VERNEINUNG
  #       („Kleinunternehmer nach § 19 UStG"), und unter „USt-IdNr." gelesen —
  #       einer Ueberschrift, die eine Nummer ankuendigt — stuende sie schief.
  #       Geprueft an der GERENDERTEN Form (die Feld-Ueberschriften stehen in
  #       Versalien): sonst haengt die Zusicherung an einer Zeichenkette, die im
  #       WERT ebenfalls vorkommt („…Umsatzsteuer-Identifikationsnummer") und
  #       ginge auch dann durch, wenn die Ueberschrift wieder „USt-IdNr." hiesse
  #       — genau so lief die erste Fassung gruen. Mitgeprueft: Vertretung und
  #       Register stehen da, die bis 1435 niemand eintragen konnte.
  #       Gegenprobe (1435), 3 Laeufe: Ueberschrift wieder „USt-IdNr." -> 3 von
  #       3 rot. Gegen den heilen Stand 3 von 3 gruen, ~14 s.
  #       Seit 1420ar der WEG ZU AREGOLANDS EIGENEN RECHTSSEITEN. Wer
  #       aregoland.eu/<kuerzel> besucht, ist auf UNSEREM Server; das Impressum
  #       des Hauses sagt ihm, wer das HAUS verantwortet — nicht, wer Aregoland
  #       betreibt. Bis dahin fuehrte von der Seite kein Weg dorthin: der
  #       einzige Verweis der Fusszeile sprang in den Datenschutz-BAUSTEIN des
  #       Hauses, und stand dort „Datenschutz kommt Bald.", las ein Besucher auf
  #       aregoland.de, Aregoland habe keine Datenschutzerklaerung (1420aq).
  #       Geprueft: beide Verweise stehen auf der FAST LEEREN Seite, ohne jeden
  #       Baustein (dort fehlten sie, und dort darf der Weg an keiner Bedingung
  #       haengen, die der Gruender in der Hand hat); kein Verweis-Name kommt
  #       doppelt vor und jeder sagt, WEM der Text gehoert („dieses Hauses" /
  #       „von Aregoland") — der Zusatz muss IM LINKTEXT stehen, weil eine
  #       Sprachausgabe Verweise auch einzeln und ausserhalb ihres Satzes
  #       vorliest (WCAG 2.4.4); die Ziele TRAGEN wirklich, gemessen durch
  #       Hingehen; Tap-Ziel 44 px (R5).
  #       Die Adressen werden dabei aus der SEITE gelesen statt im Test
  #       eingetippt — sonst faengt er einen Tippfehler im Verweis nicht.
  #       Und gemessen wird am INHALT der Zielseite, nicht am Status: faellt die
  #       eigene `location =` (bzw. der Eintrag in NGINX_STATISCHE_SEITEN beim
  #       Entwickeln), rutscht der Pfad in den Kuerzel-Rueckfall und antwortet
  #       mit 200 und der oeffentlichen Seite — ein Status-Check bliebe gruen,
  #       waehrend die Pflichtangabe weg ist.
  #       Gegenprobe (1420ar), je einzeln eingebaut: Plattform-Zeile haengt am
  #       Haus-Baustein -> 3 rot; Zeile ganz weg -> 4 rot; Haus-Verweis heisst
  #       wieder nur „Datenschutz" -> 1 rot; unser Verweis heisst nur
  #       „Datenschutz" -> 1 rot; Tippfehler im Ziel (/impressumm) -> 3 rot;
  #       Tap-Ziel (min-h-44) weg -> 1 rot. 6 von 6 gefangen.
  #       ACHTUNG beim Aendern: die Pruefung auf „genau ein Abschnitt" ist die
  #       tragende — eine Suche nach dem alten Wortlaut („0 zum Laden") fing den
  #       leeren Abschnitt NICHT, weil er den Text ja gar nicht mehr traegt
  #       (erste Fassung: 4 von 5). Gegen den heilen Stand 5 von 5 Laeufe gruen,
  #       ~17,7 s (17 Faelle), kein WebRTC, deterministisch.
  tests/public-space-seite.spec.ts
  # DIE FARBEN DER OEFFENTLICHEN SEITE (1436). Bis dahin stand die Seite fest im
  #       Hell-Theme: sie lud dieselben Farb-Rollen wie die App, aber niemand
  #       setzte die Klasse `.dark`/`.light` ans <html> — ohne sie greifen die
  #       Hell-Kanaele als Vorgabe, und heraus kam das weisse Blatt, das Aras
  #       gemeldet hat (1420ao). Genau das ist der Grund fuer den Eintrag: der
  #       Fehler ist LEISE. Kein Bau bricht ab, kein anderer Lauf wird rot, kein
  #       Server sieht etwas davon — die Seite sieht bloss nach nichts aus. Faellt
  #       das Kopf-Skript beim naechsten Aufraeumen heraus, faellt es wieder
  #       niemandem auf.
  #       Gemessen wird die ECHTE Seite ueber ihre eigene Adresse (`public.html`
  #       samt Kopf-Skript und `public-main.tsx`), nicht die Komponente an einem
  #       Einhaeng-Punkt in der App-Huelle: die Zusicherung entsteht VOR dem
  #       Rumpf, im Kopf des Dokuments. Wer sie in die App-Huelle mountet, misst
  #       deren Theme-Klasse und sieht davon nichts.
  #       Geprueft: der Kopf traegt `color-scheme: dark light` UND ein
  #       SYNCHRONES Skript (kein defer/async/module — sonst blitzt erst die
  #       helle Fassung auf, und das faellt bei schnellem Netz niemandem auf);
  #       die Skript-Datei antwortet wirklich mit JavaScript (bei Ausfall
  #       beantwortet nginx den Pfad mit dem SPA-Rueckfall, also HTML unter
  #       Status 200 — darum am Inhaltstyp gemessen, nicht am Status); dunkel ->
  #       dunkel, hell -> hell; kennt der Browser die Frage nicht -> dunkel wie
  #       die App; stellt der Besucher sein Geraet um, zieht die Seite mit (R5);
  #       jede Farbe der Seite kommt aus einer Theme-Variablen (P3) — verglichen
  #       gegen die zur Laufzeit eingesammelte Menge, nicht gegen ein
  #       Schreibweisen-Muster, denn Tailwinds eigene Palette ist seit v4
  #       ebenfalls OKLCH; und WCAG-AA in BEIDEN Fassungen.
  #       Der Kontrast wird zweigleisig gemessen, weil ein Verfahren allein
  #       falsch liegt: der Rumpf ueber die Vorfahren-Kette (Farben per 1x1-
  #       Canvas aufgeloest, halbdurchsichtige Flaechen komponiert), der KOPF an
  #       echten Bildpunkten. Seine wirksame Flaeche ist der Verlauf eines
  #       GESCHWISTERS (MediaScrim) und steht in keinem Vorfahren — die
  #       Vorfahren-Messung meldete dort 2,67:1, wo wirklich 5,23:1 stehen.
  #       Gemessen (dunkel / hell): schwaechste Textstelle im Rumpf 6,31 / 6,54
  #       gegen 4,5; Haus-Name im Kopf 5,23 / 10,79 gegen 3; Kopfzeile 7,49 /
  #       13,20 gegen 4,5; die zwei gedaempften Stellen darin (75 %) 5,03 /
  #       8,04 gegen 4,5 — der engste Fall der ganzen Seite und der Grund,
  #       warum der Kopf ueberhaupt Stelle fuer Stelle gemessen wird.
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Skript aus dem
  #       Kopf entfernt -> 6 von 9 rot; `color-scheme`-Angabe entfernt -> 1 rot;
  #       Skript mit `defer` -> 1 rot; nach `dark` statt `light` gefragt -> 5
  #       rot; Klasse gar nicht gesetzt -> 5 rot; Mitziehen beim Umstellen
  #       gekappt -> 1 rot; Trennpunkt im Kopf wieder gedaempft (`opacity-50`)
  #       -> 2 rot, und schon `opacity-60` -> 1 rot; harte Tailwind-Farbe
  #       (`bg-blue-600`) auf einer Karte -> 2 rot. 8 von 8 gefangen.
  #       ACHTUNG beim Kappen des Mitziehens: `addListener` ist der Rueckfall
  #       neben `addEventListener` — wer nur den einen Zweig ausbaut, laesst den
  #       anderen greifen und die Mutation laeuft gruen durch (genau so
  #       passiert, erste Zaehlung 7 von 8).
  #       Gegen den heilen Stand 5 von 5 Laeufe gruen, ~6 s, kein WebRTC, kein
  #       Signaling-Server (die Haus-Daten kommen aus der Leitung),
  #       deterministisch.
  tests/public-space-farben.spec.ts
  # WEBSEITE-SEKTION im Haus (1421k, Card 6.102) — die Gegenstelle zur Seite
  #       darueber: dort wird gemessen, was ANKOMMT, hier, wie ein Mensch
  #       entscheidet, was ueberhaupt hinausgeht. An dieser Stelle verlaesst
  #       Inhalt die Ende-zu-Ende-Verschluesselung, und die Zusicherungen sind
  #       alle welche des Bildschirms: am Server kommt in allen Faellen derselbe
  #       Aufruf an — oder eben keiner.
  #       Geprueft: bei frischer Adresse steht JEDER Schalter auf aus (P16);
  #       das Impressum hat ein Schloss mit Grund statt eines gesperrten
  #       Schalters (P14); der erste Druck OEFFNET NUR den Dialog und nennt
  #       Feld fuer Feld, was hinausgeht (S6) — es geht dabei nichts zum Server;
  #       Abbrechen schaltet nichts; erst der zweite Druck loest aus; beim
  #       Ausschalten steht die Wahrheit da („sofort weg", „nicht
  #       zurueckholen") und ausdruecklich NICHT „wieder privat" (S7); der
  #       Stand-Text zeigt den Inhalt, nicht die Moeglichkeit.
  #       Seit 1421u ausserdem die WARNUNG vor dem Ablauf: in den letzten 30
  #       Tagen (SITE_WARN_DAYS, die ausgelieferte Zahl — keine fuers Testen
  #       verkleinerte) steht dort, wie viele Tage bleiben, wann der Stichtag
  #       ist und was dann passiert („geht sie schlafen", ein halbes Jahr
  #       reserviert) — nie „geloescht"/„verloren" (S7); weit vor dem Ablauf
  #       steht dort KEINE Warnung; eine bereits abgelaufene, aber noch nicht
  #       schlafende Seite laesst sich weiter verlaengern (P14). Das ist die
  #       einzige Stelle, an der der Gruender es erfaehrt: der Server schickt
  #       nur einen inhaltsfreien Weckruf (Aras 1421u — informiert wird in der
  #       App, dort wo die Seite bestellt wird, nicht anderswo). Ohne diesen
  #       Zustand waere „Wir sagen Bescheid, bevor sie auslaeuft" ein Satz ohne
  #       Einloesung (P16).
  #       KEIN festes Datum im Test: die Laufzeit rechnet der Mount relativ zu
  #       jetzt. Fest eingetragen (frueher 24.12.2026) waere sie am 24.11.2026
  #       von selbst ins Warnfenster gerutscht und der Lauf rot geworden, ohne
  #       dass jemand Code angefasst hat.
  #       Seit 1435 dazu das BEARBEITEN-BLATT: bis dahin trug der Stift-Knopf
  #       an jeder Zeile einen Kommentar statt einer Handlung („das Blatt haengt
  #       der Aufrufer ein"), einen Prop dafuer gab es nie — ein Gruender konnte
  #       seine Bausteine an- und ausschalten, aber nie fuellen, und darum stand
  #       in der Tabelle kein einziger. Geprueft: JEDER Baustein mit eigenem
  #       Inhalt hat einen Stift und die drei reinen Schalter (Termine, Dateien,
  #       Kopfzeile) ausdruecklich KEINEN (R5/P14 — lieber kein Knopf als einer,
  #       der sich ankuendigt und schweigt); der Stift oeffnet wirklich etwas;
  #       das Impressum-Blatt kennt alle sechs Felder, heisst „Umsatzsteuer"
  #       statt „USt-IdNr." und ist aus dem Adress-Antrag vorgefuellt; was
  #       eingetragen wird, geht SIGNIERT hinaus und steht danach in der Zeile;
  #       eine fehlende Pflichtangabe steht am FELD und schickt nichts; ein
  #       leerer Baustein laesst sich nicht einschalten, der Schalter fuehrt ins
  #       Blatt (P16); erst nach dem Speichern fragt der S6-Dialog, und der
  #       frisch eingetragene Stand reist mit; einen laufenden Baustein leeren
  #       sagt VORHER, dass er ausgeht; ein ausgeschalteter Baustein zeigt
  #       trotzdem seinen Inhalt.
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Dialog
  #       uebersprungen -> rot; Feld-Liste weggelassen -> rot; Impressum
  #       bekommt einen Schalter -> rot; Ausschalt-Wahrheit beschoenigt -> rot;
  #       Stand-Text zeigt Moeglichkeiten -> rot. Fuer die Warnung nachgemessen
  #       (1421s), je 3 Laeufe: Warnung faellt ganz weg -> 3 von 3 rot;
  #       Warnfenster von 30 auf 300 Tage geweitet -> 3 von 3 rot; Stichtag und
  #       Folge aus dem Warntext gestrichen -> 3 von 3 rot. Fuer das Blatt
  #       nachgemessen (1435), je 3 Laeufe und je 3 von 3 rot: Stift wieder tot;
  #       Stift auch an den reinen Schaltern; leerer Baustein direkt
  #       einschaltbar; S6-Dialog nach dem Speichern uebersprungen; Einschalten
  #       ohne den frischen Stand; Zeile behauptet wieder Leere. Gegen den
  #       heilen Stand 3 von 3 Laeufe gruen, ~45 s fuer alle 29 Faelle, kein
  #       WebRTC, deterministisch.
  #       ACHTUNG beim Aendern des Helfers: er zieht den gespeicherten Stand NUR
  #       auf ausdrueckliches `nachladen()` nach. Zog er ihn synchron mit dem
  #       Abschicken, entstand das Fenster nie, in dem „Einschalten ohne den
  #       frischen Stand" lebt — in der App holt `onGeaendert` den Stand erst
  #       beim Server. Die Mutation lief so 3 von 3 Laeufen gruen durch.
  tests/website-section.spec.ts
  # EIGENE HAUS-ADRESSE — der WEG des Gruenders dorthin (1545aq, Card 6.111).
  #       Die Zusicherung ist hier NICHT „die Unterschrift stimmt", sondern
  #       „der Aufruf findet ueberhaupt statt".
  #       ANLASS: Der Server konnte seit 1545j alles — eine eigene Adresse
  #       eintragen, nachweisen, auflisten, abnehmen —, mit 177 gruenen
  #       Zusicherungen daneben. Trotzdem kam kein Gruender hin: `domain-claim`
  #       stand im GANZEN Baum in genau zwei Dateien, `signaling-server/
  #       server.js` und seinem eigenen Prueflauf. Kein Aufrufer in src/.
  #       Dieselbe Form war in demselben Deckblatt schon einmal da (1545q,
  #       site-activate), und beide Male wurde kein Lauf davon rot: die
  #       Server-Seite war gruen, und ihre Gruenfaerbung sagt ueber den Weg
  #       dorthin nichts. Ein Lauf, der bloss die Bibliotheksfunktion ruft,
  #       faengt es auch nicht — er waere gruen, wenn die Sektion sie nirgends
  #       anboete. Darum wird die ECHTE Sektion gemountet und wie von einem
  #       Menschen bedient: tippen, druecken, nachsehen was hinausging.
  #       GEPRUEFT je Weg (claim/verify/drop): der Aufruf geht wirklich hinaus;
  #       am gemeinten Haus (Kennung im PFAD, nicht nur im Rumpf — sonst trifft
  #       er am Ende ein anderes); genau die getippte Adresse steht im Rumpf;
  #       Unterschrift, Zeitstempel (ZAHL, <5 min) und Public-Key reisen mit;
  #       die Unterschrift traegt ueber
  #       `space-domain|<handlung>|<haus>|<adresse>|<geraet>|<zeit>` und NICHT
  #       ueber einem anderen String. Zwei Gegenproben schuetzen dabei wirklich
  #       etwas: dieselbe Unterschrift darf ueber einer ANDEREN Adresse und
  #       ueber einer ANDEREN Handlung nicht tragen — sonst schoebe ein
  #       Zwischenglied eine fremde Adresse unter oder machte aus einem
  #       Eintragen ein Entfernen. Dazu: vor dem Abnehmen kommt eine
  #       Rueckfrage, vor den beiden anderen nicht.
  #       UND DER ZWISCHENZUSTAND, um den es dem Auftrag ging: nachgewiesen ist
  #       NICHT im Netz (der Abgleich auf dem Wirt laeuft viertelstuendlich).
  #       Gemessen wird dafuer eine BEZIEHUNG, kein Wortlaut: DIESELBE Adresse
  #       zweimal gezeichnet, einmal ohne und einmal mit Zeile in der
  #       Adress-Liste des Hauses — ihr Satz muss sich aendern und danach dem
  #       einer wirklich stehenden gleichen. Dazu der Anker gegen ein
  #       VERTAUSCHEN der beiden Zustaende: eine wartende Adresse haengt an der
  #       Ruhe des Auftritts (sie kommt nicht, solange er ruht — P14), eine
  #       stehende nicht. Reine Ungleichheits-Pruefungen sind gegen ein
  #       Vertauschen blind, diese Zeile nicht (Mutant M8 unten).
  #       GESUCHT WIRD UEBER VERHALTEN, NICHT UEBER BESCHRIFTUNGEN: das Feld
  #       ueber `inputmode="url"` (das bestimmt die Tastatur auf dem Handy, ist
  #       also kein Name), der Knopf ueber seine WIRKUNG (der Reihe nach
  #       druecken, bis der gesuchte Weg hinausgeht). Ein Eintrag, der beim
  #       naechsten Umformulieren rot wird, wird weggeklickt statt gelesen.
  #       EINE FALLE, die zwei Anlaeufe gekostet hat: eine Rueckfrage bleibt
  #       nach dem Schliessen kurz im Dokument stehen (`data-state="closed"`,
  #       Ausblend-Bewegung), ihr Bestaetigen-Knopf ist dann aber folgenlos.
  #       Wer sie mitzaehlt, drueckt ins Leere und haelt das fuer „der Weg
  #       fehlt". Und eine zerstoerende Rueckfrage meldet sich als
  #       `alertdialog`, nicht als `dialog` (0.1.8) — wer nur nach `dialog`
  #       sucht, findet ausgerechnet die zerstoerenden nicht.
  #       GEMESSEN, gegen bb6f26a6 (App-Code) auf dem Bau-Server-Stand
  #       3b035405:
  #       - Auf der Laufzeit, auf der das Gate WIRKLICH laeuft (Bau-Server,
  #         Node v22.23.2): 16 von 16 Laeufen gruen = 208 Faelle, dazu 4
  #         Durchgaenge mit fuenffacher Wiederholung und 4 Arbeitern = 260
  #         Faelle. Zusammen 468 Faelle, 0 falsch-rot. ~38 s je Lauf.
  #       - Und rot kann er dort auch werden: mit ausgebautem Block 3 von 3
  #         Laeufen rot (12 von 13 Faellen). Ein Lauf, der auf dieser Maschine
  #         nicht rot werden KANN, sichert dort nichts zu.
  #       - Hier (AL, Node v22.22.1) 13 von 13 gruen, ~60 s.
  #       ZWOELF MUTANTEN, jeder einzeln gesetzt und zurueckgedreht, ELF rot:
  #       (1) der ganze Block weg -> 13 von 13 rot; (2) der Eintragen-Knopf ruft
  #       nichts auf -> 3; (3) kein Nachweisen-Knopf -> 3; (4) Abnehmen ohne
  #       Rueckfrage -> 1; (5) Unterschrift deckt die ADRESSE nicht -> 3;
  #       (6) sie deckt die HANDLUNG nicht -> 2; (7) wartend und stehend lesen
  #       sich gleich -> 1; (8) die beiden Zustaende VERTAUSCHT -> 1;
  #       (9) der Beleg zum Abschreiben fehlt -> 1; (10) er steht auch noch da,
  #       wenn die Adresse laengst im Netz ist -> 1; (11) die feste
  #       AL-H-ID-Adresse wird nicht mehr gezeigt -> 1.
  #       DER ZWOELFTE BLEIBT ABSICHTLICH GRUEN und ist der eigentliche Beleg
  #       fuer „haengt an Verhalten, nicht an Beschriftungen": Ueberschrift,
  #       Feld-Beschriftung, Platzhalter, ALLE Knopf-Aufschriften, aria-label
  #       und beide Zustands-Saetze durchgaengig umbenannt -> 13 von 13 weiter
  #       gruen. Waere er rot, gehoerte der Eintrag umgeschrieben, nicht ins
  #       Gate (1575c: ein Eintrag, der bei harmlosen Umbauten rot wird, wird
  #       weggeklickt statt gelesen).
  #       EIN ROTER LAUF IST OFFEN GEBLIEBEN, und das gehoert hierher statt in
  #       eine Fussnote: in der ERSTEN Messreihe auf dem Bau-Server fiel 1 von
  #       5 Laeufen um. Das war die Fassung mit FESTEN Wartezeiten, und die
  #       volle Ausgabe war nicht aufgehoben — der Fall ist also nicht
  #       diagnostiziert. Zwei Verdaechtige wurden danach gemessen und beide
  #       ausgeschlossen: Kaltstart (Dev-Server beendet, node_modules/.vite
  #       weggeworfen -> 3 von 3 gruen) und Parallelitaet (4 Arbeiter,
  #       dreifache Wiederholung -> 156 Faelle gruen). Zusammen 260 Faelle der
  #       alten Fassung mit 1 rot. Die festen Wartezeiten sind trotzdem
  #       gefallen — nicht als Heilung eines bewiesenen Befunds, sondern weil
  #       ein fester Schlaf eine Vorbedingung ist, die der Lauf sich selbst
  #       legt (er reicht auf einer langsamen Maschine nicht und wartet auf
  #       einer schnellen umsonst). Gewartet wird jetzt auf den ZUSTAND: die
  #       Sektion steht, die Auskunft ist geholt, jede erwartete Adresse hat
  #       ihre Zeile. Danach 0 rote in 468 Faellen. Wird er im Gate doch
  #       einmal rot, ist das die Stelle, an der zu suchen ist.
  tests/haus-eigene-adresse.spec.ts
  # DAS HAUS AUF DER WURZEL (1420, Card 6.106). `aregoland.de`, `.eu` und
  #       `.com` zeigen nicht mehr pauschal in die App, sondern das Haus, dessen
  #       Kuerzel in nginx steht (`$aregoland_wurzel_haus`). Damit haengt an
  #       diesem Weg das IMPRESSUM und die Datenschutz-Angabe — und das Haus
  #       darunter kann verschwinden: eine Haus-Adresse darf ruhen (1421l), ein
  #       Haus kann aus dem Verzeichnis fallen. Dann antwortet
  #       /public-space/<kuerzel> ohne Haus, und `PublicSpace` schriebe „Diese
  #       Seite existiert nicht" auf DREI Wurzel-Domains. Genau davor steht die
  #       zweite Frage in `rootSpaceSlug()`; sie sieht wie eine doppelte Abfrage
  #       aus und verschwindet ohne Prueflauf beim naechsten Aufraeumen.
  #       Am Server sieht man davon nichts: /public-root gibt in jedem Fall
  #       dieselbe Konfigurations-Zeile zurueck. Was daraus wird, entscheidet
  #       allein die Seite.
  #       Geprueft: ohne Eintrag bleibt die Wurzel die App und es wird NICHTS
  #       nachgeschlagen; ein eingetragenes lebendiges Haus wird gezeigt und
  #       genau die Adresse geholt, die `PublicSpace` gleich darauf selbst holt
  #       (Zwischenspeicher-Treffer statt zweitem Netzgang); ruhende Seite ->
  #       App; verschwundenes Haus (404) -> App; ein kaputter Eintrag wandert
  #       NICHT als Pfad in eine zweite Anfrage; Netzfehler -> App (P16).
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut:
  #       Lebendigkeits-Pruefung ganz weg -> 3 von 6 rot; Format-Pruefung des
  #       eingetragenen Werts weg -> 1 rot; Haus-Feld beim Nachschlagen
  #       ignoriert -> 1 rot; Netzfehler verschluckt und Kuerzel trotzdem
  #       genommen -> 1 rot. 4 von 4 Mutationen gefangen. Gegen den heilen Stand
  #       5 von 5 Laeufe gruen, ~4,5 s, kein WebRTC, kein Signaling-Server
  #       (fetch ist vorgetaeuscht), deterministisch.
  #       Seit 1420am haengt hier auch die WEG-ENTSCHEIDUNG (`seitenZiel`):
  #       welches Haus, und steht es auf der Wurzel? Der Einstieg reicht sie als
  #       Ganzes an PublicSpace weiter (`{...ziel}`), damit die `vonWurzel`-
  #       Flagge unterwegs nicht verlorengehen kann. Vorher konnte sie das: die
  #       Seiten-Spec mountet PublicSpace mit der Flagge DIREKT und misst nie,
  #       ob der Einstieg sie setzt — die Mutation "Einstieg reicht sie nicht
  #       durch" lief nachweislich GRUEN durch. Darum liegt die Entscheidung
  #       jetzt in public-root.ts und wird hier gemessen.
  #       Gegenprobe dazu: Wurzel wird nicht als Wurzel gemeldet -> 1 rot;
  #       Kuerzel-Pfad gilt faelschlich als Wurzel -> 1 rot.
  tests/wurzel-haus.spec.ts
  # DIE APP UNTERSCHREIBT IHRE ANTRAEGE (1420, Card 6.66). Anlass: Aras kam
  #       ueber die App nicht an eine oeffentliche Haus-Adresse und bekam
  #       „(signature_required)" (1420m). Ursache war ein Versionsversatz — der
  #       Server verlangt die Unterschrift seit 1422, seine App hatte den Stand
  #       noch nicht; das heilt sich mit dem naechsten OTA-Bundle von selbst.
  #       Was sich NICHT von selbst heilt, ist die Luecke daneben: geprueft war
  #       nur die SERVER-Haelfte (antrag-kennung.smoke.mjs baut seine Anfragen
  #       selbst). Ob die APP eine Unterschrift mitschickt — und ob sie ueber
  #       genau dem String liegt, den der Server nachrechnet — sah niemand.
  #       Faellt das beim naechsten Umbau heraus, bekaeme JEDER Gruender wieder
  #       Aras' Meldung, und kein Lauf wuerde rot.
  #       Alle DREI stehen zusammen, weil es derselbe Nachweis ist: der
  #       Adress-Antrag hat ihn mit 1422 vom Schutz-Antrag aus 1206 uebernommen,
  #       der FSK-Status-Abruf (`GET /fsk/status/:id`) mit 1266.
  #       Geprueft je Aufruf: Unterschrift ist da und nicht leer; Zeitstempel ist
  #       eine ZAHL (der Server weist `typeof !== 'number'` mit 401 ab) und
  #       hoechstens 5 min alt; der Public-Key reist mit (Aufrufer ohne offene
  #       WS-Verbindung); die Unterschrift traegt ueber
  #       `<praefix>|<space_id>|<gruender_id>|<timestamp>` — mit Gegenprobe, dass
  #       sie ueber einem ANDEREN String NICHT traegt (sonst misst die Pruefung
  #       nichts).
  #       1266: Der Status-Abruf ist der erste GET in der Reihe — dort reisen die
  #       vier Teile als Query-Parameter und die `space_id` im PFAD (von dort
  #       gelesen, sonst pruefte der Vergleich die Bindung ans Haus nicht). Der
  #       Zeitstempel ist deshalb TEXT und muss sich mit `Number()` in eine
  #       endliche Zahl aufloesen — dieselbe Frage, andere Form. Bricht seine
  #       Unterschrift, sieht der Gruender an seinem eigenen Haus weder den
  #       Erloeschen-Hinweis noch die Stufen-Menge, und das liest sich wie „der
  #       Server war halt nicht erreichbar".
  #       Gegenprobe vor dem Eintragen, je einzeln eingebaut: Unterschrift faellt
  #       aus dem Adress-Antrag heraus (genau Aras' Fehler) -> 2 von 4 rot;
  #       Zeitstempel faellt aus dem kanonischen String -> 1 rot; Zeitstempel als
  #       Text statt Zahl -> 1 rot; Public-Key nicht mitgeschickt -> 1 rot.
  #       Und dieselben drei am Status-Abruf (1266): Unterschrift faellt heraus
  #       -> 2 von 6 rot; Haus-Kennung faellt aus dem kanonischen String -> 1
  #       rot; Public-Key nicht mitgeschickt -> 1 rot. 7 von 7 gefangen.
  #       Gegen den heilen Stand 5 von 5 Laeufe gruen, ~20 s (mit dem dritten
  #       Aufruf von ~5,5 s herauf), kein WebRTC, kein Server (fetch ist
  #       vorgetaeuscht), deterministisch.
  tests/antrag-unterschrift.spec.ts
  # TERMIN-DAUER — erste Umsetzung von "Waehlen und Verwalten trennen"
  #       (0 App Module.md 0.1.32) am echten Termin-Formular. Die Dauer-Liste tat
  #       frueher beides gleichzeitig: an jeder Zeile ein Loeschen-Kreuz, unten
  #       ein Anlege-Feld. Ein Loeschen-Kreuz mitten in einer Auswahl trifft man
  #       beim Tippen versehentlich, und der Vorschlag ist still weg. Geprueft:
  #       eigene + eingebaute Vorschlaege stehen zur Wahl, die Wahl zieht die
  #       "Bis"-Zeit nach und wird so gespeichert, in der Liste steht NICHTS zum
  #       Loeschen/Anlegen, "Eigene Dauer" stellt nur diesen Termin ein, und eine
  #       spaeter gewaehlte Dauer schlaegt eine von Hand getippte Zeit.
  #       Gegenprobe vor dem Eintragen: das Leeren der getippten Zeit entfernt
  #       -> Test 6 rot; "Eigene Dauer" wieder dauerhaft speichern lassen ->
  #       Test 4 rot; beides zurueckgedreht -> gruen. Ohne Browser-Anmeldung und
  #       ohne WebRTC -> ~13 s, deterministisch.
  tests/event-duration.spec.ts
  # VERWALTUNGS-BLATT — die Sheet-Huelle EntityManagerSheet.tsx traegt SECHS
  #       Verwalter im Alltag (Termine, Aufgaben, Listen, Zeitbloecke,
  #       Geburtstage, Termin-Anfragen); geprueft wird sie am Zeitblock-Editor
  #       (5 Day Module.md 5.10). Anlass war Support #90: unten stand ein
  #       blauer "Fertig"-Knopf, der nur schliesst — er sah aus wie die
  #       Haupt-Aktion, wurde gedrueckt, und der Zeitblock wurde nie angelegt.
  #       Genau die "leise kaputt"-Klasse: am Bild sieht man einem Knopf nicht
  #       an, dass er nichts tut. Geprueft: kein beschrifteter Fuss-Knopf, der
  #       bloss schliesst (0 App Module.md 0.1.8), der Anlege-Weg klappt die Form
  #       wirklich auf und ihr Namensfeld traegt die SICHTBARE Beschriftung
  #       (0.1.37), und das X im Kopf hat Screenreader-Namen, 44x44 px (EAA) und
  #       loest per Enter aus (WCAG 2.1.1).
  #       Gegenprobe vor dem Eintragen: Fuss-Knopf "Fertig" wieder eingebaut ->
  #       Test 1 rot; Beschriftung des Namensfeldes entfernt -> Test 2 rot;
  #       Anlege-Form klappt nicht mehr auf -> Test 2 rot; 44-px-Mindestmass am X
  #       entfernt -> Test 3 rot; alles zurueckgedreht -> gruen. Ohne
  #       Browser-Anmeldung und ohne WebRTC -> ~5 s, deterministisch.
  #
  #       Stand vorher: die Datei lief in KEINEM Lauf mit und war dadurch still
  #       rot (der Anlege-Test suchte das Namensfeld noch am Platzhalter, den der
  #       0.1.37-Umbau zur echten Beschriftung gemacht hat). Genau der Grund, aus
  #       dem sie jetzt hier steht — ein Pruefwerkzeug, das nie scharf laeuft,
  #       verrottet.
  tests/time-block-editor.spec.ts
  # ERSATZ-BLOCK IM TAGESRASTER (5.10.3 + 5.2, Deckblatt 1064) — eine
  #       Zeitblock-Unterbrechung liess frueher nur ein Loch; jetzt darf dort ein
  #       anderer Block stehen ("ich habe meine Arbeitszeit pausiert weil ich
  #       Urlaub habe und da ist jetzt nichts", Aras). Das ist die leise Sorte:
  #       faellt die Aufloesung zurueck, stuerzt nichts ab und nichts wird rot —
  #       im Kalender steht an den Tagen bloss wieder nichts, und die Zeit ist
  #       gesperrt statt frei. Geprueft am echt gerenderten Raster: am
  #       Unterbrechungs-Tag traegt das Band Namen UND Farbe des Ersatzes, und
  #       zwar im FENSTER DES ORIGINALS (gemessen gegen die beiden Nachbar-Tage
  #       in derselben Ansicht — kaeme das Fenster vom Ersatz, waere das Band
  #       kuerzer und laege tiefer); seine Regeln gelten (der unterbrechbare
  #       Ersatz macht die Zeit anklickbar, die das nicht-unterbrechbare
  #       Original sperrt); und ohne Ersatz bleibt das Loch wie im Bestand.
  #       Gegenprobe vor dem Eintragen: den Ausnahmen-Filter der Tages-Ansicht
  #       auf den alten Stand zurueckgedreht (Block an Ausnahme-Tagen einfach
  #       weggefiltert) -> Test 1 und 2 rot; zurueckgedreht -> gruen.
  #       Ohne Browser-Anmeldung und ohne WebRTC -> ~9 s, deterministisch
  #       (feste Uhrzeit ueber page.clock, Bloecke geseedet).
  tests/time-block-substitute.spec.ts
  # ENTWUERFE IM ECHTEN BROWSER — die Haelfte von Support #91, die man am Code
  #       NICHT sieht: ob getippter Text einen Neuaufbau der Oberflaeche wirklich
  #       uebersteht. Faehrt den Ticket-Fall ab (tippen → App in den Hintergrund →
  #       Oberflaeche neu aufbauen → Text muss stehen) und den Fall, an dem der
  #       Entwurf frueher liegen blieb: schliesst derselbe Klick das Blatt, fasst
  #       React „Feld leeren" und „Blatt zu" zusammen und das Leeren kommt nie an
  #       — der abgeschickte Text stand beim naechsten Oeffnen wieder da.
  #       Gegenprobe vor dem Eintragen: Absenden wieder ueber den React-Zustand
  #       statt ueber clear() → genau dieser Test rot, zurueckgedreht → gruen.
  #       Ohne Browser-Anmeldung und ohne WebRTC → ~9 s, deterministisch.
  tests/draft-input.spec.ts
  # ZIEHEN & ABLEGEN — der Eigenbau-Baustein (ui/DragDrop.tsx) traegt die
  #       Reihenfolge der Startseiten-Kacheln, der Haus-Kacheln, der
  #       Wetter-Werte, der Zeitblöcke und der Kalender-Rangfolge. Bricht er,
  #       laesst sich nichts mehr umsortieren — und die Tastatur-Bedienung
  #       (WCAG 2.1.1) faellt lautlos weg, weil sie niemand von Hand testet.
  #       Genau die „leise kaputt"-Klasse. Ohne Browser-Anmeldung und ohne
  #       WebRTC → ~16 s, deterministisch.
  tests/drag-drop.spec.ts
  # BEWEGUNGEN — der Eigenbau-Baustein (ui/motion.tsx, seit 991b) traegt jedes
  #       Ein-/Ausblenden, Aufklappen und Ueberblenden der App: Dialoge, Blaetter,
  #       Toasts, Anruf-Overlay, Aufklapp-Bereiche. Bewegung ist die eine Sache,
  #       die man am Quelltext NICHT sieht — ob ein Element wirklich erst NACH
  #       seiner Ausblend-Bewegung verschwindet, entscheidet sich Bild fuer Bild
  #       im echten Browser. Und der Baustein traegt eine Falle, die gar nichts
  #       mit Bewegung zu tun hat: bleibt ein Kind stehen und aendert nur seinen
  #       Inhalt, muss es den FRISCHEN Inhalt zeigen. Genau das war beim Bauen
  #       kaputt (der Mikrofon-Knopf im Anruf blieb auf seiner alten
  #       Beschriftung) — ein stiller Fehler ohne jede Fehlermeldung.
  #       Gegenprobe vor dem Eintragen (je einzeln gebrochen, Rest heil, jedes
  #       Mal rot): Frisch-Render zurueckgedreht → „zeigt seinen frischen
  #       Inhalt" rot; das Warten aufs Ausblenden ausgebaut → „bleibt stehen,
  #       bis seine Bewegung durch ist" rot.
  #       Ohne Browser-Anmeldung und ohne WebRTC → ~11 s, deterministisch.
  tests/motion.spec.ts
  # REGLER — der Schieber-Baustein (Slider.tsx) ersetzt das native
  #       `<input type="range">` und uebernimmt damit alles, was der Browser
  #       sonst mitbrachte: Tastatur-Bedienung (WCAG 2.1.1), Rasten,
  #       Wert-Ansage, 44-px-Antippflaeche. Genau die „leise kaputt"-Klasse —
  #       am Bild sieht man einem Regler nicht an, dass die Pfeiltasten nichts
  #       mehr tun. Zusaetzlich eingeklagt: fortlaufend melden, aber erst am
  #       Ende festschreiben (sonst schreibt ein Daumen-Zug hundertmal in den
  #       Speicher). Gegenprobe vor dem Eintragen: Rasten ausgebaut → der
  #       Antipp-Test rot; beim Tastendruck statt beim Loslassen festgeschrieben
  #       → der Festschreib-Test rot; Sperre entfernt → der Gesperrt-Test rot;
  #       zurueckgedreht → alle neun gruen. Ohne Browser-Anmeldung und ohne
  #       WebRTC → ~13 s, deterministisch.
  tests/slider.spec.ts
  # UEBERTRAGUNGS-EINSTELLUNGEN (894, 0.36): zwischen der Oberflaeche und der
  #       Schleuse liegt nur die Ablage auf dem Geraet. Schreibt der Tempo-Regler
  #       dorthin nichts (oder das Falsche), sieht die Karte trotzdem richtig
  #       aus — der Nutzer stellt etwas ein, und es passiert nie etwas.
  #       Eingeklagt: der Regler schreibt einen echten Wert und erst beim
  #       Loslassen, „Unbegrenzt" nimmt den Deckel wirklich weg, der Vorrang
  #       landet unter der richtigen Kennung, die Vorgaben stimmen (Chat sofort,
  #       Sicherung hinten), und „Anruf" wird nirgends als Wahl angeboten — die
  #       Klasse gibt es nicht, ein Schalter dafuer waere ein leeres Versprechen.
  #       Gegenprobe vor dem Eintragen: onCommit des Reglers geleert -> der
  #       Speicher-Test rot; setTransferPriority weggelassen -> der Vorrang-Test
  #       rot; zurueckgedreht -> alle fuenf gruen. Kein Netz -> ~7 s.
  tests/transfer-settings.spec.ts
  # START — kommen Startseite und Dashboard ohne unbehandelten Fehler hoch. Genau
  # die „leise kaputt"-Klasse, gegen die dieses Gate gebaut ist: ein Absturz beim
  # Hochfahren faellt sonst erst auf, wenn eine Handy-Version draussen ist. Ohne
  # WebRTC → ~7 s, deterministisch. Aufgenommen auf CEO-Entscheid (784e/784f);
  # vorher stand die Datei nur da und log — bei 50 Seitenfehlern waere sie gruen
  # gewesen, Zusicherung hatte sie keine.
  #
  # Gegenprobe vor dem Eintragen: ein `throw` beim Start → beide Tests rot; ohne
  # → gruen. Ein `console.error` aus dem App-Quelltext macht inzwischen ebenfalls
  # rot: `esbuild.drop` haengt jetzt am Build (vite.config), der Dev-Server liefert
  # console also aus. Vorher galt der Drop fuer JEDE Umwandlung — auch die des
  # Dev-Servers — und verschluckte genau den Aufruf, gegen den hier gemessen wird.
  #
  # BEDINGUNG DES CEO (784f), beim Erweitern lesen: KNOWN_DEV_NOISE in der Spec
  # bleibt kurz, und jeder Eintrag traegt seinen Grund. Waechst die Liste, ist das
  # ein Zeichen, dass etwas anderes kaputt ist → Schritt an ceo, statt still
  # nachzutragen. Ein ECHTER Fehler wird nie per Ausnahmeliste stummgeschaltet —
  # er wird behoben (ein fehlender Server-Endpunkt gehoert per page.route bedient,
  # nicht ins Rauschen).
  #
  # ── DIE DRITTE SORTE ATTRAPPE (CEO-Entscheid 790e/790f) ────────────────────
  # Gilt fuer JEDEN Test dieser Liste, nicht nur fuer den drueber. Es gibt drei
  # Sorten: der Rauschen-Filter (verboten, siehe oben), die Attrappe fuer einen im
  # Dev FEHLENDEN Endpunkt (erlaubt, siehe oben) — und diese hier:
  #
  # 1. ERLAUBT — eine INFRASTRUKTUR-Antwort bedienen, an der die App haengt und
  #    deren Antwortzeit der Test nicht beherrscht (die Erreichbarkeits-Frage
  #    `/version`). Auch dann, wenn der Dev-Server sie durchaus beantwortet: sie
  #    ist nicht "fehlend", aber unter Last langsam — und dann waere das Gate rot,
  #    ohne dass an der App etwas falsch ist, und blockierte Deploys mit falschem
  #    Rot.
  # 2. NICHT ERLAUBT — eine Attrappe, die APP-Verhalten ersetzt oder eine
  #    Fehlermeldung schluckt. Der Unterschied ist die RICHTUNG: ein
  #    Rauschen-Filter macht den Test blind fuer einen echten Bruch, eine
  #    Infrastruktur-Attrappe nicht.
  # 3. PFLICHT-BELEG, sonst kommt die Attrappe NICHT ins Gate: per BRUCH-PROBE
  #    nachweisen, dass der Test die echten Brueche noch faengt — Quelltext kaputt
  #    machen, Test MUSS rot werden. Behaupten reicht nicht, messen. Beispiel
  #    (security-gate-574e, jedes Mal wie erwartet rot): Sperre greift beim
  #    Netzverlust nicht mehr; Erreichbarkeits-Frage auf eine Methode umgestellt,
  #    die der Server nicht bedient (live waere jeder Nutzer mit Schalter 1
  #    dauerhaft ausgesperrt); Server gilt immer als unerreichbar, Sperre hebt
  #    sich nie.
  # 4. Die Attrappe bedient NUR die Frage-Art (HTTP-Methode), die der echte Server
  #    auch bedient — `/version` kennt nur GET. Wer jede Methode mit 200 quittiert,
  #    macht genau den zweiten Bruch aus (3) unsichtbar; alles andere geht an den
  #    Dev-Server weiter und wird dort zum 404.
  # ───────────────────────────────────────────────────────────────────────────
  tests/console-errors.spec.ts
  # ANMELDEN — der Erst-Start, wie ihn ein FREMDER sieht (896, neu gefasst 1056m):
  # Datenschutz-Haken, ein Tipp auf die Tuer, drin. Aras hat den Weg selbst
  # durchgespielt und gekuerzt — „ein Nutzer darf reingehen aber eben mit FSK 0
  # Konto". Der Test haelt fest, dass der Weg kurz bleibt (kein Namensfeld, keine
  # Alters-Pillen), dass das Konto danach auf FSK 0 steht und der Mensch TROTZDEM
  # drin ist, und dass die Tuer-Auswahl nach einem Neustart nicht wiederkommt.
  # Er laeuft ueber die ECHTE App mit frischem Profil, nie ueber von Hand gesetzte
  # Schluessel — sonst pruefte er einen Zustand, den nur er selbst herstellt.
  # Gegenproben stehen im Kopf der Datei, dazu die Falle, die dabei auffiel: eine
  # Abwesenheits-Pruefung direkt nach `reload()` ist TRIVIAL erfuellt (leeres DOM)
  # und laesst kaputten Quelltext gruen durch. Ohne WebRTC → ~12 s.
  tests/onboarding-first-run.spec.ts
  # FSK-0-MAUER — der Ausgang (1056n). Seit jeder mit FSK 0 hereinkommt, stoesst er
  # irgendwann an die Mauer vor den sozialen Aktionen. Ohne Wegweiser waere das nur
  # die alte Sackgasse an spaeterer Stelle (Aras: „warten auf NICHTS, weil keiner
  # bekommt Info das da einer online ist"). Geprueft: an der Mauer steht ein Satz,
  # die eigene Kennung steht dabei, und der Knopf fuehrt WIRKLICH in den
  # Support-Chat — der Hilfe-Bereich darf fuer ein FSK-0-Konto also nicht zu sein.
  # Dazu die Gegenrichtung: der Hinweis verschwindet, sobald eine Stufe da ist.
  # Ohne WebRTC → ~10 s.
  tests/fsk0-wall-way-out.spec.ts
  # KONTAKT-TEILEN-LINK — dieselben Schranken wie jeder Kontakt-Weg (1563).
  # Der Link `https://aregoland.de/?qr=<payload>` traegt das volle Kontakt-Payload,
  # laeuft an keinem Server vorbei und landet ueber App.tsx im ContactLinkDialog.
  # Der fragte als EINZIGER Kontakt-Weg nur nach dem Kind-Hardlock; die Mauer ohne
  # Nachweis (isAccountUnverified) und „unter 16 nur vor Ort" (isInPersonContactOnly)
  # fehlten. Gemessen im Browser (Tester, 1563c): ein frisches Konto ohne jede Stufe
  # UND ein 12-jaehriges Kind-Konto nahmen darueber einen wildfremden Erwachsenen
  # auf — waehrend derselbe Mensch in derselben Minute unter „Kontakt hinzufuegen"
  # gar kein Eingabefeld mehr vorfand.
  #
  # Warum im Gate: Das ist Kinderschutz (R1, R4) an einem Weg, den von Hand
  # niemand faehrt — man muss sich den Link erst schicken lassen. Der Katalog
  # stuft „Kurzcode einloesen (getippt, durchgesagt, WEITERGEREICHT)" auf 16;
  # dass die drei Schranken an DIESER Stelle stehen, ist eine Eigenschaft, die
  # beim naechsten Umbau des Dialogs lautlos wegfallen kann.
  #
  # Neun Faelle, und die Gegenproben sind die Haelfte des Wertes: FSK 16 und 18
  # muessen weiterhin DURCHkommen, sonst greift der Riegel zu weit. Die drei
  # „Griff im Handler"-Faelle erreichen den Riegel im Code selbst (Stufe faellt bei
  # offenem Dialog) — einen gesperrten oder gar nicht vorhandenen Knopf kann
  # Playwright nicht druecken, sonst waere nur die Oberflaeche gemessen und
  # Katalog-Regel 2 („Ausblenden ist Hoeflichkeit, kein Schutz") gar nicht.
  #
  # Das Payload ist ECHT: es entsteht aus der Identitaet eines zuerst angelegten
  # Kontos, der Speicher wird danach geleert. Ein gebasteltes Schluessel-Paar fiele
  # schon an `isKeySelfCertifying` durch, und der Lauf waere gruen, ohne die
  # Schranke je beruehrt zu haben.
  #
  # Gemessen (nicht geschaetzt), gegen origin/main c2019b0e, Node 22.22.1:
  #   • `linkBlock` ohne die `wall`-Zeile        → 2 von 9 rot (Mauer-Satz; Handler „ohne Nachweis")
  #   • ohne die `inPerson`-Zeile                → 3 rot (beide FSK-12-Faelle; Handler „unter 16")
  #   • ohne die `child`-Zeile                   → 2 rot (Verwalter-Satz; Handler „Kind-Hardlock")
  #   • `linkBlock` immer 'inPerson'             → 7 rot (die Gegenproben 16/18 fallen zuerst)
  #   • nur der Griff im Handler raus, UI heil   → 3 rot (genau die drei Handler-Halte)
  #   • nur die UI-Sperre raus, Handler heil     → 4 rot (die vier Schirm-Halte)
  #   • VerifyWallNotice ohne `onOpenHelp`       → 1 rot (der Ausgang in den Support)
  #   • reine Umbenennung (linkBlock/block/grund
  #     durchgehend) → 0 rot, 9 von 9 GRUEN — der Lauf haengt an der Zusicherung,
  #     nicht an Namen.
  #   • heiler Stand → 0 von 4 Laeufen rot lokal, dazu 1 gruener Lauf auf dem
  #     Bau-Server (Node 22.23.2), wo dieses Gate laeuft.
  # Ohne WebRTC → 40 s auf dem Bau-Server gemessen (lokal ~2 min; neun Faelle,
  # jeder legt zwei eigene Konten an).
  tests/contact-link-fsk.spec.ts
  # GRUPPE ANLEGEN = STUFE 12, NICHT KIND-FLAG (1358). Der Katalog stuft „Gruppe
  # anlegen" auf 12 (`contact:group-create`); der Code fragte
  # `canCreateGroup = !isChildLocked()` — und das verlangt ein KIND-Konto auf
  # 0/6. Ein frisches Konto ohne jeden Nachweis traegt das Kind-Flag nie, lag
  # also auf Stufe 0 und durfte trotzdem Gruppen anlegen (Tester, 1354a).
  #
  # Warum im Gate: Das ist Kinderschutz (R1) an einer Stelle, die beim Umbauen
  # unsichtbar kippt — beide Ausdruecke lesen sich wie „ist das ein Kind?", nur
  # meint einer die STUFE und der andere ein Flag, das genau die gefaehrdete
  # Gruppe nicht traegt. Von Hand faellt das nie auf: wer mit seinem eigenen
  # FSK-18-Konto klickt, sieht in beiden Faellen dasselbe Menue.
  #
  # Gefahren wird der ECHTE Weg (frisches Konto anlegen → Kreis → Kopf-Menue),
  # nicht ein Pruefstand mit gesetztem Speicher: die Verwechslung steckt darin,
  # WELCHE Frage gestellt wird, nicht in einem Wert. Der Gegen-Anker „Kind
  # hinzufuegen" haelt fest, dass das Menue ueberhaupt steht — sonst waere
  # „Eintrag nicht da" auch bei einem gar nicht gerenderten Kreis gruen.
  #
  # Gemessen (nicht geschaetzt): Kind-Flag statt Stufe zurueckgebaut → 10 von 10
  # Laeufen rot; die Stufen-Frage (heute `groupAdmission`, 1730o) fest auf `false` → 10 von 10 rot;
  # heiler Stand → 0 von 20 Laeufen rot. Ohne WebRTC → ~7 s.
  tests/kreis-gruppe-fsk.spec.ts
  # DIE ANDERE HAELFTE DERSELBEN FRAGE (1587): BEITRAGEN IN EINER GRUPPE, DIE ES
  # SCHON GIBT, TRAEGT KEINE STUFE. Der Katalog stuft „Gruppe anlegen" (12) und
  # sonst nichts im Kreis — was der Kreis selbst mitbringt (Kinder-Bereich,
  # Taschengeld, Familien-Belohnung, Momente) bleibt ohne Stufe
  # (Doku/Rules/FSK-Levels.md → „Alltag, Kreis, Tagebuch"), und
  # gefragt wird beim ANLEGEN einer Gruppe (`groupAdmission`), nicht beim
  # Reden in einer, die schon da ist.
  #
  # Der Befund (Aras): „Warum Mia kann nicht in der Gruppe ein Moment teilen?" —
  # auf die Rueckfrage „Fehlt der Knopf". Der Eintrag darueber hat 1358 die Frage
  # `canCreateGroup` von `!isChildLocked()` auf FSK 12 umgestellt; richtig fuer
  # den Menue-Eintrag, fuer den es gebaut war, und im selben Zug fuer sieben
  # Knoepfe INNERHALB bestehender Gruppen mit umgestellt.
  #
  # WARUM BEIDE EINTRAEGE NEBENEINANDER STEHEN MUESSEN: sie ziehen dieselbe Linie
  # von entgegengesetzten Seiten. Der eine haelt fest, dass die Stufe wirkt; der
  # hier, dass sie nur DORT wirkt. Ein Eintrag allein laedt zur jeweils anderen
  # Uebertreibung ein — und genau die ist 1358a passiert, ohne dass etwas rot
  # wurde. Der Gegen-Anker im Lauf („Gruppe erstellen" bleibt unter 12 weg)
  # faellt darum rot, wenn jemand den Befund dadurch behebt, dass er die Stufe
  # ganz aus dem Kreis nimmt.
  #
  # Gemessen strukturell, nicht am Einzelfall: derselbe Aufbau zweimal, einmal
  # unter 12 und einmal darueber, beide Male dieselbe Gruppe, in der ich schon
  # einfaches Mitglied bin. Vor jedem Ablesen ein Anker, dass der Momente-Bereich
  # ueberhaupt rendert — sonst waere „Knopf weg" an einer zugeklappten Karte
  # trivial wahr.
  #
  # Gemessen (nicht geschaetzt), gegen origin/main 1b7cdfcf, auf dem Bau-Server
  # (Node v22.23.2), wo dieses Gate laeuft:
  #   • `canShare` zurueck auf die Stufe (der Fehler selbst) → 3 von 3 rot
  #     (Bau-Server) bzw. 2 von 2 rot lokal; stirbt am Halt „Unter 12: der Knopf
  #     muss GENAUSO dastehen".
  #   • nur die Pinnwand zurueck auf die Stufe → 1 rot, am Geschwister-Halt.
  #   • Menue-Eintrag ohne Stufe (Befund „behoben", indem die Stufe ganz faellt)
  #     → 1 rot, am Gegen-Anker.
  #   • `canContribute` fest auf `false` → 3 rot, an den drei Zusicherungs-Halten.
  #   • Aufbau schaltet den Momente-Bereich nicht ein → 4 rot, alle am ANKER
  #     (mit Grund), nicht an einer Zusicherung.
  #   • Aufbau macht mich zur Gruenderin statt zum Mitglied → 2 rot, an der
  #     Vorbedingung.
  #   • reine Umbenennung (canContribute/canCreateGroup/mayGroup durchgehend)
  #     → 0 rot, 4 von 4 GRUEN: der Lauf haengt an der Zusicherung, nicht an Namen.
  #   • heiler Stand → 0 von 12 Laeufen rot auf dem Bau-Server, 0 von 5 lokal.
  #
  # WAS DAZUGEHOERT, WEIL ES SONST DER NAECHSTE WIEDER SUCHT: mit kuerzeren
  # Fristen war 1 von 22 Bau-Server-Laeufen rot — der allererste, Sekunden
  # nachdem dort ein volles Gate die Maschine freigegeben hatte, und in 21
  # weiteren Laeufen (drei mit absichtlich kaltem Vite) nicht wiederholbar. Die
  # Ursache ist NICHT gefunden. Geaendert wurde darum nur die Geduld (60 s je
  # Fall, 20–30 s je Halt): ein Halt, der auf ein VORHANDENES Element wartet,
  # wird durch Warten nicht schwaecher — er loest sofort auf, und die Mutanten
  # oben fallen unveraendert. Wird der Eintrag hier je wieder rot ohne
  # Quelltext-Aenderung, faengt die Suche bei diesem Absatz an.
  # Ohne WebRTC → 18–20 s auf dem Bau-Server (lokal ~46 s).
  tests/kreis-moment-teilen.spec.ts
  # DER NORMALE EINSTIEG IN „FAMILIE & KINDER" IM KREIS (1596). Aras: „Drauf zu
  # kommen muss ich erst im Kreis unter Kind hinzufuegen gehen dann sehe ich die
  # Kinder Verwaltung." Gemessen war das genau so: aus der VERWALTER-Sicht fuehrte
  # kein Einstieg auf den Bildschirm `family` ohne Vorauswahl. Es gab drei —
  # `onManageChildren` (Kind aufgeschlagen), `onAddChild` (QR sofort auf) und
  # `onLinkGuardian` (ohne Vorauswahl, aber nur in der KIND-Sicht benutzt).
  #
  # WAS FESTGENAGELT WIRD, und es ist nicht „es gibt eine Zeile": DERSELBE
  # BILDSCHIRM, ZWEI ZUSTAENDE. Die neue Option muss die UEBERSICHT zeigen
  # (`settings.addChild` steht als KNOPF bereit), das Kopf-Menue weiterhin den QR
  # (derselbe Wortlaut als UEBERSCHRIFT ueber dem Code). Gefragt wird darum die
  # ROLLE und nicht der Text — ein Lauf am Wortlaut waere blind fuer genau die
  # Verwechslung, um die es geht.
  #
  # WARUM DER GEGEN-ANKER (Fall 3) DAZUGEHOERT: wer den Befund dadurch „behebt",
  # dass er das Kopf-Menue auf die Uebersicht umbiegt, hat den QR-Einstieg
  # GENOMMEN statt einen dazugelegt. Ohne diese Haelfte waere das gruen. Fall 4
  # haelt Aras' Ansage 609cu (Card 11.10): ohne verknuepftes Kind gibt es den
  # Kinder-Bereich nicht, also auch nicht seinen Einstieg — kein Leer-Zustand.
  #
  # ZWEI HALTE STEHEN BEWUSST NICHT DRIN, weil kein Mutant sie allein toeten
  # koennte: „kein Kind vorgewaehlt" (jede Vorauswahl toetet zuerst den
  # Seiten-Anker, der Titel ist dann der Kindername) und „der QR steht nicht
  # offen" (Knopf und QR schliessen einander aus). Ein Halt, den keiner toeten
  # kann, sieht geprueft aus, ohne es zu sein.
  #
  # GEMESSEN auf dem BAU-SERVER (Node v22.23.2), wo dieses Gate laeuft, auf
  # eigener Buehne statt im geteilten Checkout — waehrend eines Teils der Laeufe
  # lief dort ein echtes Gate:
  #   • heiler Stand gegen ae0beea0 → 9 von 9 gruen (21–24 s) bei load 6,0–9,8.
  #   • heiler Stand gegen 516b98dd (Stamm nach 1589, das `FamilyTab.tsx`
  #     angefasst hat — ein Modul, durch das dieser Lauf geht) → 7 von 7 gruen,
  #     davon 6 unter absichtlicher Last (8 Rechen-Schleifen auf 8 Kernen, load
  #     bis 11,0): unbelastet 19 s, unter Last 33–35 s.
  #   • In KEINEM dieser 16 Laeufe war ein Retry noetig (kein „flaky").
  # Mutanten, jeder vorher im Baum belegt und danach zurueckgedreht — an DEM
  # Stand nachgemessen, den 1589 hinterlassen hat:
  #   • Option ruft `onAddChild` (springt in den QR) → rot am Halt „Ohne
  #     Vorauswahl gehoert die Uebersicht auf den Schirm".
  #   • Kopf-Menue ruft `onOpenFamily` (der alte Weg ERSETZT statt ergaenzt) →
  #     rot in Fall 3, und zwar durch ALLE CI-Versuche: die Gate-Retries decken
  #     einen echten Bruch nicht zu.
  # Auf dem Arbeitsplatz zusaetzlich (gegen 270651d7, dort noch ohne 1589):
  # heiler Stand 10 von 10 gruen; sechs Mutanten, jeder an SEINEM Halt gestorben
  # (Option ausgebaut → Fall 1; Option ruft `onAddChild` → Fall 2, Uebersicht;
  # Option waehlt das erste Kind vor → Fall 2, Seiten-Anker; Kopf-Menue ruft
  # `onOpenFamily` → Fall 3; Option ausserhalb des Kinder-Bereichs → Fall 4);
  # REINE UMBENENNUNG, muss GRUEN bleiben: Prop `onOpenFamily` und der
  # Sprach-Schluessel durchgehend umbenannt → 4 von 4 gruen.
  #
  # WAS DER EINTRAG DAFUER FESTLEGT: den sichtbaren Seitennamen „Familie &
  # Kinder" (`settings.familyChildren`). Wird die Seite umbenannt, wird der Lauf
  # rot — richtig so, die Option traegt bewusst den Namen ihres Ziels; beides
  # zusammen umzubenennen ist dann ein Handgriff, kein Bruch.
  #
  # UND WARUM DER EINTRAG CI=1 BRAUCHT: der Lauf hatte auf dem Arbeitsplatz
  # einen echten Flatterer — 1 von 11 Laeufen rot, weil der erste Tipp in die
  # 0,18-s-Aufklapp-Bewegung des Kinder-Bereichs fiel und verlorenging
  # (nachgewiesen: Option danach unveraendert da, Seite noch der Kreis, kein
  # Nachlade-Merker, ZWEITER Tipp navigierte sofort). Behoben ist er im Lauf
  # selbst (`tippenBis` — Tippen wird wiederholt, bis die ZUSICHERUNG steht, nie
  # eine feste Wartezeit), nicht durch die Gate-Retries. Das Gate setzt CI=1
  # selbst (oben in dieser Datei); wer die Datei von Hand faehrt, braucht es
  # davor, sonst laeuft er mit NULL Retries und damit strenger als das Gate.
  # SEITHER IM ECHTEN GATE GRUEN MITGELAUFEN, nicht nur auf der Buehne — und das
  # ist die einzige Zahl, die den Lauf in der ECHTEN Gate-Verfassung misst:
  # Phase 2, zwei Arbeiter, neben rund 800 anderen Faellen.
  # Gemessen am 08.09.2026 (abends) an den Lauf-Logs selbst
  # (`forgejo-data/gitea/actions_log`, zstd — die API gibt dafuer 404), Fenster
  # ab 06.09. 17:00, und die Mengen gehen glatt auf:
  #   74 `core-flows-gate`-Laeufe (43 gruen, 31 rot) · in **42** Logs steht
  #   dieser Spec · **9** dieser Logs haben einen flaky-Block, KEINER nennt ihn
  #   darin · genau **1** hat eine echte Fehl-Zeile, und die gehoert nicht ihm
  #   (siehe unten). Die 32 Gate-Laeufe ohne ihn im Log loesen sich restlos auf:
  #   30 rote starben in Phase 0/1, 11363 lief vor dem Eintragen, und 11731
  #   startete zwei Minuten vor der Messung.
  #   • Wozu die Log-Ebene: die FARBE eines Laufs sagt nicht, ob dieser Test
  #     darin lief, und die zwei Mengen gehen weit auseinander (42 gegen 74) —
  #     die groessere ist die schmeichelhaftere. Faellt Phase 0 oder 1, kommt
  #     Phase 2 gar nicht mehr dran: so die roten Laeufe unmittelbar nach dem
  #     Eintragen (#114 `person-purge`/`purgePersonLocally` aus 1589, #115
  #     `sync-pot-registered.smoke.mjs`, #116 eslint in `demo-boot.ts`).
  #   • DER EINE ROTE LAUF, DER IHN ERREICHT HAT, ist der beste Beleg im ganzen
  #     Block: 11675 (08.09., auf `df96b4bd` — einem Commit, der an dieser Datei
  #     NUR Kommentare aendert) meldete **66 failed** und **1 flaky**. Dieser
  #     Spec lief darin als 422.–428. von 811 Faellen und steht in KEINEM der
  #     beiden. Der naechste Lauf war ohne Zutun wieder gruen — also eine
  #     Stoerung der Maschine, kein Code-Bruch. Er haelt damit nachweislich auch
  #     dann, wenn das Gate um ihn herum umfaellt; das kann keine Menge gruener
  #     Laeufe sagen. Wer so einen Beleg sucht, sucht also einen ROTEN Lauf, der
  #     den Eintrag erreicht hat, statt sich ueber dessen Fehlen zu freuen.
  #   • ZAEHL-FALLE dabei, an der zwei Messungen unabhaengig haengengeblieben
  #     sind: die nummerierte Liste am Ende zaehlt Fehlschlaege UND flaky
  #     DURCH. In 11675 stehen dort **67** Eintraege (hoechste Nummer 67) bei
  #     `66 failed` — die Differenz ist der eine flaky
  #     (`rotation-pending-card`), kein 67. Test. Eine Aufstellung je Datei aus
  #     dieser Liste ist damit KEINE Fehlschlag-Zaehlung; wer beides
  #     nebeneinanderlegt, hat zwei Mengen unter einer Zahl.
  #   • Ein Log kann den Namen nennen, OHNE den Test gefahren zu haben: 11380
  #     ist der `deploy`-Job, nicht das Gate. Verraten hat es die Gegenprobe —
  #     dort steht der Nachbar `kreis-moment-teilen` 0-mal statt 4-mal, waehrend
  #     in jedem echten Gate-Log beide 4-mal stehen. Wer zaehlt, filtert also
  #     nach JOB und nicht nach Dateiname.
  #   • Wer das nachmisst, sucht NICHT nach `[0-9]+ failed` — die Ausgabe
  #     enthaelt Zeilen wie „3 checks passed, 0 failed.", und das Muster faengt
  #     sie mit. Erst gemessen kam damit „34 von 35 rot" heraus, waehrend
  #     derselbe Lauf daneben `811 passed` meldete. Richtig ist
  #     `[1-9][0-9]* failed` bzw. `[1-9][0-9]* flaky`.
  #   • Und die Gegenprobe zum Nicht-Treffer gehoert dazu: dieselbe Extraktion
  #     findet in einem flaky-Abschnitt sehr wohl Namen (in 11377
  #     `al-id-section`, `app-lock-settings`) — „meiner nicht dabei" ist damit
  #     eine Messung und kein stummes Muster.
  #   • Einzelfall-Beleg am frischesten Stand: Lauf 11665 (09b2e899, `success`)
  #     nennt diesen Spec 4-mal im Log, genau wie den Nachbarn
  #     `kreis-moment-teilen`; ein erfundener Name 0-mal. Gesamt: 811 passed.
  # Ohne WebRTC, ohne Signaling → 19–24 s auf dem Bau-Server (lokal ~45 s).
  tests/kreis-familie-einstieg.spec.ts
  # STUFE BEIM ANMELDEN — die Hand-Freischaltung kommt beim ERSTEN Start an (1079).
  # Vorher brauchte sie zwei: der Server hebt die Stufe erst IM WS-Handshake, der
  # Boot-`/whoami` laeuft davor, und das `auth_ok` trug sie zwar mit, las sie aber
  # niemand. Der Test faehrt den echten Weg — eigener Signaling-Server als
  # Subprozess, Freischaltung ueber `AREGOLAND_ACCOUNT_FSK`, Server-Neustart auf
  # derselben DB als Deploy-Ersatz.
  #
  # Warum im Gate: Das ist Kinderschutz-Mechanik, und sie haengt an einer
  # REIHENFOLGE, die man beim Umbauen nicht sieht. Zwei Stellen kippen sie lautlos
  # — eine `/whoami`-Antwort, die spaeter eintrifft als das `auth_ok` (sie traegt
  # den Stand von VOR der Anmeldung), und `relockAfterGuardianLoss()`, das bei der
  # Freischaltung auf 18 im selben Paket zurueckstellt. Beides faellt im Alltag
  # nicht auf: es sieht aus wie „hat halt einen Moment gebraucht".
  #
  # Der Test bewacht darum BEIDE Richtungen. Dass eine Herabstufung weiter beim
  # ersten Start ankommt, ist der eigentliche Punkt (R1 — strenger ja, weicher
  # nie): der Schutz gegen ueberholte Antworten darf nur gegen Anhebungen greifen.
  # Gegenproben im Kopf der Datei, alle vier gefahren. Ohne WebRTC → ~30 s.
  tests/fsk-login-adoption.spec.ts
  # NAME AM QR — der einzige Ort, an dem ein fehlender Name den Menschen selbst
  # etwas angeht (1056u). Seit 1056m ist er keine Schranke mehr beim Erst-Start,
  # darf also fehlen; Ticket #89 sagt, warum das trotzdem zaehlt: „der Betroffene
  # merkt es selbst nie — bei IHM steht sein Name nirgends im Weg." Auf dem
  # Bildschirm, den er einem anderen hinhaelt, steht er sehr wohl im Weg. Geprueft
  # wird der ZUSTAND statt einer Ermahnung: ohne Namen steht dort die eigene
  # Nummer, antippbar, fuehrt ins Profil (44 px, vorlesbarer Name) — und mit Namen
  # ist alles wie vorher. Ohne WebRTC → ~11 s.
  tests/qr-name-nudge.spec.ts
  # KINDERSCHUTZ — der Verwalter-Schalter „Anrufe" auf der GERAETE-Seite: kommt die
  # Zustellung am Gate an, sperrt sie den ausgehenden 1:1-Anruf, und laesst sie
  # Erwachsene in Ruhe. Ohne WebRTC → ~10 s, deterministisch. Aufgenommen auf
  # CEO-Entscheid (784h/784i).
  #
  # Warum ausgerechnet die: diese Regel war schon einmal KOMPLETT tot, ohne dass es
  # jemandem auffiel — vier Geraete-Pruefungen lasen
  # `aregoland_child_settings.calls_enabled`, einen Schluessel, den im Client
  # niemand schrieb (Deckblatt 786). Kein Test haette das gemeldet; die drei, die es
  # gab, prueften selbstgebaute Objekt-Literale zurueck. Kinderschutz ist ein
  # Versprechen der App — das gehoert bewiesen, nicht behauptet.
  #
  # Gegenprobe vor dem Eintragen (Quelltext gebrochen, jedes Mal wie erwartet):
  # `calls`-Fall aus applyGuardianSetting raus (= genau der Zustand mit dem
  # Original-Fehler) → alle 5 rot; Gate in ChatScreen.initiateCall raus → gezielt
  # nur der 1:1-Test rot; lesen-aendern-schreiben in saveChildCallsEnabled gebrochen
  # → nur der Sammel-Objekt-Test rot.
  #
  # Die Spec setzt ueber den ECHTEN Zustellweg auf (applyGuardianSetting), nie per
  # Von-Hand-Seed des Schluessels — sonst pruefte sie einen Zustand, den nur sie
  # selbst herstellen kann, und haette die tote Verdrahtung nie bemerkt. Wer sie
  # anfasst: das muss so bleiben.
  #
  # Die SERVER-Haelfte (Weck-Ruf beidseitig, Haus-Beitritt) haengt in Phase 1 an
  # signaling-server/call-push-childsafety.smoke.mjs — hier steht bewusst nur der
  # Teil, den der Server nicht sehen KANN (1:1 ueber den Daten-Kanal).
  tests/child-call-guard.spec.ts
  # SICHERHEIT — Schalter 1 der Geraeteverlust-Schalter (kein Internet →
  # gesperrt): faellt das Netz weg, sperrt das Gate; ist der Server wieder
  # erreichbar, hebt es sich von selbst. Dazu die EAA-Grundlagen am Gate
  # (zugaenglicher Name, Live-Status). Ohne WebRTC → ~3 s, deterministisch.
  # Aufgenommen auf CEO-Entscheid (790b/790d).
  #
  # Warum ausgerechnet der: er war monatelang unbemerkt rot (Deckblatt 790) — er
  # stand in keinem Gate, also rief ihn niemand auf. Genau die Lage, in der eine
  # Sicherheits-Zusage still verrottet: „Geraet weg = kein Zugriff" ist ein
  # Versprechen der App, das gehoert bewiesen, nicht behauptet.
  #
  # Gegenprobe vor dem Eintragen (Quelltext gebrochen, jedes Mal wie erwartet):
  # `onOffline` in use-security-gate.ts entschaerft (Gate sperrt nie) → rot;
  # `isServerReachable` auf POST umgestellt (der echte Server bedient nur GET —
  # live bliebe jeder Nutzer mit Schalter 1 dauerhaft ausgesperrt) → rot;
  # `isServerReachable` fest auf false (Gate hebt sich nie) → rot; ein
  # `console.error` im Ablauf → rot.
  #
  # Wer die Spec anfasst, zwei Dinge muessen so bleiben, sonst ist das Gate unter
  # Last falsch rot: (1) „kein Internet" wird ueber navigator.onLine + die
  # online/offline-Ereignisse nachgestellt, NICHT ueber context.setOffline — das
  # Kappen des echten Netzes killt unter `vite dev` die dynamischen Modul-Importe
  # der App (ERR_INTERNET_DISCONNECTED auf .vite/deps/...), ein Dev-Artefakt, das
  # es im gebauten Stand nicht geben kann. (2) Gewartet wird auf den
  # Kontakt-Stempel, nie auf eine feste Frist.
  tests/security-gate-574e.spec.ts
  # S16 AM BEGLAUBIGUNGS-HINWEIS (1562): hinter einer Sperre steht er NICHT im
  #        Vorlese-Baum. Der `GuardianCertBanner` steht seit 1562 app-weit — und
  #        anders als seine beiden Nachbarn (Geraet-nicht-gelistet,
  #        Nachweis-fehlt, die nur ueber DIESES Geraet reden) sagt er etwas ueber
  #        eine BEZIEHUNG: „damit dein Kind …" verraet, dass dieser Mensch ein
  #        Kind hat. Gemessen: optisch deckte jede Sperre voll, im
  #        Zugaenglichkeits-Baum stand er trotzdem, und als `aria-live` wurde er
  #        dort ANGESAGT — auf einem Geraet, das niemand entsperrt hat. Er
  #        entsteht dort sogar WAEHREND der Sperre (ein Zweitgeraet kommt dazu,
  #        waehrend das Geraet in der Tasche liegt).
  #        WARUM EIN EIGENER LAUF UND NICHT DIE FORM DER NACHBARN: alle vier
  #        bestehenden Sperr-Laeufe (lock-screen, lock-emergency,
  #        unlock-secret-ui, app-lock-settings) und device-unlisted-banner
  #        montieren ihre Komponente EINZELN in einen Test-Wirt — die App bootet
  #        dort nicht, es gibt keine Sperre, die Zusicherung liesse sich nicht
  #        einmal stellen. Und lock-screen.spec.ts prueft den TABULATOR: der
  #        kommt gemessen NICHT an den Knopf heran, waehrend der Vorlese-Baum ihn
  #        trug. Das bestehende Netz misst also genau die Ebene, die durchgeht.
  #        `ariaSnapshot` kam vor diesem Lauf in NULL aller tests/*.spec.ts vor.
  #        KEINE QUELLTEXT-PRUEFUNG: der Lauf liest keine Zeile App.tsx, haengt
  #        an keinem Bezeichner und an keiner JSX-Form — er fragt das Ergebnis im
  #        Browser. Ein Umbau, der die Zusage haelt, macht ihn nicht rot.
  #        VORBEDINGUNG OBENAN: ohne Sperre MUSS der Hinweis im Baum stehen.
  #        Ohne die Zeile waere jede Abwesenheits-Pruefung darunter trivial wahr —
  #        ein Aufbau, der den Hinweis gar nicht erzeugt, besteht sie alle.
  #        UND JEDER HALT HAT EINEN ANKER — das ist die Lehre aus 1562at und
  #        nicht Kosmetik. Die erste Fassung wartete 2000 ms fest; gemessen
  #        blieben damit mit AUSGEBAUTEM Riegel, der rot werden MUSSTE, 16 von
  #        30 Laeufen gruen, und bei jedem Fehlgriff war der Vorlese-Baum 33
  #        Zeichen lang: die Pruefung lief gegen eine leere Seite. Unter
  #        CPU-Bremse ab 3x fing sie in keinem Lauf mehr. Die Schadensrichtung
  #        ist die stille — zu frueh gemessen heisst bei einer
  #        Abwesenheits-Pruefung „bestanden", und ein leer bestandener Lauf wird
  #        von `retries` und `--last-failed` nie wieder angesehen.
  #        Jetzt steht vor JEDEM Ablesen die Sperre selbst als sichtbarer
  #        Zustand. Ist sie da, hat React gezeichnet und den Riegel ausgewertet;
  #        fehlt sie, wird der Lauf ROT statt still gruen. Gleiche Bauform wie
  #        `security-gate-574e.spec.ts`, gleiche Haltung wie
  #        `tests/fixed-wait-guard.mjs`.
  #        VERLAESSLICHKEIT — gemessen gegen 3250b35d, mit der ANKER-Fassung:
  #          heiler Baum          8 von 8 gruen ohne Bremse, 4 von 4 bei 6x
  #                               (12 Laeufe, kein falsches Rot)
  #          Riegel ganz heraus   10 von 10 rot ohne Bremse, 4 von 4 bei 4x,
  #                               4 von 4 bei 6x — 18 von 18
  #          auf `appLocked` verengt (genau das, was `isAppLockedNow()`
  #                               geliefert haette)  4 von 4 rot, an der
  #                               SELBST-Sperre
  #          nur der Gate-Term heraus                4 von 4 rot, am
  #                               SICHERHEITS-Gate
  #        Zum Vergleich dieselben Mutanten auf der 2000-ms-Fassung: „Riegel
  #        heraus" 14 von 30 rot ohne Bremse und 0 von 4 bei 4x wie bei 6x.
  #        Die zwei letzten Mutanten sind die, die einzeln belegen, dass Halt 2
  #        und Halt 3 wirklich messen — vorher starb jeder Mutant am ERSTEN Halt,
  #        und der Gate-Halt war in keinem Lauf je gefahren.
  #        Jeder Mutant vor dem Ablesen seines Ergebnisses im Baum nachgewiesen.
  #        NACHFAHRBAR: `CERT_HINT_CPU_THROTTLE=6 npx playwright test
  #        tests/cert-hint-locked.spec.ts` bremst den Zeichen-Faden wie oben.
  #        WO ER KIPPT — und die Antwort ist der eigentliche Gewinn des
  #        Anker-Umbaus. Gemessen vom Tester (1562ay); 12x und 16x habe ich
  #        selbst nachgefahren, 20x ist seine Zahl. Bremse 12x noch gruen
  #        (1,3 min je Lauf), 16x und 20x rot — und zwar JEDES Mal an der
  #        VORBEDINGUNG, nie an einem Halt. Das ist die Zusicherung
  #        „Vorbedingung: ohne Sperre steht der Hinweis im Vorlese-Baum" —
  #        benannt statt mit Zeilennummer, denn die Nummer waere die einzige
  #        Haelfte, die von allein falsch wird.
  #        Bindend ist damit der Anker-Timeout (20 s), nicht das
  #        Test-Budget (120 s). Auf der 2000-ms-Fassung war es UMGEKEHRT: die
  #        Vorbedingung hatte ihr eigenes Fenster und blieb gruen, waehrend die
  #        Halte darunter blind gegen eine leere Seite liefen. Jetzt tragen alle
  #        vier Ablesungen denselben Anker-Typ, und der Hinweis ist der
  #        schwerste davon — er verlangt mehr gezeichnete App als ein
  #        Sperr-Schirm. Der Lauf wird also LAUT rot, bevor ein Halt still
  #        bestehen kann. Dass die Reihenfolge daran haengt, ist ABGELEITET,
  #        nicht als Bauform nachgewiesen; zwischen 12x und 16x ist nicht feiner
  #        aufgeloest.
  #        UND WAS DIE ZAHL NICHT SAGT: die Bremse ist nicht die Gate-Last. Sie
  #        bremst den Zeichen-Faden der Seite, nicht Vite und nicht das Netz —
  #        eine wirklich belastete Maschine bremst beides. „Kippt bei 16x" heisst
  #        also NICHT „haelt eine 16x belastete Bau-Maschine aus". Auf der
  #        Gate-Maschine gilt zudem `workers: 2` und `retries: 2` bei Bremse 0,
  #        eine Verfassung, die keiner von uns gefahren hat.
  #        EINMAL GESEHEN, NICHT REPRODUZIERBAR: der Tester hatte eine Serie, in
  #        der der HEILE Baum bei 6x 11 von 12 rot wurde — gestorben an Zeile
  #        203, dem GATE-Halt, also nach bestandener Vorbedingung. Er hat den
  #        Befund selbst zurueckgezogen: drei Bedingungen einzeln durchprobiert
  #        (warmer Dev-Server, kalt gestarteter, 6 parallele Arbeiter) — 14
  #        Laeufe gruen in Folge, und jedes Rot, das heute herstellbar ist,
  #        stirbt an 168 statt an 203. Steht hier, damit ein Flackern an genau
  #        dieser Stelle nicht als neu gilt: es waere dann das zweite Mal.
  #        DREI von vier Sperren gefahren (PIN, Selbst-Sperre, Sicherheits-Gate).
  #        Die GERAETE-Sperre ist unter `vite dev` nicht herstellbar: ihr
  #        Netz-Riegel kappt fetch/WebSocket, und der Dev-Server laedt seine
  #        Bildschirm-Stuecke ueber genau dieses Netz nach — die App stirbt beim
  #        Aufbau statt zu sperren (fuenf Anlaeufe, 1562ao). Sie steht im Riegel
  #        als erster Term derselben Oder-Kette; dass sie darin steht, ist
  #        ablesbar, nicht gemessen. Steht so im Kopf der Datei.
  tests/cert-hint-locked.spec.ts
  # MELDE-BEREICH DES BEGLAUBIGUNGS-HINWEISES — bleibt er beim Erscheinen
  #        DERSELBE DOM-Knoten (1657g)? `GuardianCertBanner` laesst seit 1657a
  #        einen leeren `role="status"`-Bereich stehen; der Grund ist **R5**:
  #        eine Sprachausgabe liest eine Live-Region nur vor, wenn sich deren
  #        INHALT aendert, waehrend sie schon im Baum steht. Seit 1657 ist das
  #        Erscheinen mitten in der Sitzung der Regelfall (jemand kommt in einen
  #        Kreis), nicht die Ausnahme.
  #        DER GRIFF HING AN EINER ZWEITEN, LEISEREN BEDINGUNG: `role`/`aria-live`
  #        muessen in BEIDEN Render-Zweigen am OBERSTEN Element stehen. React
  #        gleicht nach Typ und Position ab — beide Zweige geben ein `div` an
  #        derselben Stelle, der Knoten wird also weiterverwendet. Trug der
  #        gefuellte Zweig die Rolle erst am KIND, verlor der wiederverwendete
  #        Knoten sie, und die Region mit dem Text war ein NEUER Knoten, der mit
  #        seinem Text hereinkam — genau die Lage, gegen die der Griff gebaut
  #        ist. Gemessen im Browser (Pruefer, 1657g): markierter Knoten nachher
  #        `role=null`, `aria-live=null`, ganzer Hinweis-Text. Der Griff stand da
  #        und tat nichts.
  #        WARUM EIN EIGENER LAUF UND KEINE ZEILE IN EINEM ALTEN — keiner der
  #        bestehenden kann es sehen: `space-anchor-notice` fragt, OB eine
  #        Statusregion mit `aria-live` da ist (wahr auch bei einem frisch
  #        entstandenen Knoten, also genau im kaputten Fall); `cert-hint-locked`
  #        liest TEXT hinter einer Sperre (**S16**); die `*.mount`-Laeufe der
  #        Nachbar-Banner rendern EINEN Zustand, ein UEBERGANG kommt darin nicht
  #        vor. Knoten-IDENTITAET ueber den Uebergang fragte niemand.
  #        JEDER HALT HAT EINEN ANKER, und hier ist das keine Foermlichkeit: die
  #        Zusicherung waere an einer leeren Seite trivial wahr („kein Knoten hat
  #        die Marke verloren" stimmt ohne jeden Knoten). Erst muss der leere
  #        Bereich WIRKLICH markiert sein, dann muss der Text WIRKLICH dastehen.
  #        Dieselbe Bauform und derselbe Grund wie beim Nachbarn (1562at).
  #        VERLAESSLICHKEIT — gemessen gegen 0f4c7d81, jeder Mutant vorher im
  #        Baum nachgewiesen, jeder an SEINEM Halt:
  #          heiler Baum                                  3 von 3 gruen
  #          Rolle wieder ans KIND (der gemessene Stand)  3 von 3 rot, an der
  #                                                        Haupt-Zusicherung
  #          leerer Zweig rendert wieder `null`           rot, an ANKER 1
  #          `aria-live` faellt weg                       rot, an der
  #                                                        aria-live-Zeile
  #        UND EINER, DER GRUEN BLEIBEN MUSS: nur die Gestaltung geaendert
  #        (`px-3 pt-3` -> `px-4 pt-4 pb-1`, `max-w-2xl` -> `max-w-3xl`) — 3 von
  #        3 gruen. Der Lauf haengt also an der Zusage, nicht an Klassennamen und
  #        nicht an einer JSX-Form; er liest keine Zeile Quelltext.
  #        WAS ER NICHT MISST: was eine echte Sprachausgabe daraus macht. Hier
  #        ist keine. Gemessen ist der DOM-Zustand — die Voraussetzung, an der
  #        der Griff haengt. Dieselbe Grenze wie beim Nachbarn.
  #        GRUEN GESEHEN, WO DAS GATE LAEUFT: auf dem Bau-Server (Node v22.23.2,
  #        Basis df96b4bd) gruen in 9,7 s — und dort auch die Gegenprobe: der
  #        Mutant „Rolle wieder ans Kind" wird auf DERSELBEN Laufzeit rot, mit
  #        derselben Meldung. Ein Gruen, das dort nicht rot werden kann, belegt
  #        nichts.
  #        WIE DAS GEMESSEN WURDE, weil der erste Versuch teuer war: NICHT mit
  #        `cp -a` des Baums — das zieht die verschachtelten `node_modules` von
  #        `daemon`/`docs`/`signaling-server` mit, 19 G, und der Bau-Server lief
  #        dabei auf 100 % Platte. Das Rot, das dabei herauskam, war ein Geist
  #        des Aufbaus (`ENOSPC`), kein Befund. Richtig ist ein `git worktree`
  #        aus `/root/Aregoland` (100 M) mit `node_modules` als Symlink, die
  #        geaenderten Dateien per `scp` darauf, danach `git worktree remove`.
  tests/cert-hint-live-region.spec.ts
  # ANSAGE-BEREICH (1745y, Card 0.1.64) — `LiveRegion` haelt die Live-Region,
  #        in der eine Ansage mitten in der Sitzung erscheint. Eine Sprachausgabe
  #        liest sie nur vor, wenn sich ihr INHALT aendert, waehrend sie schon im
  #        Baum steht (**R5**). Der Rahmen ist EIN Baustein fuer viele
  #        Aufrufstellen — faellt seine Zusage, schweigen sie alle, und keiner
  #        ihrer eigenen Laeufe sieht es (**S12**). Gefahren werden fuenf Formen
  #        von leer nach gefuellt, ohne Neu-Mounten: `&&` mit StatusCard, ein
  #        selbstgebauter Kasten mit Abstands-Klasse, ein Kind, das selbst `null`
  #        rendert und von allein umspringt, `assertive`, und die echte
  #        Aufrufstelle `SpaceAnchorFailureNotice` ueber ihren echten Weg.
  #        Gefragt: derselbe Knoten, Rolle und `aria-live` behalten, leer aus dem
  #        Fluss (`sr-only`), gefuellt im Fluss.
  #        EICHUNG IN BEIDE RICHTUNGEN: Bauform A ohne Rahmen
  #        (`{x && <div role="status">}`) MUSS als neuer Knoten erkannt werden —
  #        eigener Test, sonst beweist das Gruen nichts.
  #        VERLAESSLICHKEIT, gemessen am Arbeitsordner 1745 auf b51f1e65:
  #          heiler Baum                               6 von 6 gruen
  #          `empty:sr-only` entfernt                  5 rot, am sr-only-Halt
  #          Rolle ans Kind, wenn gefuellt (Bauform C) 5 rot, an „derselbe Knoten"
  #          `aria-live` entfernt                      5 rot, am aria-live-Halt
  #        Die Eichung bleibt in allen drei gruen — sie haengt nicht am Rahmen.
  #        STAPEL (1745c): ein LEERER Bereich als letztes Kind einer
  #        `space-y-*`-Spalte darf keine Luecke reissen — Tailwind 4 setzt den
  #        Stapel-Rand unter jedes Kind ausser dem letzten, die Regel in
  #        `tailwind.css` nimmt ihn weg. Geeicht in beide Richtungen: Regel
  #        entfernt → rot („keine Luecke"), Regel mit `!important` → rot
  #        („eigener Rand bleibt"). Heil gruen.
  #        WAS ER NICHT MISST: ob eine Aufrufstelle den Rahmen benutzt (1745d),
  #        und was eine echte Sprachausgabe daraus macht.
  tests/live-region.spec.ts
  # ANRUF-ANSAGE (1745at, Card 0.1.64 / 4.90) — ein Anruf wird angesagt, auch
  #        wenn das Anruf-Fenster erst mit ihm erscheint. `CallOverlay` meldet
  #        seinen Zustand an `CallAnnouncer`, der in `App.tsx` steht, bevor ein
  #        Anruf beginnt. Gefragt an der WIRKUNG: steht der Anruf-Text in einer
  #        Live-Region, die VOR dem Anruf markiert wurde? Eingehend dringend mit
  #        Name, ausgehend hoeflich ohne, nach dem Anruf leer; S16 hinter der
  #        Sperre mit Schalter aus (kein Name) und an (Name).
  #        EICHUNG: ohne Ansager (der Stand vor 1745at) muss dieselbe Messung
  #        „nicht angesagt" sagen — tut sie.
  #        VERLAESSLICHKEIT, gemessen im Arbeitsordner 1745 auf e323dbc2:
  #          heiler Baum                               5 von 5 gruen
  #          Fenster meldet nicht                      4 rot, am Ansage-Halt
  #          Namens-Riegel am Ansager weg              1 rot, „aber ohne Namen"
  #          Zurueckziehen beim Aushaengen weg         1 rot, „keine alte Ansage"
  #        GRUPPENANRUF (1745ay): `SpaceCallOverlay` meldet ueber denselben Weg —
  #        Beitreten, im Anruf, Verlassen hoeflich mit Gruppenname; S16 fuer den
  #        Gruppennamen (Schalter aus/an); Eichung ohne Ansager. Gemessen auf
  #        160b7c5d: heil 9 von 9 gruen; Gruppe meldet nicht → 3 rot; Namens-
  #        Riegel fuer die Gruppe weg → 1 rot; kein Zurueckziehen → 1 rot.
  tests/call-announcer.spec.ts
  # S16 AN DER VOLLBILD-SPERRE SELBST (1605): hinter ihr ist NICHTS erreichbar —
  #        weder zu lesen noch auszuloesen. Der Lauf darueber sichert EINEN
  #        Hinweis zu; das hier ist die Ursache darunter, und sie betrifft jeden
  #        Bildschirm. Gemessen an der echten App (Befund 1562ae): hinter der
  #        aktiven PIN-Sperre stand die ganze Navigation im Vorlese-Baum, die
  #        Wetter-Kachel mit „Standort waehlen" ebenso — und ein erzwungenes
  #        Ereignis auf einen Knopf darunter erreichte seinen Handler und
  #        feuerte eine Fingerabdruck-Abfrage. Optisch deckte die Sperre voll.
  #        WARUM VIER HALTE UND NICHT EINER: Lesen, Fokus und Ausloesen haengen
  #        an DREI verschiedenen Riegeln, und keiner traegt allein. Gemessen in
  #        Chromium: `inert` nimmt den Zweig aus dem ECHTEN Zugaenglichkeits-Baum
  #        (CDP getFullAXTree: der Knopf ist danach `ignored`), aber Playwrights
  #        `ariaSnapshot` kennt `inert` gar nicht (0 Fundstellen im
  #        eingespritzten Skript) — mit `inert` allein waere die Zusage nicht
  #        messbar. `aria-hidden` deckt das Lesen, laesst aber den Fokus zu.
  #        Und WEDER `inert` NOCH `aria-hidden` NOCH `display:none` halten ein
  #        von Hand ausgeloestes Ereignis auf: `el.click()` und
  #        `dispatchEvent(new MouseEvent('click'))` fuhren in allen drei Lagen
  #        bis in den Handler. Dafuer steht der Ereignis-Fang. Der vierte Halt
  #        ist die GEGENRICHTUNG — der Notfall-Knopf der Sperre muss aufgehen:
  #        wer zu weit sperrt, sperrt die Entsperrung mit aus, und das waere
  #        schlimmer als der Befund (R3, R5).
  #        VORBEDINGUNG OBENAN: ohne Sperre MUSS die Kopfzeile im Baum stehen,
  #        MUSS der Fokus haften und MUSS das erzwungene Ereignis ankommen. Ohne
  #        diese drei Zeilen waere jeder Halt darunter trivial wahr.
  #        UND JEDER HALT HAT ZWEI ANKER: die Sperre selbst muss sichtbar sein,
  #        und das Ziel muss im Dokument liegen. Der zweite ist nicht Kosmetik —
  #        gemessen fiel der erste Entwurf genau daran: der Sperr-Schirm stand
  #        sofort da, der Bildschirm darunter noch nicht, und beide Halte waeren
  #        gegen eine leere Seite gelaufen und still bestanden.
  #        KEINE MARKE, DIE ES NUR AUF EINEM BILDSCHIRM GIBT: gemessen lag nach
  #        dem zweiten Neuladen nicht die Startseite unter der Sperre, sondern
  #        der Wetter-Bildschirm. Gefragt wird darum nach der Kopfzeile und
  #        ihrem Menue-Knopf — die stehen auf jedem Bildschirm.
  #        KEINE QUELLTEXT-PRUEFUNG: der Lauf liest keine Zeile App.tsx und
  #        haengt an keinem Bezeichner — er fragt das Ergebnis im Browser.
  #        VERLAESSLICHKEIT — gemessen 06.09.2026 gegen 135daa80, je 5 Laeufe,
  #        jeder Mutant einzeln gesetzt und danach zurueckgedreht:
  #          heiler Baum                                    5 von 5 gruen
  #          Riegel ganz aus (`locked={false}`)             5 von 5 rot, am LESE-Halt
  #          kein `aria-hidden` (inert + Fang bleiben)      5 von 5 rot, am LESE-Halt
  #          kein `inert` (aria-hidden + Fang bleiben)      5 von 5 rot, am FOKUS-Halt
  #          kein Ereignis-Fang (beide Attribute bleiben)   5 von 5 rot, am AUSLOESE-Halt
  #        Die vier sterben an DREI verschiedenen Halten — kein Halt ist
  #        unbelegt. Absichtlich GRUEN gebliebener Mutant: `LockShield` samt
  #        Datei durchgaengig in `Stillsteller` umbenannt -> 5 von 5 gruen (der
  #        Lauf haengt am Ergebnis, nicht am Namen).
  #        AUF DER GATE-LAUFZEIT GEMESSEN, nicht nur hier: eigene Buehne auf dem
  #        Bau-Server (`ssh forgejo`, /root/buehne-1605, eigene Paket-Kopie,
  #        danach entfernt), node v22.23.2 — 5 von 5 gruen, und derselbe Mutant
  #        „Riegel ganz aus" dort 5 von 5 rot.
  #        NACHFAHRBAR: `LOCK_SHIELD_CPU_THROTTLE=6 npx playwright test
  #        tests/lock-shield.spec.ts` bremst den Zeichen-Faden.
  #        DREI von vier Sperren gefahren (PIN, Selbst-Sperre, Sicherheits-Gate).
  #        Die GERAETE-Sperre ist unter `vite dev` nicht herstellbar (derselbe
  #        Grund wie beim Lauf darueber, 1562ao); sie zieht dieselbe eine
  #        Stillstellung — dass sie darin steht, ist ablesbar, nicht gemessen.
  #        VIER EBENEN BLEIBEN BEWUSST BEDIENBAR, weil sie UEBER der Sperre
  #        liegen: die zwei Update-Zwaenge, das Anruf-Fenster samt Streifen und
  #        die Meldungen. Sie stillzulegen hiesse, eine sichtbare Oberflaeche
  #        unbedienbar zu machen. Aras hat das bestaetigt (1605g); WAS dabei zu
  #        sehen ist, entscheidet der Nutzer ueber seine Schalter. Fuer den
  #        Anruf-Streifen misst das der Lauf gleich darunter.
  tests/lock-shield.spec.ts
  # R3 AN DER SPERRE UEBER EINER OFFENEN UEBERLAGERUNG (1732): Menue und Dialog
  #        legen beim Aufgehen zwei Riegel an den RUMPF — `body` ohne Druck und
  #        `aria-hidden` auf `#root`, in dem der Sperr-Schirm liegt. Ging die
  #        Sperre darueber zu (Menue offen lassen, Auto-Sperre greift), war der
  #        Notfall-Knopf sichtbar und nicht zu druecken, bis die Seite neu lud.
  #        Der Lauf darueber sah das nie: er sperrt ueber einen Neustart, danach
  #        steht keine Ueberlagerung mehr offen. Dieser stellt die Lage ZUR
  #        LAUFZEIT her — Menue oder Dialog auf, ANKER „die Riegel liegen am
  #        Rumpf", dann PIN-Sperre (Hintergrund-Wechsel), Sicherheits-Gate (Netz
  #        weg), Kontakt-Riegel. Je Lage beide Richtungen zugleich: Notfall-Knopf
  #        trifft, steht unter keinem aria-hidden, Tab bleibt im Sperr-Schirm,
  #        echter Klick geht auf — UND Kopfzeile wie Ueberlagerung nicht im
  #        Vorlese-Baum, nicht zu sehen, kein Fokus, kein erzwungenes Ereignis,
  #        Esc schliesst die Ueberlagerung nicht. Beim Gate zusaetzlich: nach dem Entsperren sperrt
  #        sie den Rumpf wieder und gibt ihn beim Schliessen frei.
  #        VERLAESSLICHKEIT — gemessen 16.09.2026 gegen 1250075e:
  #          heiler Baum                                   5 von 5 gruen
  #          alter Stand von overlay.tsx                   rot, am DRUCK-Halt
  #          Druck-Riegel bleibt unter der Sperre          rot, am DRUCK-Halt
  #          aria-hidden bleibt unter der Sperre           rot, am ARIA-Halt
  #          Stapel ueberspringt die Ebene nicht           rot, am ESC-Halt
  #          Ebene ohne `inert`                            rot, am FOKUS-Halt
  #          Druck-Riegel kommt nach Entsperren nicht zurueck  rot, am WIEDER-Halt
  #          Ebene unter der Sperre weiter gezeichnet      rot, am BILD-Halt
  #        (ein Menue z-[71] stand sichtbar ueber der Konto-Sperre z-[70]).
  #        Mutanten je EIN Lauf, nicht fuenf.
  tests/lock-over-overlay.spec.ts
  # DER ANRUF-STREIFEN HINTER DER SPERRE (1605g): er richtet sich nach dem
  #        Schalter des Nutzers, nicht nach einer Regel von uns. Der Lauf darueber
  #        legt hinter einer Vollbild-Sperre alles still — bis auf die Ebenen, die
  #        UEBER ihr liegen. Der Anruf-Streifen (z-[200]) ist eine davon: er bleibt
  #        bedienbar, sonst staende dort ein klingelnder Anruf, den niemand
  #        annehmen kann. Er nennt dabei aber den NAMEN des Anrufers — auf einem
  #        Geraet, das niemand entsperrt hat.
  #        ARAS HAT ENTSCHIEDEN (1605g): „Wir haben dafuer die Einstellung
  #        gemacht, das der Nutzer selber entscheidet was und wo er sehen will."
  #        Der Anruf kommt also durch; WAS dabei dasteht, entscheidet „Anruf: wer
  #        anruft" (Einstellungen -> Benachrichtigungen).
  #        DIE VORGABE IST AUS — seit 1605q, und sie war es nicht immer. Sie
  #        stand auf AN (459f, „zuverlaessig, zumindest anonym"), und solange sie
  #        das tat, aenderte der Riegel fuer den, der nie etwas eingestellt hat —
  #        also fuer fast jeden — gar nichts. Der Pruefer hat das gemessen
  #        (1605m/1605l), Aras hat umgedreht: „Als Standard soll es bewusst immer
  #        aus sein. Damit bewusst ein Nutzer es einschaltet. Diese Entscheidung
  #        obliegt allein einem Nutzer ob er es haben will oder nicht."
  #        SIE HAENGT AN ZWEI STELLEN, und die tragen VERSCHIEDENE Faelle — keine
  #        der beiden ist Buchfuehrung: die Lese-Zeile (`=== true`, bis 1605q
  #        `!== false`) traegt den UNBERUEHRTEN Nutzer, also den Normalfall; die
  #        Konstante traegt den UNLESBAREN Speicher, denn dann faellt
  #        `loadNotifContentSettings` in seinen `catch` und gibt sie zurueck —
  #        ein Weg, der im Browser erreichbar ist. Beide haben einen eigenen
  #        HALT und einen eigenen Mutanten, und die fallen an verschiedenen
  #        Stellen (Zahlen unten). Wer die Konstante beim Aufraeumen wegnimmt,
  #        weil sie „nur ohne localStorage" greift, nimmt Verhalten weg (Befund
  #        des Pruefers, 1605t).
  #        DIE LUECKE, DIE ER SCHLIESST — am Quelltext vor dem Bau gemessen
  #        (44dff464^, git grep ueber src): `showCallerName()` hatte VIER
  #        Aufrufe, alle vier in use-p2p-handlers.ts und alle vier fuer die
  #        Meldung des BETRIEBSSYSTEMS. Der eigene Streifen der App fragte den
  #        Schalter nirgends — die Einstellung galt ueberall ausser dort, wo die
  #        App selbst ueber der eigenen Sperre steht. (Erste Fassung: „drei" —
  #        der Schluss blieb, die Zahl nicht.)
  #        WAS SICH AM SICHTBAREN TEXT GEAENDERT HAT, damit es niemand fuer
  #        nichts haelt: die zwei Zeilen standen vorher als deutscher Festtext im
  #        Bauteil und stehen jetzt als call.incomingAudio/call.incomingVideo.
  #        Kein NEUER Schluessel — beide gibt es in allen 27 Sprachen
  #        (nachgezaehlt), und CallOverlay benutzt dieselben. Zwei Folgen, beide
  #        gemessen: der Streifen ist ab jetzt uebersetzt statt deutsch, und die
  #        drei Punkte am Ende fallen weg. „Es entsteht kein neuer Text" stimmte
  #        nur fuer die Schluessel.
  #        ZWEI RIEGEL, ZWEI GRUENDE (1605o). Der eine haengt am Schalter (der
  #        Name), der andere NICHT: die eigenen Ablehn-Vorlagen sind hinter der
  #        Sperre gar nicht mehr zu erreichen. Das sind Saetze, die der BESITZER
  #        geschrieben hat („Bin beim Arzt, melde mich nachher") — sie standen
  #        hinter der Sperre offen da, und ein Tipp schickte sie in seinem Namen
  #        los (gemessen, 1605l). Der Schalter deckt das nicht ab: er handelt vom
  #        Anrufer, nicht vom Besitzer. Der Halt misst darum mit Schalter AN —
  #        hinge der Riegel doch am Schalter, waere er rot. Und er steht ZWEIMAL
  #        im Code (Knopf und offene Liste), weil die Sperre zugehen kann,
  #        WAEHREND die Liste aufgeklappt ist: ein zugeklappter Knopf ist keine
  #        geschlossene Tuer.
  #        NEUN FAELLE, weil dieselbe Oberflaeche auf mehreren Wegen entsteht:
  #        ohne Sperre (Schalter egal), mit Sperre + Schalter AUS, UNBERUEHRT,
  #        ausdruecklich AUS, KAPUTTER Speicher, mit Sperre + Schalter AN, die
  #        Vorlagen, die Sperre-geht-zu-Lage, sowie Video-Anruf und
  #        Aufbau-Modus (739).
  #        Der UNBERUEHRTE Fall ist der wichtigste und kam erst mit 1605m dazu:
  #        ein Aufbau, der den Schalter in jedem Fall setzt, bekommt den
  #        haeufigsten Zustand ueberhaupt nie zu Gesicht — und er ist der
  #        EINZIGE, der die Vorgabe misst. Kippt jemand sie, wird dieser Lauf rot,
  #        und genau das soll er: sie ist zweimal entschieden worden, in beide
  #        Richtungen (459f AN, 1605q AUS). Daneben steht „ausdruecklich AUS",
  #        das dasselbe Bild ergeben muss wie unberuehrt, und „ausdruecklich AN",
  #        das ZWEI Zusagen allein traegt: dass der Schalter ueberhaupt gelesen
  #        wird (im unberuehrten Fall kommen „gelesen" und „ignoriert" zum selben
  #        Ergebnis), und dass eine gespeicherte Wahl nicht ueberstimmt wird —
  #        die andere Haelfte von Aras' Satz. Wer dort kuerzt, nimmt beide mit. Die letzten zwei Faelle tauschen die Textzeile
  #        aus und waeren an einer Fassung vorbeigegangen, die nur den Audio-Fall
  #        abdeckt.
  #        DIE GEGENRICHTUNG STEHT IM SELBEN HALT: mit ausgeschaltetem Schalter
  #        muss die Anruf-Zeile stehenbleiben UND „Annehmen" weiter melden. Ein
  #        Streifen, der gar nichts mehr sagt, waere kein Schutz, sondern ein
  #        verlorener Anruf.
  #        ZWEI ANKER JE HALT, weil drei der Faelle ABWESENHEIT pruefen und die
  #        an einem leeren Wirt trivial wahr ist: (1) der Streifen muss sichtbar
  #        sein, (2) der Schalter muss wirklich so stehen, wie der Aufbau ihn
  #        wollte (`settingIsSet`). Der zweite ist nicht Kosmetik — gesetzt wird
  #        ueber den echten Speicher-Weg (`saveNotifContentSettings`), und ein
  #        Aufbau, bei dem das stillschweigend misslingt, bestuende jede
  #        Abwesenheits-Pruefung.
  #        VERLAESSLICHKEIT — gemessen 08.09.2026 gegen d291ae4f, je 5 Laeufe,
  #        jeder Mutant einzeln gesetzt und danach zurueckgedreht:
  #          heiler Baum                          5 von 5 gruen (45 von 45 Faellen)
  #          `nameZeigen` fest `true` (Stand VOR 1605g)  5 von 5 rot — „Sperre +
  #                                               Schalter AUS" UND „Video/Aufbau"
  #          `nameZeigen` fest `false`            5 von 5 rot — „ohne Sperre",
  #                                               „unberuehrt" UND „Schalter AN"
  #          `nameZeigen = !locked` (Schalter gar
  #           nicht gelesen)                      5 von 5 rot — nur „Schalter AN"
  #          `!locked` am Vorlagen-KNOPF zurueck  5 von 5 rot — nur „Vorlagen
  #                                               nicht zu erreichen"
  #          `!locked` an der offenen LISTE zurueck  5 von 5 rot — nur „Sperre
  #                                               geht zu, Liste offen"
  #          nur die VORGABE zurueck auf `true`   5 von 5 rot — an „kaputter
  #                                               Speicher" UND „unberuehrt"
  #          nur die LESE-Zeile zurueck (`!== false`) 5 von 5 rot — NUR an
  #                                               „unberuehrt"
  #          beide zurueck (Stand VOR 1605q)      5 von 5 rot — an „unberuehrt"
  #        DASS DIE ZWEI VERSCHIEDEN FALLEN, ist der eigentliche Beleg: „nur die
  #        Lese-Zeile" laesst den kaputten Speicher gruen (der geht durch den
  #        `catch`, nicht durch die Zeile), „nur die Konstante" macht beide rot.
  #        EIN MUTANT IST DABEI SCHWAECHER GEWORDEN, und das gehoert gesagt:
  #        „Schalter gar nicht gelesen" fiel frueher an ZWEI Halten, jetzt nur
  #        noch am ausdruecklichen AN — mit der neuen Vorgabe kommen „ignoriert"
  #        und „gelesen" im unberuehrten Fall zum selben Ergebnis.
  #        Der dritte Mutant ist der, der sonst gefehlt haette: ohne ihn waere
  #        „hinter der Sperre kein Name" auch dann gruen, wenn der Schalter
  #        ueberhaupt nicht gelesen wird — und dann staende dort eine Regel von
  #        uns statt der Wahl des Nutzers. Absichtlich GRUEN gebliebener Mutant:
  #        `nameZeigen` durchgaengig in `zeigeName` umbenannt -> 35 von 35 gruen
  #        (gemessen vor dem Vorgabe-Wechsel, mit sieben Faellen).
  #        AUF DER GATE-LAUFZEIT GEMESSEN: eigene Buehne auf dem Bau-Server
  #        (ssh forgejo, /root/buehne-1605, eigene Paket-Kopie, danach entfernt),
  #        node v22.23.2 — elf Runden a 25 Faellen in der Fassung mit fuenf
  #        Faellen, zwei Runden mit sieben (65 von 65), nach dem Vorgabe-Wechsel
  #        zwei mit acht (70 von 70) und mit dem kaputten Speicher vier mit neun
  #        (75 von 75), alle gruen. Mutant „Lese-Zeile zurueck" dort 5 von 5 rot,
  #        Mutant „Konstante zurueck" drei Runden a 10 von 45 rot, jedes Mal an
  #        denselben zwei Halten.
  #        EINE MUTANTEN-RUNDE FIEL DORT AUS DER REIHE, und das steht hier, damit
  #        ein abweichendes Ergebnis nicht als neu gilt: der ERSTE Lauf des
  #        Mutanten „Konstante zurueck" meldete 19 von 45 statt 10 — die neun
  #        zusaetzlichen in Faellen, die den Schalter ausdruecklich setzen und
  #        von der Konstante gar nicht abhaengen. Danach dreimal wieder genau 10
  #        mit identischem Fehlertext, lokal mit 1 und mit 4 Arbeitern ebenfalls
  #        10. Die 19 sind unerklaert; beim ersten Lauf wurde nur die
  #        Zusammenfassung mitgeschrieben. Es ist das zweite einmalige
  #        Mehr-Ergebnis dieses Laufs auf jener Maschine (siehe die Notiz
  #        darunter) — beim dritten Mal wird die Ursache gesucht, nicht
  #        wiederholt.
  #        EINMAL GESEHEN, NICHT REPRODUZIERBAR — und das steht hier, damit ein
  #        Rot an dieser Stelle nicht als neu gilt: die ERSTE Runde auf dem
  #        Bau-Server war 20 gruen / 5 rot, also EIN Fall in allen fuenf
  #        Wiederholungen. Welcher, weiss ich nicht — die Ausgabe war auf die
  #        Zusammenfassung gefiltert, und die Artefakte hat der naechste Lauf
  #        weggeraeumt. Danach 10 Runden = 250 Faelle gruen, darunter: mit
  #        geloeschtem Vite-Zwischenspeicher, mit frisch kopiertem
  #        node_modules, und einmal die Startfolge Zeichen fuer Zeichen
  #        nachgestellt (Buehne geloescht, neu uebertragen, Pakete neu kopiert,
  #        sofort gefahren) — gruen. Macht 275 von 280 Faellen gruen, alle fuenf
  #        roten in EINER Runde. Wer hier ein Rot sieht: es waere das zweite Mal,
  #        und dann ist die Ursache zu suchen statt zu wiederholen.
  #        WAS ER NICHT MISST: dass der AUFRUFER `locked` wirklich mitgibt. Der
  #        Lauf montiert die Komponente im Pruefstand
  #        (tests/harness/incoming-call-banner-harness.ts) und misst ihren
  #        Vertrag — Zustand rein, Oberflaeche raus. Offen ist das aber NICHT
  #        mehr: der Pruefer hat es an der ECHTEN App nachgeholt (1605m) —
  #        echter Sperr-Schirm, echter Streifen, nur der Zustand eingespeist,
  #        alle sechs Verfassungen wie hier, und sein Instrument wird mit einem
  #        Mutanten rot.
  #        DER AUFBAU-MODUS IST EIN RANDFALL, ebenfalls aus 1605m: bei nur EINEM
  #        Anruf gibt App.tsx dem Streifen `null` (roomId-Vergleich mit
  #        connectingCall), es steht dann das Anruf-Fenster da. Der Streifen
  #        erreicht den Zustand nur, wenn daneben ein anderer Anruf im Aufbau
  #        ist — erreichbar, also gemessen; an der echten App braucht man dafuer
  #        zwei Anrufe.
  tests/incoming-call-locked.spec.ts
  # DAS ANRUF-FENSTER hinter der Sperre (1605o): Zweier-Gespraech wie
  #        Gruppen-Anruf richten sich nach demselben Schalter wie der Streifen
  #        darueber. 1605g hatte das Fenster ausgelassen, mit der Begruendung,
  #        man komme erst nach dem Annehmen dorthin. Der Pruefer hat gemessen
  #        (1605l), wie weit die traegt: EINEN Tipp. Sperre steht, Schalter
  #        ausdruecklich AUS, der Streifen zeigt korrekt keinen Namen — ein Tipp
  #        auf „Annehmen" (der ist mit Absicht offen), und der Name stand als
  #        fette Ueberschrift sichtbar ueber der Sperre: nicht inert, nicht
  #        aria-hidden, oberstes Element an seiner Stelle, im echten
  #        Vorlese-Baum. Das Gegenargument („wer angenommen hat, hoert die
  #        Gegenseite ohnehin") traegt fuer den Besitzer, nicht fuer den Fall,
  #        fuer den der Schalter gemacht ist: eine Stimme ist kein Name, und der
  #        Name steht auch dann da, wenn niemand etwas sagt.
  #        NAME UND BILD, nicht nur der Name: ein Gesicht sagt dasselbe wie ein
  #        Name. Ein Riegel, der nur die Ueberschrift leert, saehe von aussen wie
  #        Schutz aus und waere keiner.
  #        DER GRUPPEN-ANRUF VERRAET MEHR und steht darum mit drin — nicht nur
  #        WER anruft, sondern mit WEM jemand zusammen ist. Verborgen werden der
  #        Haus-Name UND die Teilnehmer-Namen; beides hat einen eigenen Mutanten,
  #        sonst waere „Gruppe dicht" auch dann gruen, wenn nur der Haus-Name
  #        verschwindet.
  #        DIE GEGENRICHTUNG STEHT IN JEDEM HALT: annehmen, ablehnen, verlassen
  #        gehen weiter. Ein Anruf-Fenster ohne Auflegen waere schlimmer als ein
  #        Name, der dasteht.
  #        VERLAESSLICHKEIT — gemessen 08.09.2026 gegen df96b4bd, je 5 Laeufe,
  #        jeder Mutant einzeln gesetzt und danach zurueckgedreht:
  #          heiler Baum                          5 von 5 gruen (30 von 30 Faellen)
  #          CallOverlay `nameZeigen` fest `true`  5 von 5 rot — „Zweier, Schalter
  #                                               AUS" UND „unberuehrt"
  #          CallOverlay `nameZeigen` fest `false` 5 von 5 rot — drei Faelle
  #          Avatar-Zweig zurueckgedreht          5 von 5 rot — an der BILD-Zusicherung
  #          SpaceCallOverlay `nameZeigen` `true`  5 von 5 rot — am HAUS-Namen
  #          `namen()` gibt `getDisplayName` durch 5 von 5 rot — an den TEILNEHMERN
  #          Vorgabe/Lese-Zeile zurueck auf AN    5 von 5 rot — an „unberuehrt"
  #        Gruen-Mutant: `nameZeigen` in beiden Dateien durchgaengig umbenannt
  #        -> 30 von 30 gruen.
  #        EINE ZAHL, DIE ERST BEIM ZWEITEN ANLAUF STIMMTE, und sie gehoert
  #        hierher, weil die Falle jeden Bild-Test trifft: der Avatar-Mutant war
  #        zuerst 5 von 5 GRUEN — nicht weil der Riegel hielt, sondern weil der
  #        Aufbau nie ein Bild hatte. Der Pruefstand gab einen leeren Avatar mit,
  #        und bei leerem `src` schaltet ImageWithFallback sofort auf seinen
  #        Platzhalter (ein <svg>, kein <img>). „Kein Bild da" war damit trivial
  #        wahr. Jetzt gibt der Pruefstand ein echtes Bild mit, und die offene
  #        Lage sichert ausdruecklich zu, dass es DA ist.
  #        AUF DER GATE-LAUFZEIT GEMESSEN: eigene Buehne auf dem Bau-Server
  #        (ssh forgejo, /root/buehne-1605, eigene Paket-Kopie, danach entfernt),
  #        node v22.23.2 — zwei Runden je 65 von 65 Faellen gruen, nach dem
  #        Vorgabe-Wechsel zwei weitere je 70 von 70 (jeweils zusammen mit dem
  #        Streifen-Lauf darueber). Mutant „immer Name" dort 5 von 5 rot, Mutant
  #        „Lese-Zeile zurueck auf `!== false`" ebenfalls 5 von 5 rot.
  #        WAS ER NICHT MISST: dass die App `locked` mitgibt. Der Lauf montiert
  #        die Komponenten im Pruefstand (tests/harness/call-overlay-harness.ts,
  #        tests/harness/space-call-overlay-harness.ts) und misst ihren Vertrag.
  #        Ein echter Anruf braeuchte eine zweite echte Gegenstelle, ein
  #        Gruppen-Anruf mehrere. Fuer den Streifen hat der Pruefer die
  #        Verdrahtung an der echten App nachgeholt (1605m); es ist dieselbe
  #        Zeile `lockOverlayCoversScreen` an derselben Stelle in App.tsx. Fuer
  #        das Zweier-Fenster aus dem Chat misst es der naechste Lauf.
  tests/call-window-locked.spec.ts
  # DAS ANRUF-FENSTER EINES LAUFENDEN ZWEIER-ANRUFS hinter der Sperre — an der
  #        ECHTEN App mit echter Gegenstelle. Der Lauf darueber montiert das
  #        Fenster im Pruefstand und kann nicht sehen, WO die App es zeichnet;
  #        genau daran lag es: `ChatScreen` zeichnete es unter `LockShield`,
  #        sichtbar ueber der Sperre und stillgelegt — kein Auflegen. Beide
  #        Richtungen: Auflegen beendet den Anruf auf der Gegenseite, und im
  #        Fenster steht kein Name. Zahlen und Grenzen: Card 0.60.
  tests/call-hangup-locked.spec.ts
  # SICHERHEIT — der SPERR-BILDSCHIRM, an dem man sich aussperrt (1016). Genau die
  # Lage wie beim Gate darueber, nur schaerfer: die Spec stand in KEINEM Gate und
  # war auf main unbemerkt ROT — der Fall „kein lokales Konto" der Wiederherstellung
  # fiel monatelang durch, ohne dass je ein Deploy angehalten haette. Wer sich hier
  # aussperrt, kommt nicht mehr rein: den einzigen Weg zurueck oeffnet der eigene
  # Entsperr-Wert (app-lock-recovery.ts) — bewusst keine Hintertuer, kein
  # Verwalter, keine E-Mail. Ein stiller Bruch heisst hier also nicht „unbequem",
  # sondern „Konto weg". Dazu die Bruchart, wegen der es die Spec ueberhaupt gibt:
  # die Texte lagen fest verdrahtet auf Deutsch im Code — wer die App auf Englisch
  # stellte, stand am Tor vor deutschem Text, ausgerechnet da, wo er ohne
  # Verstehen nicht weiterkommt.
  #
  # Seit 1077 haengt hier noch eine zweite Zusage dran: die Wiederherstellung
  # fragt KEINEN Server mehr. Vorher entschied dessen Antwort, ob die Sperre
  # faellt — ein Server-Ja statt eines Nachweises (S10), und den oeffnenden Wert
  # kannte er ohnehin (S7). Der Unterschied ist von aussen unsichtbar: beide Wege
  # enden in der offenen App. Faellt er still zurueck, sieht es niemand ausser
  # dieser Spec.
  #
  # Wer die Spec anfasst, EIN Ding muss so bleiben: sie mountet den echten
  # LockScreen auf einer LEEREN Seite, die App bootet dabei nicht. Das ist keine
  # Kosmetik — gegen `page.goto('/')` schrieb die Startkette der App ~160 ms nach
  # dem Aufraeumen wieder ein Konto (`createIdentity("")`), samt Konto-Anker. An
  # diesem Wettrennen war seinerzeit der Fall „kein lokales Konto" rot (gemessen
  # in 1016); heute haengen die Faelle daran, die einen BESTIMMTEN Speicher-
  # Zustand brauchen (kein Anker, eigenes Geheimnis).
  #
  # Gegenproben (jedes Mal wie erwartet): LockScreen auf `return null` ausgebaut
  # -> alles rot (die Spec misst wirklich die Komponente und nicht ihr eigenes
  # Geruest); Vergleich entschaerft, sodass jede Eingabe passt -> „das eigene
  # Geheimnis oeffnet" rot; Sackgassen-Ausgang entfernt -> „liegt gar kein
  # oeffnender Wert" rot; Wahrheits-Zeile bzw. Feld-Beschriftung wieder unbedingt
  # -> je der zugehoerige Fall rot; ein `fetch` auf /eudi/recover zurueckgebaut
  # -> „fragt keinen Server" rot.
  #
  # 1261 (zwei Faelle dazu, jetzt 22): die Wahrheits-Zeile hatte DREI Zustaende,
  # aber nur zwei Fassungen — in der Sackgasse stand „sperrt noch mit deinem
  # EUDI-Hash auf" ueber der Meldung, die sagt, dass hier gar kein Wert passt.
  # Gegenproben gefahren: Auswahl im LockScreen zurueck auf die zwei alten
  # Fassungen -> genau der neue Fall rot, die 21 anderen gruen; `hasNoUnlockValue`
  # auf die halbe Bedingung zurueckgebaut (nur `isUnlockOnLegacyAnchor()`) -> 4
  # rot in DIESER Datei, darunter „ohne eigenes Geheimnis oeffnet der Konto-Anker
  # weiter (Uebergang)" — also die Aussperr-Richtung; `hasNoUnlockValue` fest auf
  # `false` -> 2 rot, darunter der Sackgassen-Fall aus 1195.
  #
  # Die drei Specs hier zusammen: ohne WebRTC ~16 s unter Gate-Bedingungen (CI=1),
  # deterministisch — kein Retry noetig (26 Faelle, mit 1077 neu gemessen).
  tests/lock-screen.spec.ts
  # OBERFLAECHE — der Notfall-Weg aus beiden Sperren oben (1033, 0 App Module.md
  # 0.27). Er ist reine Information: Nummern und Links aus den acht Kategorien,
  # deren Nummern niemand auswendig kennt — kein Schutzversprechen. Der Grund,
  # warum er trotzdem ins Gate gehoert, ist gerade das: sein Ausfall faellt von
  # selbst NIEMANDEM auf. Wer die Liste im Notfall braucht, meldet keinen Bug —
  # er sucht die Nummer woanders. Am Sperrbildschirm mit
  # Hash-Eingabe gab es einen Knopf, der ins Leere fuehrte: er wechselte auf den
  # Hilfe-Bildschirm, und der wird INNERHALB der App-Schale gezeichnet, also
  # unter dem Sperr-Overlay. Der Knopf feuerte brav sein Ereignis, der Nutzer sah
  # nichts — ein Test auf „wurde ausgeloest" war dabei gruen. Diese Spec prueft
  # darum, dass die Nummern SICHTBAR sind, dass die Sperre dabei nichts freigibt
  # (`onUnlock` bleibt ungerufen) und dass der Weg OHNE Netz traegt: nach dem
  # Mounten wird jede weitere Anfrage abgeschnitten, was dann noch erscheint, lag
  # schon im Buendel. Ohne WebRTC → ~6 s.
  #
  # Gegenproben vor dem Eintragen (jedes Mal wie erwartet): Knopf im Ziffern-Pad
  # entfernt → genau der eine Fall rot, die vier anderen gruen; Knopf im Gate
  # entfernt → dessen drei rot, die PIN-Faelle gruen; das gemeinsame Panel auf
  # `return null` → alle 5 rot; zurueckgedreht → alle 5 gruen.
  tests/lock-emergency.spec.ts
  # SICHERHEIT — die Seite, auf der die Sperre ANGEHT (1016). Ohne sie deckte das
  # Gate nur die Tuer und nicht das Schloss: hier werden PIN und Biometrie gesetzt.
  # Beide Bruchrichtungen sind still und beide sind teuer — „der Nutzer glaubt, er
  # hat eine Sperre, hat aber keine" und „er setzt eine, die er nicht mehr los
  # wird". Dieselbe Deutsch-Suche und dieselben EAA-Messungen wie am
  # Sperr-Bildschirm. Gegenprobe vor dem Eintragen: AppLockSettingsSections auf
  # `return null` ausgebaut -> alle 12 rot.
  tests/app-lock-settings.spec.ts
  # SICHERHEIT — der Wert, mit dem eine Sperre wieder AUFGEHT (1061). Bis dahin
  # war das der `eudi_hash`, und den hat der Server im Klartext liegen: die App
  # versprach "da kommt niemand rein, auch wir nicht", waehrend wir den
  # Tuer-Oeffner kannten. Diese Trennung ist von aussen unsichtbar — beide Werte
  # enden im offenen Konto —, darum kann sie still zurueckfallen. Die Spec misst
  # beide Richtungen an der echten Oberflaeche: der Anker sperrt NICHT mehr auf,
  # sobald ein Geheimnis da ist, und er sperrt weiter auf, solange keins da ist
  # (sonst sperrt das Update Bestandsgeraete aus). Dazu die Einrichtung: der
  # gezeigte Wert wird erst beim Abtippen festgeschrieben — waere er schon beim
  # Zeigen gesetzt, waere nach einem Abbruch die Tuer gegen einen Wert zu, den
  # niemand hat. Und die Beschriftung des Feldes, denn wer den falschen Wert
  # verlangt bekommt, tippt brav das Falsche ab. Ohne WebRTC → ~10 s.
  #
  # Gegenproben vor dem Eintragen: Vorrang des eigenen Geheimnisses entfernt,
  # Uebergangs-Weg entfernt, Einrichtung schreibt schon beim Zeigen fest, Karte
  # zeigt den Wert schon beim Aufklappen → je rot, zurueckgedreht → gruen.
  #
  # 1261 (zwei Faelle dazu, jetzt 11): die dritte Fassung der Wahrheits-Zeile —
  # liegt GAR KEIN oeffnender Wert da, darf weder `unlockTruthLegacy` noch
  # `…Own` stehen — und ihr Nachzug: ein Geschwister-Geraet kann das Geheimnis
  # abgleichen, WAEHREND der Sperr-Bildschirm steht; bliebe die Zeile stehen,
  # stuende „hier liegt kein Wert" ueber einem Feld, das gerade wieder aufgeht.
  # Gegenproben gefahren: Auswahl zurueck auf die zwei alten Fassungen -> beide
  # neuen Faelle rot, die 9 anderen gruen; nur `setNoUnlockValue` aus dem
  # UNLOCK_SECRET_EVENT-Listener geworfen -> GENAU der Nachzug-Fall rot, die 10
  # anderen gruen (der Zustand beim Mounten stimmt ja); `hasNoUnlockValue` auf
  # die halbe Bedingung -> 2 rot, darunter der Uebergangs-Fall.
  #
  # WER DIE SPRACHDATEIEN ANFASST, muss `src/i18n/locales.generated.ts` MIT
  # committen — das gilt fuer jede Spec, nicht nur fuer diese. Der Vite-Plugin
  # schreibt die Datei beim Start des Dev-Servers neu (27 Sprachen gzip-
  # vermessen). Ist sie im Baum veraltet, aendert sich damit eine QUELLDATEI,
  # waehrend der Lauf schon laeuft; der Watcher laedt neu, und irgendein gerade
  # laufender Fall faellt um — nicht der, den man gerade baut, sondern ein
  # beliebiger unbeteiligter. Gemessen (1261): Datei auf den veralteten Stand
  # zurueckgesetzt -> 1 von 3 Laeufen rot (getroffen hat es einen fremden Fall
  # der Karten-Gruppe), und der Lauf schrieb die Datei dabei nachweislich neu
  # (md5 vorher/nachher); mit aktueller Datei -> 0 von 20+ Laeufen rot, auch
  # unter Last 18 auf 8 Kernen und mit 8 CPU-Brennern daneben.
  tests/unlock-secret-ui.spec.ts
  # SICHERHEIT — Link-Pruefung: es wird GESAGT, wenn sie nicht schuetzt (1016).
  # Schwester der beiden darueber, und der Grund, warum sie mitkommt: die Seite gibt
  # ein Schutz-Versprechen ab, und der teuerste Bruch ist nicht „Schutz faellt aus",
  # sondern „Schutz faellt aus und die Seite sagt weiter, alles sei gut". Ein
  # vorgetaeuschter Schutz ist schlimmer als offen gar keiner (S6: kein stilles
  # Herabstufen; S7: ein Versprechen ohne Beweis ist Werbung). Der Test haelt genau
  # das fest: ein gescheiterter Abruf wird gesagt, ein Schalter ohne Liste bekommt
  # einen Lade-Knopf statt stiller Wirkungslosigkeit, alter Bestand wird als alt
  # ausgewiesen. Gegenprobe vor dem Eintragen: SecuritySettingsTab auf `return null`
  # ausgebaut -> alle 7 rot.
  tests/link-safety-settings.spec.ts
  # ALLTAG — Sendeseite des Weck-Rufs bei Rueckzuegen (Deckblatt "Rueckzuege
  # erreichen den Empfaenger nicht"): Aufgabe-zurueckziehen, Austritt,
  # Termin-Absage und Moment-Rueckzug muessen bei fehlgeschlagenem Versand
  # puffern UND still wecken (kind 'revoke') — vorher weckten die drei
  # Alltag-Rueckzuege gar nicht (geloeschter Eintrag blieb beim
  # offline-Mitglied unbegrenzt liegen) und der Moment-Rueckzug mit 'task'.
  # 'revoke' statt 'task'/'calendar' ist Teil der Zusicherung: die weckten mit
  # „Neue Aufgabe"/„Neuer Termin" fuer eine geloeschte Sache. Laeuft gegen die
  # ECHTE App (Hook in App.tsx, echter P2P-Manager ohne Leitung, echte
  # Signatur); die /push/wakeup-Attrappe ist ein im Dev fehlender Endpunkt und
  # bedient nur POST (die einzige Frage-Art des echten Servers). Ohne WebRTC →
  # ~8 s. Gegenprobe vor dem Eintragen (jeder Handler einzeln gebrochen, jedes
  # Mal rot): wakePeer aus dem Rueckzugs-Handler entfernt (= der
  # Original-Fehler) → rot; Austritt weckt mit 'task' → rot (Expected 'revoke',
  # Received 'task'); wakePeer aus der Termin-Absage entfernt → rot. Der
  # Moment-Fall haengt an derselben kind-Assertion.
  tests/revoke-wakeup.spec.ts
  # BENACHRICHTIGUNGEN — der Knopf „Test-Benachrichtigung senden" (Einstellungen
  # → Benachrichtigungen). Er ist die erste Selbsthilfe bei „bei mir kommt nichts
  # an", also darf er nicht selbst luegen: Der Test prueft an der ECHT
  # gerenderten Seite, dass der Knopf wirklich einen Weckruf UEBER DEN SERVER
  # ausloest (POST /push/wakeup, ans eigene Geraet, als Test markiert, mit
  # Vorlauf zum Handy-Sperren) — eine lokal gemalte Einblendung waere schlimmer
  # als kein Test, weil sie falsche Sicherheit gaebe. Dazu die Falle: gezogen
  # wird nur eine EINGESCHALTETE Kategorie, sonst kaeme nichts an und der Nutzer
  # hielte den Test fuer kaputt. Ohne WebRTC → ~11 s. Gegenprobe vor dem
  # Eintragen (jedes Mal rot): `test: true` im Weckruf auf false → „Expected
  # true, Received false"; Vorlauf auf 0 → „Expected >= 5000, Received 0".
  tests/test-notification.spec.ts
  # ERINNERUNGEN — landet der Plan ueberhaupt auf dem Geraet, wenn KEIN Service
  # Worker da ist? Genau dort war die Erinnerung in unseren eigenen Apps still
  # tot: den Plan schrieb ausschliesslich der Service Worker, den es in der
  # Android-Huelle gar nicht gibt und im eingebetteten Bundle bewusst nicht.
  # Es stuerzte nichts ab, es kam nur nie eine Erinnerung — und kein Test sah
  # das, weil alle anderen im Browser MIT Service Worker laufen. Der Test macht
  # den Huellen-Zustand nach (Service Worker abgemeldet) und prueft im lokalen
  # Speicher, den Wecker und Huelle lesen. Ohne WebRTC → ~7 s. Gegenprobe vor
  # dem Eintragen: Schreiben in den Plan (putReminder) aus planReminder entfernt
  # → „Expected length 1, Received 0"; das Abraeumen ueber die Vorsilbe faengt
  # der zweite Fall.
  tests/reminder-plan-local.spec.ts
  # PC-APP IM HINTERGRUND (907f) — die zwei Schalter an der ECHT gerenderten
  # Karte, mit nachgemachter PC-Huelle (desktop-background.mount.ts). An ihnen
  # haengt, ob die Erinnerung am PC ueberhaupt kommt, und beide Fehler waeren
  # beim Draufschauen unsichtbar: der Schalter springt auf "an", obwohl die
  # Huelle ihn gar nicht uebernommen hat (dann glaubt der Nutzer, Aregoland
  # startet mit dem PC — es tut es nie); oder das Setzen schickt die falschen
  # Argument-Namen, was erst am fertigen PC auffiele, weil im Browser nichts
  # davon laeuft. Dazu Screenreader-Name je Bedienelement und Tap-Ziel >= 44 px.
  # Ohne WebRTC -> ~10 s. Gegenprobe vor dem Eintragen (jedes Mal rot):
  # Ruecksprung bei Fehlschlag entfernt -> "springt der Schalter zurueck" rot;
  # Argument startWithSystem umbenannt -> "richtigen Namen" rot.
  tests/desktop-background.spec.ts
  # SUPPORT + DIAGNOSE — benutzt die App den sparsamen Takt auch WIRKLICH (924)?
  # Der Hintergrund-Abruf in App.tsx fragte beim Start und jede Minute ALLE
  # gemerkten Anliegen gleichzeitig ab; mit ~90 Anliegen (Aras' Handy) ein Sturm
  # pro Minute, der den 240er-Diagnose-Ring nach drei Minuten vollschrieb — die
  # Ferndiagnose eines echten Fehlers (923) fand darin nichts mehr vom Vorfall.
  # Der Smoke-Test nagelt den Planer fest, DIESER nagelt fest, dass App.tsx ihn
  # benutzt: 90 gemerkte Anliegen → EIN Abruf beim Start. Ohne WebRTC → ~8 s.
  # Gegenprobe vor dem Eintragen: zurueck auf Promise.all ueber alle Anliegen →
  # rot mit „Abrufe beim Start: 90"; zurueckgedreht → gruen.
  tests/support-poll-storm.spec.ts
  # SUPPORT — hoert ein verschollenes Anliegen auf zu fragen (2043)? Der Chat
  #       pollt sein Anliegen SELBST, und sein Fehlschlag-Zweig war ein blankes
  #       `if (!res.ok) return` — weder Versuch noch Fehlgriff wurden vermerkt.
  #       Ein Anliegen, dessen Antwort-Schluessel abgelaufen ist (30-Tage-Frist,
  #       1018d), lief damit alle 25 s in denselben 404, der nie ein anderer
  #       wird, und der Hinweis „Ruht" erschien im offenen Chat nie aus eigener
  #       Kraft. Genau so ein Dauer-404 stand in der Ferndiagnose zu Support #129
  #       (15x in zwoelf Minuten, kein einziger 200 dazwischen) und sah dort aus
  #       wie ein kaputter Antwort-Weg. Beide Faelle beginnen im KAPUTTEN Zustand
  #       (bereits verschollen / einen Fehlgriff davor), nicht im geheilten.
  #       Ohne WebRTC -> ~23 s. Gegenproben vor dem Eintragen, jede einzeln
  #       gemessen: Riegel vor dem Abruf entfernt -> Fall 1 rot; Fehlschlag-Zweig
  #       zurueck auf `if (!res.ok || cancelled) return;` -> Fall 2 rot; beides
  #       zurueckgebaut -> beide rot; zurueckgedreht -> gruen.
  tests/support-detached-stops.spec.ts
  # SUPPORT — „Meine Einstellungen beilegen" (959). Die Zusage an den Nutzer ist
  # „du siehst vorher im Klartext, was mitgeht". Die traegt nur, wenn die Liste
  # unter dem Schalter WORTGLEICH ist mit dem gesendeten Block, wenn ohne den
  # Schalter nichts mitgeht und wenn der Schalter als dritte Quelle mitzaehlt und
  # ueber einen Neuaufbau erhalten bleibt. Alle drei brechen still: die Seite
  # sieht auch dann normal aus, wenn eines fehlt. Der Test rendert den echten
  # SupportChatTab (Mount-Helfer) und vergleicht Zeile fuer Zeile Schirm gegen
  # Anhang; dazu die EAA-Pflichten am echten DOM (Screenreader-Name, Tap-Ziel
  # 44x44, Tastatur) und die Gegenprobe, dass der Haus-NAME weder im Anhang noch
  # auf dem Schirm auftaucht, wo nur die Anzahl stehen darf. Ohne WebRTC → ~10 s.
  # Gegenproben vor dem Eintragen: Schalter aus attachmentPreview entfernt,
  # aus attachCount entfernt, aria-label am Toggle entfernt → je rot,
  # zurueckgedreht → gruen.
  tests/support-attach-settings.spec.ts
  # SUPPORT — Anhang OHNE MIME-Typ (34/651a, eingetragen mit 993). Der Android-
  # System-Picker liefert content://-URIs, deren MIME der WebView oft nicht
  # aufloest (File.type === ""). Genau dieser Fall brach schon einmal: das Foto
  # verschwand beim Anhaengen still, ohne Fehler — die Oberflaeche sieht dabei
  # normal aus, es meldet sich niemand. Zwei Stellen muessen zusammen halten und
  # sind je fuer sich brechbar: kein erneuter MIME-Filter beim Auswaehlen, und im
  # Sende-Weg der Ersatz des fehlenden MIME (Foto -> image/png, Video an der
  # Endung -> video/mp4). Sonst geht der Anhang mit leerem Content-Type raus und
  # kommt am Anliegen nicht als Bild an. Nichts sonst deckt das ab — und auf
  # Android faellt es erst beim Nutzer auf. Der Test rendert den echten
  # SupportChatTab (Mount-Helfer), baut die Datei IM Browser (Playwrights
  # setInputFiles wuerde den MIME aus dem Namen ableiten und genau am Pruefziel
  # vorbeilaufen) und faengt den dreistufigen Sende-Weg ab. Ohne WebRTC → ~8 s.
  # Gegenproben vor dem Eintragen: MIME-Filter im Auswahl-Handler wieder
  # eingebaut → beide rot; `f.type ||`-Ersatz im Sende-Weg entfernt → beide rot;
  # Endungs-Erkennung in isVideoFile entfernt → Video rot; je zurueckgedreht →
  # gruen.
  tests/support-attach.spec.ts
  # SUPPORT — was passiert, wenn ein ANHANG nicht rausgeht (1595). Hier log die
  # App ihren Nutzer an: der ausgewaehlte Screenshot liess sich beim Senden nicht
  # mehr lesen, der Browser WIRFT dann (NotReadableError) statt einen Status zu
  # liefern, und der Wurf verliess den ganzen Sende-Weg ueber den aeusseren catch
  # — unten stand „Server nicht erreichbar". Auf dem Server standen die Anliegen
  # da laengst: /support/open legt ein NEUES Anliegen mit der Nachricht als Rumpf
  # an, bevor die erste Datei ueberhaupt gestreamt wird. Drei Anliegen entstanden
  # so, waehrend das Geraet sagte, es sei nichts rausgegangen. Vier Zusicherungen,
  # jede fuer sich brechbar und keine sichtbar kaputt: die Nachricht geht trotz
  # unlesbarem Anhang bis /support/finalize durch und wird mit ihrem echten Grund
  # gemeldet (P16/P14); die GEGENRICHTUNG bleibt ein Fehler, wenn an einem
  # BESTEHENDEN Anliegen der Abschluss scheitert (dort entsteht die Nachricht erst
  # dabei — ohne diesen Fall waere die Reparatur ein Freibrief, jeden Fehlschlag
  # als Erfolg zu melden); die Datei wird beim AUSWAEHLEN gelesen, damit die
  # Referenz bis zum Senden gar nicht erst verfallen kann; und ohne Verlust steht
  # KEINE Warnung da. Ohne WebRTC → ~16 s auf dieser Maschine.
  #
  # Gegenproben vor dem Eintragen, elf Stueck, je mit dem Halt, an dem sie sterben
  # (gemessen gegen eb5b8775, hier UND auf dem Bau-Server, wo das Gate laeuft):
  # Anhang-Schleife wieder mit `return` → Fall 1 an „finalize nie gerufen"; Wurf
  # nicht abgefangen (aeusserer catch) → derselbe Halt; Warn-Text durch den alten
  # Netz-Text ersetzt → Fall 1 an „Server nicht erreichbar"; ursachenblinder Text
  # statt des passenden → Fall 1 an „nicht mehr lesen"; onSent ohne die echte
  # Anhang-Zahl → Fall 1 an der Sprechblase; `!finalizeOk && !isNew`-Rueckgabe
  # entfernt → Fall 2 an „Fehler-Box fehlt"; Entwurf im Fehlerfall geleert → Fall 2
  # am stehengebliebenen Text; Vorlesen beim Auswaehlen entfernt → Fall 3 am
  # Lese-Zaehler; Vorlesen kuerzt die Datei → Fall 3 an der Byte-Zahl; Warnung
  # immer gesetzt → Fall 4 an „Warnung ohne Verlust"; onSent mit 0 → Fall 4 an
  # „1 Anhang". Je zurueckgedreht → gruen. Und einer, der GRUEN bleiben MUSS:
  # alle eingefuehrten Namen durchgaengig umbenannt (lostUnreadable,
  # uploadSupportAttachment, readFileIntoMemory …) → 4 von 4 gruen; der Test haengt
  # an der Zusicherung, nicht an unseren Namen.
  tests/support-attach-failure.spec.ts
  # SUPPORT — der Chat beginnt aus dem Menue IMMER neu (1189, Support #112). An
  # derselben Komponente haengen ZWEI Wege, und beide brechen still: Hilfe →
  # Support-Chat (und jeder Deep-Link, der eine Meldung vorbereitet) oeffnet einen
  # LEEREN Faden — faellt das auf das frueher fortgefuehrte juengste Anliegen
  # zurueck, landet jede neue Meldung wieder im alten Ticket. Umgekehrt fuehrt
  # „Meine Anliegen" → Antippen den Faden ueber `initialIssueNumber` fort; faellt
  # DAS weg, ist ein einmal verlassenes Anliegen von der Oberflaeche aus gar nicht
  # mehr erreichbar und die Team-Antwort steht dort, wo niemand hinkommt. Dazu der
  # Entwurf: er haengt am Speicher-Schluessel, nicht am Faden, und darf beim neuen
  # Faden nicht verschwinden (getippter Text geht nie verloren). Und der Weg zurueck
  # selbst: der Knopf „Meine Anliegen" im Chat (Aras' Nachtrag im selben Anliegen) —
  # im leeren Chat ist er der EINZIGE Zugang zu einem bestehenden Faden. Geprueft
  # wird, dass er den Wechsel wirklich ausloest, rechts von „Neues Anliegen" steht,
  # auf 320 px ganz im Bild bleibt und 44 x 44 haelt. Ein Fall laeuft ohne Browser
  # und liest `HelpScreen.tsx`: der Mount-Helfer legt `onOpenTickets` selbst unter,
  # ohne diese Quelltext-Probe bliebe alles gruen, waehrend der Knopf in der echten
  # App gar nicht erst erscheint. Ohne WebRTC → ~8 s. Gegenproben vor dem Eintragen:
  # alten Rueckfall aufs juengste Anliegen wieder eingesetzt → Menue-Weg + Entwurf
  # rot; Nummer im Mount-Helfer nicht durchgereicht → Uebersicht-Weg rot; Knopf
  # entfernt → die drei Knopf-Faelle rot; `onOpenTickets` in HelpScreen weggelassen →
  # Durchreich-Fall rot; je zurueckgedreht → gruen.
  tests/support-new-thread.spec.ts
  # SUPPORT — endgueltig abgeschlossenes Anliegen ist schreibgeschuetzt (990).
  # Hier stehen sich ZWEI Anforderungen gegenueber, und beide brechen still — die
  # Seite sieht in jedem Fall normal aus. Ein Anliegen, das nach der Team-Antwort
  # geschlossen wurde, muss WEITER beschreibbar sein (618: sonst kann niemand mehr
  # auf eine frische Antwort nachhaken). Ein nach langer Stille verabschiedetes
  # darf es NICHT mehr sein (sonst schreibt jemand ins Nichts und wartet auf eine
  # Antwort, die nie kommt). Beide Zustaende heissen im Server nur "closed";
  # unterschieden werden sie am Abschluss-Kommentar, den der Server im Feld
  # `final` meldet. Der Test faengt den Abruf ab und prueft beide Richtungen plus
  # die Rueckkehr nach Wiedereroeffnung, dazu die EAA-Pflichten am echten DOM.
  # Ohne WebRTC → ~10 s. Gegenproben vor dem Eintragen: Sperre an state statt
  # finalClosed gehaengt, Bedingung um den Eingabe-Block entfernt, finalClosed im
  # Poll weggelassen → je rot, zurueckgedreht → gruen.
  tests/support-closed-final.spec.ts
  # MEIN KONTO — die AL-ID: wechseln, melden, aussuchen (997b/1001/1031), am echt
  # gerenderten ProfileScreen. Aufgenommen auf CEO-Entscheid (1035); bis dahin lief
  # die Datei in KEINEM Lauf mit, weil sie einen Wettlauf-Flake trug — der ist mit
  # 1031 weg (Ursache behoben UND der Test entzufallt, siehe die Bremse unten).
  #
  # Dieselbe Klasse wie eaa-basics und security-gate-574e: kein Kern-Ablauf,
  # sondern Zusicherungen, die der Quelltext ausdruecklich gibt und deren Bruch
  # keiner bemerkt, bis eine Handy-Version draussen ist — „AL-ID aussuchen"
  # erscheint erst ab FSK 18 und darunter steht auch kein Wort davon (ein „ab 18"
  # weckt bei Kindern nur Begehrlichkeiten), ueber Preise steht im Blatt nichts
  # (wortweise geprueft: der Preis fehlt, weil ueber AL-ID-Preise nichts
  # entschieden ist, die Gratis-Woerter, weil P15 sie verbietet — bis 1290 trug
  # beides der entfallene P8), jede Ablehnung kommt als Satz statt als Fehlercode,
  # dazu Screenreader-Namen und 44-px-Tap-Ziele. Und der Sende-Knopf des
  # Melde-Blattes an VIER Fenstergroessen (Support #100/1024: bei 375 × 667 blieb
  # er mit 0,6 px im Bild — eine einzelne Groesse haette den Fehler gruen
  # gemeldet).
  #
  # Das tragende Bauteil, das nicht wegfallen darf: `availableDelayMs` in der
  # Attrappe der Spec bremst die Sofort-Auskunft absichtlich aus. Nur so liegt sie
  # beim Abschicken noch in der Luft — genau die Lage, in der sie frueher die
  # Absage des Servers ueberschrieb (1031). Ohne die Bremse entscheidet der Zufall,
  # ob der Test den Fehler ueberhaupt zu sehen bekommt (vorher fiel er in 2 von 8
  # Laeufen): wer sie rausnimmt, macht genau diesen Eintrag zum Flake.
  #
  # Gegenproben vor dem Eintragen (Quelltext gebrochen, danach zurueckgedreht und
  # wieder gruen): Anzeige-Rangfolge in ProfileScreen.tsx gedreht (wishCheck vor
  # wishDeniedNow) UND der Abbruch `if (wishDeniedNow) return;` im Tipp-Effekt
  # entfernt → der Wettlauf-Test rot mit genau dem gemeldeten Endstand („ist frei"
  # ueber der Absage, Knopf wieder offen); `failed` als sperrender Grund gewertet →
  # „hat nicht geklappt" rot (Knopf disabled); FSK-Gate `fskLevel >= 18` auf `>= 0`
  # → „Unter 18" rot; ein Preis-Wort in `profile.idWishReserved` → die Geld-Wortliste
  # rot. Zum ersten Punkt, weil es beim naechsten Anfassen sonst falsch
  # zusammengereimt wird: die beiden Schichten halten JEDE FUER SICH — nur die
  # Rangfolge gedreht bleibt gruen, weil der Effekt-Abbruch die unterwegs
  # befindliche Antwort wegraeumt. Keine der beiden ist darum entbehrlich.
  #
  # 1491c — was beim OFFENEN Gutschein nicht geht, und dass eine fremde Marke die
  # Nummer spaeter wieder wegnimmt (Card 2.1.18). Beides ist ein Versprechen VOR
  # dem Druecken: die Sperrlisten gelten beim offenen Gutschein ungebrochen, und
  # den Rechte-Vorbehalt erfaehrt sonst niemand — wir pruefen fremde Namen beim
  # Einloesen gar nicht. Gemessen, je Rueckfall einzeln eingebaut: Aufklapper nie
  # zu → 10 von 10 rot; Praefix fest statt aus dem Muster → 5 von 5; Rechte-Hinweis
  # in den Aufklapper hinein → 5 von 5; beides auch beim festen Gutschein → 5 von 5;
  # die Absage klappt die Regeln zu → 5 von 5; kein Zuruecksetzen beim Oeffnen →
  # 5 von 5; ein Geld-Wort in einer Regel → 5 von 5 (und das alte Blatt-ohne-Muster
  # blieb dabei 5 von 5 gruen — die Geld-Pruefung deckte den offenen Zustand vorher
  # NICHT ab); Regeln ohne Umbruch → 5 von 5.
  #
  # Zwei gemessene Nicht-Faelle, damit sie nicht wieder gebaut werden: `useState`
  # auf `true` gedreht bleibt gruen (das Oeffnen setzt ohnehin zurueck), und ein
  # Fenster-Test auf den Knopf im offenen Zustand ebenso — gegen zwei getrennte
  # Mutanten (achtfach verlaengerte Regeltexte; ein Blatt ohne `overflow-y-auto`)
  # blieb er je 10 von 10 erreichbar, weil das Blatt rollt.
  #
  # Billige, deterministische Klasse: kein WebRTC, kein Anruf-Aufbau, kein echter
  # Signaling-Server — nur der gerenderte ProfileScreen mit Attrappen fuer drei
  # Endpunkte. 50 Tests, 337 s unter Gate-Bedingungen (CI=1, gemessen 1491c; die
  # frueheren „24 Tests, ~50 s" stammen aus 1031 und sind seither mitgewachsen).
  # Zwei volle Laeufe 50 von 50 gruen, die sieben neuen 5x wiederholt 35 von 35 —
  # kein Flackern. Kommt spaeter WebRTC, ein echter Signaling-Server oder ein
  # Anruf-Aufbau dazu, faellt diese Aufnahme-Begruendung — dann gehoert die Datei
  # wieder raus (Schritt an ceo).
  tests/al-id-section.spec.ts

  # 1094b — Zwangstausch der AL-ID (Card 2.1.19): der Dialog, der dem Menschen
  # sagt, WARUM seine AL-ID auf einmal eine andere ist. Er haengt an einem
  # ausgesprochenen Versprechen (Aras 1082d): getauscht wird, aber nie STILL.
  # Bricht der Dialog weg oder faellt eine der vier Angaben (Wort, Sprache,
  # Bedeutung, neue AL-ID) heraus, ist genau das Versprechen gebrochen — und
  # zwar unbemerkt, denn der Tausch selbst laeuft weiter (dessen Server-Seite
  # deckt `signaling-server/al-id-forced-swap.smoke.mjs` in Phase 1b ab).
  #
  # Dieselbe billige, deterministische Klasse wie al-id-section.spec.ts: kein
  # WebRTC, kein Anruf-Aufbau, kein echter Signaling-Server — nur der gerenderte
  # Dialog auf einem gesetzten localStorage-Stand, ohne einen einzigen Endpunkt.
  # 10 Tests, ~14 s lokal. Drei davon messen den Widerspruch-Knopf an drei
  # Fenstergroessen: der Text ist mit Absicht lang, und genau daran ist das
  # Melde-Blatt (2.1.13) schon einmal gescheitert.
  tests/al-id-forced-notice.spec.ts

  # 1131b — „Dieses Geraet steht nicht in der Geraete-Liste" (Card 2.7.11 Punkt
  # 5): der app-weite Hinweis, mit dem ein aus dem Konto entferntes Geraet
  # ueberhaupt erst merkt, dass es draussen ist (S6). Er haengt an mehreren
  # ausgesprochenen Zusagen, die eine Logik-Regression nicht sehen kann: er
  # sperrt NICHTS (die Sperre bleibt am signierten Widerruf-Flag, S9/S10), er
  # laesst sich NICHT wegklicken (er ist ein Zustand, keine Nachricht), er sagt
  # nur, dass das Geraet nicht in der Liste STEHT — nicht, dass es entfernt
  # WURDE (S7/A17) — und er endet von selbst, sobald es wieder darin steht.
  # Die Entprellung selbst liegt in `tests/device-unlisted.smoke.mjs` (Phase 1,
  # gestellte Uhr); hier stehen zwei Faelle mit halb voller Beweislage, damit
  # ein zu frueh erscheinender Hinweis auch an der Oberflaeche auffaellt.
  #
  # Dieselbe billige, deterministische Klasse wie al-id-section.spec.ts: kein
  # WebRTC, kein Anruf-Aufbau, kein echter Signaling-Server — nur die gerenderte
  # Komponente auf einem gesetzten localStorage-Stand. 7 Tests, ~9 s lokal.
  # Gegenprobe vor dem Eintragen: Schliessen-Kreuz an den Hinweis gebaut -> 2 rot.
  tests/device-unlisted-banner.spec.ts

  # 1131l — Die Geraete-Liste zeigt den EIGENEN Profil-Cluster (Card 2.7.14).
  # Sie filterte roh mit `!isSeparated`; aus Sicht eines ABGESPALTENEN Profils
  # (2.7.3) ist dieser Filter invertiert — er warf dessen eigene Zeile weg und
  # behielt die des Haupt-Kontos. Ein abgespaltenes Profil sah damit IMMER die
  # fremden Geraete samt Namen, Online-Zustand und Knoepfen. Das ist nicht ein
  # kaputter Abgleich, sondern eine gerissene Trennung (2.7.4) — und in der
  # Oberflaeche ist das Ansehen selbst der Schaden, es reicht also nicht, dass
  # der Server die AKTIONEN mit 403 abweist.
  #
  # Warum hier und nicht von Hand: ein abgespaltenes Profil braucht FSK 18 und
  # ein bestaetigtes Geraet, und die Stufe kann seit 1056 niemand selbst setzen —
  # der Tester konnte den Fall nur am Code belegen, nicht in der App nachstellen.
  # Deterministisch, kein WebRTC, kein Signaling: gestubbtes /identity/list und
  # gesetzter localStorage-Stand. 4 Tests, ~9 s lokal. Gegenprobe vor dem
  # Eintragen: alter roher Filter wieder eingesetzt -> 2 rot.
  tests/device-list-cluster.spec.ts

  # 1531 — Ein offener Schluessel-Wechsel STEHT in der Geraete-Liste (S6), am echt
  # gerenderten CloudDeviceBackupTab. Befund (Messung 1531a/c): Nach dem Entfernen
  # wechselt nur das Geraet sofort, an dem jemand steht; die uebrigen erst beim
  # naechsten Treffen mit ihm. Bis dahin ist bei ihnen der alte Schluessel in
  # Gebrauch — und den kennt auch das entfernte Geraet. Gemessen kam dieser
  # herabgesetzte Zustand in KEINER Oberflaeche vor.
  #
  # WARUM ZUSAETZLICH ZUM SMOKE (account-secret-grace.smoke.mjs, Phase 1): der
  # prueft die Verdrahtung im Quelltext — dass die Seite die Pendenz liest und den
  # Schluessel nennt. Ob die Karte dann auch WIRKLICH auf dem Schirm steht, sagt er
  # nicht; eine Bedingung daneben, ein ausgeblendeter Zweig, und die Verdrahtung
  # stimmt weiter, waehrend niemand etwas sieht.
  #
  # Deterministisch, kein WebRTC, kein Signaling: gestubbtes /identity/list und
  # gesetzter localStorage-Stand. 4 Tests. Zeitbudget: der Lauf setzt `test.slow()`
  # (90 s statt 30 s), weil der ERSTE Mount gegen einen kalten Dev-Server den
  # ganzen Abhaengigkeits-Baum von CloudDeviceBackupTab auf einmal transformiert —
  # gemessen kalt 34,6 s, warm 4-7 s. Bewusst nicht darauf gebaut, dass eine
  # frueher laufende Spec den Server schon warm gemacht hat.
  # Gegenprobe vor dem Eintragen (Karte ganz herausgeschnitten, Ausbau im Baum
  # belegt, danach zurueckgedreht): 3 von 4 rot — der vierte ist die
  # Gegenrichtung („ohne Pendenz steht sie NICHT da") und bleibt richtigerweise
  # gruen. Verlaesslichkeit gemessen: kalt 4/4 gruen, dazu 3 warme Laeufe 4/4.
  tests/rotation-pending-card.spec.ts

  # 1349f — Der Geraete-Bereich zeigt BEIDE Richtungen ohne Umweg (Card 2.7.2).
  # Der Befund: kein eingerichtetes Geraet zeigte seinen eigenen Code. Er lag
  # hinter der Karte "Dieses Geraet neu koppeln", die sich ueber Reparatur
  # erklaerte ("wenn der Abgleich dauerhaft nicht mehr klappt") — wer nur ein
  # zweites Geraet dazunehmen wollte, klappte sie nie auf. Aras' Eindruck "beim
  # Kind-Konto gar kein QR-Bild" traf zu, war aber keine Kind-Sache: der Tester
  # sah bei FSK 6, 12 und 18 dreimal denselben Schirm (Bestandsaufnahme 1349d).
  #
  # Warum ins Gate: die Zusicherungen brechen LEISE. Ein Knopf, der in einen
  # anderen Zweig rutscht, ein Text, der seinen Klickpfad verliert, ein Riegel,
  # der aus Versehen auch den Zeigen-Weg trifft — nichts davon wirft einen
  # Fehler, und gesehen haette es wieder niemand, bis jemand vor seinem Geraet
  # steht. Der Weg-Unterschied unter 12 ist der heikelste Fall: ein Riegel dort
  # schloesse die Konto-Rueckholung nach Geraeteverlust zu (P4), und die trifft
  # gerade Kinder unter 12.
  #
  # Deterministisch, kein WebRTC, kein Signaling: gestubbtes /identity/list und
  # gesetzter localStorage-Stand mit einem ECHTEN P-256-Paar (der Code entsteht
  # aus dem rohen EC-Punkt; an einem Fantasie-JWK wuerde der Lauf stumm den
  # Fallback-Zweig messen statt des Codes). 6 Tests, ~8 s lokal.
  # Gegenproben vor dem Eintragen, gemessen: Zeigen-Zweig ausgebaut -> 5 von 6
  # rot; Verwalter-Hinweis ausgebaut -> 1 rot; alter EUDI-Text zurueck -> 1 rot.
  # Gegen den heilen Stand 6 Laeufe hintereinander: 36 von 36 gruen, kein Flaky.
  tests/device-connect-both-ways.spec.ts
  # 2098 — DER WEG ZURUECK AUFS GERAET (Support #133).
  #
  # Anlass: Aras kam nicht mehr in sein eigenes Konto. Das Handy war in ein
  # frisches, leeres Konto gefallen, die Windows-App hielt das echte — und
  # zwischen beiden gab es keinen Weg. Zwei Stellen hielten ihn auf, beide stumm:
  # der Knopf „Konto zurueckholen" blieb grau, solange eines der ZWEI Felder leer
  # war, und sagte nicht welches („Ich tipe EUDI Hash da rein und ich kann es
  # nicht bestaetigen") — und das neue Geraet zeigte sein Kennzeichen nur als
  # QR-Bild, womit ein Bestandsgeraet ohne Kamera weder scannen noch einfuegen
  # konnte.
  #
  # Warum ins Gate: Beides baut, lintet und typprueft sauber, und kein
  # vorhandener Lauf fasst es an — onboarding-first-run misst die Wahl der Wege,
  # device-connect-both-ways die Karte auf der GEGENSEITE. Ein Mensch, der nicht
  # mehr in sein Konto kommt, ist der teuerste Fehler, den wir haben.
  #
  # Gemessen wird der Einstieg von aussen (echte App, frisches Profil je Test):
  # der Grund nennt das FEHLENDE Feld, in beide Richtungen; der Knopf ist
  # bedienbar und sagt ihn auch auf Tippen; und der Text im Ablesefeld unter dem
  # QR kommt durch GENAU die Pruefung des Einfuege-Wegs
  # (`parseDeviceAddQrPayload`, ueber *.mount.ts) und zertifiziert sich auf DIESES
  # Geraet. Dazu, dass der Kasten OHNE jeden Klick dasteht (ein Wert, der nur in
  # der Zwischenablage lebt, ist eine Behauptung, die niemand nachsehen kann) und
  # dass er die 44 px haelt, obwohl es EINE Zeile ist — der Boden aus 0.1.46, ohne
  # den ihn der UI-Standard genau hier meldet. Ob der Anker am Ende wirklich
  # ankommt und die Inhalte mitkommen, misst dieser Lauf bewusst nicht — dafuer
  # braucht es zwei echte Geraete am Relay (Tester-Lauf 2098c).
  #
  # Die Bauform wurde in 2098aa ein zweites Mal gedreht (Entscheidung des
  # Designers): erst selbstgebauter Knopf mit verstecktem Kasten, dann der
  # sichtbare Kasten aus dem Baustein. Die Zahlen unten sind die des ZWEITEN
  # Stands, neu gemessen.
  #
  # 2098ak kam als DRITTES dazu und ist die Wurzel des ganzen Deckblatts: faellt
  # der Merker `aregoland_onboarding_done` weg, steht der Einstieg wieder da — auf
  # einem Geraet, das das Konto die ganze Zeit traegt. Aras hat daraus geschlossen,
  # sein Konto sei weg, und stand danach einen Tipp vor dem Loeschen eines Geraets,
  # auf dem alles noch lag. Der dritte Weg an der Tuer sagt, dass nichts verloren
  # ist. Gemessen wird dabei vor allem, dass er KEIN Umgehungsweg ist: er haengt am
  # Konto-Anker und nicht an der Identitaet (die legt `App.tsx` beim Start still
  # selbst an, es gaebe sie also auch auf einem fabrikneuen Geraet), und er hebt
  # keine Stufe.
  #
  # Kosten: 13 Tests, ~70 s lokal.
  # Gegenproben, gemessen (jeder Mutant einzeln im Baum, dazwischen gegen die
  # heile Kopie zurueckdiffed):
  #   • alter `disabled`-Knopf zurueck + stehender Grund ausgebaut -> 4 rot,
  #     genau die vier der ersten Gruppe.
  #   • Grund nennt das Feld nicht mehr (immer „beide") -> 3 rot, genau die drei,
  #     die auf das richtige Feld zeigen; „beide leer" blieb zu Recht gruen.
  #   • Ablesefeld in Weg 2 ausgebaut -> 4 von 9 rot, genau die vier der zweiten
  #     Gruppe.
  #   • die Karte „Weiter mit deinem Konto" an `loadIdentity()` gehaengt statt an
  #     den Konto-Anker -> 2 rot in ZWEI Dateien: die Gegenprobe hier und „genau
  #     zwei Wege" in `onboarding-first-run`. Das ist der Mutant, auf den es
  #     ankommt — so gebaut stuende die Karte auf einem fabrikneuen Geraet und
  #     waere ein Weg an der Tuer vorbei.
  #   • dritter Weg ganz ausgebaut -> 3 von 13 rot, genau seine drei Ja-Laeufe;
  #     die Gegenprobe blieb gruen (auf einem Geraet ohne Konto soll er ja fehlen).
  #   • der Weg setzt zusaetzlich `fsk.verified` -> 1 rot, genau „er hebt keine
  #     Stufe". Die beiden anderen blieben gruen, die Karte tut ja weiter was sie
  #     soll — ohne diesen Mutanten haette niemand gemessen, dass sie NICHTS setzt.
  #   • `min-h-[44px]` aus dem Baustein 0.1.46 genommen -> 5 rot ueber drei Dateien:
  #     die zwei Boden-Laeufe in `small-parts.spec.ts`, beide `ui-standard-audit.
  #     willkommen` (hell und dunkel) und der Tap-Ziel-Lauf hier. Das ist die
  #     Gegenprobe dafuer, dass der Boden wirklich der Grund fuer das gruene Audit
  #     ist und nicht etwas anderes am Schirm.
  # Gegen den heilen Stand: 13 von 13 gruen; mit `ui-standard-audit.willkommen`
  # und `onboarding-first-run` zusammen 23 von 23.
  tests/device-way-back.spec.ts
  # 2098l — EIN WEGGELEGTES PROFIL BLEIBT ERREICHBAR (**S15**).
  #
  # Anlass: ein Profil-Wechsel legt das aktive Namespace unter `__p_<id>__` weg.
  # Verschwindet danach die Profil-Liste aus dem Speicher, traegt
  # `ensureProfilesInitialized` einen frischen Eintrag fuer die AKTUELLE Identitaet
  # nach — und der Schnappschuss ist ueber die Oberflaeche nicht mehr erreichbar:
  # `switchProfile` warf `unknown_profile`. Vor dem Bau gemessen: 40 Schluessel
  # lagen vollstaendig da, der Weg dorthin war zu. Dass ein Schluessel einfach
  # verschwindet, ist in diesem Deckblatt gemessen und nicht erfunden — auf Aras'
  # Handy war es `aregoland_onboarding_done` (Support #133).
  #
  # Warum ins Gate: Es baut, lintet und typprueft sauber, kein vorhandener Lauf
  # fasst die Profil-Wege an, und der Schaden ist der teuerste, den wir haben —
  # Daten, die auf dem Geraet liegen und nicht mehr erreichbar sind.
  #
  # Gemessen wird der Weg, nicht der Inhalt: dass der Verwaiste GEFUNDEN wird,
  # dass er sich ueber denselben `switchProfile` annehmen laesst, und vor allem,
  # dass dabei KEIN Tor aufgeht.
  #
  # Kosten: 4 Tests, ~39 s lokal.
  # Gegenproben, gemessen (jeder Mutant einzeln im Baum, dazwischen gegen die
  # heile Kopie zurueckdiffed):
  #   • jedes unbekannte Ziel wird angenommen (Tor auf) -> 2 rot, genau die beiden
  #     Waechter: „Ziel ohne Schnappschuss fliegt raus" und „Reste ohne Identitaet".
  #     Die zwei Ja-Laeufe blieben gruen — der Umbau taete ja weiter, was er soll.
  #   • Annahme-Zweig ganz ausgebaut -> 2 rot, genau die beiden Ja-Laeufe.
  # Gegen den heilen Stand: 4 von 4 gruen, mit `device-way-back` und
  # `onboarding-first-run` zusammen 25 von 25.
  tests/orphan-profile.spec.ts
  # 2098y — DIE CHAT-ZEILE NACH DEM WEG ZURUECK (Befund des Testers).
  #
  # Anlass: Nach der Geraete-Kopplung liegt auf dem neuen Geraet der VERLAUF (er
  # reist und wird sogar auf den eigenen Paar-Raum umgeschluesselt), die Zeile in
  # `aregoland_chats` aber nicht — sie traegt Vorschau, Sortierung und
  # Ungelesen-Zaehler, und die sind Geraete-Sache. In Menschen stand darum „—",
  # waehrend die Nachricht im Chat darunter lesbar war.
  #
  # Und es heilte NICHT: gemessen vor dem Bau steigen `updateChatLastMessage`
  # (Live-Empfang) und `applyMirroredChatPreview` (Spiegel) bei fehlender Zeile
  # beide sofort aus — eine spaetere Nachricht aenderte nichts. Die Zeile entsteht
  # sonst nur beim VERKNUEPFEN eines Kontakts, und das passiert auf dem
  # gekoppelten Geraet nie (dort kommen die Kontakte ueber ihren eigenen Kanal).
  #
  # Warum ins Gate: der Umbau fasst den Empfangs-Weg an, und die GRENZE ist das
  # Empfindliche daran — der Spiegel legt bewusst keine Chats an, damit er keine
  # KONTAKTE erfindet. Genau diese Grenze haelt der Lauf mit.
  #
  # Kosten: 3 Tests, ~33 s lokal.
  # Gegenproben, gemessen (Mutant einzeln im Baum, dazwischen zurueckdiffed):
  #   • Kontakt-Wache raus (jede Kennung bekaeme eine Zeile) -> 2 rot, genau die
  #     beiden Gegenproben; der Ja-Lauf blieb gruen. Das ist der Mutant, auf den
  #     es ankommt: so gebaut erfaende der Spiegel Kontakte.
  #   • Live-Weg legt wieder nichts an -> 1 rot, genau der Ja-Lauf.
  # Gegen den heilen Stand: 3 von 3, mit `orphan-profile` und `device-way-back`
  # zusammen 20 von 20.
  tests/chat-row-after-pairing.spec.ts
  # 1349g — DER SCAN-BEREICH STEHT, BEVOR DIE KAMERA IHN SUCHT.
  #
  # Anlass: ein Fehler, den der Umbau in 1349g selbst gemacht hat. Beim
  # Zusammenlegen der fuenf Scan-Stellen wanderte das Kamera-Leben in einen
  # gemeinsamen Haken; der setzte `scanning` zuerst ERST, wenn die Kamera stand.
  # Drei der fuenf Stellen rendern den Scan-Bereich aber nur, WENN dieses Feld
  # wahr ist — die Kamera suchte also einen Knoten, den es noch nicht gab, und
  # `QrCameraScanner` wirft dann „Scan-Bereich nicht gefunden".
  #
  # Warum ins Gate: Es baut, es lintet, die Typpruefung ist still, und ALLE
  # vorhandenen Browser-Laeufe blieben gruen — sie fassen den ZEIGEN-Zweig an,
  # keiner den SCANNEN-Zweig. Ein Fehler, der nur in der laufenden App sichtbar
  # ist und den niemand misst, kommt bis zum Nutzer durch.
  #
  # Gemessen wird das Kleinste, was traegt: nach dem Tipp auf „scannen" steht der
  # Bereich im Baum, und nach „Abbrechen" ist er wieder weg (ohne die
  # Gegenrichtung waere auch ein Haken gruen, der das Feld nie zuruecksetzt —
  # dann liefe die Kamera nach dem Abbruch weiter). Ob wirklich ein Kamerabild
  # kommt, ist bewusst NICHT der Massstab: im Pruef-Browser gibt es keine echte
  # Kamera, und ein Lauf, der darauf besteht, misst die Umgebung statt den Code.
  #
  # Kosten: 2 Tests, ~26 s.
  # Gegenprobe vor dem Eintragen, gemessen (Mutant vorher im Baum nachgewiesen):
  # Feld erst nach dem Kamerastart setzen (= der echte Fehler) -> 2 von 2 rot.
  # Gegen den heilen Stand 6 Laeufe hintereinander: 12 von 12 gruen, kein Flaky.
  tests/scanner-region-appears.spec.ts
  # AUSKUNFT MIT HARDWARE-SCHLUESSEL (1178, `2 Account Module.md` 2.6.7) —
  # der Bruch, den kein Klick-Test sieht. `collectGdprExportFull` holte seine
  # beiden Server-Teile per `Promise.all`; beide signieren vorher, und bei einem
  # Passkey-Konto ist jede Signatur ein `navigator.credentials.get()`. Davon
  # laesst der Browser nur EINE gleichzeitig zu — die zweite scheiterte sofort,
  # ihr Holer schluckte den Fehler und lieferte `null`. Damit fiel eine ganze
  # Kategorie aus der Auskunft: der Betroffene bekam eine vollstaendig
  # aussehende Datei mit einem Loch darin, und gemerkt hat es erst jemand, der
  # von Hand nachsah. Genau die Bruchart, gegen die dieses Netz gebaut ist —
  # hier zusaetzlich eine Rechtspflicht (Art. 15: eine Auskunft, der still eine
  # Kategorie fehlt, ist nicht unvollstaendig, sondern falsch).
  #
  # Gemessen wird mit einem ECHTEN virtuellen Authenticator ueber CDP, nicht mit
  # einer Attrappe fuer `navigator.credentials`: die Ein-Anfrage-Sperre sitzt im
  # Browser, eine Attrappe haette sie nicht und waere immer gruen.
  #
  # Warum er trotz CDP hier drin steht — die Sorge war, so etwas flackert und
  # haelt dann jeden Deploy auf. Nachgemessen statt geschaetzt: 60 Laeufe gegen
  # den heilen Stand (dieser Spec plus der naechste, 2 Arbeiter, KEINE
  # Wiederholungen) — alle gruen. Falsch rot wird er also nicht.
  # Gegenprobe vor dem Eintragen: `Promise.all` wieder eingesetzt -> 24 von 24
  # Laeufen rot, zurueckgedreht -> gruen. Er trifft den Rueckfall damit
  # deterministisch, nicht nur mit Wahrscheinlichkeit: `Promise.all` startet
  # beide Holer im selben Zug, die zweite `credentials.get()` ueberlappt die
  # erste also immer — es gibt kein Rennen, das sie aneinander vorbeilassen
  # koennte.
  tests/gdpr-export-hardware-key.spec.ts
  # DIE ANKUENDIGUNG DAZU (1178e): weil ein Passkey-Konto seither ZWEIMAL nach
  # dem Finger fragt, sagt der Export-Dialog das vorher. Der Satz haengt an
  # EINER Bedingung (`identity.keyType === 'webauthn'`), und beide Richtungen
  # sind still falsch: fehlt er beim Passkey-Konto, liest sich die zweite
  # Abfrage wie „die erste hat nicht geklappt" — wer sie wegdrueckt, verliert
  # wieder eine Kategorie. Steht er beim Software- oder Keystore-Konto,
  # kuendigt die App eine Abfrage an, die dort nie kommt. Beides sieht ein
  # Klick-Test nicht: der Dialog geht auf und zu, und ein fehlender Satz wirft
  # keinen Fehler. Mountet den ECHTEN `GdprExportDialog`, kein WebRTC (~2 s).
  # Gegenprobe vor dem Eintragen: die Bedingung umgedreht -> alle 3 rot,
  # zurueckgedreht -> gruen.
  tests/gdpr-export-two-prompts.spec.ts
  # „HEUTE" IM ALLTAG (1388, `5 Day Module.md` 5.3) — der Knopf in der
  #       Kalender-Werkzeugleiste und sein Sprung. Er ist zweimal umgezogen:
  #       06.08.2026 aus der Leiste ins Profil-Menue (Platz), 28.08.2026 zurueck
  #       in die Leiste, weil Aras ihn im Menue nicht gefunden hat (Support #118:
  #       „der heute button ist weg aus alltag", dann „Ne das muss zurueck auf
  #       jeden fall"). Beim ersten Umzug fiel die Luecke auf, die dieser Lauf
  #       schliesst: wo „Heute" NICHT sein soll, klagt `seitenrand.spec.ts` ein —
  #       dass es irgendwo ANKOMMT, klagte nichts ein. Wer es ersatzlos
  #       entfernt, macht damit BEIDE Laeufe gruen und die Funktion
  #       unerreichbar: kein Fehler, keine leere Flaeche, sie ist einfach weg.
  #       Geprueft wird das Paar (Knopf da UND er springt) in allen drei
  #       Ansichten: `goToday()` hat pro Ansicht einen eigenen Zweig, jeder kann
  #       fuer sich brechen. Der Knopf wird IN der Leiste gesucht, nicht
  #       irgendwo auf dem Schirm, und der Menue-Eintrag muss weg sein — ein Weg
  #       zu „Heute", nicht zwei. Gemessen an der Datums-Anzeige der Leiste, also
  #       an dem, was der Nutzer liest; erst wegblaettern, dann zurueckspringen —
  #       ein Lauf, der nur „steht auf heute" prueft, waere auch dann gruen,
  #       wenn „Heute" gar nichts tut. Ohne WebRTC, 1 Test, ~5 s.
  #       Gegenproben vor dem Eintragen, gemessen: Knopf aus der Leiste entfernt
  #       -> rot („Heute fehlt in der Kalender-Werkzeugleiste"); Menue-Eintrag
  #       zusaetzlich wieder angelegt -> rot („steht wieder im Profil-Menue");
  #       Alltag-Zweig lahmgelegt -> rot; Monat-Zweig lahmgelegt -> rot; im
  #       Tage-Zweig NUR `setDaysAnchor(null)` entfernt -> rot. Jede Mutation mit
  #       ihrer eigenen Meldung, keine faellt durch eine andere mit. Gegen den
  #       heilen Stand 12 Laeufe: 12 von 12 gruen, kein Flaky.
  tests/alltag-heute.spec.ts
  # VOLLER SPEICHER, SICHTBAR (1445): Wenn der Geraetespeicher voll ist, sieht
  #       der Mensch es an der Stelle, die es betrifft — mit Grund, mit dem, was
  #       er dagegen tun kann, und es bleibt stehen (**P14**).
  #
  #       Anlass (gemessen in 1445b): Ein voller localStorage war an genau DREI
  #       Stellen sichtbar; ueberall sonst schluckte die App den abgelehnten
  #       Schreibvorgang still, nicht einmal eine Zeile in der Konsole. Seit
  #       1445 sagt jeder Schreibvorgang ehrlich, ob er geklappt hat — ein
  #       ehrlicher Schreibweg, den NIEMAND SIEHT, aendert fuer den Menschen
  #       aber nichts.
  #
  #       Warum das ins Netz gehoert: Die Karte steht an sieben Stellen aus EINEM
  #       Baustein (`StorageFailureNotice`). Faellt eine seiner Zusagen heraus,
  #       verschwindet sie ueberall auf einmal — und zwar leise, denn im Alltag
  #       der Entwicklung ist kein Geraet voll. Geprueft wird am ECHTEN
  #       gerenderten Baustein, und der Speicher wird dafuer WIRKLICH zum
  #       Scheitern gebracht (40 MB in einen Schluessel) statt einen Merker von
  #       Hand zu setzen. Die Gegenrichtung ist genauso wichtig: ein fremder
  #       Schluessel darf hier NICHTS zeigen, sonst waere „zeig die Karte immer"
  #       gruen — und ein Hinweis, der ueberall steht, sagt nichts mehr.
  #       Das Farb-Paar prueft dieser Lauf NICHT: die Karte bringt keine eigenen
  #       Farben mit, sie rendert `StatusCard tone=danger` — das gehoert 0.1.13
  #       und wird dort gemessen. Nur der Dev-Server, keine Gegenstelle:
  #       2 Tests, ~8 s.
  #
  #       ACHTUNG, EINMAL GEFLACKERT — und der Grund gehoert hierher (1445q):
  #       Im vollen Gate fiel `knopfGross` (44x44) einmal um und lief im Retry
  #       gruen. Der Knopf war da, nur seine Hoehe stand noch nicht fest: der
  #       Lauf wartete feste 80 ms und mass dann. Eine feste Wartezeit ist eine
  #       Wette auf die Maschine. Der Lauf wartet jetzt auf `document.fonts.ready`
  #       (die Schrift bestimmt die Hoehe) und misst danach, bis zwei Messungen
  #       hintereinander dasselbe ergeben — er wartet also auf RUHE, nicht auf
  #       44 px. Ein zu kleiner Knopf wird weiterhin rot gemeldet; genau das ist
  #       gegengeprueft (Knopf auf 20x20 gezwungen -> rot).
  #
  #       Gemessen nach der Reparatur (nicht geschaetzt): 38 Laeufe -> 38x gruen,
  #       0x falsch-rot; davon 36 unter Last (8 Rechen-Schleifen auf 4 Kernen,
  #       load average 9 bis 12) — also genau unter der Bedingung, unter der es
  #       vorher umfiel. Langsamster Lauf unbelastet 8900 ms.
  #       Gegen kaputte Staende (je eine Zusage gebrochen, danach
  #       zurueckgedreht) -> rot bei fuenf:
  #       Schluessel-Filter weg (Karte steht immer); `role="status"` entfernt;
  #       `role="alert"` statt `status` (sie draengt); der Weg in die
  #       Speicher-Einstellung faellt weg; der Satz mit dem Ausweg faellt weg.
  #       NICHT gefangen und nachweislich gedeckt: `aria-hidden` am Icon —
  #       `StatusCard` haengt es ohnehin an seinen eigenen Rahmen, die Zusage
  #       kann ueber diesen Baustein gar nicht brechen. Die Pruefung bleibt
  #       trotzdem drin, weil sie die R5-Eigenschaft am Ergebnis misst.
  tests/storage-failure-notice.spec.ts
  # GESCHEITERTER GRUENDER-ANKER: DIE KARTE STEHT WIRKLICH DA (6.112, Deckblatt
  #       1525) — der Anker ist der eine Aufruf, mit dem der Server festhaelt,
  #       wem ein Haus gehoert. Er lief in `.catch(() => {})`: scheiterte er,
  #       stand das Haus fertig auf dem Schirm, waehrend es auf dem Server keinem
  #       oder jemand anderem gehoerte. Das ist gebaut — aber gemessen war nur
  #       die MODUL-Ebene (`tests/haus-anker-gescheitert.smoke.mjs`: Grund,
  #       Speicher, Melden). Die KARTE rendert dort nie. Faellt sie aus, bleibt
  #       jener Lauf gruen, das Gate bleibt gruen, und der Gruender erfaehrt
  #       wieder nichts — die Form aus 1545 („Der Server konnte alles, der Mensch
  #       kam nicht hin", P5). Befund des Testers, 1525r: gesucht nach
  #       `SpaceAnchorFailureNotice`/`anchorForeign`/`anchorRetry` in tests/ ->
  #       KEIN Treffer, mit Gegenprobe auf `StatusCard` (findet die zwei
  #       Speicher-Laeufe), die Null war also gemessen.
  #       Geprueft: alle FUENF Gruende zeigen eine Karte mit echtem deutschem
  #       Text (ein roher Schluessel `spaces.anchorForeignBody` wuerde sonst
  #       woertlich vorgelesen, R5); `fremd` hat KEINEN Knopf und die vier
  #       anderen haben einen (bei `fremd` traegt kein erneuter Versuch — weder
  #       fuer den Bestohlenen noch fuer den Erben, P14); ohne Fehlschlag steht
  #       nichts da; angekuendigt als role=status + aria-live=polite, nie als
  #       alert (R5/P13). 12 Tests, ~54 s.
  #       NICHT GEDECKT, ausdruecklich: die Gruender-Schranke steht nicht in der
  #       Karte, sondern im `SpacesScreen`
  #       (`!spaceDead && selectedSpace.founderId === identity?.deviceId`) — wer
  #       sie herausnimmt, bleibt hier gruen. Ebenso das Zeichen in der
  #       Listen-Zeile und die fuenf Wiederhol-Anlaesse. Beides braucht den
  #       `SpacesScreen` selbst und ist ein eigener Schnitt.
  #       NACHGERUESTET (Befund des Testers, 1525ad): Der erste Stand pruefte je
  #       Grund nur „Deutsch und laenger als 40 Zeichen". Sein Mutant — alle vier
  #       uebrigen Gruende auf den `fremd`-Text gelegt — blieb 11 von 11 GRUEN.
  #       Der Lauf hiess „nennt den Grund" und mass „nennt irgendetwas
  #       Deutsches"; ein Mensch mit falsch gehender Uhr haette gelesen „gehoert
  #       jemand anderem … schreib uns im Support-Chat", mit dem Knopf „Noch
  #       einmal" daneben. Seither nagelt eine Erwartungs-Tabelle die ZUORDNUNG
  #       fest (Grund -> Schluessel, gelesen aus `de.json`, nicht abgetippt): wer
  #       die Texte umformuliert, bleibt gruen; wer den `switch` umhaengt, wird
  #       rot. Dazu die Gegenrichtung „alle fuenf sagen etwas Verschiedenes".
  #       Gemessen vor dem Eintragen, gegen 58ca7d42: 5 Laeufe -> 5x gruen, 0x
  #       falsch-rot, langsamster 54,5 s (12 Tests seit der Nachruestung).
  #       Gegenprobe — jeder Mutant einzeln zurueckgedreht, danach die Datei
  #       byte-gleich (sha256 gegengeprueft): `RETRY_HELPS.fremd` auf true
  #       (Sackgassen-Knopf) -> 1 rot; Melde-Bereich ohne role/aria-live -> 6
  #       rot; roher Sprach-Schluessel statt `t()` -> 1 rot; die Karte rendert
  #       gar nichts mehr -> 11 rot; alle vier auf den `fremd`-Text (Mutant des
  #       Testers) -> 5 rot (vorher 0); EIN Grund auf den `fremd`-Text -> 2 rot;
  #       zwei Gruende VERTAUSCHT -> 2 rot.
  #       WELCHER MUTANT AN WELCHEM HALT STIRBT — sonst waere unklar, ob beide
  #       Richtungen ueberhaupt je ausgefuehrt wurden: der Mutant des Testers
  #       toetet BEIDE (4x „nennt den Grund" + 1x „verschieden"), die
  #       VERTAUSCHUNG dagegen NUR „nennt den Grund" — die
  #       Verschiedenheits-Pruefung bleibt dabei gruen, weil vertauschte Texte
  #       weiterhin fuenf verschiedene sind. Genau daran haengt, dass die
  #       Erwartungs-Tabelle mehr leistet als die Gegenrichtung und keine der
  #       beiden die andere ersetzt.
  #       EIN MUTANT MUSS GRUEN BLEIBEN, und er wurde gefahren statt behauptet:
  #       `anchorClockBody` in `de.json` umformuliert (anderer Wortlaut, gleiche
  #       Aussage) -> 12 von 12 gruen. Die Tabelle liest die Texte aus `de.json`,
  #       haengt also an der ZUORDNUNG und an keinem Wortlaut; ein Eintrag, der
  #       bei jeder Umformulierung falsch rot wird, haelt sonst irgendwann den
  #       Deploy fuer alle auf und wird weggeklickt statt gelesen.
  #       Und eine Schwaeche, die dabei auffiel und behoben ist: die
  #       Verschiedenheits-Pruefung las zuerst den GANZEN Text mitsamt der
  #       Knopf-Beschriftung — zwei Gruende mit derselben Botschaft sahen dadurch
  #       verschieden aus, sobald einer einen Knopf hat und der andere nicht.
  #       Sie vergleicht jetzt die Botschaft ohne den Knopf; der Mutant „EIN
  #       Grund auf den `fremd`-Text" ging davon von 1 auf 2 rot — er ist genau
  #       der Fall, denn `fremd` hat keinen Knopf und der umgehaengte Grund
  #       behaelt seinen (`RETRY_HELPS` bleibt ja unangetastet).
  #       NICHT gefangen und nachweislich gedeckt — derselbe Fall wie beim
  #       Speicher-Lauf darueber: `aria-hidden` am Icon entfernt -> 0 rot, weil
  #       `StatusCard` es an seinen eigenen Rahmen haengt und die Zusage ueber
  #       diesen Baustein gar nicht brechen kann. Die Pruefung bleibt drin, weil
  #       sie die R5-Eigenschaft am Ergebnis misst.
  tests/space-anchor-notice.spec.ts
  # NACHHOL-BRETT UEBER DEN NEUSTART (1445t): Was am vollen Speicher nicht
  #       abgelegt werden konnte, ist nach einem Neustart der App noch da und
  #       wird weiter versucht (**P16**).
  #
  #       Anlass (gemessen in der Gegenprobe 1445o): Das Brett lag nur im
  #       Arbeitsspeicher. Verwalter widerruft eine Freigabe, Geraet voll, App
  #       neu gestartet -> Widerruf weg. Kein einzelner Schritt behauptete etwas
  #       Falsches (die Warteschlange meldete ehrlich "leer"), zusammen war es
  #       trotzdem ein stiller Verlust. Bei Kinderschutz reicht ein Hinweis
  #       nicht, wenn der Verlust VERMEIDBAR ist (**R1**, **R2**, **P1**).
  #
  #       Warum das ins Netz gehoert und warum im Browser: Gemessen wird ueber
  #       ein echtes `page.reload()` — der Arbeitsspeicher ist danach wirklich
  #       weg, das IndexedDB wirklich noch da. In Node faende der Neustart gar
  #       nicht statt, und ein Nachbau zeigte nur, dass der Nachbau tut, was ich
  #       erwarte. Der Speicher wird WIRKLICH vollgemacht (Bloecke schreiben,
  #       bis der Browser ablehnt, von grob nach fein), nicht per Merker
  #       gestellt: mit nur grossen Bloecken bleiben bis zu 256 KiB frei, die
  #       kleine Warteschlange ginge durch, und der Lauf pruefte eine ganz
  #       normale Ablage statt des Bretts (beim ersten Bau genau so passiert).
  #       Die Gegenrichtung ist die wichtigere: was ZUGESTELLT wurde, darf nicht
  #       auferstehen — sonst waere "schreib alles auf die Platte und lies es
  #       ewig zurueck" gruen, und die Sendung ginge ein zweites Mal raus.
  #       Nur der Dev-Server, keine Gegenstelle: 2 Tests, ~9 s.
  #
  #       Gemessen vor dem Eintragen (nicht geschaetzt): 30 Laeufe unbelastet
  #       -> 30x gruen, 0x falsch-rot, langsamster Lauf 10300 ms; dazu 16 Laeufe
  #       unter Last (load average 9 bis 12 auf 4 Kernen) -> ebenfalls alle
  #       gruen.
  #       Gegen kaputte Staende (danach zurueckgedreht) -> rot bei beiden:
  #       das Brett wird nicht auf die Platte gelegt (= Stand vor 1445t) faellt
  #       den ersten Test; Erledigtes wird nicht von der Platte genommen faellt
  #       die Gegenprobe.
  tests/shelf-restart.spec.ts
  # SPEICHER-KARTE, DIE MITGEHT (1483): Was die Speicher-Karte an Belegung
  #       zeigt, ist der Stand von JETZT — nicht der vom Aufklappen.
  #
  #       Anlass (im echten Chromium gemessen, 1483): Geraet voll mit alten
  #       Momenten, 5.141.497 Zeichen im Schluessel-Speicher. Die Karte sagte
  #       beim Aufklappen richtig "Kleindaten: 4.9 MB belegt". Dann lief im
  #       Hintergrund der Momente-Umzug (1461), danach lagen dort noch 22.753
  #       Zeichen — und die Karte sagte weiter "4.9 MB". Erst Zuklappen und
  #       wieder Aufklappen zeigte die Wahrheit. Ursache war kein Rechenfehler,
  #       sondern das falsche Ereignis: die Karte hing an `subscribeLocalWrite`,
  #       und das meldet nur, ob der Speicher gerade ABLEHNT oder wieder
  #       annimmt. Wird er bloss kleiner, erfuhr sie nichts. Der Mensch, der
  #       diese Karte aufmacht, ist der mit dem vollen Geraet (**A17**).
  #
  #       Warum das ins Netz gehoert und warum im Browser: Der Fehler lebt
  #       ganz in der Kopplung Speicher-Schicht -> Ereignis -> Abo -> Neu-
  #       zeichnen; in Node faende davon nichts statt, und ein Nachbau zeigte
  #       nur, dass der Nachbau tut was ich erwarte. Er ist zudem genau die
  #       "leise kaputt"-Art: im Alltag der Entwicklung ist kein Geraet voll,
  #       also faellt eine eingefrorene Zahl niemandem auf. Gemessen wird am
  #       ECHTEN Schluessel-Speicher (wirklich ablegen, wirklich wegnehmen) und
  #       die Karte wird dabei NIE zugeklappt — Zuklappen zaehlt seit jeher
  #       richtig ab, ein Lauf der das nutzt waere auch gegen den kaputten
  #       Stand gruen. Nur der Dev-Server, keine Gegenstelle: 1 Test, ~5 s.
  #
  #       Drei Richtungen plus ein Waechter, alle vier noetig:
  #       KLEINER (der gemeldete Fall) · GROESSER IM SCHUB (fuenf Ablagen in
  #       EINEM Durchgang: die Meldung wird zusammengefasst, damit die volle
  #       Zaehlung nicht Dutzende Male laeuft — sie muss trotzdem den Stand nach
  #       der LETZTEN tragen) · die alte Zahl darf danach NICHT mehr dastehen ·
  #       und der Waechter `abgelehnt` MUSS false sein: waere unterwegs ein
  #       Schreibvorgang gescheitert, haette das alte Ablehnungs-Ereignis
  #       gefeuert und die Karte waere auch ohne die Reparatur mitgegangen —
  #       der Lauf waere gruen und haette nichts gemessen.
  #
  #       KEINE feste Wartezeit: der Lauf wartet auf RUHE und nimmt Anzeige und
  #       Wahrheit als EIN Paar aus derselben Messung. Ohne das verglich er eine
  #       richtige Anzeige gegen eine Wahrheit von einem Augenblick spaeter (die
  #       laufende App legt im Hintergrund weiter Schluessel ab) und meldete
  #       einen Fehler, den es nicht gibt — beim ersten Bau genau so passiert.
  #
  #       Gemessen vor dem Eintragen (nicht geschaetzt): 20 Laeufe unbelastet
  #       -> 20x gruen, 0x falsch-rot, langsamster Lauf 6600 ms; dazu 12 Laeufe
  #       unter Last (load average 12 bis 15 auf 8 Kernen, CI=1, Retries
  #       ausgeschaltet) -> ebenfalls alle gruen, langsamster 7800 ms.
  #       Gegen vier kaputte Staende (jeder vorher im Baum belegt, danach
  #       zurueckgedreht) -> rot bei allen vieren: Karte hoert wieder nur aufs
  #       Ablehnungs-Ereignis (= Stand vor 1483); `writeLocal` meldet die
  #       Inhalts-Aenderung nicht; `dropLocal` meldet sie nicht; und das
  #       Zusammenfassen feuert nur einmal und verschluckt danach alles.
  tests/speicher-karte-frisch.spec.ts
  # GERAETE-TRESOR IM ECHTEN PROFIL (1841a, Card 0.88): Dieselbe Probe wie
  #       1755j — eine Dateisuche ueber den Profil-Ordner, ohne Browser. Was
  #       nach dem Tresor geschrieben wurde, steht dort in keiner Datei (Wert
  #       und Schluesselname, UTF-8 und UTF-16; Gegenprobe: der Kopf wird
  #       gefunden). Ein zweiter Tab hoert den echten Namen, das Hell/Dunkel des
  #       Start-Schirms kommt noch an, und ein von aussen veraenderter Kopf
  #       stoppt den Start, bevor das App-Modul ueberhaupt geladen wird.
  #       Gegen kaputte Staende (danach zurueckgedreht) -> rot: Klartext statt
  #       versiegelt; Weiterreichen an andere Tabs ausgebaut; das `return` nach
  #       der Fehler-Anzeige entfernt (der erste Bau der Probe war dagegen noch
  #       gruen — sie pruefte nur ein leeres #root, und die App war zu langsam).
  #       Nur der Dev-Server: 2 Tests, ~30 s.
  tests/vault-profile-files.spec.ts

  # DEMO-MODUS — laesst die begehbare Fassung das ECHTE Konto in Ruhe, und
  #       schickt sie wirklich nichts hinaus? `/?demo=1` startet die ECHTE App
  #       mit erfundenen Daten (Card 0.59), auf demselben Geraet, auf dem Aras
  #       sein echtes Konto hat. Laeuft die Trennung nicht, ist der Schaden
  #       nicht „ein Bildschirm sieht falsch aus": die App schreibt die
  #       erfundene Identitaet ueber seine eigene, und ohne Identitaet legt
  #       App.tsx still ein NEUES Konto an. Der Server speichert nichts —
  #       verloren ist verloren.
  #
  #       UND DER FEHLER WAERE STILL. Nichts wird rot, kein Bildschirm sieht
  #       anders aus; man saehe es erst beim naechsten echten Start. Genau
  #       dafuer steht der Eintrag hier: ein Rueckfall faellt sonst niemandem
  #       auf, weil es nichts gibt, das auffallen koennte.
  #
  #       Zwei Faelle, beide pruefen eine ABWESENHEIT — und eine Abwesenheit
  #       ist auf einer leeren Seite trivial wahr. Vor jedem Ablesen steht
  #       darum ein Anker: dass das echte Konto wirklich liegt, dass die Demo
  #       wirklich laeuft, und dass die Messung an der ECHTEN App ueberhaupt
  #       etwas misst (dort muessen Server-Aufrufe auftauchen, sonst sagt die
  #       Null im Demo-Fall nichts ueber die Demo, sondern nur ueber den
  #       Zaehler). Nur der Dev-Server, keine Gegenstelle: 2 Tests, ~19 s.
  #
  #       Der Fall haengt an KEINEM Namen — nur die Adresse `?demo=1` ist
  #       Schnittstelle. Gegengeprueft mit einem Mutanten, der GRUEN bleiben
  #       musste und blieb: alle internen Namen der Trennung durchgaengig
  #       umbenannt.
  #
  #       Was er ausdruecklich NICHT zusichert: die Signaling-Leitung. In
  #       diesem Aufbau oeffnet die ECHTE App keine (das von Hand geschriebene
  #       Konto traegt keinen brauchbaren Schluessel, der Posteingang kommt gar
  #       nicht so weit; die zwei Sockets, die auftauchen, sind der
  #       Nachlade-Kanal des Dev-Servers). Eine Zusicherung „die Demo oeffnet
  #       keine Leitung" waere hier trivial wahr und bliebe auch dann gruen,
  #       wenn der Riegel ganz fehlte. Gemessen von Hand, siehe Card 0.59.
  #
  #       Gemessen vor dem Eintragen, auf dem BAU-SERVER (dort laeuft dieses
  #       Gate, Node 22.23.2 — Card 0.54), gegen 9f047cd7: 7 von 7 Laeufen
  #       gruen, davon 3 mit `CI=1` wie das Gate selbst; langsamster Lauf
  #       19,5 s, kein einziger Wiederholungs-Versuch noetig.
  #       Gegen kaputte Staende — sechs Mutanten, jeder VOR dem Ablesen als im
  #       Baum stehend belegt, und jeder stirbt an einem ANDEREN Halt (sonst
  #       waeren die Halte dahinter unbelegt):
  #         Trennung des Speichers ausgebaut -> „die Demo liest den echten
  #           Speicher nicht"
  #         Fassung schreibt durch -> „das echte Konto steht unveraendert da"
  #         dasselbe, aber nicht fuer die Identitaet -> „aus der Demo ist
  #           nichts im echten Speicher gelandet"
  #         dasselbe, nur fuer die Kontakte -> „die erfundenen Menschen sind
  #           nicht im echten Konto"
  #         Netz-Riegel (fetch) ausgebaut -> „die Demo fragt keinen Server"
  #         main-app VOR der Trennung geladen -> derselbe Halt
  #       Die zwei tragenden davon (Speicher-Trennung, Netz-Riegel) am
  #       aktuellen Stand noch einmal gesetzt, nachdem ein fremder Commit
  #       (270651d7) den Wortschatz angefasst hatte, durch den dieser Lauf
  #       geht -> beide weiterhin rot am richtigen Halt.
  tests/demo-mode.spec.ts
  # DROSSEL BEIM ZURUECKKOMMEN (Card 4.115, Deckblatt 1826). Die echte App mit
  #       zwoelf wartenden Raeumen, gezaehlt an `P2PManager.prototype`, ohne
  #       Signaling-Server (keine Leitung wird `connected`). Vorher, gegen
  #       2a290897 mit genau diesem Lauf gemessen: jeder der drei Ausloeser
  #       (`online`, `visibilitychange`, `aregolandnative:user-unlocked`) zog
  #       alle zwoelf im SELBEN Durchlauf hoch, Zeitreihe zwoelfmal 0 ms.
  #       Nachher: einer sofort, dann alle 150 ms, der zwoelfte bei 1650 ms.
  #       Dazu der offene Chat zuerst (geoeffnet ueber das App-eigene
  #       Benachrichtigungs-Ziel, kein Klickpfad) und der Kaltstart mit zwoelf
  #       Chats ueber dieselbe Staffel.
  #       LAST-FEST GEBAUT: gemessen wird die Groesse des ERSTEN Schubs (ein
  #       0-ms-Zeitgeber laeuft vor jedem 150-ms-Zeitgeber, auch nach einer
  #       Blockade) und eine UNTERGRENZE (der zwoelfte nicht vor 1000 ms —
  #       Zeitgeber feuern nie zu frueh). Keine Obergrenze, keine Rate.
  #       GEMESSEN gegen 2a290897 plus Umbau: hier 10/10 gruen (5 x 2 Tests,
  #       2 Worker), auf dem BAU-SERVER (Node 22.23.2, eigene Buehne, `CI=1`)
  #       10/10 gruen, kein Wiederholungs-Versuch. Mutanten, je 3 Laeufe:
  #       Rueckkehr ohne Staffel -> 3/3 rot am „ersten Schub" aller drei
  #       Ausloeser (auf dem Bau-Server ebenso 3/3, auch durch zwei retries);
  #       alle Verzuege 0 -> 6/6 rot NUR an der Untergrenze (der erste Schub
  #       bleibt dabei 1 — darum gibt es sie); Rueckkehr ohne Vorrang -> 3/3
  #       rot an „der offene Chat vorn"; Kaltstart ohne Staffel -> 3/3 rot am
  #       ersten Schub des Kaltstarts. Umbenennung von Modul und Exporten ->
  #       gruen. Die erste Fassung der Untergrenze kam aus
  #       `connectStaggerDelayMs` selbst; „alle Verzuege 0" verstellte damit
  #       Staffel und Grenze zugleich und blieb gruen — jetzt steht dort die
  #       Zusage aus dem Auftrag („nicht zwoelf in derselben Sekunde").
  #       Was er NICHT faengt: dass ein neuer Durchlauf den laufenden abbricht
  #       (Entsperren feuert zwei Ausloeser fast zugleich) — ob die zweite
  #       Liste die erste verdraengt, haengt im Browser an der Dauer von
  #       `getRoomsWithPending` und liesse sich nur mit einer Obergrenze
  #       messen. `cancel` selbst haelt der Node-Lauf daneben.
  tests/return-stagger.spec.ts
  # 1847 — ein `join` ohne Antwort meldet den Raum neu an (Card 4.116). Zwei
  #       echte Geraete, echter Server, echter P2PManager; bei Anna geht genau
  #       EIN Rahmen verloren. (1) der `join` erreicht den Server nie -> Anna
  #       wird bereit (verbunden + Signal-geprueft), mit genau einem zweiten
  #       `join`. Gegenprobe gegen den Stand vor 1847: nach 40 s nicht bereit.
  #       (2) nur die Antwort `joined` fehlt -> das Nachfassen wirft die
  #       stehende Leitung nicht um, Ben sieht Annas Beitritt genau einmal.
  #       Den Server-Teil davon (wiederholter join -> `joined`, kein `full`,
  #       kein zweites `peer_joined`) haelt `mux-multiroom.smoke.mjs` Teil 8.
  tests/join-ohne-antwort.spec.ts
  # 1951 — die Oberflaeche der Geraetefreigabe beim Kind unter 12. Die Server-
  #       Haelfte haengt im Glob (`child-device-hold.smoke.mjs`), der Sender in
  #       `device-hold-sender.smoke.mjs`; diese Haelfte faellt sonst still: das
  #       Banner fordert keine EUDI-Bestaetigung und nennt den Verwalter beim
  #       Namen, die Verwalter-Liste, das wartende Geraet und die gesendete
  #       Frage stehen am echt gerenderten Baustein da.
  tests/device-confirm-banner-child.spec.ts
  tests/device-hold-ui.spec.ts
  # 2096 — a space its founder closed keeps its row until the close is over
  #       there (0 App Module 0.1.90): lock + „Haus geschlossen", Uhr +
  #       „Schließung in Zustellung", no count of members anywhere (P9); on a
  #       touch account with the teardown owed only „Abräumen", never the
  #       remove that would hide the only place to tap. Counter-probes: remove
  #       offered on the touch account too -> 1 red; a count on the state line
  #       -> 2 red. ~30 s.
  tests/closing-space-row.spec.ts
)

echo
# WER DIESE PHASE VON HAND FAEHRT, BRAUCHT `CI=1` DAVOR.
# Das Skript setzt es ganz oben (Zeile 41) — wer stattdessen nur den
# `npx playwright test`-Aufruf von hier herauskopiert, faehrt eine ANDERE
# Konfiguration: `playwright.config.ts` haengt `retries` und `workers` an `CI`
# (2 Versuche / 2 Worker mit, 0 Versuche / halbe CPU-Zahl ohne). Beides zieht in
# dieselbe Richtung — mehr Gleichzeitigkeit UND kein zweiter Versuch —, und das
# sieht dann aus wie ein Befund: bei einem Lauf ohne `CI=1` fielen vier Tests aus
# `fsk-login-adoption` und `call-2ctx-e2e` um (Timeouts, „erwartet 12, bekam 0"),
# die mit `CI=1` alle fuenfzehn auf Anhieb durchliefen. Wer daraufhin im
# Anwendungs-Code nach der Ursache sucht, sucht etwas, das es nicht gibt.
echo "── Phase 2: Browser-E2E (Playwright) ───────────────────────────────"
# DER JSON-BERICHT LAEUFT MIT (Deckblatt 1613). Er aendert an der Ausgabe oben
# nichts — `line` bleibt der Reporter, den man liest — und wird nur gebraucht,
# wenn der Lauf ROT ist: dann sagt er, OB der Lauf ueberhaupt etwas gemessen hat.
# Er landet in test-results/ (Playwrights eigenem Ausgabe-Ordner: in .gitignore,
# auf dem 99-G-Datentraeger des Repo-Baums statt auf dem 38-G-Systemtraeger, und
# beim naechsten Lauf raeumt Playwright ihn selbst weg) — nicht in /tmp, das
# seine eigene Wache hat.
PW_BERICHT="test-results/gate-bericht.json"

# ── Platz-Abtaster: der freie Platz WAEHREND dieser Phase (Deckblatt 1792) ──
#
# ANLASS, gemessen am 08.09.2026 (Forgejo-Aufgabe 11675, Commit df96b4bd):
# waehrend Phase 2 lief `/` auf dem Bau-Server von 09:03:21 bis 09:07:49 UTC auf
# 100 %. Playwright meldete 157mal `browserType.launch: ENOSPC: no space left on
# device, mkdtemp '/tmp/playwright-artifacts-...'`, der Lauf endete mit
# 66 failed / 1 flaky / 744 passed — und das Urteil unten schrieb „ist ohne
# Transport-Aussetzer rot -> Befund ueber die App". An der App war nichts.
#
# WARUM DIE BESTEHENDE WACHE DAS NICHT FING: `tests/tmp-space-guard.sh` blickt
# zweimal (ganz vorne und vor Phase 1b) — beides Momentaufnahmen. Phase 2 dauerte
# 17,4 Minuten und hatte keinen einzigen Blick. Genau die Luecke, die der Kopf
# jener Wache selbst beschreibt.
#
# ER BRICHT NICHTS AB. Der Abtaster ist ein Zeuge, kein Wachhund: er schreibt
# alle 5 s den freien Platz mit und behaelt das MINIMUM. Ein Abbruch mitten in
# Phase 2 wuerde nur einen roten Lauf durch einen anderen ersetzen; was fehlte,
# war nicht das Anhalten, sondern die ZAHL. Und das Minimum ist die einzige
# Zahl, die den Zustand ueberlebt — die Stoerung heilte sich nach vier Minuten
# selbst, wer danach `df` aufruft, sieht eine gesunde Maschine.
#
# WOHIN: in den Repo-Baum, NICHT nach /tmp — das ist genau das Dateisystem, das
# volllaeuft (`/dev/sda1`, 38 G; der Repo-Baum liegt auf `/dev/sdb`, 99 G,
# nachgemessen 08.09.2026). Und nicht nach `test-results/`: das raeumt Playwright
# zu Lauf-Beginn selbst weg, waehrend der Abtaster schon schreibt.
GATE_PLATZ_DATEI="${GATE_PLATZ_DATEI:-.gate-space/phase2-min.txt}"
mkdir -p "$(dirname "$GATE_PLATZ_DATEI")"
rm -f "$GATE_PLATZ_DATEI"
bash tests/gate-space-sampler.sh /tmp "$GATE_PLATZ_DATEI" 5 "$$" &
ABTASTER_PID=$!
# Der trap fuer den Normalfall; der Abtaster kennt zusaetzlich die PID dieses
# Laufs und eine Frist, weil `timeout -k 60s 2700s` aus deploy.yml am Ende mit
# SIGKILL schiesst und dann kein trap mehr laeuft.
trap 'kill "$ABTASTER_PID" 2>/dev/null || true' EXIT

pw_rc=0
PLAYWRIGHT_JSON_OUTPUT_NAME="$PW_BERICHT" \
  npx playwright test "${PLAYWRIGHT_TESTS[@]}" --reporter=line,json || pw_rc=$?

kill "$ABTASTER_PID" 2>/dev/null || true
wait "$ABTASTER_PID" 2>/dev/null || true
trap - EXIT

# Die Zahl steht in JEDEM Lauf im Protokoll, gruen wie rot. Zwei Gruende: ein
# Abtaster, der nur im roten Fall zu Wort kaeme, waere ueber Wochen unbemerkt
# kaputt — und wer beim naechsten Mal wissen will, WER den Platz verbraucht hat,
# braucht die Reihe der gesunden Laeufe als Vergleich. Wer die ~19 GB aus 11675
# belegt hat, ist bis heute nicht ermittelt; die Spuren waren weg, als jemand
# nachsah.
if [ -s "$GATE_PLATZ_DATEI" ]; then
  echo "   [platz] Phase 2: $(sed -n 's/^min_kb=//p' "$GATE_PLATZ_DATEI" | head -1) KB frei im Minimum" \
       "($(sed -n 's/^proben=//p' "$GATE_PLATZ_DATEI" | head -1) Proben," \
       "$(sed -n 's/^min_zeit=//p' "$GATE_PLATZ_DATEI" | head -1))"
else
  echo "   [platz] Phase 2: keine Messung — der Abtaster hat nichts hinterlassen."
fi

# ── Rot: hat der Lauf gemessen, oder ist der Dev-Server ausgefallen? ─────────
#
# ANLASS 1613 (Fehler #107), Lauf 10861 vom 02.09.2026:
#   22:53:01  call-edge-cases.spec.ts:162 „destroy raeumt alles auf"   Versuch 1
#   22:53:04  derselbe Test                                            Versuch 2
#   22:53:07  derselbe Test                                            Versuch 3
# Jedes Mal:  TypeError: Failed to fetch dynamically imported module:
#             http://127.0.0.1:5173/src/app/lib/call-manager.ts
# Im SELBEN Sieben-Sekunden-Fenster fielen auf dem zweiten Arbeiter
# call-e2e.spec.ts:376 und :383 mit derselben Meldung um; die kamen als „flaky"
# durch, weil ihr spaeterer Versuch neben dem Fenster lag. EIN Aussetzer, drei
# Opfer, Deploy fuer alle gestoppt — und an der App war nichts kaputt: dieselbe
# Datei lud Sekunden vorher und Sekunden danach anstandslos, und zwischen dem
# roten Commit und der Spitze hat niemand call-manager.ts oder die Spec angefasst
# (`git log 2579f7fd..origin/main -- …` leer). Die Spitze war gruen und ist
# deployt; zu reparieren gab es nie etwas.
#
# WARUM MEHR RETRIES NICHT HELFEN: Playwright wiederholt SOFORT. Das ganze Budget
# (1 + 2) war nach sieben Sekunden verbraucht, also genau innerhalb der Stoerung.
# Nicht mehr Versuche helfen dagegen, sondern ANDERER ABSTAND — darum hier genau
# EIN zeitlich getrennter zweiter Anlauf, und nur fuer die roten Tests.
#
# WIE HAEUFIG (gemessen im Forgejo-Archiv, 20.08.–03.09.2026): von 238 Gate-
# Laeufen trugen 3 diese Meldung, alle drei am 02.09. In zweien fingen die
# Retries alles ab (10 bzw. 2 flaky, Gate gruen); im dritten lagen alle drei
# Versuche eines Tests im Fenster → rot. Der Unterschied zwischen gruen und
# „Deploy fuer alle gestoppt" war reiner Zufall.
#
# WAS DAS NICHT AUFWEICHT: Das Urteil (tests/gate-transport-verdict.mjs, mit
# Selbsttest in Phase 0) rettet NUR, wenn JEDER rote Test nachweislich nie an
# sein Modul herankam und KEIN Versuch eine echte Zusicherung reissen laesst.
# Ein wackeliger Test ohne diese Meldung bleibt rot wie bisher; ein kaputtes
# Modul faellt im zweiten Anlauf genauso um und bleibt rot. Jeder Zweifel —
# kaputter Bericht, globaler Fehler, eine Zahl, die nicht aufgeht — endet mit
# „kein zweiter Anlauf" (P16: im Zweifel bleibt der sichere Zustand stehen).
#
# UND ER BLEIBT LAUT: ein Gruen, das aus dem zweiten Anlauf kommt, sagt das im
# Klartext. Sonst verschwaende sich ein wachsendes Infrastruktur-Problem hinter
# lauter gruenen Laeufen.
if [ "$pw_rc" -ne 0 ]; then
  echo
  echo "── Phase 2 rot — hat der Lauf ueberhaupt etwas gemessen? ───────────"
  urteil_rc=0
  node tests/gate-transport-verdict.mjs "$PW_BERICHT" "$GATE_PLATZ_DATEI" || urteil_rc=$?
  # Ausgang 2 = KEIN URTEIL: der Maschine ging der Platz aus (1792). Rot bleibt
  # rot — es aendert sich nur, worueber das Gate eine Aussage macht. Die
  # Begruendung im Klartext hat das Urteil selbst schon gedruckt; hier steht nur
  # noch, dass der Deploy trotzdem steht (P14: ein „geht nicht" nennt seinen
  # Grund UND wer ihn aufloesen kann).
  if [ "$urteil_rc" -eq 2 ]; then
    echo "   → KEIN Befund ueber die App: der Lauf hat unter vollem Dateisystem"
    echo "     nichts gemessen. Gate bleibt rot, der Commit ist nicht schuld."
    exit "$pw_rc"
  fi
  if [ "$urteil_rc" -ne 0 ]; then
    echo "   → Befund ueber die App. Gate bleibt rot."
    exit "$pw_rc"
  fi
  # 60 s: die Stoerung, die 10861 rot machte, dauerte 7 s; die laengste
  # beobachtete (10845, blieb gruen) rund 3 min mit Luecken. 60 s liegen klar
  # jenseits der ersten und kosten gegen ~12 min Gate-Dauer nichts — und auch
  # nur dann, wenn das Gate ohnehin schon rot ist.
  # Und sie passen unter die Haenger-Bremse: deploy.yml gibt dem ganzen Skript
  # `timeout -k 60s 2700s`, gemessene Gate-Dauer ~12,3 min. Eine Minute Warten
  # plus ein Wiederholungslauf einzelner Tests ruehrt an diesen Abstand nicht.
  echo
  echo "   → Kein einziger roter Test kam an sein Modul heran. Das ist eine"
  echo "     Stoerung des Dev-Servers, kein Befund ueber die App."
  echo "     Playwrights eigene Wiederholungen liefen sofort und lagen im"
  echo "     selben Fenster. Jetzt EIN zeitlich getrennter zweiter Anlauf in"
  echo "     60 s — nur fuer die roten Tests. Faellt dabei etwas wieder um,"
  echo "     bleibt das Gate rot."
  sleep 60
  echo
  echo "── Phase 2, zweiter Anlauf (nur die roten Tests) ───────────────────"
  zweiter_rc=0
  npx playwright test "${PLAYWRIGHT_TESTS[@]}" --last-failed --reporter=line || zweiter_rc=$?
  if [ "$zweiter_rc" -ne 0 ]; then
    echo
    echo "   Auch im zweiten Anlauf rot. Gate bleibt rot."
    exit "$zweiter_rc"
  fi
  echo
  echo "   ⚠ ZWEITER ANLAUF GRUEN — der erste Durchgang hat diese Tests nie"
  echo "     gemessen, der Dev-Server war kurz nicht erreichbar. Kommt das"
  echo "     haeufiger, ist die Ursache im Dev-Server zu suchen: seine Ausgabe"
  echo "     steht seit 1613 mit [WebServer] im Lauf-Protokoll."
fi

echo
echo "==================================================================="
echo " KERN-ABLAUF-GATE GRUEN — Anruf · Chat · Geraete-Abgleich · Anmelden"
echo "==================================================================="
