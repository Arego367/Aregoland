#!/usr/bin/env bash
# Aregoland — Signaling-Server neu bauen und starten.
# Argumente: `prod` (Default), `dev` oder `all`; dazu optional `--if-changed`
# (nur neu starten, wenn der laufende Dienst nicht dem Stand dieses Checkouts
# entspricht). Frontend (Vite/Nginx) wird NICHT angefasst.
#
# Hintergrund: Seit 1131a laufen zwei Signaling-Container parallel — `aregoland-signaling`
# (Port 3001, app.aregoland.eu) und `aregoland-signaling-dev` (Port 3002, dev.aregoland.eu).
# Beide Container nutzen dasselbe Image und mounten dieselbe SQLite-Datei
# (signaling-server/data/spaces.db) — WAL-Mode regelt Concurrency.
set -euo pipefail

TARGET=""
IF_CHANGED=0
for arg in "$@"; do
  case "$arg" in
    prod|dev|all) TARGET="$arg" ;;
    --if-changed) IF_CHANGED=1 ;;
    *) echo "Verwendung: $0 [prod|dev|all] [--if-changed]" >&2; exit 1 ;;
  esac
done
TARGET="${TARGET:-prod}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLAG_FILE="/root/.signaling-restart-pending"

if [[ $EUID -ne 0 ]]; then
  echo "Fehler: muss als root laufen" >&2
  exit 1
fi

# Jede Instanz hat ihr eigenes Image-Tag (`aregoland-signaling:app` und :dev),
# damit ein Push auf `main` (= dev-Build) nicht versehentlich den Production-
# Container neu startet. Dasselbe Dockerfile, nur das Tag unterscheidet sich.
declare -A IMG_TAG=( [aregoland-signaling]=aregoland-signaling:app
                    [aregoland-signaling-dev]=aregoland-signaling:dev )

UNITS=()
case "$TARGET" in
  prod) UNITS=(aregoland-signaling) ;;
  dev)  UNITS=(aregoland-signaling-dev) ;;
  # dev zuerst (2986d): startet der neue Stand dort nicht, wird prod gar
  # nicht erst angefasst.
  all)  UNITS=(aregoland-signaling-dev aregoland-signaling) ;;
esac

# Port je Instanz — daran misst der Neustart unten, ob der neue Stand wirklich
# antwortet (/api/health), nicht nur, ob systemd ihn gerade für aktiv hält.
declare -A PORT=( [aregoland-signaling]=3001 [aregoland-signaling-dev]=3002 )

# ── Stand-Kennung: aus welchem Quell-Stand läuft der Dienst? ─────────────────
# Jedes gebaute Image trägt die Kennung seines Quell-Stands als Label. Damit
# lässt sich später fragen „läuft dort noch der Stand dieses Checkouts?" —
# ohne diese Frage verschluckt ein einzelner roter Deploy-Lauf den Neustart
# dauerhaft (deploy.yml entschied früher allein am Datei-Diff EINES Commits).
STATE_LABEL="aregoland.signaling-state"
# Alles, was den laufenden Dienst bestimmt: der Ordner, aus dem das Image
# gebaut wird, und die beiden systemd-Units, die die Container starten.
STATE_PATHS=(signaling-server aregoland-signaling.service aregoland-signaling-dev.service)

# Git-Objekt-Kennungen aller verfolgten Dateien dieser Pfade zu einer kurzen
# Kennung verdichten. Git-Kennungen, nicht Datei-Zeitstempel: derselbe Commit
# ergibt auf jeder Maschine dieselbe Kennung. Nicht lesbar (kein Git-Checkout)
# → leer, und leer heißt weiter unten „Neustart nicht überspringen".
SOURCE_STATE=""
if state_tree="$(git -C "$SCRIPT_DIR" ls-tree -r HEAD -- "${STATE_PATHS[@]}" 2>/dev/null)" \
   && [[ -n "$state_tree" ]]; then
  SOURCE_STATE="$(printf '%s\n' "$state_tree" | sha256sum | cut -c1-16)"
fi

