#!/usr/bin/env bash
# Aregoland-Nest-Gerät — Installer für einen beliebigen Linux-Server (Aufgabe 577c).
#
# Richtet das persönliche Nest-Speicher-Gerät ein: eigener System-Nutzer, Node-
# Abhängigkeiten, Konfiguration (Server-Adresse, Speicher-Backend + Limit), und
# ein systemd-Dienst für den always-on-Lauf. Die KOPPLUNG (Verbinden mit dem
# eigenen Konto) läuft danach interaktiv im Terminal — nur wer Server-Zugriff
# hat (SSH = Besitzer), kann koppeln.
#
# Aufruf (als root):  sudo bash daemon/nest/install.sh
#
# Eigenbau: reine Shell + systemd + Node — kein Fremd-Installer.

set -euo pipefail

NEST_USER="aregoland-nest"
ENV_FILE="/etc/aregoland-nest.env"
DATADIR_DEFAULT="/var/lib/aregoland-nest"
SERVICE_NAME="aregoland-nest"

# Verzeichnis von daemon/ (eine Ebene über nest/).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPDIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "Bitte als root ausführen (sudo)." >&2
  exit 1
fi

echo "== Aregoland-Nest-Gerät einrichten =="

# 1. Node prüfen.
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js fehlt. Bitte Node 20+ installieren (https://nodejs.org) und erneut starten." >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "$NODE_MAJOR" -lt 20 ]]; then
  echo "Node 20+ nötig (gefunden: $(node -v))." >&2
  exit 1
fi

# 2. System-Nutzer (ohne Login-Shell) anlegen.
if ! id "$NEST_USER" >/dev/null 2>&1; then
  useradd --system --home "$DATADIR_DEFAULT" --shell /usr/sbin/nologin "$NEST_USER"
  echo "Nutzer $NEST_USER angelegt."
fi

# 3. Abhängigkeiten installieren (im daemon/-Verzeichnis).
echo "Installiere Node-Abhängigkeiten in $APPDIR …"
( cd "$APPDIR" && npm install --omit=dev >/dev/null 2>&1 ) || {
  echo "npm install fehlgeschlagen — bitte manuell in $APPDIR ausführen." >&2
  exit 1
}

# 4. Konfiguration abfragen (mit Vorgaben).
read -rp "Server-Adresse [https://aregoland.de]: " SERVER_URL
SERVER_URL="${SERVER_URL:-https://aregoland.de}"
read -rp "Daten-Verzeichnis (eigene Platte) [$DATADIR_DEFAULT]: " DATADIR
DATADIR="${DATADIR:-$DATADIR_DEFAULT}"
if [[ "$DATADIR" == /home/* ]]; then
  echo "WARNUNG: Ein Daten-Verzeichnis unter /home wird vom systemd-Schutz (ProtectHome) blockiert."
  echo "         Besser /var/lib/... oder /srv/... wählen."
fi
read -rp "Geräte-Name [Nest ($(hostname))]: " DEVICE_NAME
DEVICE_NAME="${DEVICE_NAME:-Nest ($(hostname))}"
read -rp "Speicher-Backend (fs = eigene Platte / s3) [fs]: " BACKEND
BACKEND="${BACKEND:-fs}"
read -rp "Speicher-Limit (z.B. 500GB, 2TB; leer = kein Limit): " LIMIT

mkdir -p "$DATADIR"
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# 5. EnvironmentFile schreiben.
{
  echo "AREGOLAND_SERVER_URL=$SERVER_URL"
  echo "NEST_DATA_DIR=$DATADIR"
  echo "NEST_DEVICE_NAME=$DEVICE_NAME"
  echo "NEST_STORAGE_BACKEND=$BACKEND"
  echo "NEST_STORAGE_LIMIT=$LIMIT"
  if [[ "$BACKEND" == "s3" ]]; then
    echo "# S3 als knoten-internes Ziel — eigener Bucket des Besitzers:"
    echo "S3_ENDPOINT="
    echo "S3_REGION=eu-central"
    echo "S3_BUCKET="
    echo "S3_ACCESS_KEY="
    echo "S3_SECRET_KEY="
  fi
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"
chown "$NEST_USER":"$NEST_USER" "$ENV_FILE"
echo "Konfiguration in $ENV_FILE geschrieben."
if [[ "$BACKEND" == "s3" ]]; then
  echo "Hinweis: S3-Zugangsdaten noch in $ENV_FILE eintragen."
fi

# 6. systemd-Dienst installieren (Platzhalter ersetzen).
sed -e "s#__APPDIR__#$APPDIR#g" -e "s#__DATADIR__#$DATADIR#g" \
  "$SCRIPT_DIR/aregoland-nest.service" > "/etc/systemd/system/$SERVICE_NAME.service"
systemctl daemon-reload
echo "Dienst $SERVICE_NAME installiert."

# 7. Jetzt koppeln (interaktiv, im Vordergrund). Druckt den Koppel-Code.
echo ""
echo "== Kopplung =="
echo "Gleich erscheint ein Koppel-Code. In der App einfügen:"
echo "  Wolke → Geräte & Sicherung → „Gerät hinzufügen“ → „Code einfügen“"
echo ""
# Die Konfiguration sauber laden (Werte mit Leerzeichen wie „Nest (host)" oder
# „2 TB" bleiben heil — KEIN Word-Splitting über xargs). Die Kopplung läuft
# einmalig als root und schreibt nur ins Daten-Verzeichnis; danach gehört alles
# wieder dem Dienst-Nutzer.
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
( cd "$APPDIR" && NEST_PAIR_ONLY=1 node nest/index.js )
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# 8. Dienst aktivieren.
echo ""
echo "Kopplung fertig — Dienst wird gestartet."
systemctl enable --now "$SERVICE_NAME"
echo ""
echo "Fertig. Status:  systemctl status $SERVICE_NAME"
echo "Logs:           journalctl -u $SERVICE_NAME -f"
