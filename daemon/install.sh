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
#   2c. Video (3510fx): nach einem Namen für diesen Server fragen
#      (video.mein-haus.de), prüfen, dass er auf diesen Rechner zeigt, ein
#      Zertifikat von Actalis holen (EU-Zertifizierungsstelle, 5760; certbot
#      aus der Paketverwaltung, ohne E-Mail-Adresse, erneuert sich selbst), den Video-Server LiveKit in
#      einer festen, geprüften Fassung einrichten, davor den TLS-Zugang auf 443
#      (daemon/tls-proxy.js), und fragen, wie viele Personen er je Anruf trägt.
#      Größere Anrufe teilt er mit den anderen Servern des Hauses über den
#      Weiterleiter (daemon/forwarder/: LiveKits Go-Bibliothek „server-sdk-go",
#      Apache 2.0, und Pion, MIT) — kein weiterer Port, er verbindet sich nur
#      nach außen. Leer lassen = ohne Video.
#   2e. Haus-Leitung (5566, nur Haupt-Knoten): die eigene Tür des Knotens, an
#      der sich die Mitglieder des Hauses anmelden (daemon/house-line-server.js).
#      Ihr Name ist der Video-Name (Enter) oder ein eigener, geprüft wie oben;
#      das Zertifikat von Actalis erneuert sich selbst (der Haken sagt es
#      dem Knoten mit SIGHUP). Port 8443 (AREGOLAND_HOUSE_LINE_PORT), in der
#      Firewall offen; am Ende fragt er die Tür unter ihrem Namen (/house-line).
#      Danach fragt er den Aregoland-Server, ob sie VON AUSSEN erreichbar ist
#      (POST /house-line-reach, 5527c) — nicht erreichbar wird klar gewarnt,
#      nie abgebrochen (Aras Q756); die Antwort bleibt für das Koppeln liegen.
#   2f. Relay (5660, nur mit Haus-Leitung): ein eigener Relay-Server für die
#      Anrufe des Hauses (coturn aus der Paketverwaltung, wie beim Nest), damit
#      kein Haus-Anruf über den Aregoland-Server läuft. Unter dem Namen der
#      Haus-Leitung und mit ihrem Zertifikat; Ports 3478 (UDP+TCP), 5349 (TLS)
#      und 49152–49251 (UDP) in der Firewall offen. Er schreibt nichts mit und
#      leitet nie ins eigene Netz weiter.
#   5. Den Schlüssel des Knotens an diesen Rechner gebunden versiegeln
#      (systemd-creds): kein Passwort beim Neustart — aber wer den GANZEN Rechner
#      hat (Platte samt System), kann ihn entsiegeln. Das sagt er am Ende.
#
# Prüfaufbau (3741): `AREGOLAND_NODE_SERVER=https://dev.aregoland.eu` hängt den
# Knoten an die Testwelt statt an den Live-Server; `AREGOLAND_VIDEO_CERT` und
# `AREGOLAND_VIDEO_KEY` (PEM-Dateien) setzen ein mitgebrachtes Zertifikat ein,
# wo die Zertifizierungsstelle den Server nicht erreicht (lokales Netz), ebenso
# `AREGOLAND_HOUSE_LINE_CERT` und `AREGOLAND_HOUSE_LINE_KEY` für die Haus-Leitung
# (ohne sie nimmt eine Haus-Leitung unter dem Video-Namen dessen Zertifikat).
# Es erneuert sich nicht selbst. Vor dem ersten Zertifikat zeigt er eine kurze
# Liste bekannter ACME-Anbieter; Enter = Actalis, sonst die ACME-Adresse des
# eigenen Anbieters (5760bb, auf eigene Verantwortung; gemerkt in
# /etc/aregoland-node/acme-server). `AREGOLAND_ACME_SERVER` setzt sie ohne
# Frage; `AREGOLAND_ACME_EAB_KID` + `AREGOLAND_ACME_EAB_HMAC_KEY` geben das Konto
# (EAB) mit, wenn der Anbieter eines verlangt (sonst fragt er danach). Ohne
# Zertifikat richtet er den Knoten trotzdem ein, ohne Video und Haus-Leitung,
# und sagt, wie man es nachholt (5760be). Zertifikate von früher (Let's Encrypt)
# wechseln bei jedem Lauf, auch dem täglichen, zum gewählten Anbieter (5760).
#
# `--update` (der tägliche Lauf): nur Schritt 1 + Dienst neu starten — außer der
# Knoten wurde aus seinem Haus entfernt: dann fällt sein versiegelter Schlüssel (3510cn).
#
# Prüflauf: `AREGOLAND_INSTALL_ROOT=<Ordner>` legt alle Dateien darunter ab und
# lässt die root-Prüfung weg (tests/node-installer.smoke.mjs, mit Stummel-
# Befehlen im PATH). Eigenbau: reine Shell + systemd + Node.

set -euo pipefail

R="${AREGOLAND_INSTALL_ROOT:-}"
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
# 3510fx: the video server, one pinned release (sha256 as LiveKit publishes it).
LIVEKIT_VERSION="1.13.10"
LIVEKIT_SHA256_amd64="c25a3e45fb922e9a93c6443d10c0ed041ba64342097e38632331736630283165"
LIVEKIT_SHA256_arm64="ff60607e1931ff078576882fa11c087aa5821d635ac0c47f56ff77e203e32006"
LIVEKIT_DIR="$R/opt/aregoland-livekit"
LIVEKIT_CONF="$CONFDIR/livekit.yaml"
TLS_DIR="$CONFDIR/tls"
CERT_HOOK="$R/usr/local/sbin/aregoland-node-cert"
# 5566: the house line's own certificate, when its name is not the video name.
LINE_TLS_DIR="$CONFDIR/line-tls"
LINE_CERT_HOOK="$R/usr/local/sbin/aregoland-node-line-cert"

say() { echo "$@" >&2; }

ask_tty() { # $1 prompt, $2 env name, $3 = "secret" to hide the input
  local v="${!2:-}"
  if [[ -z "$v" && -z "${AREGOLAND_INSTALL_ROOT:-}" ]] && ( exec </dev/tty ) 2>/dev/null; then
    if [[ "${3:-}" == "secret" ]]; then read -r -s -p "$1" v </dev/tty || true; echo >&2; else read -r -p "$1" v </dev/tty || true; fi
  fi
  printf '%s' "$v"
}

