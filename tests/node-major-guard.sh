#!/usr/bin/env bash
#
# Cover sheets 1577 and 2009 — THE GATE RUNS THE NODE WE SHIP: SAME MAJOR, SAME
# BUILD LINEAGE.
#
# OCCASION (Fehler #105 / cover sheet 1571). Three different Node majors ran at
# three places: shipped 22 (both signaling containers, v22.23.2), 24.18.0 on the
# build server — exactly where this gate decides whether `main` is good — and
# 22.22.1 on a developer workstation. Whatever behaves differently between them
# was either checked and not shipped, or shipped and not checked.
#
# That such differences REALLY exist is measured, not feared — on `fetch`: a
# keep-alive connection the server has cut is handed out of the pool again
# instead of being discarded (12 of 12 runs break with UND_ERR_SOCKET).
# `signaling-server/server.js` calls `fetch` at 33 places (Forgejo tickets, web
# push, Play attestation, Google OAuth). The price was visible: three gate runs
# red, deploy stopped for EVERYONE.
#
# CORRECTION OF THE CAUSE, measured here and not taken over from 1571: it is NOT
# the major. On the SAME machine, in the SAME image family, 5 runs each — Node
# 22.22.1 (bundled undici 6.23.0) breaks 5/5, Node 22.23.2 (undici 6.28.0) holds
# 5/5, Node 24.20.0 holds 5/5. The break lies between two MINOR versions of 22.
#
# ── WHAT IS ASSURED HERE, AND ONLY THAT ─────────────────────────────────────
#
# A) Four places name the same Node MAJOR:
#
#   1. signaling-server/Dockerfile  — what we SHIP. The source of truth.
#   2. toolchain.lock               — what the build server builds with (S8).
#   3. .nvmrc                       — the repo state for workstations.
#   4. `node -v`                    — what this gate is running under right now.
#
# B) The Node this gate runs under is of the OFFICIAL BUILD LINEAGE — the one
#    the shipped image (`node:<major>-alpine`) and NodeSource come from — and not
#    a distribution repack (Debian/Ubuntu `+dfsg`). The cheap discriminator is
#    `process.versions.undici`: the official builds carry the undici their
#    `fetch` is built from and name it there; a repack unbundles it (`fetch`
#    then loads `/usr/share/nodejs/undici/undici-fetch.js` from a separate
#    package) and the field DOES NOT EXIST. Measured 25.09.2026: repack
#    22.22.1+dfsg → field absent; NodeSource 22.23.2 → 6.28.0; official image
#    22.23.2 → 6.28.0.
#
# WHY B EXISTS (2009). A only compares majors, so a repack 22.22.1 walked
# through it while behaving like 22.22.1 — the version whose `fetch` breaks —
# and on that build nobody could even ask which undici they were on without
# running a behavioural probe. Workstation and build server now run NodeSource
# 22.23.2, the same lineage as production; B keeps it that way.
#
# ── WHAT IS DELIBERATELY NOT ASSURED ────────────────────────────────────────
#
# NOT THE EXACT VERSION, NEITHER THE NODE NOR THE UNDICI. NodeSource keeps
# pushing new 22.x minors; hard equality with 22.23.2 would stop the deploy for
# EVERYONE as soon as the build server pulls in a trifle, and a flapping gate
# entry makes the whole net worthless. Lineage is not equality: B asks whether
# the field is THERE, never what it says. The EXACT version is enforced where it
# really counts: `desktop/android-release.sh` (toolcheck against
# toolchain.lock), because the published Android file must rebuild byte for
# byte.
#
# NOT THE RUNTIME'S BEHAVIOUR. This is a statement about OUR CONFIGURATION and
# about WHICH BUILD runs — exactly the difference 1571 got stuck on: "without
# the helper the request breaks" goes red as soon as someone lifts Node without
# a line of ours changing. This guard goes red only when someone really moved a
# major or swapped the build — and then everything SHOULD stop.
#
# WHY IN PHASE 0: no server, no browser, milliseconds, fully deterministic —
# the phase's admission criterion, word for word.
#
# COUNTER-CHECKS. Every reading must REALLY have read something. A search
# pattern without a hit is not a measurement: if a cut finds nothing, that is a
# hard failure naming the file — never a silent green. Whoever switches the
# Dockerfile base to an image without a version number (digest pin, own base
# image) gets an abort here and has to take this guard along.
#
# ────────────────────────────────────────────────────────────────────────────
# MEASURED, NOT ESTIMATED
#
# A — 02.09.2026, against 475f8bca. Healthy 5 of 5 green. Four harmless changes
# that MUST stay green, 5 runs each, all 5/5 green: minors drift apart
# (toolchain.lock 22.99.9, .nvmrc v22.0.1, running Node 22.22.1); Dockerfile
# reformatted with a "# alt: node:24-alpine" comment beside it; a comment line
# before AREGOLAND_TOOLCHAIN_NODE; a PURE RENAME of this script's internal
# variables. 12 mutants, 5 runs each, each shown to stand in the tree before
# reading, 60 of 60 red: Dockerfile both stages on node:20 · build and runtime
# stage disagree · base without a readable version (digest pin) · Dockerfile
# missing · toolchain.lock back on 24.18.0 · Node line removed · file missing ·
# .nvmrc back on 24.18.0 · .nvmrc unreadable ("lts/jod") · .nvmrc missing ·
# running Node is 24.18.0 (second node in PATH) · `node -v` delivers nothing.
# On the build server itself, in a sandbox of its own: 5 of 5 green, the
# fallback toolchain.lock → 24.18.0 there 3 of 3 red.
#
# B — 25.09.2026 (2009), on the workstation after its swap to NodeSource
# 22.23.2: healthy 5 of 5 green. The repack as a real side copy (the Ubuntu
# 22.22.1 debs unpacked under /tmp, its /usr/share/nodejs bound in a private
# mount namespace, first in PATH) 5 of 5 red, naming the build — and green under
# A alone, which is the blind spot B closes. A node whose `-p` fails outright
# (a `node` that only answers `-v`) 5 of 5 red, not green. Must stay green:
# NodeSource 22.23.2 with a DIFFERENT undici number faked in (the equality B
# does not ask for) 5 of 5 green.
#
# WHAT IT STILL HANGS ON BY NAME, AND WHY THAT IS RIGHT: the three FILE PATHS
# and the key `AREGOLAND_TOOLCHAIN_NODE`. That is no blind spot but the subject
# itself. And the key is read elsewhere too: `desktop/android-release.sh`
# (toolcheck). Whoever renames it breaks the Android release along with it.
# ────────────────────────────────────────────────────────────────────────────
#
# By hand:  bash tests/node-major-guard.sh
set -euo pipefail
cd "$(dirname "$0")/.."
# 2457f: the two points that compare only FILES with each other
# (toolchain.lock and .nvmrc against the Dockerfile) read source text — they
# report through warn_point and do not stop. What stops is the machine: the Node
# under this gate against what we ship. The Dockerfile read stays blocking —
# without it the machine points have nothing to measure against (S10).
# shellcheck source=tests/gate-warn-point.bash
WARN_POINT_FILE=tests/node-major-guard.sh
source tests/gate-warn-point.bash

