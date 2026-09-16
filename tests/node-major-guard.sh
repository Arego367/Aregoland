#!/usr/bin/env bash
#
# Deckblatt 1577 — DIE NODE-HAUPTFASSUNG DES GATES MUSS DIE DER AUSLIEFERUNG SEIN.
#
# ANLASS (Fehler #105 / Deckblatt 1571). Es liefen drei verschiedene
# Node-Hauptfassungen an drei Stellen: ausgeliefert 22 (beide Signaling-Container,
# v22.23.2), auf dem Bau-Server 24.18.0 — also genau dort, wo dieses Gate
# entscheidet, ob `main` gut ist —, und auf dem Arbeitsplatz eines Developers
# 22.22.1. Was sich zwischen 22 und 24 unterschiedlich verhaelt, war damit
# entweder geprueft und nicht ausgeliefert oder ausgeliefert und nicht geprueft.
#
# Dass es solche Unterschiede WIRKLICH gibt, ist gemessen und nicht vermutet — und
# zwar an `fetch`: eine vom Server gekappte keep-alive-Verbindung wird aus dem
# Pool wieder herausgereicht, statt verworfen zu werden (12 von 12 Laeufen brechen
# mit UND_ERR_SOCKET). `signaling-server/server.js` ruft `fetch` an 33 Stellen
# (Forgejo-Tickets, Web-Push, Play-Attestierung, Google-OAuth). Der Preis war
# sichtbar: drei Gate-Laeufe rot, Deploy fuer ALLE gestoppt.
#
# KORREKTUR AN DER URSACHE, hier gemessen und nicht aus 1571 uebernommen: das
# liegt NICHT an der Hauptfassung. Auf DERSELBEN Maschine, in DERSELBEN
# Abbild-Familie, je 5 Laeufe — Node 22.22.1 (gebuendeltes undici 6.23.0) bricht
# 5/5, Node 22.23.2 (undici 6.28.0) haelt 5/5, Node 24.20.0 haelt 5/5. Der Bruch
# liegt also zwischen zwei NEBENfassungen von 22. "Node 22 bricht, Node 24 nicht"
# war die richtige Messung mit der falschen Erklaerung.
#
# DIE UNDICI-ZAHLEN STAMMEN AUS DEN OFFIZIELLEN ABBILDERN (node:<fassung>-
# bookworm-slim, `process.versions.undici`). Auf einem Debian-/Ubuntu-Repack GIBT
# ES DAS FELD NICHT: ein Arbeitsplatz auf 22.22.1+dfsg hat `undici` gar nicht in
# process.versions (Debian entbuendelt mitgelieferte Abhaengigkeiten). Wer die
# Zahl dort sucht, findet sie nicht — und darf daraus nicht schliessen, die
# Messung sei falsch; das ist schon einem passiert (1577g). Das separat
# paketierte `node-undici` ist auch keine Antwort: das ist das importierbare
# Modul, nicht das, was das eingebaute `fetch` benutzt. Am VERHALTEN aendert der
# Build nichts — der Repack-22.22.1 bricht 5/5 wie das offizielle.
#
# FUER DIESE WACHE IST DAS KEIN RUECKZIEHER, SONDERN EINE VERSCHAERFUNG: der
# Bau-Server laeuft jetzt auf GENAU der Fassung von Produktion (22.23.2), das Gate
# misst also exakt das Verhalten der Auslieferung. Aber es benennt einen blinden
# Fleck, den diese Wache BEWUSST offen laesst: sie vergleicht nur Hauptnummern,
# ein Arbeitsplatz auf 22.22.1 kommt durch sie durch und verhaelt sich trotzdem
# anders als Produktion. Dagegen steht kein Riegel, sondern `.nvmrc` als Zeiger.
# Warum kein harter Gleichheits-Riegel: siehe den Absatz weiter unten — er wuerde
# bei jeder nachgeschobenen Unterfassung den Deploy fuer alle anhalten.
#
# ENTSCHIEDEN HAT LAYSHA (1577b, A12 — Server/Bau/Ausrollen): "production". Das
# Gate laeuft auf der Fassung, die wir ausliefern.
#
# WAS HIER HART ZUGESICHERT WIRD — und nur das: dass DREI STELLEN IN UNSEREN
# EIGENEN DATEIEN dieselbe Node-HAUPTFASSUNG nennen, und dass der Node, unter dem
# dieses Gate gerade laeuft, dieselbe ist:
#
#   1. signaling-server/Dockerfile  — was wir AUSLIEFERN. Die Quelle der Wahrheit.
#   2. toolchain.lock               — womit der Bau-Server baut (S8: nachbaubar).
#   3. .nvmrc                       — der Repo-Stand fuer Arbeitsplaetze.
#   4. `node -v`                    — worunter dieses Gate gerade laeuft.
#
# Das ist eine Aussage ueber UNSERE KONFIGURATION, nicht ueber das Verhalten einer
# Laufzeit. Genau der Unterschied, an dem 1571 haengengeblieben ist: "ohne den
# Helfer bricht die Anfrage" wird rot, sobald jemand Node hebt, ohne dass sich
# eine Zeile von uns geaendert hat. Diese Wache wird nur rot, wenn wirklich jemand
# eine Hauptfassung verschoben hat — und dann SOLL alles stehen.
#
# NUR DIE HAUPTFASSUNG, ABSICHTLICH NICHT DIE GENAUE. NodeSource schiebt in 22.x
# staendig neue Unterfassungen nach; eine harte Gleichheit auf 22.23.2 wuerde den
# Deploy fuer ALLE anhalten, sobald der Bau-Server eine Kleinigkeit nachzieht —
# ein flackernder Eintrag haelt jeden Deploy auf und macht das Netz wertlos. Die
# GENAUE Fassung wird dort erzwungen, wo sie wirklich zaehlt: in
# `desktop/android-release.sh` (toolcheck gegen toolchain.lock), weil sich die
# veroeffentlichte Android-Datei Byte fuer Byte nachbauen lassen muss.
#
# WARUM IN PHASE 0: kein Server, kein Browser, Millisekunden, vollstaendig
# deterministisch — das Aufnahme-Kriterium der Phase, wortwoertlich.
#
# GEGENPROBEN. Jede der vier Lesungen muss WIRKLICH etwas gelesen haben. Ein
# Suchmuster ohne Treffer ist keine Messung: findet der Schnitt nichts, ist das
# ein harter Fehler mit Namen der Datei — nie ein stilles Gruen. Wer die
# Dockerfile-Basis auf ein Abbild ohne Fassungsnummer umstellt (Digest-Pin,
# eigenes Basis-Abbild), bekommt hier also einen Abbruch und muss diese Wache
# mitziehen; sie faellt nicht lautlos aus.
#
# ────────────────────────────────────────────────────────────────────────────
# GEMESSEN, NICHT GESCHAETZT (02.09.2026, gemessen gegen 475f8bca)
#
# WO SIE LAEUFT: im Deploy-Gate, Phase 0 (`tests/core-flows-gate.sh`) — also bei
# jedem Push auf `main`, vor Lint und Typcheck. Bewusst scharf und nicht "liegt
# in tests/": ein Prueflauf, den niemand ruft, verrottet.
#
# WIRD SIE FALSCH ROT? Heiler Stand 5 von 5 gruen. Dazu VIER harmlose
# Aenderungen, die gruen bleiben MUESSEN, je 5 Laeufe, alle 5/5 gruen:
#   * Unterfassungen driften auseinander (toolchain.lock 22.99.9, .nvmrc v22.0.1,
#     laufender Node 22.22.1) — das ist der Alltag, NodeSource schiebt staendig
#     nach. Genau der Fall, an dem eine Wache auf die genaue Fassung den Deploy
#     fuer alle anhalten wuerde.
#   * Dockerfile umformatiert (zusaetzlicher Leerraum in der FROM-Zeile) und ein
#     Kommentar "# alt: node:24-alpine" daneben — die Wache haengt an der FORM
#     der FROM-Zeile, nicht an irgendeinem Vorkommen von "node:".
#   * Kommentarzeile vor AREGOLAND_TOOLCHAIN_NODE eingefuegt.
#   * REINE UMBENENNUNG der internen Variablen dieses Skripts (SHIP_MAJORS ->
#     AUSGELIEFERT_MAJORS, LOCK_FULL -> SPERRE_VOLL, NVMRC_FULL -> NVM_VOLL) —
#     der Mutant, der GRUEN bleiben MUSS. Ein Lauf, der bei einer folgenlosen
#     Umbenennung rot wird, haelt irgendwann alle auf, ohne dass etwas kaputt
#     ist, und wird dann weggeklickt statt gelesen.
#
# WORAN SIE TROTZDEM MIT NAMEN HAENGT, UND WARUM DAS RICHTIG IST: an den drei
# DATEIPFADEN und an dem Schluessel `AREGOLAND_TOOLCHAIN_NODE`. Das ist kein
# blinder Fleck, sondern der Gegenstand selbst — die Wache sagt ja gerade aus,
# dass DIESE Dateien uebereinstimmen. Und der Schluessel wird nicht nur hier
# gelesen: `desktop/android-release.sh` (Z. 246, toolcheck) liest denselben.
# Wer ihn umbenennt, bricht den Android-Release mit; dass die Wache dann rot
# wird, ist die richtige Antwort und kein Fehlalarm.
#
# FAENGT SIE DEN RUECKFALL? 12 Mutanten, jeder 5 Laeufe, jeder VOR dem Ablesen
# als im Baum stehend belegt (ohne den Beleg kann ein Ergebnis auch heissen: die
# Mutation hat gar nicht gegriffen) — 60 von 60 rot, 0 Abweichungen:
#   Dockerfile beide Stufen auf node:20 · Bau- und Laufzeit-Stufe uneinig ·
#   Basis ohne lesbare Fassung (Digest-Pin) · Dockerfile fehlt · toolchain.lock
#   zurueck auf 24.18.0 · Node-Zeile entfernt · Datei fehlt · .nvmrc zurueck auf
#   24.18.0 · .nvmrc unlesbar ("lts/jod") · .nvmrc fehlt · laufender Node ist
#   24.18.0 (Schiene im PATH) · `node -v` liefert nichts.
#   Macht mit den vier gruen bleibenden zusammen 16 gemessene Aenderungen.
#
# AUF DER LAUFZEIT, AUF DER DAS GATE LAEUFT — nicht nur auf dem Arbeitsplatz:
# auf dem Bau-Server selbst gegengesehen, in einem eigenen Sandkasten unter /tmp
# (NICHT im geteilten Checkout /root/Aregoland, den der Deploy per `git reset
# --hard` unter einem umsetzt): 5 von 5 gruen, alle vier Stellen sagen 22, und
# der Rueckfall toolchain.lock -> 24.18.0 dort 3 von 3 rot. Die 16 Aenderungen
# oben liefen auf dem Arbeitsplatz (Node 22.22.1); ihre Aussage haengt an keiner
# Laufzeit-Eigenschaft, nur an Datei-Lesungen und an `node -v`, und der Zweig
# fuer `node -v` ist mit zwei Schienen im PATH eigens mitgemessen.
# ────────────────────────────────────────────────────────────────────────────
#
# Von Hand:  bash tests/node-major-guard.sh
set -euo pipefail
cd "$(dirname "$0")/.."