# 5760 (Aras, question 1300): the node's certificates come from a certificate
# authority in the EU — Actalis (Italy; it keeps its data in the EU) — and no
# longer from Let's Encrypt. Still ACME through certbot from the package
# manager, no e-mail address, http-01 on port 80, renewed by certbot's own
# timer against the server written into the certificate's renewal file.
# 5760bb (Aras, questions 1313/1314): Actalis is only the default — before the
# first certificate the installer shows a short list of known ACME providers
# and the owner may enter any ACME directory instead (Enter = Actalis); a
# provider he picks is his own responsibility, we do not check where it sits.
# The choice is kept in $ACME_FILE (root only) so later runs and the daily
# update stay with it; AREGOLAND_ACME_SERVER sets it without asking and
# replaces a kept one (the certificates then move there, see move_certs).
ACME_ACTALIS="https://acme-api.actalis.com/acme/directory"
ACME_FILE="$CONFDIR/acme-server"
ACME_CHOSEN=0
ACME_SERVER=""
if [[ -s "$ACME_FILE" ]]; then ACME_SERVER="$(head -n1 "$ACME_FILE")"; ACME_CHOSEN=1; fi
# A given AREGOLAND_ACME_SERVER goes through acme_choose (checked, kept).
[[ -n "${AREGOLAND_ACME_SERVER:-}" ]] && ACME_CHOSEN=0
[[ -n "$ACME_SERVER" ]] || ACME_SERVER="$ACME_ACTALIS"
acme_name() { # the provider's name for the installer's sentences
  case "$ACME_SERVER" in
    "$ACME_ACTALIS") ACME_CA="Actalis"; ACME_EU=" (EU)";;
    https://acme-v02.api.letsencrypt.org/*) ACME_CA="Let's Encrypt"; ACME_EU="";;
    https://acme.zerossl.com/*) ACME_CA="ZeroSSL"; ACME_EU="";;
    https://dv.acme-v02.api.pki.goog/*) ACME_CA="Google Trust Services"; ACME_EU="";;
    *) ACME_CA="${ACME_SERVER#https://}"; ACME_CA="${ACME_CA%%/*}"; ACME_EU="";;
  esac
}
acme_name
# The list Aras asked for (5760ba): known providers, seat, free or paid, account
# needed — EU ones first; outside the EU said plainly (helfer 5760ap/as/av,
# read 4 Dec 2026). Every other ACME directory may be entered too.
acme_list() {
  say ""
  say "Zertifikat: Die Namen dieses Servers brauchen ein Zertifikat von einem ACME-Anbieter."
  say "       Voreingestellt ist Actalis. Du kannst jeden anderen ACME-Anbieter eintragen — für ihn"
  say "       bist dann du verantwortlich. Bekannte Anbieter:"
  say "       In der EU:"
  say "         Actalis (Italien)        kostenlos, Kundenkonto nötig (Key ID + HMAC Key)"
  say "                                  $ACME_ACTALIS"
  say "         Certum (Polen)           kostenpflichtig (ab 25 €), Kauf und Kundenkonto nötig"
  say "         HARICA (Griechenland)    nur für geprüfte Organisationen"
  say "       Außerhalb der EU — Name und IP-Adresse dieses Servers gehen dann aus der EU;"
  say "       dafür bist du selbst verantwortlich:"
  say "         Let's Encrypt (USA)      kostenlos, kein Konto nötig"
  say "                                  https://acme-v02.api.letsencrypt.org/directory"
  say "         ZeroSSL (Sitz nicht belegt)  kostenlos, Konto nötig (Key ID + HMAC Key)"
  say "                                  https://acme.zerossl.com/v2/DV90"
  say "         Google Trust Services (USA/Irland)  kostenlos, Google-Cloud-Projekt nötig"
  say "                                  https://dv.acme-v02.api.pki.goog/directory"
  say "         SSL.com (USA), Sectigo (Großbritannien)  kostenpflichtig, Konto nötig"
}
# Asked once, before the first certificate; never on the daily update.
acme_choose() {
  [[ "$ACME_CHOSEN" -eq 1 ]] && return 0
  ACME_CHOSEN=1
  acme_list
  local v
  v="$(ask_tty 'ACME-Adresse deines Anbieters (Enter = Actalis): ' AREGOLAND_ACME_SERVER)"
  v="${v//[[:space:]]/}"
  if [[ -n "$v" ]] && ! [[ "$v" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$ ]]; then
    say "Zertifikat: „$v“ ist keine https-Adresse — nehme Actalis."
    v=""
  fi
  ACME_SERVER="${v:-$ACME_ACTALIS}"
  acme_name
  mkdir -p "$CONFDIR"
  ( umask 077; printf '%s\n' "$ACME_SERVER" > "$ACME_FILE" )
  say "Zertifikat: Anbieter ist $ACME_CA."
}
# 5760be (Aras, question 1315): without a certificate the node is still set up,
# only without what needs one — said with how to get one later.
cert_later() { # $1 = what stays off
  say "       $1 bleibt aus. Später nachholen: den Installer noch einmal starten und dabei den"
  say "       Anbieter und, wenn er ein Konto verlangt, Key ID und HMAC Key eingeben (oder"
  say "       AREGOLAND_ACME_SERVER, AREGOLAND_ACME_EAB_KID, AREGOLAND_ACME_EAB_HMAC_KEY setzen)."
}
ACME_HOOKS=" /usr/local/sbin/aregoland-node-cert /usr/local/sbin/aregoland-node-line-cert "

# One certificate for one name ($1) from $ACME_SERVER, its renewal through the
# hook $2 (the path on the machine). Works with or without External Account
# Binding: a CA that asks for an account (EAB) gets the key pair from
# AREGOLAND_ACME_EAB_KID + AREGOLAND_ACME_EAB_HMAC_KEY, else asked once here
# ($3 = "noask": never asked, the daily update). The pair goes to certbot in a
# root-only file, never on a command line; certbot keeps the account it made,
# so a second name and every renewal need no pair. A certificate of this name
# from another CA (Let's Encrypt, before 5760) is replaced now, not at its
# renewal. 0 = the certificate lies in /etc/letsencrypt/live/<name>/.
acme_cert() {
  local name="$1" hook="$2" mode="${3:-}" out kid hmac ini rc
  [[ "$mode" == "noask" ]] || acme_choose
  local cmd=(certbot certonly --standalone --non-interactive --agree-tos --register-unsafely-without-email
    --server "$ACME_SERVER" --preferred-challenges http --cert-name "$name" -d "$name" --deploy-hook "$hook")
  local conf="$R/etc/letsencrypt/renewal/$name.conf"
  if [[ -f "$conf" ]] && ! grep -qxF "server = $ACME_SERVER" "$conf"; then cmd+=(--force-renewal); fi
  kid="${AREGOLAND_ACME_EAB_KID:-}"; hmac="${AREGOLAND_ACME_EAB_HMAC_KEY:-}"
  if [[ -z "$kid" || -z "$hmac" ]]; then
    rc=0; out="$("${cmd[@]}" 2>&1)" || rc=$?
    if [[ "$rc" -eq 0 ]]; then [[ -f "$R/etc/letsencrypt/live/$name/fullchain.pem" ]]; return; fi
    grep -qiE 'externalAccountRequired|external account' <<< "$out" || return 1
    [[ "$mode" == "noask" ]] && return 1
    say "Zertifikat: $ACME_CA will ein Konto (EAB). In deinem Kundenbereich bei $ACME_CA (bei Actalis unter"
    say "       „ACME Credentials“) stehen „Key ID“ und „HMAC Key“ — hier eingeben (leer = ohne Zertifikat weiter)."
    kid="$(ask_tty 'EAB Key ID: ' AREGOLAND_ACME_EAB_KID)"
    [[ -n "$kid" ]] && hmac="$(ask_tty 'EAB HMAC Key: ' AREGOLAND_ACME_EAB_HMAC_KEY secret)"
    [[ -n "$kid" && -n "$hmac" ]] || return 1
  fi
  ini="$(umask 077; mktemp)"
  printf 'eab-kid = %s\neab-hmac-key = %s\n' "$kid" "$hmac" > "$ini"
  rc=0; "${cmd[@]}" --config "$ini" >/dev/null 2>&1 || rc=$?
  rm -f "$ini"
  [[ "$rc" -eq 0 && -f "$R/etc/letsencrypt/live/$name/fullchain.pem" ]]
}