DOCKERFILE="signaling-server/Dockerfile"
LOCKFILE="toolchain.lock"
NVMRC=".nvmrc"

fail() {
  echo ""
  echo "  ✗ NODE-HAUPTFASSUNG: $*"
  echo ""
  exit 1
}

# ── 1) What we ship ─────────────────────────────────────────────────────────
# Only the FROM lines, not the whole file: a "node:24" in a comment or a COPY
# line must decide nothing here. Both stages (builder and runtime) must name the
# same major — if they part, the image builds with another version than it runs.
[ -f "$DOCKERFILE" ] || fail "$DOCKERFILE fehlt — ohne sie ist nicht lesbar, womit wir ausliefern."
SHIP_MAJORS="$(grep -E '^[[:space:]]*FROM[[:space:]]+node:[0-9]' "$DOCKERFILE" \
                | sed -E 's/.*FROM[[:space:]]+node:([0-9]+).*/\1/' | sort -u)"
[ -n "$SHIP_MAJORS" ] || fail "In $DOCKERFILE steht keine Zeile der Form 'FROM node:<zahl>…' — die Basis ist nicht mehr lesbar. Wer das Basis-Abbild umstellt (Digest-Pin, eigenes Abbild), zieht diese Wache mit; sie faellt nicht lautlos aus."
[ "$(echo "$SHIP_MAJORS" | wc -l)" -eq 1 ] \
  || fail "$DOCKERFILE nennt mehrere Node-Hauptfassungen ($(echo $SHIP_MAJORS | tr '\n' ' ')) — gebaut wird dann mit einer anderen Fassung als ausgefuehrt."
SHIP="$SHIP_MAJORS"

