#!/usr/bin/env bash
# Aregoland-Nest-Gerät — Ein-Befehl-Installer (Aufgabe 588a).
#
# Richtet auf einem frischen Linux-Server das persönliche Nest-Speicher-Gerät
# komplett ein — OHNE Quellcode zu klonen, OHNE Forgejo-Login, OHNE eine einzige
# interaktive Frage. Das fertige Nest-Programm wird als öffentliches Bundle
# geladen (kein privates Repo).
#
#   curl -fsSL https://aregoland.eu/nest/install | bash
#
# Alle Vorgaben sind fest eingebacken statt abgefragt:
#   * Server-Adresse: der eine Aregoland-Server (app.aregoland.eu).
#   * Speicher: die lokale Platte (automatisch). Kein Limit/Pfad/Backend beim
#     Install — Speicher-Limit und Geräte-Name stellt man später in der App ein
#     (Wolke → Geräte & Sicherung). S3 ist NICHT mehr Teil des Standard-Wegs.
#
# Am Ende zeigt der Installer NUR den Koppel-Code (eine Zeile) — den fügt man in
# der App ein (Wolke → Geräte & Sicherung → „Gerät hinzufügen" → „Code einfügen").
#
# Eigenbau: reine Shell + systemd + Node — kein Fremd-Installer. Node ist die
# Laufzeit-Plattform (keine Wahl-Abhängigkeit); die zwei Laufzeit-Bibliotheken
# des Nests (ws, better-sqlite3, beide von Aras freigegeben) holt `npm install`.

set -euo pipefail

# ── Feste Vorgaben (statt Abfrage) ───────────────────────────────────────────
SERVER_URL="https://app.aregoland.eu"
WS_URL="wss://app.aregoland.eu/ws-signal"
BUNDLE_URL="https://aregoland.eu/nest/nest-bundle.tar.gz"
NEST_USER="aregoland-nest"
APPDIR="/opt/aregoland-nest"
DATADIR="/var/lib/aregoland-nest"
ENV_FILE="/etc/aregoland-nest.env"
SERVICE_NAME="aregoland-nest"
NODE_MAJOR_MIN=20

say() { echo "$@" >&2; }   # alle Hinweise auf stderr — stdout bleibt für den Code frei

if [[ $EUID -ne 0 ]]; then
  say "Bitte als root ausführen:  curl -fsSL $BUNDLE_URL >/dev/null; sudo bash"
  say "  (z.B.  curl -fsSL https://aregoland.eu/nest/install | sudo bash )"
  exit 1
fi

say "== Aregoland-Nest-Gerät einrichten =="

# ── 1. Grund-Werkzeuge sicherstellen (curl, tar, ca-certificates) ────────────
PKG=""
if command -v apt-get >/dev/null 2>&1; then PKG=apt
elif command -v dnf >/dev/null 2>&1; then PKG=dnf
elif command -v yum >/dev/null 2>&1; then PKG=yum
elif command -v pacman >/dev/null 2>&1; then PKG=pacman
elif command -v zypper >/dev/null 2>&1; then PKG=zypper
fi

ensure_pkgs() {
  # installiert fehlende Pakete je nach Paketverwaltung, ohne Rückfrage
  local missing=()
  for c in "$@"; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
  [[ ${#missing[@]} -eq 0 ]] && return 0
  say "Installiere fehlende Werkzeuge: ${missing[*]}"
  case "$PKG" in
    apt)    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}" ca-certificates >/dev/null ;;
    dnf)    dnf install -y -q "${missing[@]}" ca-certificates >/dev/null ;;
    yum)    yum install -y -q "${missing[@]}" ca-certificates >/dev/null ;;
    pacman) pacman -Sy --noconfirm "${missing[@]}" ca-certificates >/dev/null ;;
    zypper) zypper --non-interactive install "${missing[@]}" ca-certificates >/dev/null ;;
    *)      say "Konnte ${missing[*]} nicht automatisch installieren — bitte von Hand nachholen."; exit 1 ;;
  esac
}
ensure_pkgs curl tar

# ── 2. Node 20+ sicherstellen (Laufzeit-Plattform) ───────────────────────────
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge "$NODE_MAJOR_MIN" ]]
}
if ! node_ok; then
  say "Node $NODE_MAJOR_MIN+ fehlt — installiere es …"
  case "$PKG" in
    apt)
      curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs >/dev/null
      ;;
    dnf|yum)
      curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
      $PKG install -y -q nodejs >/dev/null
      ;;
    pacman) pacman -Sy --noconfirm nodejs npm >/dev/null ;;
    zypper) zypper --non-interactive install nodejs22 >/dev/null 2>&1 || zypper --non-interactive install nodejs >/dev/null ;;
    *)      say "Node konnte nicht automatisch installiert werden. Bitte Node $NODE_MAJOR_MIN+ installieren (https://nodejs.org) und erneut starten."; exit 1 ;;
  esac