# 5760: a certificate this installer got from another CA earlier (Let's
# Encrypt) moves to $ACME_SERVER — on every run, the daily update too, so a
# node set up before the switch follows by itself. Only the installer's own
# (its renewal hook names one of ours); if the move fails, the old one stays
# and keeps renewing where it came from, and the next run tries again.
move_certs() { # $1 = "noask" on the daily update
  local conf name hook
  for conf in "$R"/etc/letsencrypt/renewal/*.conf; do
    [[ -f "$conf" ]] || continue
    hook="$(sed -n 's/^renew_hook = //p' "$conf")"
    [[ -n "$hook" && "$ACME_HOOKS" == *" $hook "* ]] || continue
    [[ "${1:-}" == "noask" ]] || acme_choose
    grep -qxF "server = $ACME_SERVER" "$conf" && continue
    name="$(basename "$conf" .conf)"
    if acme_cert "$name" "$hook" "${1:-}"; then
      "$R$hook" || true
      say "Zertifikat für $name: kommt jetzt von $ACME_CA$ACME_EU."
    else
      say "Zertifikat für $name: der Wechsel zu $ACME_CA ging (noch) nicht — das bisherige bleibt und erneuert sich weiter."
    fi
  done
}

# 3741: the Aregoland server the node belongs to — the live one, unless
# AREGOLAND_NODE_SERVER names another (https://dev.aregoland.eu: a test rig in
# the test world). A second run keeps the one the first wrote.
NODE_SERVER="${AREGOLAND_NODE_SERVER:-}"
if [[ -z "$NODE_SERVER" && -f "$ENV_FILE" ]]; then NODE_SERVER="$(sed -n 's/^AREGOLAND_SERVER_URL=//p' "$ENV_FILE")"; fi
NODE_SERVER="${NODE_SERVER:-https://app.aregoland.eu}"
NODE_SERVER="${NODE_SERVER%/}"
if ! [[ "$NODE_SERVER" =~ ^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  say "AREGOLAND_NODE_SERVER „$NODE_SERVER“ ist keine https-Adresse eines Servers — Abbruch, nichts installiert."
  exit 1
fi
SERVER_URL="$NODE_SERVER"
WS_URL="wss://${NODE_SERVER#https://}/ws-signal"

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

# 3510fx: amd64 / arm64 — the two kinds of server the node runs on.
arch_name() {
  case "$(uname -m 2>/dev/null)" in
    x86_64|amd64) echo amd64 ;;
    aarch64|arm64) echo arm64 ;;
    *) echo "" ;;
  esac
}

# 3510fx: the forwarder of this machine's kind stays as lk-forward (the node
# finds it next to index.js), the other goes.
pick_forwarder() {
  local a; a="$(arch_name)"
  if [[ -n "$a" && -f "$APPDIR/lk-forward-$a" ]]; then
    mv "$APPDIR/lk-forward-$a" "$APPDIR/lk-forward"
    chmod 755 "$APPDIR/lk-forward"
  fi
  rm -f "$APPDIR"/lk-forward-*
}

# 3510fx: the pinned LiveKit release, checked against its sha256 BEFORE it is
# unpacked; kept under $LIVEKIT_DIR/<version>, `current` points to it.
ensure_livekit() {
  local a; a="$(arch_name)"
  [[ -n "$a" ]] || { say "Video: dieser Rechner ($(uname -m 2>/dev/null)) wird nicht unterstützt (nur x86_64 und arm64)."; return 1; }
  local dir="$LIVEKIT_DIR/$LIVEKIT_VERSION"
  if [[ ! -x "$dir/livekit-server" ]]; then
    local var="LIVEKIT_SHA256_$a" expected
    expected="${!var}"
    # The installer's own test (a throwaway root) brings its own archive.
    if [[ -n "$R" && -n "${AREGOLAND_TEST_LIVEKIT_SHA256:-}" ]]; then expected="$AREGOLAND_TEST_LIVEKIT_SHA256"; fi
    local tmp; tmp="$(mktemp -d)"
    local file="livekit_${LIVEKIT_VERSION}_linux_$a.tar.gz"
    if ! curl -fsSL "https://github.com/livekit/livekit/releases/download/v$LIVEKIT_VERSION/$file" -o "$tmp/$file"; then
      rm -rf "$tmp"; say "Video: der Video-Server ließ sich nicht laden."; return 1
    fi
    if ! ( cd "$tmp" && echo "$expected  $file" | sha256sum -c --status - ); then
      rm -rf "$tmp"; say "Video: der geladene Video-Server passt NICHT zur festgehaltenen Prüfsumme — nicht eingerichtet."; return 1
    fi
    mkdir -p "$dir"
    tar -xzf "$tmp/$file" -C "$dir" || { rm -rf "$tmp"; say "Video: der Video-Server ließ sich nicht entpacken."; return 1; }
    rm -rf "$tmp"
    chmod 755 "$dir/livekit-server"
  fi
  ln -sfn "$LIVEKIT_VERSION" "$LIVEKIT_DIR/current"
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
  pick_forwarder
}

ensure_cmds curl tar
command -v sha256sum >/dev/null 2>&1 || { say "sha256sum fehlt (Paket coreutils)."; exit 1; }
ensure_node

# The firewall's unit runs before the network, so it must not wait for the basic
# start (DefaultDependencies=no): otherwise cloud-init in the basic start waits
# for the network, the network for this unit, and the server hangs at its next boot.
# After nftables.service: its default rules begin with `flush ruleset` and would
# drop our table where the owner has switched it on (order only, it is not started).
firewall_unit() {
  cat <<'UNIT'
[Unit]
Description=Aregoland-Haus-Knoten: Firewall
DefaultDependencies=no
Wants=network-pre.target
After=nftables.service
Before=network-pre.target shutdown.target
Conflicts=shutdown.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/aregoland-node/firewall.nft
ExecStop=/usr/sbin/nft delete table inet aregoland_node

[Install]
WantedBy=multi-user.target
UNIT
}

# The daily update lays that unit anew on a node set up before; the running
# firewall is not touched, the new order counts from the next boot.
renew_firewall_unit() {
  local f="$UNIT_DIR/aregoland-node-firewall.service"
  [[ -f "$f" ]] || return 0
  [[ "$(cat "$f")" != "$(firewall_unit)" ]] || return 0
  if firewall_unit > "$f.new" && mv -f "$f.new" "$f"; then
    systemctl daemon-reload 2>/dev/null || true
    say "Firewall: Startreihenfolge berichtigt."
  else
    rm -f "$f.new"
    say "Firewall: Startreihenfolge nicht berichtigt."
  fi
}

if [[ "$MODE" == "update" ]]; then
  renew_firewall_unit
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
  # 3510fx: a node with video gets the pinned video server of this installer.
  if grep -q '^LIVEKIT_URL=' "$ENV_FILE" 2>/dev/null; then
    ensure_livekit && systemctl restart aregoland-livekit 2>/dev/null || true
    systemctl restart aregoland-node-tls 2>/dev/null || true
  fi
  move_certs noask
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

move_certs

# ── 2b. 3510df: the house's S3 bucket ─────────────────────────────────────────
# A main node keeps the house's data (posts, later state and files) sealed in
# the house's own S3 bucket, never on this disk (Aras 3510t). Asked once, from
# the terminal or from AREGOLAND_S3_* (unattended runs); kept on a second run.
# Without a bucket the node keeps no posts — members then catch up from each
# other only.
S3_LINES=""
if [[ -f "$ENV_FILE" ]]; then S3_LINES="$(grep -E '^S3_(ENDPOINT|BUCKET|ACCESS_KEY|SECRET_KEY|REGION)=' "$ENV_FILE" || true)"; fi
if [[ "$KIND" != "traffic" && -z "$S3_LINES" ]]; then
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

# ── 2c. 3510fx: Video ────────────────────────────────────────────────────────
# Asked once; a second run keeps what the first set up (the LIVEKIT_ lines).
VIDEO_LINES=""
if [[ -f "$ENV_FILE" ]]; then VIDEO_LINES="$(grep -E '^LIVEKIT_(URL|API_URL|API_KEY|API_SECRET|CAPACITY|NODE_IP)=' "$ENV_FILE" || true)"; fi
if [[ -z "$VIDEO_LINES" ]]; then
  say ""
  say "Video: Damit Anrufe im Haus über diesen Server laufen, braucht er einen Namen im Internet,"
  say "       zum Beispiel video.mein-haus.de. Den legst du beim Anbieter deiner Domain an: ein"
  say "       A-Eintrag mit der Adresse dieses Servers. Leer lassen = dieser Server macht kein Video."
  VD="$(ask_tty 'Name für Video (leer = ohne): ' AREGOLAND_VIDEO_DOMAIN | tr 'A-Z' 'a-z')"
  if [[ -n "$VD" ]] && ! [[ "$VD" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; then
    say "Video: „$VD“ ist kein gültiger Name — ohne Video weiter."
    VD=""
  fi
  if [[ -n "$VD" ]]; then
    read -r NC_STATE NC_A NC_B <<< "$(cd "$APPDIR" && node name-check.js "$VD" --shell 2>/dev/null || true)"
    if [[ "${NC_STATE:-}" != "OK" ]]; then
      if [[ "${NC_A:-}" == "unknown" ]]; then
        say "Video: Den Namen $VD gibt es im Internet (noch) nicht."
      else
        say "Video: Der Name $VD zeigt nicht auf diesen Server."
      fi
      [[ -n "${NC_B:-}" ]] && say "       Setze beim Anbieter deiner Domain einen A-Eintrag für $VD auf: ${NC_B//,/ oder }"
      say "       Das kann bis zu einer Stunde dauern. Danach den Installer einfach noch einmal starten."
      VD=""
    else
      VIDEO_IP="$NC_A"
      say "Video: $VD zeigt auf diesen Server."
    fi
  fi
  if [[ -n "$VD" ]]; then
    CORES="$(nproc 2>/dev/null || echo 2)"
    DEFAULT_CAP=$(( CORES * 12 ))
    (( DEFAULT_CAP < 6 )) && DEFAULT_CAP=6
    (( DEFAULT_CAP > 100 )) && DEFAULT_CAP=100
    VC="$(ask_tty "Wie viele Personen soll dieser Server in einem Anruf höchstens tragen? (Enter = $DEFAULT_CAP): " AREGOLAND_VIDEO_CAPACITY)"
    [[ "$VC" =~ ^[0-9]+$ && "$VC" -ge 2 ]] || VC="$DEFAULT_CAP"
  fi
  # 3741: a certificate brought along (AREGOLAND_VIDEO_CERT + _KEY, PEM) instead
  # of one from the CA (5760: Actalis) — for a server the CA cannot reach (a test rig on a
  # local network). It does not renew itself.
  OWN_CERT="${AREGOLAND_VIDEO_CERT:-}"
  OWN_KEY="${AREGOLAND_VIDEO_KEY:-}"
  if [[ -n "$VD" && ( -n "$OWN_CERT" || -n "$OWN_KEY" ) ]] && ! [[ -s "$OWN_CERT" && -s "$OWN_KEY" ]]; then
    say "Video: AREGOLAND_VIDEO_CERT und AREGOLAND_VIDEO_KEY müssen beide auf eine Datei zeigen — ohne Video weiter."
    VD=""
  fi
  if [[ -n "$VD" && -z "$OWN_CERT" ]]; then
    command -v certbot >/dev/null 2>&1 || pkg_install certbot || true
    if ! command -v certbot >/dev/null 2>&1; then
      say "Video: certbot (für das Zertifikat von $ACME_CA) ließ sich nicht installieren — ohne Video weiter."
      VD=""
    fi
  fi
  if [[ -n "$VD" && -n "$OWN_CERT" ]]; then
    mkdir -p "$TLS_DIR"
    cp "$OWN_CERT" "$TLS_DIR/cert.pem"
    cp "$OWN_KEY" "$TLS_DIR/key.pem"
    chmod 600 "$TLS_DIR/cert.pem" "$TLS_DIR/key.pem"
    chown "$NODE_USER":"$NODE_USER" "$TLS_DIR" "$TLS_DIR/cert.pem" "$TLS_DIR/key.pem"
    rm -f "$CERT_HOOK"
    say "Video: das mitgebrachte Zertifikat für $VD ist eingesetzt."
  elif [[ -n "$VD" ]]; then
    # The renewal hook: copies the certificate where the TLS front (its own
    # user) reads it, and tells it to read it anew.
    mkdir -p "$(dirname "$CERT_HOOK")" "$TLS_DIR"
    cat > "$CERT_HOOK" <<HOOK
#!/usr/bin/env bash
# Aregoland-Haus-Knoten (3510fx): das erneuerte Zertifikat für den Video-Zugang.
set -euo pipefail
cp "$R/etc/letsencrypt/live/$VD/fullchain.pem" "$TLS_DIR/cert.pem"
cp "$R/etc/letsencrypt/live/$VD/privkey.pem" "$TLS_DIR/key.pem"
chmod 600 "$TLS_DIR/cert.pem" "$TLS_DIR/key.pem"
chown $NODE_USER:$NODE_USER "$TLS_DIR" "$TLS_DIR/cert.pem" "$TLS_DIR/key.pem"
systemctl kill -s HUP aregoland-node-tls 2>/dev/null || true
HOOK
    chmod 755 "$CERT_HOOK"
    acme_choose
    say "Video: hole das Zertifikat bei $ACME_CA$ACME_EU, ohne E-Mail-Adresse …"
    if acme_cert "$VD" /usr/local/sbin/aregoland-node-cert; then
      "$CERT_HOOK" || true
    else
      say "Video: $ACME_CA hat kein Zertifikat ausgestellt — ist Port 80 von außen erreichbar? Ohne Video weiter."
      cert_later "Video"
      VD=""
    fi
  fi
  if [[ -n "$VD" ]] && ensure_livekit; then
    VIDEO_LINES="LIVEKIT_URL=wss://$VD
LIVEKIT_API_URL=http://127.0.0.1:7880
LIVEKIT_API_KEY=aregoland
LIVEKIT_API_SECRET=$(head -c 48 /dev/urandom | sha256sum | cut -c1-64)
LIVEKIT_CAPACITY=$VC
LIVEKIT_NODE_IP=$VIDEO_IP"
  elif [[ -n "$VD" ]]; then
    say "Video: ohne Video weiter."
  fi
  if [[ -z "$VIDEO_LINES" && "$KIND" == "traffic" ]]; then
    say "Video: Ein Verkehrs-Knoten ohne Video hat nichts zu tun — den Installer mit einem Namen noch einmal starten."
  fi
fi
# ── 2e. 5566: the house line — the node's own door for the house's members ───
# A main node opens a door of its own where the members of the house log in
# (daemon/house-line-server.js, card 6.73). It needs a name in the internet
# and a certificate for it: the video name when there is one (Enter), else a
# name asked here, checked like the video name (name-check.js), the
# certificate from the EU CA (acme_cert, 5760; no e-mail address, renews itself;
# the hook hands the renewed one to the node and tells it to read it anew,
# SIGHUP). A traffic node holds no house state and opens no house line.
# Asked once; a second run keeps the HOUSE_LINE_ lines.
LINE_LINES=""
if [[ -f "$ENV_FILE" ]]; then LINE_LINES="$(grep -E '^HOUSE_LINE_(PORT|TLS_CERT|TLS_KEY|URL)=' "$ENV_FILE" || true)"; fi
VIDEO_NAME="$(sed -n 's#^LIVEKIT_URL=wss://##p' <<< "$VIDEO_LINES")"
if [[ "$KIND" != "traffic" && -z "$LINE_LINES" ]]; then
  say ""
  say "Haus-Leitung: Die Mitglieder des Hauses verbinden sich direkt mit diesem Server. Dafür braucht"
  say "       er einen Namen im Internet, zum Beispiel haus.mein-haus.de (ein A-Eintrag mit der Adresse"
  say "       dieses Servers)."
  if [[ -n "$VIDEO_NAME" ]]; then
    HD="$(ask_tty "Name für die Haus-Leitung (Enter = $VIDEO_NAME): " AREGOLAND_HOUSE_LINE_DOMAIN | tr 'A-Z' 'a-z')"
    HD="${HD:-$VIDEO_NAME}"
  else
    HD="$(ask_tty 'Name für die Haus-Leitung (leer = ohne — dann funktioniert das Haus nicht): ' AREGOLAND_HOUSE_LINE_DOMAIN | tr 'A-Z' 'a-z')"
  fi
  if [[ -n "$HD" ]] && ! [[ "$HD" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; then
    say "Haus-Leitung: „$HD“ ist kein gültiger Name — ohne Haus-Leitung weiter."
    HD=""
  fi
  # Its port: 8443 unless AREGOLAND_HOUSE_LINE_PORT names another; never one
  # of the node's other doors (80, 443, the video server's 7880/7881, the
  # public page's 8780), never one below 1024 (the node runs without the
  # right to bind those).
  LP="${AREGOLAND_HOUSE_LINE_PORT:-8443}"
  # 5660: nor the relay's 3478/5349 and its range 49152–49251.
  if ! [[ "$LP" =~ ^[0-9]+$ ]] || (( LP < 1024 || LP > 65535 )) || [[ " 3478 5349 7880 7881 8780 " == *" $LP "* ]] \
     || (( LP >= 49152 && LP <= 49251 )); then
    say "Haus-Leitung: Port „$LP“ geht nicht (1024–65535, nicht 3478, 5349, 7880, 7881, 8780 oder 49152–49251) — nehme 8443."
    LP=8443
  fi
  if [[ -n "$HD" && "$HD" != "$VIDEO_NAME" ]]; then
    read -r NC_STATE NC_A NC_B <<< "$(cd "$APPDIR" && node name-check.js "$HD" --shell 2>/dev/null || true)"
    if [[ "${NC_STATE:-}" != "OK" ]]; then
      if [[ "${NC_A:-}" == "unknown" ]]; then
        say "Haus-Leitung: Den Namen $HD gibt es im Internet (noch) nicht."
      else
        say "Haus-Leitung: Der Name $HD zeigt nicht auf diesen Server."
      fi
      [[ -n "${NC_B:-}" ]] && say "       Setze beim Anbieter deiner Domain einen A-Eintrag für $HD auf: ${NC_B//,/ oder }"
      say "       Das kann bis zu einer Stunde dauern. Danach den Installer einfach noch einmal starten."
      HD=""
    else
      say "Haus-Leitung: $HD zeigt auf diesen Server."
    fi
  fi
  # A certificate brought along (AREGOLAND_HOUSE_LINE_CERT + _KEY, PEM), as
  # for video — a test rig the CA cannot reach. It does not renew itself.
  OWN_LCERT="${AREGOLAND_HOUSE_LINE_CERT:-}"
  OWN_LKEY="${AREGOLAND_HOUSE_LINE_KEY:-}"
  if [[ -n "$HD" && ( -n "$OWN_LCERT" || -n "$OWN_LKEY" ) ]] && ! [[ -s "$OWN_LCERT" && -s "$OWN_LKEY" ]]; then
    say "Haus-Leitung: AREGOLAND_HOUSE_LINE_CERT und AREGOLAND_HOUSE_LINE_KEY müssen beide auf eine Datei zeigen — ohne Haus-Leitung weiter."
    HD=""
  fi
  LINE_CERT_PATH=""
  if [[ -n "$HD" && "$HD" == "$VIDEO_NAME" && -z "$OWN_LCERT" && -s "$TLS_DIR/cert.pem" ]]; then
    # The video name: its certificate serves the house line too. Its
    # renewal hook (if it renews) now also tells the node.
    LINE_CERT_PATH="/etc/aregoland-node/tls"
    if [[ -x "$CERT_HOOK" ]] && ! grep -q 'aregoland-node 2>' "$CERT_HOOK"; then
      echo "systemctl kill --kill-who=main -s HUP aregoland-node 2>/dev/null || true" >> "$CERT_HOOK"
    fi
    say "Haus-Leitung: nutzt das Zertifikat des Video-Namens $HD."
  elif [[ -n "$HD" && -n "$OWN_LCERT" ]]; then
    mkdir -p "$LINE_TLS_DIR"
    cp "$OWN_LCERT" "$LINE_TLS_DIR/cert.pem"
    cp "$OWN_LKEY" "$LINE_TLS_DIR/key.pem"
    chmod 600 "$LINE_TLS_DIR/cert.pem" "$LINE_TLS_DIR/key.pem"
    chown "$NODE_USER":"$NODE_USER" "$LINE_TLS_DIR" "$LINE_TLS_DIR/cert.pem" "$LINE_TLS_DIR/key.pem"
    rm -f "$LINE_CERT_HOOK"
    LINE_CERT_PATH="/etc/aregoland-node/line-tls"
    say "Haus-Leitung: das mitgebrachte Zertifikat für $HD ist eingesetzt."
  elif [[ -n "$HD" ]]; then
    command -v certbot >/dev/null 2>&1 || pkg_install certbot || true
    if ! command -v certbot >/dev/null 2>&1; then
      say "Haus-Leitung: certbot (für das Zertifikat von $ACME_CA) ließ sich nicht installieren — ohne Haus-Leitung weiter."
      HD=""
    else
      # The renewal hook: copies the certificate where the node (its own
      # user) reads it, and tells the node — its main process only, never
      # the forwarders it starts — to read it anew.
      mkdir -p "$(dirname "$LINE_CERT_HOOK")" "$LINE_TLS_DIR"
      cat > "$LINE_CERT_HOOK" <<HOOK
#!/usr/bin/env bash
# Aregoland-Haus-Knoten (5566): das erneuerte Zertifikat für die Haus-Leitung.
set -euo pipefail
cp "$R/etc/letsencrypt/live/$HD/fullchain.pem" "$LINE_TLS_DIR/cert.pem"
cp "$R/etc/letsencrypt/live/$HD/privkey.pem" "$LINE_TLS_DIR/key.pem"
chmod 600 "$LINE_TLS_DIR/cert.pem" "$LINE_TLS_DIR/key.pem"
chown $NODE_USER:$NODE_USER "$LINE_TLS_DIR" "$LINE_TLS_DIR/cert.pem" "$LINE_TLS_DIR/key.pem"
systemctl kill --kill-who=main -s HUP aregoland-node 2>/dev/null || true
HOOK
      chmod 755 "$LINE_CERT_HOOK"
      acme_choose
      say "Haus-Leitung: hole das Zertifikat bei $ACME_CA$ACME_EU, ohne E-Mail-Adresse …"
      if acme_cert "$HD" /usr/local/sbin/aregoland-node-line-cert; then
        "$LINE_CERT_HOOK" || true
        LINE_CERT_PATH="/etc/aregoland-node/line-tls"
      else
        rm -f "$LINE_CERT_HOOK"
        say "Haus-Leitung: $ACME_CA hat kein Zertifikat ausgestellt — ist Port 80 von außen erreichbar? Ohne Haus-Leitung weiter."
        cert_later "Die Haus-Leitung"
        HD=""
      fi
    fi
  fi
  if [[ -n "$HD" && -n "$LINE_CERT_PATH" ]]; then
    LINE_LINES="HOUSE_LINE_PORT=$LP
HOUSE_LINE_TLS_CERT=$LINE_CERT_PATH/cert.pem
HOUSE_LINE_TLS_KEY=$LINE_CERT_PATH/key.pem
HOUSE_LINE_URL=wss://$HD:$LP"
  fi
fi
LINE_PORT="$(sed -n 's/^HOUSE_LINE_PORT=//p' <<< "$LINE_LINES")"
LINE_FW=""
[[ -n "$LINE_PORT" ]] && LINE_FW="    tcp dport $LINE_PORT accept
"
# ── 2f. 5660: the house's own call relay — only beside a house line ─────────
# Aras 5660c: nothing of a house passes our server, its calls' relay neither.
# coturn from the package manager (as the Nest's relay, 5584), under the house
# line's name and with its certificate; the node hands its members short-lived
# credentials over the line (daemon/house-relay.js). The secret is made once
# and kept on a second run (the HOUSE_RELAY_ lines). No house line, no relay.
RELAY_LINES=""
if [[ -f "$ENV_FILE" ]]; then RELAY_LINES="$(grep -E '^HOUSE_RELAY_(SECRET|HOST|PORT|TLS_PORT)=' "$ENV_FILE" || true)"; fi
RELAY_NAME="$(sed -n 's#^HOUSE_LINE_URL=wss://##p' <<< "$LINE_LINES")"
RELAY_NAME="${RELAY_NAME%%/*}"
RELAY_NAME="${RELAY_NAME%%:*}"
RELAY_ON=0
RELAY_FW=""
if [[ -n "$RELAY_NAME" ]]; then
  command -v turnserver >/dev/null 2>&1 || pkg_install coturn || true
  if ! command -v turnserver >/dev/null 2>&1; then
    say "Relay: coturn ließ sich nicht installieren — die Anrufe des Hauses finden keinen eigenen Relay."
    say "       Nachholen: den Installer noch einmal starten."
    RELAY_LINES=""
  else
    # A kept relay under another name (the house line moved): the line's name now.
    if [[ -n "$RELAY_LINES" ]] && ! grep -qx "HOUSE_RELAY_HOST=$RELAY_NAME" <<< "$RELAY_LINES"; then
      RELAY_LINES="$(grep -v '^HOUSE_RELAY_HOST=' <<< "$RELAY_LINES")
HOUSE_RELAY_HOST=$RELAY_NAME"
    fi
    if [[ -z "$RELAY_LINES" ]]; then
      RELAY_LINES="HOUSE_RELAY_SECRET=$(head -c 48 /dev/urandom | sha256sum | cut -c1-64)
HOUSE_RELAY_HOST=$RELAY_NAME
HOUSE_RELAY_PORT=3478
HOUSE_RELAY_TLS_PORT=5349"
    fi
    RELAY_ON=1
    RELAY_FW="    tcp dport { 3478, 5349 } accept
    udp dport { 3478, 49152-49251 } accept
"
  fi
fi
{
  echo "AREGOLAND_SERVER_URL=$SERVER_URL"
  echo "AREGOLAND_WS_URL=$WS_URL"
  echo "DAEMON_DATA_DIR=/var/lib/aregoland-node"
  echo "DAEMON_LABEL=$(hostname 2>/dev/null || echo Knoten)"
  echo "NODE_KIND=$KIND"
  if [[ -n "$S3_LINES" ]]; then printf '%s\n' "$S3_LINES"; fi
  if [[ -n "$VIDEO_LINES" ]]; then printf '%s\n' "$VIDEO_LINES"; fi
  if [[ -n "$LINE_LINES" ]]; then printf '%s\n' "$LINE_LINES"; fi
  if [[ -n "$RELAY_LINES" ]]; then printf '%s\n' "$RELAY_LINES"; fi
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"

# ── 2d. 3510fx: the video server and its TLS front, from the kept lines ───────
VIDEO_ON=0
if [[ -n "$VIDEO_LINES" ]]; then
  VIDEO_ON=1
  LK_SECRET="$(sed -n 's/^LIVEKIT_API_SECRET=//p' <<< "$VIDEO_LINES")"
  LK_IP="$(sed -n 's/^LIVEKIT_NODE_IP=//p' <<< "$VIDEO_LINES")"
  ensure_livekit || VIDEO_ON=0
  # As the Docker way's livekit.yaml: its API on this machine only (the TLS
  # front and the node reach it there), WebRTC on 7881, the name's address
  # announced to the apps.
  cat > "$LIVEKIT_CONF" <<LKCONF
# Aregoland-Haus-Knoten (3510fx) — vom Installer geschrieben.
port: 7880
bind_addresses:
  - 127.0.0.1
rtc:
  port_range_start: 7881
  port_range_end: 7881
  use_external_ip: false
  node_ip: $LK_IP
keys:
  aregoland: $LK_SECRET
logging:
  level: warn
LKCONF
  chmod 600 "$LIVEKIT_CONF"
  cat > "$UNIT_DIR/aregoland-livekit.service" <<'UNIT'
[Unit]
Description=Aregoland-Haus-Knoten: Video-Server (LiveKit)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=aregoland-node
Group=aregoland-node
ExecStart=/opt/aregoland-livekit/current/livekit-server --config /etc/aregoland-node/livekit.yaml
Restart=always
RestartSec=5
# 3510ai: its WebRTC layer can name a participant's address — its output goes nowhere.
StandardOutput=null
StandardError=null
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  cat > "$UNIT_DIR/aregoland-node-tls.service" <<'UNIT'
[Unit]
Description=Aregoland-Haus-Knoten: TLS-Zugang zum Video-Server
After=network-online.target aregoland-livekit.service
Wants=network-online.target

[Service]
Type=simple
User=aregoland-node
Group=aregoland-node
Environment=TLS_CERT=/etc/aregoland-node/tls/cert.pem TLS_KEY=/etc/aregoland-node/tls/key.pem TLS_PORT=443 TLS_TARGET_PORT=7880
ExecStart=/usr/bin/env node /opt/aregoland-node/tls-proxy.js
Restart=always
RestartSec=5
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
fi

# ── 2g. 5660: the relay's config and unit, from the kept lines ──────────────
# Its own unit, never the distro's coturn.service (its default config would
# listen without anybody's choice). DynamicUser + LoadCredential: the config
# with the secret and the certificate stay root's; coturn reads them from its
# credentials folder. No log at all (simple-log: else coturn appends the date to
# /dev/null and reports an ERROR at every start, 5679f); no relay into private ranges (the list
# is daemon/house-relay.js DENIED_PEER_RANGES — house-relay.smoke.mjs holds
# both alike). The address it announces: the name's (name-check.js), with this
# machine's own one behind a router.
if [[ "$RELAY_ON" -eq 1 ]]; then
  RELAY_SECRET="$(sed -n 's/^HOUSE_RELAY_SECRET=//p' <<< "$RELAY_LINES")"
  RELAY_CERT="$(sed -n 's/^HOUSE_LINE_TLS_CERT=//p' <<< "$LINE_LINES")"
  RELAY_KEY="$(sed -n 's/^HOUSE_LINE_TLS_KEY=//p' <<< "$LINE_LINES")"
  read -r RC_STATE RC_PUB _ <<< "$(cd "$APPDIR" && node name-check.js "$RELAY_NAME" --shell 2>/dev/null || true)"
  RELAY_EXT=""
  if [[ "${RC_STATE:-}" == "OK" && "${RC_PUB:-}" =~ ^[0-9.]+$ ]]; then
    RC_LOCAL="$( (hostname -I 2>/dev/null || true) | awk '{print $1}')"
    if [[ "$RC_LOCAL" =~ ^[0-9.]+$ && "$RC_LOCAL" != "$RC_PUB" ]]; then RELAY_EXT="external-ip=$RC_PUB/$RC_LOCAL"; else RELAY_EXT="external-ip=$RC_PUB"; fi
  fi
  mkdir -p "$CONFDIR/turn"
  cat > "$CONFDIR/turn/turnserver.conf" <<TURNCONF
# Aregoland-Haus-Knoten (5660) — vom Installer geschrieben: der Relay der Haus-Anrufe.
listening-port=3478
tls-listening-port=5349
min-port=49152
max-port=49251
$RELAY_EXT
use-auth-secret
static-auth-secret=$RELAY_SECRET
realm=$RELAY_NAME
fingerprint
no-cli
no-tcp-relay
no-multicast-peers
no-tlsv1
no-tlsv1_1
no-stdout-log
simple-log
log-file=/dev/null
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=::ffff:0.0.0.0-::ffff:255.255.255.255
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
TURNCONF
  chmod 700 "$CONFDIR/turn"
  chmod 600 "$CONFDIR/turn/turnserver.conf"
  cat > "$UNIT_DIR/aregoland-node-turn.service" <<UNIT
[Unit]
Description=Aregoland-Haus-Knoten: Relay der Haus-Anrufe (coturn)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
DynamicUser=yes
RuntimeDirectory=aregoland-node-turn
LoadCredential=turnserver.conf:/etc/aregoland-node/turn/turnserver.conf
LoadCredential=cert.pem:$RELAY_CERT
LoadCredential=key.pem:$RELAY_KEY
ExecStart=/usr/bin/env turnserver -c \${CREDENTIALS_DIRECTORY}/turnserver.conf --cert \${CREDENTIALS_DIRECTORY}/cert.pem --pkey \${CREDENTIALS_DIRECTORY}/key.pem --pidfile /run/aregoland-node-turn/turnserver.pid --userdb /run/aregoland-node-turn/turndb
Restart=on-failure
RestartSec=10
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIT
  # The renewed certificate: the hook that renews the line's also restarts the relay.
  for hook in "$CERT_HOOK" "$LINE_CERT_HOOK"; do
    if [[ -x "$hook" ]] && ! grep -q 'aregoland-node-turn' "$hook"; then
      echo "systemctl try-restart aregoland-node-turn 2>/dev/null || true" >> "$hook"
    fi
  done
fi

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
# Aregoland-Haus-Knoten (3510bp): herein nur SSH, TLS, WebRTC und die Haus-Leitung (5566).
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
$LINE_FW$RELAY_FW  }
}
NFT
    firewall_unit > "$UNIT_DIR/aregoland-node-firewall.service"
    say "Firewall: herein nur SSH ($SSH_PORT), 80/443 und 7881${LINE_PORT:+ und $LINE_PORT (Haus-Leitung)}${RELAY_FW:+, 3478, 5349 und 49152–49251 (Relay)}."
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
[[ -f "$LIVEKIT_CONF" ]] && chown "$NODE_USER":"$NODE_USER" "$LIVEKIT_CONF"

systemctl daemon-reload
[[ -f "$UNIT_DIR/aregoland-node-firewall.service" ]] && systemctl enable --now aregoland-node-firewall.service >/dev/null 2>&1 || true
systemctl enable --now aregoland-node-update.timer >/dev/null 2>&1 || true
if [[ "$VIDEO_ON" -eq 1 ]]; then
  systemctl enable --now aregoland-livekit.service >/dev/null 2>&1 || true
  systemctl enable --now aregoland-node-tls.service >/dev/null 2>&1 || true
fi
if [[ "$RELAY_ON" -eq 1 ]]; then
  systemctl disable --now coturn.service >/dev/null 2>&1 || true
  systemctl enable aregoland-node-turn.service >/dev/null 2>&1 || true
  systemctl restart aregoland-node-turn.service >/dev/null 2>&1 || true
fi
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
if [[ "$VIDEO_ON" -eq 1 ]]; then
  if [[ -x "$CERT_HOOK" ]]; then
    say "Video: läuft unter $(sed -n 's/^LIVEKIT_URL=//p' <<< "$VIDEO_LINES") — das Zertifikat von $ACME_CA erneuert sich selbst."
  else
    say "Video: läuft unter $(sed -n 's/^LIVEKIT_URL=//p' <<< "$VIDEO_LINES") — mit dem mitgebrachten Zertifikat. Es erneuert sich NICHT selbst:"
    say "       vor seinem Ablauf neu nach $TLS_DIR legen (cert.pem, key.pem) und  systemctl restart aregoland-node-tls"
  fi
  say "       Dieser Server trägt bis zu $(sed -n 's/^LIVEKIT_CAPACITY=//p' <<< "$VIDEO_LINES") Personen je Anruf."
  if [[ -x "$APPDIR/lk-forward" ]]; then
    say "       Größere Anrufe teilt er mit den anderen Servern des Hauses (Weiterleiter: LiveKits"
    say "       Go-Bibliothek, Apache 2.0, und Pion, MIT — das Video bleibt dabei versiegelt)."
  else
    say "       Den Weiterleiter für Anrufe über mehrere Server bringt dieses Programm noch nicht mit."
  fi
else
  say "Video: aus — dieser Server trägt keine Anrufe."
fi
# 5566: is the house line reachable under its name? The installer's own
# question to the door (GET /house-line), a few seconds while the node starts.
LINE_URL="$(sed -n 's/^HOUSE_LINE_URL=//p' <<< "$LINE_LINES")"
if [[ -n "$LINE_URL" ]]; then
  LINE_HTTPS="https://${LINE_URL#wss://}/house-line"
  LINE_OK=0
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if grep -q '"aregoland-house-line"' <<<"$(curl -fsS --max-time 5 "$LINE_HTTPS" 2>/dev/null)"; then LINE_OK=1; break; fi
    sleep 1
  done
  if [[ "$LINE_OK" -eq 1 ]]; then
    say "Haus-Leitung: antwortet auf diesem Server unter $LINE_URL."
  else
    say "Haus-Leitung: unter $LINE_URL antwortet auf diesem Server (noch) nichts."
    say "       Nachsehen:  journalctl -u $SERVICE | grep line"
  fi
  # 5527b/c: the same question FROM OUTSIDE — our server knocks on the line
  # (POST /house-line-reach), but only when the name points at the address
  # this server asks from; so ask over IPv4 when the name has an IPv4 address.
  # Not reachable is said plainly and never stops the install (Aras Q756).
  # The answer is kept for the pairing (5527d): $DATADIR/house-line-reach.json.
  LINE_HOST="${LINE_URL#wss://}"; LINE_HOST="${LINE_HOST%:*}"
  REACH_FAM="-4"
  if ! getent ahostsv4 "$LINE_HOST" >/dev/null 2>&1 && getent ahostsv6 "$LINE_HOST" >/dev/null 2>&1; then REACH_FAM="-6"; fi
  REACH_JSON="$(curl -sS "$REACH_FAM" --max-time 20 -X POST -H 'Content-Type: application/json' \
    --data "{\"url\":\"$LINE_URL\"}" "$SERVER_URL/house-line-reach" 2>/dev/null || true)"
  read -r R_REACH R_TLS R_REASON R_UNTIL <<< "$(node -e '
    let a = {}; try { a = JSON.parse(process.argv[1] || "{}"); } catch {}
    const w = (v) => (v === undefined || v === null || v === "" ? "-" : String(v).replace(/\s/g, ""));
    console.log([a.reachable === true ? "yes" : (a.reachable === false ? "no" : "-"), w(a.tls), w(a.reason || a.error), w(a.notAfter && a.notAfter.slice(0, 10))].join(" "));
  ' "$REACH_JSON" 2>/dev/null || echo "- - - -")"
  if [[ "$R_REACH" == "yes" || "$R_REACH" == "no" ]]; then
    ( umask 077; node -e '
      let a = {}; try { a = JSON.parse(process.argv[1]); } catch {}
      process.stdout.write(JSON.stringify({ v: 1, url: process.argv[2], at: new Date().toISOString(),
        reachable: a.reachable === true, tls: a.tls ?? null, notAfter: a.notAfter ?? null, reason: a.reason ?? null }) + "\n");
    ' "$REACH_JSON" "$LINE_URL" > "$DATADIR/house-line-reach.json" 2>/dev/null ) || true
    chown "$NODE_USER":"$NODE_USER" "$DATADIR/house-line-reach.json" 2>/dev/null || true
  fi
  REACH_WARN=0
  if [[ "$R_REACH" == "yes" && "$R_TLS" == "valid" ]]; then
    say "Von außen: die Haus-Leitung ist aus dem Internet erreichbar, ihr Zertifikat ist gültig (bis $R_UNTIL)."
  elif [[ "$R_REACH" == "yes" ]]; then
    REACH_WARN=1
    case "$R_TLS" in
      expired)    say "WARNUNG — von außen: die Haus-Leitung ist erreichbar, aber ihr Zertifikat ist abgelaufen (bis $R_UNTIL)." ;;
      wrong_name) say "WARNUNG — von außen: die Haus-Leitung ist erreichbar, aber ihr Zertifikat gilt nicht für $LINE_HOST." ;;
      *)          say "WARNUNG — von außen: die Haus-Leitung ist erreichbar, aber ihrem Zertifikat vertraut kein Browser." ;;
    esac
    say "       Browser und Apps verbinden sich so nicht. Ein gültiges Zertifikat holt der Installer beim nächsten Lauf."
  elif [[ "$R_REACH" == "no" ]]; then
    REACH_WARN=1
    case "$R_REASON" in
      name_unknown)   say "WARNUNG — von außen: den Namen $LINE_HOST gibt es im Internet nicht." ;;
      name_elsewhere) say "WARNUNG — von außen: der Name $LINE_HOST zeigt nicht auf die Adresse, mit der dieser Server ins Internet geht"
                      say "       (hinter einem Router: dessen öffentliche Adresse; A-Eintrag beim Anbieter der Domain prüfen)." ;;
      closed)         say "WARNUNG — von außen: an Port $LINE_PORT antwortet nichts. Der Port ist zu — am Router (Weiterleitung"
                      say "       von Port $LINE_PORT auf diesen Server einrichten) oder in einer Firewall des Anbieters." ;;
      no_tls)         say "WARNUNG — von außen: an Port $LINE_PORT antwortet etwas ohne Verschlüsselung — nicht die Haus-Leitung"
                      say "       (leitet der Router den Port auf ein anderes Gerät?)." ;;
      *)              say "WARNUNG — von außen: an Port $LINE_PORT antwortet nicht die Haus-Leitung (leitet der Router den Port"
                      say "       auf ein anderes Gerät?)." ;;
    esac
  else
    say "Von außen: konnte nicht geprüft werden (der Aregoland-Server antwortete nicht: ${R_REASON:--})."
    say "       Die Prüfung läuft beim nächsten Lauf des Installers noch einmal."
  fi
  if [[ "$REACH_WARN" -eq 1 ]]; then
    say "       Der Knoten läuft trotzdem. Solange er von außen nicht erreichbar ist, haben die Mitglieder"
    say "       Verbindungsprobleme mit dem Haus: Nachrichten, Abgleich und Anrufe kommen nicht an."
    say "       Danach den Installer einfach noch einmal starten — er prüft von außen erneut."
  fi
  LINE_CERT_NOW="$(sed -n 's/^HOUSE_LINE_TLS_CERT=//p' <<< "$LINE_LINES")"
  LINE_RENEWS=0
  [[ "$LINE_CERT_NOW" == /etc/aregoland-node/line-tls/* && -x "$LINE_CERT_HOOK" ]] && LINE_RENEWS=1
  [[ "$LINE_CERT_NOW" == /etc/aregoland-node/tls/* && -x "$CERT_HOOK" ]] && LINE_RENEWS=1
  if [[ "$LINE_RENEWS" -eq 0 ]]; then
    say "       Ihr Zertifikat ist mitgebracht und erneuert sich NICHT selbst: vor seinem Ablauf neu ablegen"
    say "       ($LINE_CERT_NOW, Schlüssel daneben) und  systemctl kill -s HUP --kill-who=main $SERVICE"
  else
    say "       Ihr Zertifikat von $ACME_CA erneuert sich selbst."
  fi
  if [[ "$RELAY_ON" -eq 1 ]]; then
    say "Relay: die Anrufe des Hauses laufen über diesen Server ($RELAY_NAME, Ports 3478, 5349, 49152–49251)."
  fi
elif [[ "$KIND" != "traffic" ]]; then
  # 5527c: no house without its node and no fallback over our server (Aras Q768).
  say "WARNUNG — Haus-Leitung: aus. Ohne sie erreichen die Mitglieder das Haus nicht, und das Haus"
  say "       funktioniert nicht: Nachrichten, Abgleich und Anrufe eines Hauses laufen nur über seinen Knoten."
  say "       Einrichten: den Installer mit einem Namen für diesen Server noch einmal starten."
fi
say "Status:  systemctl status $SERVICE      Logs:  journalctl -u $SERVICE -f"