# ── 2) What the build server builds with ────────────────────────────────────
LOCK_FULL=""
if [ -f "$LOCKFILE" ]; then
  LOCK_FULL="$(sed -nE 's/^AREGOLAND_TOOLCHAIN_NODE="([^"]+)".*/\1/p' "$LOCKFILE" | sed -n 1p)"
  [ -n "$LOCK_FULL" ] || warn_point "$LOCKFILE: AREGOLAND_TOOLCHAIN_NODE fehlt oder ist leer."
else
  warn_point "$LOCKFILE fehlt — ohne festgelegte Werkzeug-Fassungen ist das Ergebnis nicht nachbaubar (S8)."
fi
LOCK="${LOCK_FULL%%.*}"

# ── 3) The repo state for workstations ──────────────────────────────────────
NVMRC_FULL=""
if [ -f "$NVMRC" ]; then
  NVMRC_FULL="$(tr -d ' \t\r' < "$NVMRC" | grep -E '^v?[0-9]+(\.[0-9]+)*$' | sed -n 1p || true)"
  [ -n "$NVMRC_FULL" ] || warn_point "$NVMRC enthaelt keine lesbare Fassungsnummer."
else
  warn_point "$NVMRC fehlt — der Arbeitsplatz-Stand ist dann nirgends aufgeschrieben."
fi
NVMRC_FULL="${NVMRC_FULL#v}"
NVM="${NVMRC_FULL%%.*}"

# ── 4) What this gate runs under right now ──────────────────────────────────
RUN_FULL="$(node -v 2>/dev/null | sed 's/^v//')"
[ -n "$RUN_FULL" ] || fail "'node -v' liefert nichts — auf dieser Maschine ist kein Node erreichbar."
RUN="${RUN_FULL%%.*}"

# ── 5) Which build lineage that Node is ─────────────────────────────────────
# Two readings, because an empty field alone would also be what a `node` says
# that cannot run a script at all: `-p` must answer with its marker, and only
# then does the missing field mean "repack".
RUN_PROBE="$(node -p '"lineage-probe " + (process.versions.undici || "")' 2>/dev/null || true)"
case "$RUN_PROBE" in
  "lineage-probe "*) RUN_UNDICI="${RUN_PROBE#lineage-probe }" ;;
  *) fail "'node -p' liefert keine Antwort (bekommen: '${RUN_PROBE:-nichts}') — der Node unter diesem Gate fuehrt kein Skript aus, seine Bau-Linie ist nicht lesbar." ;;
esac

echo "Node-Hauptfassung: ausgeliefert $SHIP · toolchain.lock $LOCK_FULL · .nvmrc $NVMRC_FULL · hier v$RUN_FULL (undici ${RUN_UNDICI:-fehlt})"

# ── Verdict ─────────────────────────────────────────────────────────────────
[ -z "$LOCK" ] || [ "$LOCK" = "$SHIP" ] || warn_point "toolchain.lock sagt Node $LOCK_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Der Bau-Server baut dann mit einer anderen Hauptfassung, als in Produktion laeuft. Beide gehoeren auf dieselbe Zahl."
[ -z "$NVM" ] || [ "$NVM"  = "$SHIP" ] || warn_point ".nvmrc sagt Node $NVMRC_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Arbeitsplaetze pruefen dann gegen eine Fassung, die wir nicht ausliefern — genau daran ist Fehler #105 entstanden."
[ "$RUN"  = "$SHIP" ] || fail "Dieses Gate laeuft unter Node v$RUN_FULL, ausgeliefert wird Node $SHIP ($DOCKERFILE). Das Gate entscheidet, ob 'main' gut ist — es muss messen, was wir ausliefern. Auf dem Bau-Server Node $SHIP installieren (NodeSource: /etc/apt/sources.list.d/nodesource.sources auf node_$SHIP.x, dann 'apt-get install nodejs=<fassung>'), danach in signaling-server/ und daemon/ 'npm ci' — better-sqlite3 ist V8-ABI-gebunden und ueberlebt den Wechsel nicht."
[ -n "$RUN_UNDICI" ] || fail "Node v$RUN_FULL unter diesem Gate ist ein Distributions-Nachbau ($(command -v node)), nicht die offizielle Bau-Linie der Auslieferung: process.versions.undici fehlt, das eingebaute fetch kommt aus einem getrennten Paket. Dieselbe Nummer verhaelt sich dort anders als in Produktion (Deckblatt 1577: gekappte keep-alive-Verbindung). Node $SHIP von NodeSource installieren wie auf dem Bau-Server (/etc/apt/sources.list.d/nodesource.sources auf node_$SHIP.x plus Pin in /etc/apt/preferences.d/nodejs) — der Weg ohne Luecke fuer laufende Prozesse steht in Doku/0 App Module.md 0.54."

echo "Node-Hauptfassung gruen: alle vier Stellen sagen $SHIP, Bau-Linie offiziell (undici $RUN_UNDICI)."