fi
node_ok || { say "Node $NODE_MAJOR_MIN+ ist nach der Installation nicht verfügbar — bitte manuell installieren."; exit 1; }
command -v npm >/dev/null 2>&1 || { say "npm fehlt (gehört zu Node) — bitte Node neu installieren."; exit 1; }
say "Node: $(node -v)"

# ── 3. Nest-Programm laden (öffentliches Bundle, kein Repo) ──────────────────
say "Lade das Nest-Programm von $BUNDLE_URL …"
TMP_TAR="$(mktemp)"
trap 'rm -f "$TMP_TAR"' EXIT
curl -fsSL "$BUNDLE_URL" -o "$TMP_TAR" || { say "Download fehlgeschlagen — $BUNDLE_URL nicht erreichbar."; exit 1; }

# Laufenden Dienst vorm Überschreiben stoppen (sauberes Re-Install/Update).
systemctl stop "$SERVICE_NAME" 2>/dev/null || true

# In ein frisches APPDIR auspacken (alte Programm-Dateien ersetzen, Daten bleiben
# getrennt unter DATADIR). Das Bundle hat genau einen Wurzelordner.
rm -rf "$APPDIR"
mkdir -p "$APPDIR"
tar -xzf "$TMP_TAR" -C "$APPDIR" --strip-components=1 || { say "Bundle konnte nicht entpackt werden."; exit 1; }

# ── 4. Laufzeit-Bibliotheken holen (ws + better-sqlite3) ─────────────────────
# Beide sind von Aras freigegeben; better-sqlite3 bringt vorgefertigte Binärdateien
# mit (kein Compiler nötig auf gängigen Servern). Schlägt das mangels Fertig-Binär
# auf einer ungewöhnlichen Plattform fehl, holen wir einmalig die Bau-Werkzeuge nach.
say "Installiere Laufzeit-Bibliotheken …"
if ! ( cd "$APPDIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ); then
  say "Erst-Installation brauchte Bau-Werkzeuge — hole sie nach und versuche erneut …"
  case "$PKG" in
    apt)    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq build-essential python3 >/dev/null ;;
    dnf|yum) $PKG groupinstall -y -q "Development Tools" >/dev/null 2>&1 || true; $PKG install -y -q gcc-c++ make python3 >/dev/null ;;
    pacman) pacman -Sy --noconfirm base-devel python >/dev/null ;;
    zypper) zypper --non-interactive install -t pattern devel_basis >/dev/null 2>&1 || true; zypper --non-interactive install gcc-c++ make python3 >/dev/null ;;
  esac
  ( cd "$APPDIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || {
    say "npm install fehlgeschlagen — bitte in $APPDIR manuell ausführen und Fehler prüfen."; exit 1;
  }
fi

# ── 5. System-Nutzer + Daten-Verzeichnis ─────────────────────────────────────
if ! id "$NEST_USER" >/dev/null 2>&1; then
  useradd --system --home "$DATADIR" --shell /usr/sbin/nologin "$NEST_USER"
  say "System-Nutzer $NEST_USER angelegt."
fi
mkdir -p "$DATADIR"
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# ── 6. Konfiguration schreiben (feste Werte, keine Abfrage) ──────────────────
# Speicher-Limit und Geräte-Name werden NICHT hier gesetzt — Default ist „freie
# Platte / Nest (<hostname>)", alles Weitere stellt der Nutzer in der App ein.
{
  echo "AREGOLAND_SERVER_URL=$SERVER_URL"
  echo "AREGOLAND_WS_URL=$WS_URL"
  echo "NEST_DATA_DIR=$DATADIR"
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"
chown "$NEST_USER":"$NEST_USER" "$ENV_FILE"

# ── 7. systemd-Dienst installieren ───────────────────────────────────────────
sed -e "s#__APPDIR__#$APPDIR#g" -e "s#__DATADIR__#$DATADIR#g" \
  "$APPDIR/nest/aregoland-nest.service" > "/etc/systemd/system/$SERVICE_NAME.service"
systemctl daemon-reload

# ── 8. Identität erzeugen + Koppel-Code ermitteln (ohne zu warten) ───────────
# Der Dienst übernimmt danach die eigentliche Kopplung (lauscht auf den in der
# App eingefügten Anker). Code als root erzeugen, dann DATADIR wieder dem Dienst-
# Nutzer übergeben.
set -a; . "$ENV_FILE"; set +a
PAIR_CODE="$( NEST_PRINT_CODE=1 node "$APPDIR/nest/index.js" )"
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# ── 9. Dienst starten (er führt die Kopplung durch, sobald der Code in der App ist) ─
systemctl enable --now "$SERVICE_NAME" >/dev/null 2>&1

# ── 10. Ergebnis: NUR der Koppel-Code (eine Zeile) ───────────────────────────
say ""
say "Fertig. In der App einfügen: Wolke → Geräte & Sicherung → „Gerät hinzufügen\" → „Code einfügen\""
say "Koppel-Code:"
echo "$PAIR_CODE"
say ""
say "Status:  systemctl status $SERVICE_NAME      Logs:  journalctl -u $SERVICE_NAME -f"