DOCKERFILE="signaling-server/Dockerfile"
LOCKFILE="toolchain.lock"
NVMRC=".nvmrc"

fail() {
  echo ""
  echo "  ✗ NODE-HAUPTFASSUNG: $*"
  echo ""
  exit 1
}

# ── 1) Was wir ausliefern ───────────────────────────────────────────────────
# Nur die FROM-Zeilen, nicht die ganze Datei: ein "node:24" in einem Kommentar
# oder in einer COPY-Zeile darf hier nichts entscheiden. Beide Stufen (builder
# und Laufzeit) muessen dieselbe Hauptfassung nennen — laufen sie auseinander,
# baut das Abbild mit einer anderen Fassung, als es spaeter ausfuehrt.
[ -f "$DOCKERFILE" ] || fail "$DOCKERFILE fehlt — ohne sie ist nicht lesbar, womit wir ausliefern."
SHIP_MAJORS="$(grep -E '^[[:space:]]*FROM[[:space:]]+node:[0-9]' "$DOCKERFILE" \
                | sed -E 's/.*FROM[[:space:]]+node:([0-9]+).*/\1/' | sort -u)"
[ -n "$SHIP_MAJORS" ] || fail "In $DOCKERFILE steht keine Zeile der Form 'FROM node:<zahl>…' — die Basis ist nicht mehr lesbar. Wer das Basis-Abbild umstellt (Digest-Pin, eigenes Abbild), zieht diese Wache mit; sie faellt nicht lautlos aus."
[ "$(echo "$SHIP_MAJORS" | wc -l)" -eq 1 ] \
  || fail "$DOCKERFILE nennt mehrere Node-Hauptfassungen ($(echo $SHIP_MAJORS | tr '\n' ' ')) — gebaut wird dann mit einer anderen Fassung als ausgefuehrt."
