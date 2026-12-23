#!/usr/bin/env bash
# Aregoland-Nest-Gerät — Proxmox-Container-Installer (Aufgabe 577c).
#
# Legt auf einem PROXMOX-HOST einen schlanken Debian-LXC-Container an und richtet
# darin das Nest-Speicher-Gerät ein (install.sh). Damit kann jeder mit einem
# Proxmox-Server in wenigen Minuten ein persönliches, immer-an Speicher-Gerät
# betreiben — die Nest-Daten liegen auf der eigenen Hardware (eiserne Regel).
#
# Aufruf (auf dem Proxmox-Host, als root — Proxmox → Knoten → Shell):
#   curl -fsSL https://aregoland.eu/nest/install-proxmox | bash
# (5927k: öffentlich ausgeliefert wie install.sh; die Fragen lesen darum von
# /dev/tty, nicht aus der Pipe.)
#
# 5927k: alles im SELBEN Fenster — der Container wird angelegt, das Nest darin
# eingerichtet und mit EINEM Code verbunden (Code in der App eingeben, fertig).
# Kein `pct enter`, keine Container-Konsole, kein Passwort. 6116g (Aras 5927):
# die Konsole des Containers ist ZU — `--cmode tty` (Anmeldung), root ohne
# Passwort (`passwd -l root`, der Updater hält es so, nest-console-lock.js);
# Neustart und Ausschalten gehen über die App, Wartung über den Notfall-Code.
# Auf dem Host liegt danach `aregoland-nest-pair [<ID>]`: er verbindet das
# Nest im Container neu, ohne dass man hineinmuss (`pct exec`) — und schließt
# die Konsole eines Containers, den eine ältere Fassung dieses Skripts mit
# `--cmode shell` (ohne Anmeldung) angelegt hat.
#
# Eigenbau: reine `pct`-Kommandos (Proxmox-Bordmittel) — kein Fremd-Tool.

set -euo pipefail

if ! command -v pct >/dev/null 2>&1; then
  echo "Dies ist kein Proxmox-Host (pct fehlt). Für einen normalen Server: install.sh nutzen." >&2
  exit 1
fi

# Container-Eckdaten abfragen.
read -rp "Container-ID (frei, z.B. 950): " CTID </dev/tty
CTID="${CTID:?Container-ID nötig}"
# 6808: a taken ID ends here. Further down a failure names the container left
# behind and how to remove it — that must never point at one that was here before.
if pct status "$CTID" >/dev/null 2>&1 || qm status "$CTID" >/dev/null 2>&1; then
  echo "Die ID $CTID ist schon vergeben. Bitte eine freie wählen. Es wurde nichts verändert." >&2
  exit 1
fi
read -rp "Speicher-Pool (z.B. local-lvm): " STORAGE </dev/tty
STORAGE="${STORAGE:-local-lvm}"
read -rp "Platten-Größe in GB [200]: " DISK </dev/tty
DISK="${DISK:-200}"
read -rp "RAM in MB [1024]: " RAM </dev/tty
RAM="${RAM:-1024}"
read -rp "Hostname [aregoland-nest]: " CTNAME </dev/tty
CTNAME="${CTNAME:-aregoland-nest}"

# Aktuelles Debian-Template sicherstellen — das NEUESTE, nicht eine feste
# Fassung. 2098bb: hier stand `debian-12-standard` fest verdrahtet. Aras' Host
# fährt inzwischen Debian 13; eine festgenagelte Fassung verschwindet
# irgendwann aus `pveam available`, und dann bricht das Skript an einer Stelle
# ab, die mit dem Nest nichts zu tun hat.
# 6808: only templates of the host's own architecture — the list carries amd64
# and arm64 side by side, and a container of the other one does not start.
ARCH="$(dpkg --print-architecture)"
TEMPLATE="$(pveam available --section system | awk -v end="_$ARCH[.]tar[.]" '$2 ~ /^debian-[0-9]+-standard_/ && $2 ~ end {print $2}' | sort -V | tail -1)"
if [[ -z "$TEMPLATE" ]]; then
  echo "Kein Debian-Standard-Template für $ARCH gefunden. Bitte 'pveam update' ausführen." >&2
  exit 1
