#!/usr/bin/env bash
# Arego Chat — Start-Skript
# Baut den Signaling-Server, installiert systemd-Services und startet alles.
# Muss als root laufen (Port 443 + systemd).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SIGNALING_SERVICE="aregoland-signaling"
VITE_SERVICE="aregoland-vite"
NGINX_SERVICE="nginx"

# ── Root-Check ────────────────────────────────────────────────────────────────
if [[ $EUID -ne 0 ]]; then
  echo "Fehler: start.sh muss als root ausgeführt werden (sudo ./start.sh)" >&2
  exit 1
fi

# ── 1. Signaling-Server Docker-Image bauen ────────────────────────────────────
echo "→ Docker-Image bauen: aregoland-signaling (--no-cache) ..."
docker build --no-cache -t aregoland-signaling "$SCRIPT_DIR/signaling-server" --quiet
echo "  ✓ Image bereit"

# ── 2. systemd Service-Files installieren (nur wenn geändert) ─────────────────
SERVICES_CHANGED=0
for svc in aregoland-signaling.service aregoland-vite.service; do
  src="$SCRIPT_DIR/$svc"
  dst="/etc/systemd/system/$svc"
  if [[ ! -f "$dst" ]] || ! diff -q "$src" "$dst" > /dev/null 2>&1; then
    cp "$src" "$dst"
    SERVICES_CHANGED=1
    echo "  ✓ $svc installiert/aktualisiert"
  fi
done

if [[ $SERVICES_CHANGED -eq 1 ]]; then
  systemctl daemon-reload
  systemctl enable "$SIGNALING_SERVICE" "$VITE_SERVICE"
  echo "  ✓ Services aktiviert (starten automatisch beim Neustart)"
fi

# ── 3. Services (neu)starten ──────────────────────────────────────────────────
echo "→ Signaling-Server starten (Port 3001) ..."
systemctl restart "$SIGNALING_SERVICE"
sleep 1
if systemctl is-active --quiet "$SIGNALING_SERVICE"; then
  echo "  ✓ Signaling läuft"
else
  echo "  ✗ Signaling-Start fehlgeschlagen — Logs:" >&2
  journalctl -u "$SIGNALING_SERVICE" -n 20 --no-pager >&2
  exit 1
fi

# ── 4. Code-Verifikation ─────────────────────────────────────────────────────
echo "→ Code-Verifikation: Container vs. lokaler Code ..."
CONTAINER_HASH=$(docker exec aregoland-signaling md5sum /home/node/app/server.js | cut -d" " -f1)
LOCAL_HASH=$(md5sum "$SCRIPT_DIR/signaling-server/server.js" | cut -d" " -f1)
if [ "$CONTAINER_HASH" != "$LOCAL_HASH" ]; then
  echo "  ✗ FEHLER: Code im Container stimmt nicht mit lokalem Code überein!" >&2
  echo "    Container: $CONTAINER_HASH" >&2
  echo "    Lokal:     $LOCAL_HASH" >&2
  exit 1
fi
echo "  ✓ Code-Verifikation erfolgreich (Hash: $LOCAL_HASH)"

echo "→ Vite Dev-Server starten (HTTP Port 5173, hinter Nginx) ..."
systemctl restart "$VITE_SERVICE"
sleep 2
if systemctl is-active --quiet "$VITE_SERVICE"; then
  echo "  ✓ Vite läuft"
else
  echo "  ✗ Vite-Start fehlgeschlagen — Logs:" >&2
  journalctl -u "$VITE_SERVICE" -n 20 --no-pager >&2
  exit 1
fi

echo "→ Nginx Reverse Proxy starten (HTTPS Port 443) ..."
systemctl restart "$NGINX_SERVICE"
sleep 1
if systemctl is-active --quiet "$NGINX_SERVICE"; then
  echo "  ✓ Nginx läuft"
else
  echo "  ✗ Nginx-Start fehlgeschlagen — Logs:" >&2
  journalctl -u "$NGINX_SERVICE" -n 20 --no-pager >&2
  exit 1
fi

# ── Status ────────────────────────────────────────────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo " Arego Chat läuft"
echo "  App:       https://aregoland.de/"
echo "  Vite:      http://127.0.0.1:5173  (nur intern)"
echo "  Signaling: ws://127.0.0.1:3001    (nur intern, via Nginx-Proxy)"
echo "  Nginx:     HTTPS :443 (SSL-Terminierung, Reverse Proxy)"
echo ""
echo " Logs live:"
echo "  journalctl -fu aregoland-vite"
echo "  journalctl -fu aregoland-signaling"
echo "  journalctl -fu nginx"
echo ""
echo " Stoppen:"
echo "  systemctl stop aregoland-vite aregoland-signaling nginx"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