SHIP="$SHIP_MAJORS"

# ── 2) Womit der Bau-Server baut ────────────────────────────────────────────
[ -f "$LOCKFILE" ] || fail "$LOCKFILE fehlt — ohne festgelegte Werkzeug-Fassungen ist das Ergebnis nicht nachbaubar (S8)."
LOCK_FULL="$(sed -nE 's/^AREGOLAND_TOOLCHAIN_NODE="([^"]+)".*/\1/p' "$LOCKFILE" | sed -n 1p)"
[ -n "$LOCK_FULL" ] || fail "$LOCKFILE: AREGOLAND_TOOLCHAIN_NODE fehlt oder ist leer."
LOCK="${LOCK_FULL%%.*}"

# ── 3) Der Repo-Stand fuer Arbeitsplaetze ───────────────────────────────────
[ -f "$NVMRC" ] || fail "$NVMRC fehlt — der Arbeitsplatz-Stand ist dann nirgends aufgeschrieben."
NVMRC_FULL="$(tr -d ' \t\r' < "$NVMRC" | grep -E '^v?[0-9]+(\.[0-9]+)*$' | sed -n 1p)"
[ -n "$NVMRC_FULL" ] || fail "$NVMRC enthaelt keine lesbare Fassungsnummer."
NVMRC_FULL="${NVMRC_FULL#v}"
NVM="${NVMRC_FULL%%.*}"

# ── 4) Worunter dieses Gate gerade laeuft ───────────────────────────────────
RUN_FULL="$(node -v 2>/dev/null | sed 's/^v//')"
[ -n "$RUN_FULL" ] || fail "'node -v' liefert nichts — auf dieser Maschine ist kein Node erreichbar."
RUN="${RUN_FULL%%.*}"

echo "Node-Hauptfassung: ausgeliefert $SHIP · toolchain.lock $LOCK_FULL · .nvmrc $NVMRC_FULL · hier v$RUN_FULL"

# ── Urteil ──────────────────────────────────────────────────────────────────
[ "$LOCK" = "$SHIP" ] || fail "toolchain.lock sagt Node $LOCK_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Der Bau-Server baut dann mit einer anderen Hauptfassung, als in Produktion laeuft. Beide gehoeren auf dieselbe Zahl."
[ "$NVM"  = "$SHIP" ] || fail ".nvmrc sagt Node $NVMRC_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Arbeitsplaetze pruefen dann gegen eine Fassung, die wir nicht ausliefern — genau daran ist Fehler #105 entstanden."
[ "$RUN"  = "$SHIP" ] || fail "Dieses Gate laeuft unter Node v$RUN_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Das Gate entscheidet, ob 'main' gut ist — es muss messen, was wir ausliefern. Auf dem Bau-Server Node $SHIP installieren (NodeSource: /etc/apt/sources.list.d/nodesource.sources auf node_$SHIP.x, dann 'apt-get install nodejs=<fassung>'), danach in signaling-server/ und daemon/ 'npm ci' — better-sqlite3 ist V8-ABI-gebunden und ueberlebt den Wechsel nicht."

echo "Node-Hauptfassung gruen: alle vier Stellen sagen $SHIP."
