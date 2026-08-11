#!/usr/bin/env bash
# Aregoland — Nest-Ein-Befehl-Installer öffentlich bereitstellen (Aufgabe 588a).
#
# Baut das fertige, öffentlich ladbare Nest-Bundle und legt es zusammen mit dem
# Installer-Skript in die ausgelieferten Frontend-Verzeichnisse, sodass es unter
#
#   https://aregoland.eu/nest/install          (das Installer-Skript)
#   https://aregoland.eu/nest/nest-bundle.tar.gz   (das fertige Nest-Programm)
#
# erreichbar ist (aregoland.eu serviert statisch aus dist-dev/ — die Datei wird
# über `location /` → try_files direkt ausgeliefert, kein nginx-Eintrag nötig).
#
# Läuft im Deploy nach dem Frontend-Build (deploy.yml). Der Build leert dist-*/
# bei jedem Lauf — darum platziert dieser Schritt /nest/ jedes Mal neu.
#
# Bundle-Inhalt (das ist das „fertige Programm", KEIN Quell-Repo):
#   aregoland-nest/
#     package.json   — schlanke Nest-Manifest-Datei (nur better-sqlite3)
#     identity.js    — gemeinsamer ECDSA-Keypair-Code (aus daemon/)
#     nest/*.js      — der Nest-Daemon
# Die Laufzeit-Bibliotheken holt der Installer auf dem Zielserver per `npm install`
# (vorgefertigte Binärdateien, plattform-passend) — darum kommen sie NICHT mit ins
# Bundle (arch-unabhängig, schlank). S3 ist nicht Teil des Standard-Wegs und
# braucht seit 992a auch keine Fremd-Bibliothek mehr — nur unseren eigenen
# s3-client.js (kommt mit ins Bundle, index.js lädt ihn erst bei Bedarf nach).
#
# Eigenbau: reine Shell + tar — kein Fremd-Werkzeug.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NEST="$REPO/daemon/nest"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

BUNDLE_ROOT="$STAGE/aregoland-nest"
mkdir -p "$BUNDLE_ROOT/nest"

# Gemeinsamer Identitäts-Code (eine Ebene über nest/, via ../identity.js importiert).
cp "$REPO/daemon/identity.js" "$BUNDLE_ROOT/identity.js"
# WebSocket-Client (991c): Eigenbau auf Nodes eingebautem WebSocket — liegt
# neben identity.js, weil nest/account-pairing.js ihn als ../websocket-client.js
# zieht. Fehlt er, startet das Nest gar nicht (ERR_MODULE_NOT_FOUND).
cp "$REPO/daemon/websocket-client.js" "$BUNDLE_ROOT/websocket-client.js"
# Eigener S3-Client (992a): nest/s3-storage.js zieht ihn als ../s3-client.js.
# Nur für NEST_STORAGE_BACKEND=s3 nötig, aber winzig — und ohne ihn wäre der
# S3-Weg auf dem Nest tot (der fs-Standardweg läuft weiter).
cp "$REPO/daemon/s3-client.js" "$BUNDLE_ROOT/s3-client.js"

# Nest-Laufzeit-Dateien (Installer/README/Tests bleiben draußen — die gehören
# nicht ins ausgelieferte Programm).
for f in \
  account-crypto.js account-pairing.js account-store.js byte-server.js \
  fs-storage.js index.js nest-byte-crypto.js nest-config.js nest-storage.js \
  s3-storage.js storage-quota.js aregoland-nest.service; do
  cp "$NEST/$f" "$BUNDLE_ROOT/nest/$f"
done

# Schlanke Bundle-Manifest-Datei — die EINE Laufzeit-Bibliothek des Nests
# (WebSocket bringt Node seit Fassung 22 selbst mit, 991c).
cat > "$BUNDLE_ROOT/package.json" <<'JSON'
{
  "name": "aregoland-nest",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "Aregoland-Nest-Gerät — persönliches, immer-an Speicher-Gerät (öffentliches Bundle).",
  "scripts": {
    "start": "node nest/index.js"
  },
  "dependencies": {
    "better-sqlite3": "^11.3.0"
  }
}
JSON

# Reproduzierbares tar.gz (sortiert, fester mtime, kein gzip-Timestamp).
BUNDLE_TAR="$STAGE/nest-bundle.tar.gz"
tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner \
    -C "$STAGE" -cf - aregoland-nest | gzip -n > "$BUNDLE_TAR"

PUBLISHED=0
for dist in dist-dev dist-app; do
  [[ -d "$REPO/$dist" ]] || continue
  D="$REPO/$dist/nest"
  mkdir -p "$D"
  cp "$NEST/install.sh" "$D/install"
  cp "$BUNDLE_TAR" "$D/nest-bundle.tar.gz"
  chmod 644 "$D/install" "$D/nest-bundle.tar.gz"
  echo "→ $dist/nest/{install,nest-bundle.tar.gz} bereitgestellt ($(stat -c%s "$D/nest-bundle.tar.gz") Bytes)"
  PUBLISHED=1
done

[[ "$PUBLISHED" -eq 1 ]] || { echo "WARNUNG: weder dist-dev/ noch dist-app/ vorhanden — nichts bereitgestellt." >&2; exit 1; }
echo "✓ Nest-Installer bereitgestellt (aregoland.eu/nest/install)."
