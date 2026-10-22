#!/usr/bin/env bash
# Aregoland-Haus-Knoten — Ein-Befehl-Installer (3510bp, Card 6.73).
#
# Richtet auf einem frischen Linux-Server einen Server für ein Haus ein — ohne
# Vorwissen, ohne Quellcode, ohne Docker:
#
#   curl -fsSL https://aregoland.eu/knoten/install | sudo bash
#   (Verkehrs-Knoten, nur Video an viele:  … | sudo bash -s -- --traffic)
#
# Was er tut, in dieser Reihenfolge:
#   1. Werkzeuge und Node 22+ nachholen, das Knoten-Programm laden und gegen die
#      veröffentlichte SHA-256 prüfen, BEVOR etwas als root entpackt wird.
#   2. Den Knoten als Dauer-Dienst einrichten (eigener System-Nutzer, systemd).
#   3. Den Server abschließen:
#        * SSH ohne Passwort-Anmeldung — NUR wenn schon eine Schlüssel-Anmeldung
#          eingerichtet ist (sonst sperrte er dich aus; dann sagt er es nur);
#        * Firewall: herein nur SSH, TLS (80/443 für die öffentliche Seite) und
#          WebRTC (7881 für Video), alles andere zu;
#        * Updates von selbst: das System (unattended-upgrades bzw.
#          dnf-automatic) und der Knoten selbst (täglich, geprüft wie oben).
#   4. Koppeln mit Beweis in beide Richtungen (3510al): er zeigt Code S → in der
#      App Haus → Einstellungen → Knoten → Hinzufügen eingeben; die App zeigt
#      Code A → hier eintippen.
#   2b. Nach dem Haus-Speicher fragen (S3, 3510df) — dort liegen die Daten des
#      Hauses versiegelt, nie auf dieser Platte; leer lassen = ohne.
#   5. Den Schlüssel des Knotens an diesen Rechner gebunden versiegeln
#      (systemd-creds): kein Passwort beim Neustart — aber wer den GANZEN Rechner
#      hat (Platte samt System), kann ihn entsiegeln. Das sagt er am Ende.
#
# `--update` (der tägliche Lauf): nur Schritt 1 + Dienst neu starten — außer der
# Knoten wurde aus seinem Haus entfernt: dann fällt sein versiegelter Schlüssel (3510cn).
#
# Prüflauf: `AREGOLAND_INSTALL_ROOT=<Ordner>` legt alle Dateien darunter ab und
# lässt die root-Prüfung weg (tests/node-installer.smoke.mjs, mit Stummel-
# Befehlen im PATH). Eigenbau: reine Shell + systemd + Node.

set -euo pipefail

R="${AREGOLAND_INSTALL_ROOT:-}"
SERVER_URL="https://app.aregoland.eu"
WS_URL="wss://app.aregoland.eu/ws-signal"
BASE_URL="${AREGOLAND_NODE_BASE_URL:-https://aregoland.eu/knoten}"
BUNDLE_URL="$BASE_URL/knoten-bundle.tar.gz"
INSTALL_URL="$BASE_URL/install"
NODE_USER="aregoland-node"
APPDIR="$R/opt/aregoland-node"
DATADIR="$R/var/lib/aregoland-node"
CONFDIR="$R/etc/aregoland-node"
ENV_FILE="$R/etc/aregoland-node.env"
CRED_FILE="$CONFDIR/identity.cred"
UNIT_DIR="$R/etc/systemd/system"
SERVICE="aregoland-node"
NODE_MAJOR_MIN=22

say() { echo "$@" >&2; }

MODE=install
KIND=main
for arg in "$@"; do
  case "$arg" in
    --update) MODE=update ;;
    --traffic) KIND=traffic ;;
  esac
done

if [[ -z "$R" && $EUID -ne 0 ]]; then
  say "Bitte als root ausführen:  curl -fsSL $INSTALL_URL | sudo bash"
  exit 1
fi

# ── Paketverwaltung ───────────────────────────────────────────────────────────
PKG=""
if command -v apt-get >/dev/null 2>&1; then PKG=apt
elif command -v dnf >/dev/null 2>&1; then PKG=dnf
elif command -v yum >/dev/null 2>&1; then PKG=yum
elif command -v pacman >/dev/null 2>&1; then PKG=pacman
elif command -v zypper >/dev/null 2>&1; then PKG=zypper
fi