fi
echo "Verwende Vorlage $TEMPLATE."

if ! grep -q "$TEMPLATE" <<<"$(pveam list local)"; then
  echo "Lade Template $TEMPLATE …"
  pveam download local "$TEMPLATE"
fi

# 6808: when creating or starting fails, say whether a container stayed behind.
container_failed() {
  echo "" >&2
  echo "$1" >&2
  if pct config "$CTID" >/dev/null 2>&1; then
    echo "Der Container $CTID ist auf diesem Host liegen geblieben. So entfernst du ihn:" >&2
    echo "  pct stop $CTID; pct destroy $CTID" >&2
  else
    echo "Es ist kein Container $CTID liegen geblieben." >&2
  fi
  exit 1
}

echo "Erstelle Container $CTID ($CTNAME) …"
pct create "$CTID" "local:vztmpl/$TEMPLATE" \
  --hostname "$CTNAME" \
  --cores 2 --memory "$RAM" \
  --rootfs "$STORAGE:$DISK" \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp \
  --features nesting=1 \
  --unprivileged 1 \
  --onboot 1 \
  --cmode tty || container_failed "Der Container $CTID konnte nicht angelegt werden."
pct start "$CTID" || container_failed "Der Container $CTID startet nicht."
sleep 5
# 6116g: dieser Container gehört dem Nest allein — sein Updater hält die
# Konsole zu (nest-console-lock.js liest diese Marke).
pct exec "$CTID" -- touch /etc/aregoland-nest-locked \
  || container_failed "Der Container $CTID ist angelegt, antwortet aber nicht."

# 5927k: der Host-Befehl zum (Neu-)Verbinden — er liegt bereit, bevor gekoppelt
# wird, damit ein Strg+C nie in „command not found“ endet. Er merkt sich den
# Container, schließt die Konsole eines älteren Containers (cmode shell → tty,
# 6116g) und ruft drinnen per `pct exec` `aregoland-nest-pair` auf — das braucht
# kein Terminal, nur den einen Code in der App.
echo "$CTID" > /etc/aregoland-nest-ct
cat > /usr/local/sbin/aregoland-nest-pair <<'HOSTPAIR'
#!/usr/bin/env bash
# Aregoland-Nest im Proxmox-Container neu verbinden (5927k). Aufruf: aregoland-nest-pair [<Container-ID>]
set -euo pipefail
CT="${1:-$(cat /etc/aregoland-nest-ct 2>/dev/null || true)}"
if [[ -z "$CT" ]]; then read -rp "Container-ID des Nests: " CT; fi
pct status "$CT" >/dev/null 2>&1 || { echo "Container $CT gibt es hier nicht." >&2; exit 1; }
echo "$CT" > /etc/aregoland-nest-ct
pct set "$CT" --cmode tty >/dev/null 2>&1 || true
[[ "$(pct status "$CT")" == *running* ]] || pct start "$CT"
pct exec "$CT" -- touch /etc/aregoland-nest-locked >/dev/null 2>&1 || true
exec pct exec "$CT" -- /usr/local/bin/aregoland-nest-pair
HOSTPAIR
chmod 755 /usr/local/sbin/aregoland-nest-pair

# Ein-Befehl-Installer IM Container ausführen — er bringt Node selbst mit, lädt
# das fertige Nest-Bundle öffentlich (kein Repo-Kopieren), richtet den Dienst
# ein und verbindet das Nest gleich hier mit EINEM Code (5927k: kein Terminal
# im Container nötig, `pct exec` reicht). Nur curl/ca-certificates müssen
# vorher da sein.
echo "Richte das Nest im Container ein …"
pct exec "$CTID" -- bash -lc '
  set -e
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://aregoland.eu/nest/install | bash
' || {
  echo ""
  echo "Nicht fertig verbunden. Später neu verbinden, hier auf dem Proxmox-Host:"
  echo "  aregoland-nest-pair $CTID"
  exit 1
}
