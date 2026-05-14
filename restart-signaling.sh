#!/usr/bin/env bash
# Aregoland — Signaling-Server neu bauen und starten.
# Argument: `prod` (Default), `dev` oder `all`. Frontend (Vite/Nginx) wird NICHT angefasst.
#
# Hintergrund: Seit 1131a laufen zwei Signaling-Container parallel — `aregoland-signaling`
# (Port 3001, app.aregoland.eu) und `aregoland-signaling-dev` (Port 3002, dev.aregoland.eu).
# Beide Container nutzen dasselbe Image und mounten dieselbe SQLite-Datei
# (signaling-server/data/spaces.db) — WAL-Mode regelt Concurrency.
set -euo pipefail

TARGET="${1:-prod}"
case "$TARGET" in
  prod|dev|all) ;;
  *) echo "Verwendung: $0 [prod|dev|all]" >&2; exit 1 ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLAG_FILE="/root/.signaling-restart-pending"

if [[ $EUID -ne 0 ]]; then
  echo "Fehler: muss als root laufen" >&2
  exit 1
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
# Jede Instanz hat ihr eigenes Image-Tag (`aregoland-signaling:app` und :dev),
# damit ein Push auf `main` (= dev-Build) nicht versehentlich den Production-
# Container neu startet. Dasselbe Dockerfile, nur das Tag unterscheidet sich.
declare -A IMG_TAG=( [aregoland-signaling]=aregoland-signaling:app
                    [aregoland-signaling-dev]=aregoland-signaling:dev )

UNITS=()
case "$TARGET" in
  prod) UNITS=(aregoland-signaling) ;;
  dev)  UNITS=(aregoland-signaling-dev) ;;
  all)  UNITS=(aregoland-signaling aregoland-signaling-dev) ;;
esac

# Tags, die wirklich (re)gebaut werden müssen.
TAGS_TO_BUILD=()
for unit in "${UNITS[@]}"; do
  TAGS_TO_BUILD+=("${IMG_TAG[$unit]}")
done
# Doppelte Einträge entfernen (z.B. all baut zweimal dasselbe Dockerfile, aber
# beide Tags müssen aktualisiert werden — `docker build -t a -t b` macht das in einem Rutsch).
mapfile -t TAGS_TO_BUILD < <(printf "%s\n" "${TAGS_TO_BUILD[@]}" | sort -u)

BUILD_ARGS=()
for tag in "${TAGS_TO_BUILD[@]}"; do BUILD_ARGS+=(-t "$tag"); done
echo "→ Docker-Image bauen: ${TAGS_TO_BUILD[*]} ..."
docker build --no-cache "${BUILD_ARGS[@]}" "$SCRIPT_DIR/signaling-server" --quiet
echo "  ✓ Image(s) bereit"

for unit in "${UNITS[@]}"; do
  echo "→ $unit neu starten ..."
  # enable falls noch nicht eingerichtet (idempotent)
  systemctl enable "$unit" >/dev/null 2>&1 || true
  systemctl restart "$unit"
  sleep 1
  if systemctl is-active --quiet "$unit"; then
    echo "  ✓ $unit läuft"
  else
    echo "  ✗ $unit-Start fehlgeschlagen" >&2
    journalctl -u "$unit" -n 20 --no-pager >&2
    exit 1
  fi
done

# ── Code-Verifikation (gegen den ersten gestarteten Container) ───────────────
echo "→ Code-Verifikation ..."
PRIMARY_CONTAINER="${UNITS[0]}"
CONTAINER_HASH=$(docker exec "$PRIMARY_CONTAINER" md5sum /home/node/app/server.js | cut -d" " -f1)
LOCAL_HASH=$(md5sum "$SCRIPT_DIR/signaling-server/server.js" | cut -d" " -f1)
if [ "$CONTAINER_HASH" != "$LOCAL_HASH" ]; then
  echo "  ✗ Code im Container stimmt nicht mit lokalem Code überein!" >&2
  exit 1
fi
echo "  ✓ Code-Verifikation erfolgreich"

# ── Flag-Datei entfernen ─────────────────────────────────────────────────────
if [[ -f "$FLAG_FILE" ]]; then
  rm -f "$FLAG_FILE"
  echo "  ✓ Pending-Restart-Flag entfernt"
fi

echo "✓ Signaling-Deploy abgeschlossen ($TARGET)"