pkg_install() {
  case "$PKG" in
    apt)    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null ;;
    dnf|yum) $PKG install -y -q "$@" >/dev/null ;;
    pacman) pacman -Sy --noconfirm "$@" >/dev/null ;;
    zypper) zypper --non-interactive install "$@" >/dev/null ;;
    *)      return 1 ;;
  esac
}

ensure_cmds() {
  local missing=()
  for c in "$@"; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
  [[ ${#missing[@]} -eq 0 ]] && return 0
  say "Installiere fehlende Werkzeuge: ${missing[*]}"
  pkg_install "${missing[@]}" ca-certificates || { say "Konnte ${missing[*]} nicht installieren — bitte von Hand nachholen."; exit 1; }
}

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge "$NODE_MAJOR_MIN" ]]
}

ensure_node() {
  node_ok && return 0
  say "Node $NODE_MAJOR_MIN+ fehlt — installiere es …"
  case "$PKG" in
    apt) curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1; pkg_install nodejs ;;
    dnf|yum) curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null 2>&1; pkg_install nodejs ;;
    pacman) pkg_install nodejs npm ;;
    zypper) pkg_install nodejs22 || pkg_install nodejs ;;
    *) say "Node konnte nicht automatisch installiert werden (https://nodejs.org)."; exit 1 ;;
  esac
  node_ok || { say "Node $NODE_MAJOR_MIN+ ist nach der Installation nicht verfügbar."; exit 1; }
}

# ── 1. Programm laden, prüfen, auspacken ─────────────────────────────────────
TMP_DIR=""
trap '[[ -n "$TMP_DIR" ]] && rm -rf "$TMP_DIR"' EXIT
fetch_program() {
  TMP_DIR="$(mktemp -d)"
  local tmp="$TMP_DIR"
  curl -fsSL "$BUNDLE_URL" -o "$tmp/knoten-bundle.tar.gz" || { say "Download fehlgeschlagen — $BUNDLE_URL nicht erreichbar."; exit 1; }
  curl -fsSL "$BUNDLE_URL.sha256" -o "$tmp/knoten-bundle.tar.gz.sha256" || { say "Prüfsumme nicht ladbar. Abbruch, nichts installiert."; exit 1; }
  local expected=""
  read -r expected _ < "$tmp/knoten-bundle.tar.gz.sha256" || true
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { say "Prüfsumme unlesbar. Abbruch, nichts installiert."; exit 1; }
  if ! ( cd "$tmp" && echo "$expected  knoten-bundle.tar.gz" | sha256sum -c --status - ); then
    say "Das geladene Programm passt NICHT zur veröffentlichten Prüfsumme — Abbruch, nichts installiert."
    exit 1
  fi
  say "Programm geprüft (SHA-256 $expected)."
  systemctl stop "$SERVICE" 2>/dev/null || true
  rm -rf "$APPDIR"
  mkdir -p "$APPDIR"
  tar -xzf "$tmp/knoten-bundle.tar.gz" -C "$APPDIR" --strip-components=1 || { say "Programm konnte nicht entpackt werden."; exit 1; }
  ( cd "$APPDIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || {
    say "Laufzeit-Bibliothek braucht Bau-Werkzeuge — hole sie nach …"
    case "$PKG" in
      apt) pkg_install build-essential python3 ;;
      dnf|yum) pkg_install gcc-c++ make python3 ;;
      pacman) pkg_install base-devel python ;;
      zypper) pkg_install gcc-c++ make python3 ;;
    esac
    ( cd "$APPDIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || { say "npm install fehlgeschlagen in $APPDIR."; exit 1; }
  }
}

ensure_cmds curl tar
command -v sha256sum >/dev/null 2>&1 || { say "sha256sum fehlt (Paket coreutils)."; exit 1; }
ensure_node

