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

# Aktuelles Debian-Template sicherstellen — das NEUESTE, nicht eine feste
# Fassung. 2098bb: hier stand `debian-12-standard` fest verdrahtet. Aras' Host
# fährt inzwischen Debian 13; eine festgenagelte Fassung verschwindet
# irgendwann aus `pveam available`, und dann bricht das Skript an einer Stelle
# ab, die mit dem Nest nichts zu tun hat.
TEMPLATE="$(pveam available --section system | awk '/debian-[0-9]+-standard/{print $2}' | sort -V | tail -1)"
if [[ -z "$TEMPLATE" ]]; then
  echo "Kein Debian-Standard-Template gefunden. Bitte 'pveam update' ausführen." >&2
  exit 1
fi
echo "Verwende Vorlage $TEMPLATE."

if ! grep -q "$TEMPLATE" <<<"$(pveam list local)"; then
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

# Ein-Befehl-Installer IM Container ausführen — er bringt Node selbst mit, lädt
# das fertige Nest-Bundle öffentlich (kein Repo-Kopieren) und richtet den Dienst
# ein. Die gegenseitige Kopplung (Code S ↔ Code A) braucht ein echtes Terminal;
# `pct exec` hat keins, darum koppelt man danach in `pct enter`. Nur
# curl/ca-certificates müssen vorher da sein.
echo "Richte das Nest im Container ein (Ein-Befehl-Installer) …"
pct exec "$CTID" -- bash -lc '
  set -e
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://aregoland.eu/nest/install | bash
'

echo ""
echo "Fertig — der Knoten läuft. Jetzt KOPPELN (gegenseitiger Beweis):"
echo "  1.  pct enter $CTID"
echo "  2.  sudo aregoland-nest-pair"
echo "      → zeigt Code S (6 Zeichen, in der App eingeben), fragt dann Code A (aus der App)."
echo "Status:  pct exec $CTID -- journalctl -u aregoland-nest -n 30"
