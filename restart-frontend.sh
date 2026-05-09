#!/usr/bin/env bash
# Aregoland — Frontend bauen und Nginx neu starten.
# Signaling-Server wird NICHT angefasst.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NGINX_SERVICE="nginx"

if [[ $EUID -ne 0 ]]; then
  echo "Fehler: muss als root laufen" >&2
  exit 1
fi

# ── Dependencies installieren (falls geändert) ───────────────────────────────
echo "→ Dependencies prüfen ..."
cd "$SCRIPT_DIR"
pnpm install --frozen-lockfile 2>/dev/null || pnpm install
echo "  ✓ Dependencies aktuell"

# ── Production Build ─────────────────────────────────────────────────────────
echo "→ Production Build (vite build) ..."
pnpm build
echo "  ✓ Build abgeschlossen"

# ── Build-Commit-Hash für Sync-Status-Badges in KZ ───────────────────────────
git rev-parse HEAD > dist/build-commit.txt
echo "  ✓ build-commit.txt = $(cat dist/build-commit.txt)"

# ── OTA-Bundle: Archiv + version.json (Aufgabe 1047) ─────────────────────────
# Native Hülle prüft /version.json gegen lokal gecachten Hash, lädt bundle-<hash>.tar.gz
# nach und extrahiert es im App-private Storage. Inhalt: dist/ ohne bundles/ (Hen-Ei)
# und ohne version.json (Manifest selbst).
echo "→ OTA-Bundle erzeugen ..."
BUNDLES_DIR="$SCRIPT_DIR/dist/bundles"
rm -rf "$BUNDLES_DIR"
mkdir -p "$BUNDLES_DIR"

# Reproduzierbares tar.gz: sortierte Reihenfolge, fester mtime, kein gzip-Timestamp.
TMP_TAR="$(mktemp)"
trap 'rm -f "$TMP_TAR"' EXIT
tar --sort=name --mtime='UTC 2020-01-01' \
    --owner=0 --group=0 --numeric-owner \
    --exclude='./bundles' --exclude='./version.json' \
    -C "$SCRIPT_DIR/dist" -cf - . | gzip -n > "$TMP_TAR"

BUNDLE_HASH="$(sha256sum "$TMP_TAR" | awk '{print $1}')"
BUNDLE_NAME="bundle-${BUNDLE_HASH}.tar.gz"
mv "$TMP_TAR" "$BUNDLES_DIR/$BUNDLE_NAME"
chmod 644 "$BUNDLES_DIR/$BUNDLE_NAME"
trap - EXIT
BUNDLE_SIZE="$(stat -c%s "$BUNDLES_DIR/$BUNDLE_NAME")"
BUILD_TIMESTAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
BUILD_COMMIT="$(cat dist/build-commit.txt)"

# version.json — Manifest, nicht gecacht (no-store via Nginx). Pfad relativ zum Endpoint.
cat > "$SCRIPT_DIR/dist/version.json" <<JSON
{
  "hash": "${BUNDLE_HASH}",
  "buildTimestamp": "${BUILD_TIMESTAMP}",
  "bundleUrl": "/bundles/${BUNDLE_NAME}",
  "bundleSize": ${BUNDLE_SIZE},
  "buildCommit": "${BUILD_COMMIT}"
}
JSON
echo "  ✓ Bundle: $BUNDLE_NAME ($BUNDLE_SIZE Bytes)"
echo "  ✓ version.json geschrieben"

# ── systemd Service-Files aktualisieren (falls geändert) ─────────────────────
SERVICES_CHANGED=0
for svc in aregoland-vite.service; do
  src="$SCRIPT_DIR/$svc"
  dst="/etc/systemd/system/$svc"
  if [[ -f "$src" ]] && { [[ ! -f "$dst" ]] || ! diff -q "$src" "$dst" > /dev/null 2>&1; }; then
    cp "$src" "$dst"
    SERVICES_CHANGED=1
    echo "  ✓ $svc aktualisiert"
  fi
done
if [[ $SERVICES_CHANGED -eq 1 ]]; then
  systemctl daemon-reload
fi

# ── Vite Dev-Server stoppen (Production nutzt dist/ über Nginx) ──────────────
VITE_SERVICE="aregoland-vite"
if systemctl is-active --quiet "$VITE_SERVICE" 2>/dev/null; then
  echo "→ Vite Dev-Server stoppen (Production braucht ihn nicht) ..."
  systemctl stop "$VITE_SERVICE"
  echo "  ✓ Vite gestoppt"
fi

# ── Nginx neu starten (um gecachte Dateien zu aktualisieren) ──────────────────
echo "→ Nginx neu starten ..."
systemctl restart "$NGINX_SERVICE"
sleep 1
if systemctl is-active --quiet "$NGINX_SERVICE"; then
  echo "  ✓ Nginx läuft"
else
  echo "  ✗ Nginx-Start fehlgeschlagen" >&2
  journalctl -u "$NGINX_SERVICE" -n 20 --no-pager >&2
  exit 1
fi

echo "✓ Frontend-Deploy abgeschlossen (Signaling unberührt)"
