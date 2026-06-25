#!/usr/bin/env bash
# Aregoland-Nest-Gerät — Proxmox-Container-Installer (Aufgabe 577c).
#
# Legt auf einem PROXMOX-HOST einen schlanken Debian-LXC-Container an und richtet
# darin das Nest-Speicher-Gerät ein (install.sh). Damit kann jeder mit einem
# Proxmox-Server in wenigen Minuten ein persönliches, immer-an Speicher-Gerät
# betreiben — die Nest-Daten liegen auf der eigenen Hardware (eiserne Regel).
#
# Aufruf (auf dem Proxmox-Host, als root):
#   bash daemon/nest/install-proxmox.sh
#
# Eigenbau: reine `pct`-Kommandos (Proxmox-Bordmittel) — kein Fremd-Tool.

set -euo pipefail

if ! command -v pct >/dev/null 2>&1; then
  echo "Dies ist kein Proxmox-Host (pct fehlt). Für einen normalen Server: install.sh nutzen." >&2
  exit 1
fi

# Container-Eckdaten abfragen.
read -rp "Container-ID (frei, z.B. 950): " CTID
CTID="${CTID:?Container-ID nötig}"
read -rp "Speicher-Pool (z.B. local-lvm): " STORAGE
STORAGE="${STORAGE:-local-lvm}"
read -rp "Platten-Größe in GB [200]: " DISK
DISK="${DISK:-200}"
read -rp "RAM in MB [1024]: " RAM
RAM="${RAM:-1024}"
read -rp "Hostname [aregoland-nest]: " CTNAME
CTNAME="${CTNAME:-aregoland-nest}"

# Aktuelles Debian-Template sicherstellen.
TEMPLATE="$(pveam available --section system | awk '/debian-12-standard/{print $2}' | sort | tail -1)"
if [[ -z "$TEMPLATE" ]]; then
  echo "Kein Debian-12-Template gefunden. Bitte 'pveam update' ausführen." >&2
  exit 1
fi
if ! pveam list local | grep -q "$TEMPLATE"; then
  echo "Lade Template $TEMPLATE …"
  pveam download local "$TEMPLATE"
fi

echo "Erstelle Container $CTID ($CTNAME) …"
pct create "$CTID" "local:vztmpl/$TEMPLATE" \
  --hostname "$CTNAME" \
  --cores 2 --memory "$RAM" \
  --rootfs "$STORAGE:$DISK" \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp \
  --features nesting=1 \
  --unprivileged 1 \
  --onboot 1
pct start "$CTID"
sleep 5

echo "Installiere Node + Nest im Container …"
pct exec "$CTID" -- bash -lc '
  set -e
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates git build-essential python3 >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs >/dev/null
  node -v
'

# daemon/-Verzeichnis in den Container kopieren.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPDIR="$(cd "$SCRIPT_DIR/.." && pwd)"
echo "Kopiere App nach /opt/aregoland/daemon im Container …"
pct exec "$CTID" -- mkdir -p /opt/aregoland/daemon
tar -C "$APPDIR" --exclude node_modules --exclude data -cf - . | pct exec "$CTID" -- tar -C /opt/aregoland/daemon -xf -

echo ""
echo "== Letzter Schritt: Kopplung im Container =="
echo "Jetzt im Container den Installer ausführen (er druckt den Koppel-Code):"
echo "  pct exec $CTID -- bash /opt/aregoland/daemon/nest/install.sh"
echo ""
echo "Oder direkt in den Container: pct enter $CTID"