# Kennung, mit der ein Container wirklich gestartet wurde: das Label des
# Images, aus dem er entstanden ist. Über die Image-ID gelesen, nicht über das
# Tag — ein neu gebautes `:app` darf nicht über einen Container hinwegtäuschen,
# der noch aus dem alten Image läuft. Nichts lesbar → leere Ausgabe.
container_state() {
  local unit="$1" img_id state
  img_id="$(docker inspect --format '{{.Image}}' "$unit" 2>/dev/null)" || return 0
  [[ -n "$img_id" ]] || return 0
  state="$(docker inspect --format "{{index .Config.Labels \"$STATE_LABEL\"}}" "$img_id" 2>/dev/null)" || return 0
  if [[ "$state" == "<no value>" ]]; then state=""; fi
  printf '%s' "$state"
}

if [[ $IF_CHANGED -eq 1 ]]; then
  echo "→ Ausgelieferten Stand abgleichen (Soll: ${SOURCE_STATE:-unbekannt}) ..."
  NEEDS_RESTART=0
  if [[ -z "$SOURCE_STATE" ]]; then
    echo "  ! Quell-Stand nicht aus Git lesbar — Neustart wird NICHT übersprungen"
    NEEDS_RESTART=1
  else
    for unit in "${UNITS[@]}"; do
      # Ein gestoppter Container hat keinen Stand, den man vergleichen könnte —
      # und darf erst recht nicht gestoppt bleiben.
      if ! systemctl is-active --quiet "$unit"; then
        echo "  · $unit läuft nicht → Neustart"
        NEEDS_RESTART=1
        continue
      fi
      have="$(container_state "$unit")"
      if [[ "$have" == "$SOURCE_STATE" ]]; then
        echo "  ✓ $unit läuft auf dem Stand dieses Checkouts ($have)"
      else
        echo "  · $unit läuft auf ${have:-unbekanntem Stand} → Neustart"
        NEEDS_RESTART=1
      fi
    done
  fi
  if [[ $NEEDS_RESTART -eq 0 ]]; then
    echo "✓ Signaling ist auf Stand — kein Neustart nötig ($TARGET)"
    exit 0
  fi
fi

# ── systemd Service-Files aktualisieren (falls geändert) ─────────────────────
SERVICES_CHANGED=0
for unit in aregoland-signaling.service aregoland-signaling-dev.service; do
  src="$SCRIPT_DIR/$unit"
  dst="/etc/systemd/system/$unit"
  if [[ -f "$src" ]] && { [[ ! -f "$dst" ]] || ! diff -q "$src" "$dst" > /dev/null 2>&1; }; then
    cp "$src" "$dst"
    SERVICES_CHANGED=1
    echo "  ✓ $unit aktualisiert"
  fi
done
if [[ $SERVICES_CHANGED -eq 1 ]]; then
  systemctl daemon-reload
fi

# ── Docker-Image bauen ───────────────────────────────────────────────────────

# Tags, die wirklich (re)gebaut werden müssen.
TAGS_TO_BUILD=()
for unit in "${UNITS[@]}"; do
  TAGS_TO_BUILD+=("${IMG_TAG[$unit]}")
done
# Doppelte Einträge entfernen (z.B. all baut zweimal dasselbe Dockerfile, aber
# beide Tags müssen aktualisiert werden — `docker build -t a -t b` macht das in einem Rutsch).
mapfile -t TAGS_TO_BUILD < <(printf "%s\n" "${TAGS_TO_BUILD[@]}" | sort -u)

# ── Den laufenden Stand festhalten (2986d) ───────────────────────────────────
# Der Bau überschreibt `:app`/`:dev`. Startet der neue Stand dann nicht, muss
# der alte zurück — dafür bekommt sein Image vorher ein eigenes Tag
# (`:app-prev`/`:dev-prev`). Gemerkt wird das Image, aus dem der Container
# WIRKLICH läuft; läuft keiner, das bisherige Tag. Beides leer (erster Bau) →
# es gibt nichts zurückzuholen.
# Anlass: am 06.10.2026 fehlte user-stats.js im Image, und jeder Deploy ersetzte
# den laufenden prod-Container blind durch einen, der nicht startete — PROD
# antwortete 502, bis der Fix landete (Forgejo #397).
declare -A PREV_TAG=()
for unit in "${UNITS[@]}"; do
  prev_id="$(docker container inspect --format '{{.Image}}' "$unit" 2>/dev/null || true)"
  [[ -n "$prev_id" ]] || prev_id="$(docker image inspect --format '{{.Id}}' "${IMG_TAG[$unit]}" 2>/dev/null || true)"
  if [[ -n "$prev_id" ]] && docker tag "$prev_id" "${IMG_TAG[$unit]}-prev" 2>/dev/null; then
    PREV_TAG[$unit]="${IMG_TAG[$unit]}-prev"
    echo "  · $unit: bisheriger Stand gesichert als ${PREV_TAG[$unit]}"
  else
    echo "  ! $unit: kein bisheriger Stand zum Zurückholen" >&2
  fi
done

BUILD_ARGS=()
for tag in "${TAGS_TO_BUILD[@]}"; do BUILD_ARGS+=(-t "$tag"); done
# Stand-Kennung ins Image brennen — daran erkennt der nächste Deploy, ob der
# laufende Dienst schon dieser Quell-Stand ist.
if [[ -n "$SOURCE_STATE" ]]; then BUILD_ARGS+=(--label "$STATE_LABEL=$SOURCE_STATE"); fi
# Den Commit dieses Checkouts mitgeben (2989): der Dienst nennt ihn in
# /api/health (`commit`), und CC wartet mit der Dev-Prüfung, bis dev-Signaling
# den gelandeten Commit wirklich fährt — die Oberfläche kommt über core.yml
# 10–16 min früher an. Nicht lesbar → leer, der Dienst nennt dann keinen.
SOURCE_COMMIT="$(git -C "$SCRIPT_DIR" rev-parse HEAD 2>/dev/null || true)"
BUILD_ARGS+=(--build-arg "SIGNALING_COMMIT=$SOURCE_COMMIT")
echo "→ Docker-Image bauen: ${TAGS_TO_BUILD[*]} ..."
# Der Bau holt in beiden Stufen Alpine-Pakete aus dem Netz (dl-cdn.alpinelinux.org).
# Kommt er dort einen Moment nicht durch, bricht `apk add` ab und der ganze Deploy
# scheitert, obwohl am Code nichts falsch ist. Zwei Vorkehrungen:
#
# 1. Bis zu drei Versuche mit wachsender Pause. Deckt die Zucke ab und verschleiert
#    nichts: ein echter Fehler scheitert in jedem Versuch genauso.
# 2. Bau-Ausgabe mitschreiben und NUR im Fehlerfall zeigen. `--quiet` verschluckte
#    sie restlos — im Deploy-Log stand dann bloß „exit code: 3" ohne einen Satz
#    darüber, was apk eigentlich nicht konnte. (Der Code ist die Zahl der Pakete,
#    die apk nicht auflösen konnte — bei uns immer 3, also nichtssagend.)
BUILD_LOG="$(mktemp)"
BUILD_WAIT=(0 15 45)
BUILD_OK=0
for attempt in 0 1 2; do
  if [[ ${BUILD_WAIT[$attempt]} -gt 0 ]]; then
    echo "  ! Bau fehlgeschlagen — neuer Versuch in ${BUILD_WAIT[$attempt]}s (meist eine Netz-Zucke beim Paket-Download)" >&2
    sleep "${BUILD_WAIT[$attempt]}"
  fi
  if docker build --no-cache "${BUILD_ARGS[@]}" "$SCRIPT_DIR/signaling-server" \
       --progress=plain >"$BUILD_LOG" 2>&1; then
    BUILD_OK=1
    break
  fi
done
if [[ $BUILD_OK -eq 0 ]]; then
  echo "  ✗ Image-Bau in allen ${#BUILD_WAIT[@]} Versuchen fehlgeschlagen — Ausgabe des letzten:" >&2
  cat "$BUILD_LOG" >&2
  rm -f "$BUILD_LOG"
  exit 1
fi
rm -f "$BUILD_LOG"
echo "  ✓ Image(s) bereit"

# ── Bau-Zwischenstände wegräumen ─────────────────────────────────────────────
#
# Der Bau oben läuft mit `--no-cache`: BuildKit LIEST den Bau-Cache also nie.
# Es SCHREIBT ihn aber trotzdem, bei jedem Lauf aufs Neue. Der dicke Brocken ist
# die Werkzeug-Schicht der ersten Stufe (`apk add python3 make g++`, 313 MB) —
# `Usage count: 1`, danach liegt sie nur noch da. Zusammen rund 414 MB pro Bau.
#
# Ohne Wegräumen wächst das mit jedem Deploy weiter. Auf dem App-Server standen
# so 31,5 GB aus 76 Bau-Generationen (Aufgabe 1324): mehr als die Hälfte der
# belegten Platte, kein Byte davon je ein zweites Mal gelesen.
#
# ZWEI FALLEN, beide gemessen (1324):
#  • `--max-used-space` wird vom eingebauten docker-Treiber STILL geschluckt —
#    kein Fehler, keine Meldung, es passiert schlicht nichts (`Total: 0B`).
#    Nicht darauf bauen; der Deckel muss über `--filter until=` kommen.
#  • Ohne `-a` bleiben die dicken Schichten liegen: sie stehen als `Shared: true`
#    (ihre Blöcke hängen mit am Image), und ohne `-a` fasst prune die nicht an.
#    Von 31,5 GB kamen so nur 1,1 GB zurück.
#
# `until=` misst ab LETZTER BENUTZUNG, nicht ab Bauzeit. Der Lauf von eben hat
# seine Datensätze gerade angefasst — die bleiben also immer liegen, und mit
# ihnen die letzten Tage. Genau das ist die „nach und nach"-Bremse aus P6 an der
# einzigen Stelle, an der sie hier möglich ist: BuildKits Ablage steckt im
# Docker-Daemon und lässt sich nicht in die Datenmülltonne schieben, ohne den
# Daemon zu zerlegen. Beweglich ist nur das Fenster.
#
# Images fasst `buildx prune` nicht an — das laufende `aregoland-signaling:app`
# bleibt unberührt. Und scheitert das Wegräumen, hält das den Deploy nicht auf:
# dann liegt beim nächsten Mal eben etwas mehr da.
BUILD_CACHE_FENSTER="${AREGOLAND_BUILD_CACHE_FENSTER:-72h}"
echo "→ Bau-Zwischenstände älter als $BUILD_CACHE_FENSTER wegräumen ..."
if docker buildx prune --all --force --filter "until=$BUILD_CACHE_FENSTER" >/dev/null 2>&1; then
  echo "  ✓ Bau-Cache jetzt $(docker buildx du 2>/dev/null | awk '/^Total:/ {print $NF}')"
else
  echo "  ! Wegräumen fehlgeschlagen — übersprungen, der Deploy läuft weiter" >&2
fi

# Antwortet die Instanz auf /api/health mit status ok? Bis zu HEALTH_WAIT
# Sekunden — der Server öffnet seine Datenbank, bevor er lauscht. Ein Container,
# der beim Start abstürzt, kommt hier nie an (systemd startet ihn alle 5 s neu).
HEALTH_WAIT="${AREGOLAND_SIGNALING_HEALTH_WAIT:-60}"
healthy() {
  local port="$1" i
  for ((i = 0; i < HEALTH_WAIT; i += 2)); do
    if grep -q '"status":"ok"' <<<"$(curl -sf --max-time 2 "http://127.0.0.1:$port/api/health" 2>/dev/null)"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

for idx in "${!UNITS[@]}"; do
  unit="${UNITS[$idx]}"
  echo "→ $unit neu starten ..."
  # enable falls noch nicht eingerichtet (idempotent)
  systemctl enable "$unit" >/dev/null 2>&1 || true
  systemctl restart "$unit"
  if healthy "${PORT[$unit]}"; then
    echo "  ✓ $unit läuft und antwortet auf /api/health"
    continue
  fi
  # Der neue Stand startet nicht. Nicht liegen lassen: den alten zurückholen,
  # damit die Nutzer weiter einen Dienst haben — und den Deploy trotzdem ROT
  # beenden, damit der Fehler als Meldung (Fehlerbuch-Zeile) ankommt. Die
  # Stand-Kennung am zurückgeholten Image ist die alte; der nächste Deploy
  # versucht den neuen Stand darum von selbst wieder.
  echo "  ✗ $unit: neuer Stand antwortet nach ${HEALTH_WAIT}s nicht auf /api/health" >&2
  journalctl -u "$unit" -n 20 --no-pager >&2 || true
  if [[ -z "${PREV_TAG[$unit]:-}" ]]; then
    echo "  ✗ $unit: kein bisheriger Stand gesichert — der Dienst bleibt unten" >&2
    exit 1
  fi
  # Die Tags ALLER Instanzen, die noch nicht auf dem neuen Stand laufen, auf den
  # alten zurück — auch der noch nicht angefassten: sonst startete deren
  # nächster Neustart (Nacht-Neustart, Absturz) das kaputte Image.
  for rest in "${UNITS[@]:$idx}"; do
    if [[ -n "${PREV_TAG[$rest]:-}" ]]; then docker tag "${PREV_TAG[$rest]}" "${IMG_TAG[$rest]}"; fi
  done
  echo "→ $unit: bisherigen Stand zurückgeholt (${PREV_TAG[$unit]}), neu starten ..."
  systemctl restart "$unit"
  if healthy "${PORT[$unit]}"; then
    echo "  ✗ $unit: neuer Stand startet nicht — bisheriger Stand läuft weiter" >&2
  else
    echo "  ✗ $unit: neuer Stand startet nicht, und der bisherige kam auch nicht wieder hoch" >&2
    journalctl -u "$unit" -n 20 --no-pager >&2 || true
  fi
  # Die übrigen Instanzen nicht anfassen: sie laufen noch auf dem alten Stand.
  exit 1
done

# ── Code-Verifikation (gegen den zuletzt gestarteten Container — bei `all` prod) ─
echo "→ Code-Verifikation ..."
PRIMARY_CONTAINER="${UNITS[${#UNITS[@]}-1]}"
CONTAINER_HASH=$(docker exec "$PRIMARY_CONTAINER" md5sum /home/node/app/server.js | cut -d" " -f1)
LOCAL_HASH=$(md5sum "$SCRIPT_DIR/signaling-server/server.js" | cut -d" " -f1)
if [ "$CONTAINER_HASH" != "$LOCAL_HASH" ]; then
  echo "  ✗ Code im Container stimmt nicht mit lokalem Code überein!" >&2
  exit 1
fi
echo "  ✓ Code-Verifikation erfolgreich"

# Stand-Kennung gegenprüfen: fehlt sie am laufenden Image, kann `--if-changed`
# den ausgelieferten Stand nicht erkennen und startet ab dann bei JEDEM Deploy
# neu. Das ist die sichere Richtung (nie zu wenig), soll aber im Log stehen und
# nicht stumm passieren — darum nur ein Hinweis, kein Abbruch: der Dienst läuft
# an dieser Stelle schon korrekt auf dem neuen Stand.
if [[ -n "$SOURCE_STATE" ]]; then
  STAMPED="$(container_state "$PRIMARY_CONTAINER")"
  if [[ "$STAMPED" == "$SOURCE_STATE" ]]; then
    echo "  ✓ Stand-Kennung: $STAMPED"
  else
    echo "  ! Stand-Kennung fehlt am laufenden Image (erwartet $SOURCE_STATE, gefunden ${STAMPED:-keine}) — der nächste Deploy startet vorsorglich neu" >&2
  fi
fi

# ── Flag-Datei entfernen ─────────────────────────────────────────────────────
if [[ -f "$FLAG_FILE" ]]; then
  rm -f "$FLAG_FILE"
  echo "  ✓ Pending-Restart-Flag entfernt"
fi

echo "✓ Signaling-Deploy abgeschlossen ($TARGET)"