if [[ "$MODE" == "update" ]]; then
  # 3510cn: the house took this node off and it deleted its keys (the mark
  # `revoked`, daemon/revocation.js) — all but the sealed copy of its identity,
  # which lies here where only root may write. That goes now, and the service
  # stays off: a removed node gets no new program either.
  if [[ -f "$DATADIR/revoked" ]]; then
    rm -f "$CRED_FILE"
    systemctl disable --now "$SERVICE" 2>/dev/null || true
    say "Dieser Knoten wurde aus seinem Haus entfernt — der versiegelte Schlüssel ist gelöscht, der Dienst bleibt aus."
    exit 0
  fi
  fetch_program
  systemctl start "$SERVICE"
  say "Knoten aktualisiert und neu gestartet."
  exit 0
fi

say "== Aregoland-Haus-Knoten einrichten =="
fetch_program

# ── 2. Dienst ─────────────────────────────────────────────────────────────────
if ! id "$NODE_USER" >/dev/null 2>&1; then
  useradd --system --home "$DATADIR" --shell /usr/sbin/nologin "$NODE_USER"
fi
mkdir -p "$DATADIR" "$CONFDIR" "$UNIT_DIR"

# ── 2b. 3510df: the house's S3 bucket ─────────────────────────────────────────
# A main node keeps the house's data (posts, later state and files) sealed in
# the house's own S3 bucket, never on this disk (Aras 3510t). Asked once, from
# the terminal or from AREGOLAND_S3_* (unattended runs); kept on a second run.
# Without a bucket the node keeps no posts — members then catch up from each
# other only.
S3_LINES=""
if [[ -f "$ENV_FILE" ]]; then S3_LINES="$(grep -E '^S3_(ENDPOINT|BUCKET|ACCESS_KEY|SECRET_KEY|REGION)=' "$ENV_FILE" || true)"; fi
if [[ "$KIND" != "traffic" && -z "$S3_LINES" ]]; then
  ask_tty() { # $1 prompt, $2 env name, $3 = "secret" to hide the input
    local v="${!2:-}"
    if [[ -z "$v" && -z "${AREGOLAND_INSTALL_ROOT:-}" ]] && ( exec </dev/tty ) 2>/dev/null; then
      if [[ "${3:-}" == "secret" ]]; then read -r -s -p "$1" v </dev/tty || true; echo >&2; else read -r -p "$1" v </dev/tty || true; fi
    fi
    printf '%s' "$v"
  }
  S3E="$(ask_tty 'S3-Adresse des Haus-Speichers (z. B. https://fsn1.your-objectstorage.com, leer = ohne): ' AREGOLAND_S3_ENDPOINT)"
  if [[ -n "$S3E" ]]; then
    S3B="$(ask_tty 'Bucket: ' AREGOLAND_S3_BUCKET)"
    S3K="$(ask_tty 'Zugangsschlüssel (Access Key): ' AREGOLAND_S3_ACCESS_KEY)"
    S3S="$(ask_tty 'Geheimer Schlüssel (Secret Key): ' AREGOLAND_S3_SECRET_KEY secret)"
    S3R="$(ask_tty 'Region (leer = eu-central): ' AREGOLAND_S3_REGION)"
    if [[ -n "$S3B" && -n "$S3K" && -n "$S3S" ]]; then
      S3_LINES="S3_ENDPOINT=$S3E
S3_BUCKET=$S3B
S3_ACCESS_KEY=$S3K
S3_SECRET_KEY=$S3S
S3_REGION=${S3R:-eu-central}"
    else
      say "S3-Angaben unvollständig — der Knoten läuft ohne Haus-Speicher."
    fi
  fi
  if [[ -z "$S3_LINES" ]]; then
    say "Ohne Haus-Speicher (S3) hält der Knoten keine Beiträge; nachtragen in $ENV_FILE (S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION)."
  fi
fi
{
  echo "AREGOLAND_SERVER_URL=$SERVER_URL"
  echo "AREGOLAND_WS_URL=$WS_URL"
  echo "DAEMON_DATA_DIR=/var/lib/aregoland-node"
  echo "DAEMON_LABEL=$(hostname 2>/dev/null || echo Knoten)"
  echo "NODE_KIND=$KIND"
  if [[ -n "$S3_LINES" ]]; then printf '%s\n' "$S3_LINES"; fi
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"

# ── 3a. SSH ohne Passwort — nur mit vorhandener Schlüssel-Anmeldung ──────────
# 3510bt: the key must belong to the account that is installing — the one
# behind sudo, or root when run directly. A key of ANOTHER user does not help
# whoever runs this: with password login off, they would be locked out.
INSTALL_USER="${SUDO_USER:-root}"
has_key_login() {
  local home
  if [[ "$INSTALL_USER" == "root" ]]; then
    home="/root"
  else
    home="$(getent passwd "$INSTALL_USER" 2>/dev/null | cut -d: -f6)"
    home="${home:-/home/$INSTALL_USER}"
  fi
  local f="$R$home/.ssh/authorized_keys"
  [[ -s "$f" ]] && grep -qE '^(ssh-|ecdsa-|sk-)' "$f"
}
SSH_PORT="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"
SSH_PORT="${SSH_PORT:-22}"
if has_key_login; then
  mkdir -p "$R/etc/ssh/sshd_config.d"
  cat > "$R/etc/ssh/sshd_config.d/10-aregoland-node.conf" <<'SSHD'
# Aregoland-Haus-Knoten (3510bp): Anmeldung nur mit Schlüssel.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
  if sshd -t 2>/dev/null; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
    say "SSH: Anmeldung nur noch mit Schlüssel."
  else
    rm -f "$R/etc/ssh/sshd_config.d/10-aregoland-node.conf"
    say "SSH: Einstellung nicht übernommen (sshd -t meldet einen Fehler) — Passwort-Anmeldung bleibt, wie sie war."
  fi
else
  say "SSH: Für $INSTALL_USER ist keine Schlüssel-Anmeldung eingerichtet — die Passwort-Anmeldung bleibt AN,"
  say "     sonst sperrtest du dich aus. Richte einen SSH-Schlüssel ein und starte den Installer noch einmal."
fi

# ── 3b. Firewall ─────────────────────────────────────────────────────────────
if command -v docker >/dev/null 2>&1; then
  say "Firewall: Docker ist auf diesem Server — Docker verwaltet die Firewall selbst, darum bleibt sie unangetastet."
else
  command -v nft >/dev/null 2>&1 || pkg_install nftables || true
  if command -v nft >/dev/null 2>&1; then
    cat > "$CONFDIR/firewall.nft" <<NFT
# Aregoland-Haus-Knoten (3510bp): herein nur SSH, TLS und WebRTC.
table inet aregoland_node
delete table inet aregoland_node
table inet aregoland_node {
  chain input {
    type filter hook input priority 0; policy drop;
    ct state established,related accept
    iif lo accept
    meta l4proto { icmp, ipv6-icmp } accept
    tcp dport $SSH_PORT accept
    tcp dport { 80, 443, 7881 } accept
    udp dport 7881 accept
  }
}
NFT
    cat > "$UNIT_DIR/aregoland-node-firewall.service" <<UNIT
[Unit]
Description=Aregoland-Haus-Knoten: Firewall
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/aregoland-node/firewall.nft
ExecStop=/usr/sbin/nft delete table inet aregoland_node

[Install]
WantedBy=multi-user.target
UNIT
    say "Firewall: herein nur SSH ($SSH_PORT), 80/443 und 7881."
  else
    say "Firewall: nft nicht verfügbar — keine Firewall eingerichtet."
  fi
fi

# ── 3c. Updates von selbst ───────────────────────────────────────────────────
case "$PKG" in
  apt)
    command -v unattended-upgrade >/dev/null 2>&1 || pkg_install unattended-upgrades || true
    mkdir -p "$R/etc/apt/apt.conf.d"
    cat > "$R/etc/apt/apt.conf.d/20auto-upgrades" <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
    say "Updates: das System spielt Sicherheits-Updates von selbst ein (unattended-upgrades)." ;;
  dnf)
    pkg_install dnf-automatic || true
    systemctl enable --now dnf-automatic-install.timer >/dev/null 2>&1 || true
    say "Updates: das System spielt Updates von selbst ein (dnf-automatic)." ;;
  *) say "Updates: für diese Paketverwaltung richtet der Installer keine automatischen System-Updates ein." ;;
esac
mkdir -p "$R/usr/local/sbin"
cat > "$R/usr/local/sbin/aregoland-node-update" <<UPD
#!/usr/bin/env bash
# Aregoland-Haus-Knoten: tägliches Update (3510bp) — derselbe geprüfte Weg wie die Einrichtung.
set -euo pipefail
curl -fsSL $INSTALL_URL | bash -s -- --update
UPD
chmod 755 "$R/usr/local/sbin/aregoland-node-update"
cat > "$UNIT_DIR/aregoland-node-update.service" <<'UNIT'
[Unit]
Description=Aregoland-Haus-Knoten: Update
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/aregoland-node-update
UNIT
cat > "$UNIT_DIR/aregoland-node-update.timer" <<'UNIT'
[Unit]
Description=Aregoland-Haus-Knoten: tägliches Update

[Timer]
OnCalendar=daily
RandomizedDelaySec=2h
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# ── 4. Koppeln (Code S → App, Code A → hier) ─────────────────────────────────
# Schon versiegelt = schon gekoppelt: ein zweiter Lauf erzeugte hier sonst eine
# neue Identität, die nicht zum Knoten im Haus passt. Neu koppeln heißt: erst
# `systemctl stop aregoland-node`, dann $DATADIR und $CRED_FILE löschen.
set -a; . "$ENV_FILE"; set +a
export DAEMON_DATA_DIR="$DATADIR"
PAIRED=0
if [[ -f "$CRED_FILE" ]]; then
  say "Koppeln: dieser Knoten ist schon gekoppelt (Schlüssel versiegelt) — übersprungen."
  PAIRED=1
elif { : </dev/tty; } 2>/dev/null; then
  if ( cd "$APPDIR" && DAEMON_PAIR_ONLY=1 node index.js </dev/tty ); then PAIRED=1; fi
else
  say "Kein Terminal — Code A kommt aus der Datei $DATADIR/pair-code-a (der Knoten sagt es gleich)."
  if ( cd "$APPDIR" && DAEMON_PAIR_ONLY=1 node index.js ); then PAIRED=1; fi
fi
[[ "$PAIRED" -eq 1 ]] || { say "Koppeln nicht abgeschlossen — den Installer einfach noch einmal starten."; exit 1; }

# ── 5. Schlüssel versiegeln ──────────────────────────────────────────────────
CRED_LINE=""
if [[ -f "$DATADIR/identity.json" ]] && command -v systemd-creds >/dev/null 2>&1; then
  if systemd-creds encrypt --name=node-identity "$DATADIR/identity.json" "$CRED_FILE"; then
    chmod 600 "$CRED_FILE"
    rm -f "$DATADIR/identity.json"
  fi
fi
if [[ -f "$CRED_FILE" ]]; then
  CRED_LINE="LoadCredentialEncrypted=node-identity:/etc/aregoland-node/identity.cred"
  SEALED=1
else
  SEALED=0
fi

sed -e "s#__APPDIR__#/opt/aregoland-node#g" -e "s#__DATADIR__#/var/lib/aregoland-node#g" -e "s#__CRED_LINE__#$CRED_LINE#" \
  "$APPDIR/aregoland-node.service" > "$UNIT_DIR/$SERVICE.service"
chown -R "$NODE_USER":"$NODE_USER" "$DATADIR"
chown "$NODE_USER":"$NODE_USER" "$ENV_FILE"

systemctl daemon-reload
[[ -f "$UNIT_DIR/aregoland-node-firewall.service" ]] && systemctl enable --now aregoland-node-firewall.service >/dev/null 2>&1 || true
systemctl enable --now aregoland-node-update.timer >/dev/null 2>&1 || true
systemctl enable --now "$SERVICE" >/dev/null 2>&1

say ""
say "Fertig — der Knoten gehört jetzt zum Haus und läuft als Dauer-Dienst."
if [[ "$SEALED" -eq 1 ]]; then
  say "WICHTIG: Der Schlüssel des Knotens liegt an diesen Rechner gebunden versiegelt — beim Neustart"
  say "braucht es kein Passwort. Wer aber den GANZEN Rechner hat (Platte samt System), kann ihn entsiegeln."
else
  say "WICHTIG: systemd-creds fehlt — der Schlüssel des Knotens liegt UNVERSIEGELT in $DATADIR (nur root"
  say "und der Knoten lesen ihn). Wer die Platte hat, hat den Schlüssel."
fi
say "Status:  systemctl status $SERVICE      Logs:  journalctl -u $SERVICE -f"
