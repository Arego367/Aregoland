#!/usr/bin/env bash
# Aregoland-Nest-Gerät — Ein-Befehl-Installer (Aufgabe 588a).
#
# Richtet auf einem frischen Linux-Server das persönliche Nest-Speicher-Gerät
# komplett ein — OHNE Quellcode zu klonen, OHNE Forgejo-Login. Das fertige
# Nest-Programm wird als öffentliches Bundle geladen (kein privates Repo).
#
#   curl -fsSL https://aregoland.eu/nest/install | sudo bash
#
# Fehlt curl auf einem sehr schlanken System ("curl: command not found"), dann
# curl einmalig nachinstallieren (apt install -y curl) und den Befehl erneut
# starten. wget tut es auch, WENN es da ist — auf einer frischen Container-
# Vorlage meist nicht: in der Debian-13-Vorlage von Proxmox fehlen beide (2098bb).
# Den Download des Skripts selbst kann es nicht abnehmen (es muss erst geladen sein);
# ab da installiert es fehlende Werkzeuge (curl, tar, Node) selbst nach.
#
# Alle technischen Vorgaben sind fest eingebacken statt abgefragt:
#   * Server-Adresse: der eine Aregoland-Server (app.aregoland.eu).
#   * Speicher: die lokale Platte (automatisch). Kein Limit/Pfad/Backend beim
#     Install — Speicher-Limit und Geräte-Name stellt man später in der App ein
#     (Wolke → Nest-Eintrag auf der Wolke-Wurzel). S3 ist NICHT mehr Teil des Standard-Wegs.
#
# Am Ende KOPPELT der Installer mit EINEM Code (5927k, vorher zwei Codes):
#   Das Terminal zeigt einen 12-Zeichen-Code und den Weg in der App
#   (Wolke → Hinzufügen → Nest hinzufügen). Wer ihn dort eintippt, verbindet das
#   Nest sofort mit seinem Konto; am Ende steht hier „✓ Verbunden mit {Name} ({AL-ID}).“
#   Der Code hat keine Zeitgrenze — er gilt, bis das Nest verbunden ist. Ein
#   Terminal braucht die Kopplung nicht (auch `pct exec` ohne Terminal geht).
#   Ist das Nest schon verbunden, fragt der Installer: „Neu mit deinem Konto
#   verbinden? [J/n]“ (NEST_PAIR_AGAIN=j|n beantwortet es vorab).
# Danach läuft das Nest als Dauer-Dienst (systemd) von selbst weiter.
#
# Bricht die Kopplung ab (Strg+C): später erneut verbinden mit
#   sudo aregoland-nest-pair
# Der Befehl liegt schon bereit, bevor gekoppelt wird.
#
# Das Bundle wird vor dem Entpacken gegen die SIGNIERTE Prüfsummen-Liste der
# Auslieferung geprüft (5138: SHA256SUMS + SHA256SUMS.minisig, der Release-
# Schlüssel unten in NEST_TRUSTED_KEYS); ohne gültige Signatur oder mit einem
# Bundle, das nicht in der Liste steht, bricht der Installer ab — nichts installiert.
#
# Eigenbau: reine Shell + systemd + Node — kein Fremd-Installer. Node ist die
# Laufzeit-Plattform (keine Wahl-Abhängigkeit); die zwei Laufzeit-Bibliotheken
# des Nests (better-sqlite3, werift, von Aras freigegeben) holt `npm ci` — genau
# die Fassungen aus dem package-lock.json des Bundles, als Dienst-Nutzer (5127).

set -euo pipefail

# ── Feste Vorgaben (statt Abfrage) ───────────────────────────────────────────
SERVER_URL="https://app.aregoland.eu"
WS_URL="wss://app.aregoland.eu/ws-signal"
BUNDLE_URL="https://aregoland.eu/nest/nest-bundle.tar.gz"
# 5138: the delivery's signed checksum list — the same release as /nest/, served
# on app.aregoland.eu (aregoland.eu serves only /nest/ and the house pages).
SUMS_URL="https://app.aregoland.eu/SHA256SUMS"
# The public keys this installer trusts (minisign key line, one per line) —
# exactly TRUSTED_KEYS in nest/nest-updater.js; publish-nest-installer.sh
# refuses a bundle where the two differ. Card 10.60 „Key rotation".
NEST_TRUSTED_KEYS="RWQkiSCm56g/T3V/6E96pDWJKCZeCcoBE08kR/QEQ+r86J51LFpcFZ4p"
NEST_USER="aregoland-nest"
APPDIR="/opt/aregoland-nest"
DATADIR="/var/lib/aregoland-nest"
ENV_FILE="/etc/aregoland-nest.env"
SERVICE_NAME="aregoland-nest"
# 4225v: the updater (root) — its program files and its status folder.
UPDATE_LIBDIR="/usr/local/lib/aregoland-nest"
UPDATE_STATUS_DIR="/var/lib/aregoland-nest-update"
# 991c: 22, nicht mehr 20 — der WebSocket-Client ist kein Fremd-Paket mehr,
# sondern der in Node eingebaute. Den gibt es fest erst ab Fassung 22; auf 20
# liefe das Nest bis zum ersten Kopplungs-Versuch und stürbe dann mit
# „WebSocket is not defined". Lieber vorne sauber abweisen als hinten raten.
NODE_MAJOR_MIN=22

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
# sha256sum (coreutils) prüft das Bundle vor dem Entpacken — ist auf jedem
# gängigen System da; fehlt es, lieber abbrechen als ungeprüft entpacken.
command -v sha256sum >/dev/null 2>&1 || { say "sha256sum fehlt (Paket coreutils) — bitte nachinstallieren und erneut starten."; exit 1; }

# ── 2. Node 22+ sicherstellen (Laufzeit-Plattform) ───────────────────────────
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
# 5127: npm runs as the service user, not as root — runuser comes with util-linux.
command -v runuser >/dev/null 2>&1 || { say "runuser fehlt (Paket util-linux) — bitte nachinstallieren und erneut starten."; exit 1; }
say "Node: $(node -v)"

# ── 3. Nest-Programm laden (öffentliches Bundle, kein Repo) ──────────────────
say "Lade das Nest-Programm von $BUNDLE_URL …"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
TMP_TAR="$TMP_DIR/nest-bundle.tar.gz"
curl -fsSL "$BUNDLE_URL" -o "$TMP_TAR" || { say "Download fehlgeschlagen — $BUNDLE_URL nicht erreichbar."; exit 1; }
curl -fsSL "$SUMS_URL" -o "$TMP_DIR/SHA256SUMS" \
  || { say "Prüfsummen-Liste nicht ladbar — $SUMS_URL nicht erreichbar. Abbruch, nichts installiert."; exit 1; }
# The signature files in the updater's order (SIGNATURE_SUFFIXES); the second
# exists only during a key change — missing is fine.
SIGS=()
for suffix in .minisig .old.minisig; do
  if curl -fsSL "$SUMS_URL$suffix" -o "$TMP_DIR/SHA256SUMS$suffix" 2>/dev/null; then SIGS+=("$TMP_DIR/SHA256SUMS$suffix"); fi
done

# 5138: the bundle against the SIGNED list, BEFORE anything is unpacked as root.
# Our own small minisign check (Node's Ed25519 + BLAKE2b-512) — the same rule as
# verifyMinisign in nest/nest-updater.js: the list must carry a valid signature
# of a key in NEST_TRUSTED_KEYS, and its line `nest/nest-bundle.tar.gz` must be
# the SHA-256 of the downloaded bundle. Prints "<sha256> <signing time>".
NEST_SIGNED_CHECK_JS='
const { createHash, createPublicKey, verify } = require("crypto");
const fs = require("fs");
const [listPath, tarPath, ...sigPaths] = process.argv.slice(1);
const keyId = (b) => Buffer.from(b).reverse().toString("hex").toUpperCase();
const keys = (process.env.NEST_TRUSTED_KEYS || "").split(/\s+/).filter(Boolean).map((l) => {
  const b = Buffer.from(l, "base64");
  if (b.length !== 42 || b.toString("latin1", 0, 2) !== "Ed") return null;
  return { id: keyId(b.subarray(2, 10)), key: createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b.subarray(10).toString("base64url") }, format: "jwk" }) };
}).filter(Boolean);
const list = fs.readFileSync(listPath);
let why = "keine Signatur gefunden", signedAt = "";
const good = sigPaths.some((p) => {
  const lines = fs.readFileSync(p, "utf8").replace(/\r/g, "").split("\n");
  if (lines.length < 4 || !lines[2].startsWith("trusted comment: ")) { why = "Signatur unlesbar"; return false; }
  const sig = Buffer.from(lines[1].trim(), "base64"), glob = Buffer.from(lines[3].trim(), "base64");
  if (sig.length !== 74 || glob.length !== 64) { why = "Signatur unlesbar"; return false; }
  const alg = sig.toString("latin1", 0, 2);
  const k = keys.find((x) => x.id === keyId(sig.subarray(2, 10)));
  if (!k || (alg !== "ED" && alg !== "Ed")) { why = "mit einem unbekannten Schlüssel signiert"; return false; }
  const msg = alg === "ED" ? createHash("blake2b512").update(list).digest() : list;
  const tc = lines[2].slice(17);
  if (!verify(null, msg, k.key, sig.subarray(10)) || !verify(null, Buffer.concat([sig.subarray(10), Buffer.from(tc, "utf8")]), k.key, glob)) {
    why = "Signatur passt nicht zur Liste"; return false;
  }
  const ts = tc.split("\t").map((s) => s.trim()).find((s) => /^timestamp:\d+$/.test(s));
  signedAt = ts ? ts.slice(10) : "";
  return true;
});
if (!good) { console.error(why); process.exit(2); }
const line = list.toString("utf8").split("\n").map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l)).find((m) => m && m[2] === "nest/nest-bundle.tar.gz");
if (!line) { console.error("das Bundle steht nicht in der Liste"); process.exit(3); }
const got = createHash("sha256").update(fs.readFileSync(tarPath)).digest("hex");
if (got !== line[1]) { console.error("erwartet " + line[1] + ", geladen " + got); process.exit(4); }
console.log(got + " " + signedAt);
'
CHECK_OUT=""
if ! CHECK_OUT="$(NEST_TRUSTED_KEYS="$NEST_TRUSTED_KEYS" node -e "$NEST_SIGNED_CHECK_JS" "$TMP_DIR/SHA256SUMS" "$TMP_TAR" ${SIGS[@]+"${SIGS[@]}"} 2>"$TMP_DIR/check.err")"; then
  say "Das geladene Bundle ist NICHT von Aregoland signiert — Abbruch, nichts installiert."
  say "  Grund: $(head -c 300 "$TMP_DIR/check.err" 2>/dev/null)"
  say "  Später erneut versuchen; bleibt es so, bitte melden."
  exit 1
fi
read -r EXPECTED_SHA SIGNED_AT <<<"$CHECK_OUT"
if [[ ! "$EXPECTED_SHA" =~ ^[0-9a-f]{64}$ ]]; then
  say "Die Prüfung des Bundles gab keine Prüfsumme zurück. Abbruch, nichts installiert."; exit 1
fi
[[ "${SIGNED_AT:-}" =~ ^[0-9]+$ ]] || SIGNED_AT=""
say "Bundle geprüft: signiert, SHA-256 $EXPECTED_SHA."

# Laufenden Dienst vorm Überschreiben stoppen (sauberes Re-Install/Update).
systemctl stop "$SERVICE_NAME" 2>/dev/null || true

# In ein frisches APPDIR auspacken (alte Programm-Dateien ersetzen, Daten bleiben
# getrennt unter DATADIR). Das Bundle hat genau einen Wurzelordner.
rm -rf "$APPDIR"
mkdir -p "$APPDIR"
tar -xzf "$TMP_TAR" -C "$APPDIR" --strip-components=1 || { say "Bundle konnte nicht entpackt werden."; exit 1; }
# 4225v: which bundle is installed — the updater compares it with the published one.
echo "$EXPECTED_SHA" > "$APPDIR/.bundle-sha256"

# ── 3b. Helfer-Befehl zum (erneuten) Koppeln — GLEICH hier, vor allem anderen ─
# 5927k: er liegt bereit, bevor irgendetwas schiefgehen oder abgebrochen werden
# kann (Strg+C in der Kopplung ließ ihn früher fehlen: „command not found“).
# `sudo aregoland-nest-pair` zeigt einen neuen Code; auf einem schon
# verbundenen Nest verbindet es neu mit DEMSELBEN Konto (5357, Daten bleiben).
cat > /usr/local/bin/aregoland-nest-pair <<PAIR
#!/usr/bin/env bash
set -euo pipefail
if [[ \$EUID -ne 0 ]]; then echo "Bitte als root:  sudo aregoland-nest-pair" >&2; exit 1; fi
if [[ ! -f "$ENV_FILE" || ! -f "$APPDIR/nest/index.js" ]]; then
  echo "Das Nest ist nicht fertig installiert. Bitte den Installer erneut starten:" >&2
  echo "  curl -fsSL https://aregoland.eu/nest/install | sudo bash" >&2
  exit 1
fi
systemctl stop "$SERVICE_NAME" 2>/dev/null || true
# 2949f: hand the data back and start the service again on EVERY way out — a
# failed or aborted pairing (set -e, Strg+C) left the service stopped and the
# files owned by root, so it could not even come back by itself.
trap 'chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"; systemctl start "$SERVICE_NAME" || true' EXIT
set -a; . "$ENV_FILE"; set +a
NEST_PAIR_INTERACTIVE=1 node "$APPDIR/nest/index.js"
PAIR
chmod 755 /usr/local/bin/aregoland-nest-pair

# ── 4. System-Nutzer + Daten-Verzeichnis ─────────────────────────────────────
if ! id "$NEST_USER" >/dev/null 2>&1; then
  useradd --system --home "$DATADIR" --shell /usr/sbin/nologin "$NEST_USER"
  say "System-Nutzer $NEST_USER angelegt."
fi
mkdir -p "$DATADIR"
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# ── 5. Laufzeit-Bibliotheken holen (better-sqlite3 + werift, 4220ax) ─────────
# Beide sind von Aras freigegeben; better-sqlite3 bringt vorgefertigte Binärdateien
# mit (kein Compiler nötig auf gängigen Servern). Schlägt das mangels Fertig-Binär
# auf einer ungewöhnlichen Plattform fehl, holen wir einmalig die Bau-Werkzeuge nach.
# 5127: `npm ci` installs exactly the bundle's package-lock.json (versions and
# integrity hashes) — a new release on npm never lands here unasked. It runs as
# the service user: install scripts get no root. The program folder is the
# service user's only while npm runs, then root's again.
nest_npm_ci() {
  local home rc=0
  home="$(mktemp -d)"
  chown -R "$NEST_USER":"$NEST_USER" "$APPDIR" "$home"
  ( cd "$APPDIR" && runuser -u "$NEST_USER" -- env HOME="$home" npm_config_cache="$home/cache" \
      npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 ) || rc=$?
  rm -rf "$home"
  chown -R root:root "$APPDIR"
  return "$rc"
}
say "Installiere Laufzeit-Bibliotheken …"
if ! nest_npm_ci; then
  say "Erst-Installation brauchte Bau-Werkzeuge — hole sie nach und versuche erneut …"
  case "$PKG" in
    apt)    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq build-essential python3 >/dev/null ;;
    dnf|yum) $PKG groupinstall -y -q "Development Tools" >/dev/null 2>&1 || true; $PKG install -y -q gcc-c++ make python3 >/dev/null ;;
    pacman) pacman -Sy --noconfirm base-devel python >/dev/null ;;
    zypper) zypper --non-interactive install -t pattern devel_basis >/dev/null 2>&1 || true; zypper --non-interactive install gcc-c++ make python3 >/dev/null ;;
  esac
  nest_npm_ci || {
    say "npm ci fehlgeschlagen — bitte in $APPDIR prüfen (sudo -u $NEST_USER npm ci --omit=dev)."; exit 1;
  }
fi

# ── 6. Konfiguration schreiben (feste Werte, keine Abfrage) ──────────────────
# Speicher-Limit und Geräte-Name werden NICHT hier gesetzt — Default ist „freie
# Platte / Nest (<hostname>)", alles Weitere stellt der Nutzer in der App ein.
{
  echo "AREGOLAND_SERVER_URL=$SERVER_URL"
  echo "AREGOLAND_WS_URL=$WS_URL"
  echo "NEST_DATA_DIR=$DATADIR"
  echo "NEST_APP_DIR=$APPDIR"
  echo "NEST_UPDATE_STATUS_DIR=$UPDATE_STATUS_DIR"
} > "$ENV_FILE"
# 5127: root reads this file (the pairing below, aregoland-nest-pair, the
# updater's unit) — so it is root's; the service user may read it, not write it.
chown root:"$NEST_USER" "$ENV_FILE"
chmod 640 "$ENV_FILE"

# ── 6b. Anruf-Relais: das Geheimnis (5584) ──────────────────────────────────
# Das Nest übernimmt den Aufbau der Anrufe seiner Person (coturn), von Anfang
# an eingeschaltet (Aras 5584m). Hier entsteht das eigene static-auth-secret;
# coturn richtet danach der Updater ein (nest/nest-relay.js). Der Installer
# öffnet KEINEN Port und fasst weder Firewall noch Router an. Andere Ports oder
# „Nicht nutzen" wählt die Person auf der Nest-Seite der App.
TURN_SECRET_FILE="/etc/aregoland-nest-turn.secret"
if [[ ! -s "$TURN_SECRET_FILE" ]]; then
  ( umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex")+"\n")' > "$TURN_SECRET_FILE" )
fi
chown root:"$NEST_USER" "$TURN_SECRET_FILE"
chmod 640 "$TURN_SECRET_FILE"

# ── 7. systemd-Dienst installieren (noch NICHT starten) ──────────────────────
sed -e "s#__APPDIR__#$APPDIR#g" -e "s#__DATADIR__#$DATADIR#g" \
  "$APPDIR/nest/aregoland-nest.service" > "/etc/systemd/system/$SERVICE_NAME.service"
systemctl daemon-reload

# ── 8b. Updates (4225v) ──────────────────────────────────────────────────────
# Das Nest hält sich selbst aktuell: ein Timer sieht alle 15 Minuten nach, ob
# eine neue Version bereitliegt, und spielt sie nach der Einstellung aus der
# App ein (Sofort / Geplant / Nie). „Jetzt aktualisieren" in der App legt eine
# Datei in den Ordner des Nests, der Pfad startet den Updater sofort. Der
# Updater läuft als root aus seinem eigenen Ordner, nicht aus $APPDIR (den er
# ja austauscht). Sein Stand liegt in einem eigenen, root-eigenen Ordner, den
# das Nest nur liest.
mkdir -p "$UPDATE_LIBDIR" "$UPDATE_STATUS_DIR" "$DATADIR/update"
chmod 755 "$UPDATE_LIBDIR" "$UPDATE_STATUS_DIR"
cp "$APPDIR/nest/nest-updater.js" "$APPDIR/nest/nest-update.js" "$APPDIR/nest/nest-relay.js" "$APPDIR/nest/nest-console-lock.js" "$APPDIR/nest/nest-emergency.js" "$UPDATE_LIBDIR/"
# Der Updater ist ein ES-Modul: ohne package.json mit "type":"module" läse Node
# seine import-Zeilen nicht.
printf '{"type":"module"}\n' > "$UPDATE_LIBDIR/package.json"
for unit in aregoland-nest-update.service aregoland-nest-update.timer aregoland-nest-update.path; do
  sed -e "s#__LIBDIR__#$UPDATE_LIBDIR#g" -e "s#__DATADIR__#$DATADIR#g" \
    "$APPDIR/nest/$unit" > "/etc/systemd/system/$unit"
done
# Ein erster Stand, damit die App sofort weiß: dieses Nest kann sich selbst aktualisieren.
if [[ ! -f "$UPDATE_STATUS_DIR/status.json" ]]; then
  # 5138: signedAt = the signing time of the list this bundle came with — the
  # updater refuses a list signed earlier (an old bundle served again).
  printf '{"state":"idle","installedSha":"%s","signedAt":%s}\n' "$EXPECTED_SHA" "${SIGNED_AT:-null}" > "$UPDATE_STATUS_DIR/status.json"
fi
chmod 644 "$UPDATE_STATUS_DIR/status.json"
systemctl daemon-reload
systemctl enable --now aregoland-nest-update.timer aregoland-nest-update.path >/dev/null 2>&1 || \
  say "Hinweis: der Update-Timer ließ sich nicht einschalten — das Nest läuft, aktualisiert sich aber nicht selbst."
# 6116g: on a machine that is the Nest's alone (a container, or the Proxmox
# installer's marker) the console is shut right away — no root password, no
# automatic login. The updater keeps it so on every run. A person's own server
# keeps its logins: securing it is the owner's matter, the install only gives
# a hint (Aras Q1523; nest-console-lock.js `skipped`).
NEST_LOCK_FILE="$UPDATE_LIBDIR/nest-console-lock.js" node --input-type=module -e \
  'const m = await import(process.env.NEST_LOCK_FILE); const r = m.lockConsole(m.realLockDeps()); if (r.state === "locked") console.log("Konsole des Nests geschlossen (keine Anmeldung)."); else console.error("Tipp: Melde dich an diesem Server nicht als root mit Passwort an, wenn du das nicht brauchst (zum Beispiel: passwd -l root). Das schützt das Nest vor jemandem, der an den Server selbst kommt.");' \
  || say "Hinweis: die Konsole ließ sich nicht schließen — der Updater versucht es in 15 Minuten wieder."

# ── 9. Kopplung mit EINEM Code (5927k) ───────────────────────────────────────
# Als root koppeln (Identität + nest.db entstehen als root), danach DATADIR wieder
# dem Dienst-Nutzer übergeben. Ein Terminal braucht die Kopplung nicht mehr —
# nur die Frage an ein schon verbundenes Nest („Neu mit deinem Konto
# verbinden? [J/n]“) liest von /dev/tty, wenn es eins gibt (bei `curl … | bash`
# ist stdin die Pipe). Ohne Terminal und ohne NEST_PAIR_AGAIN bleibt ein
# verbundenes Nest, wie es ist.
# Strg+C mitten in der Kopplung: Dienst trotzdem einrichten, Weg nennen, Ende.
nest_pair_aborted() {
  trap - INT
  chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"
  systemctl enable --now "$SERVICE_NAME" >/dev/null 2>&1 || true
  say ""
  say "Abgebrochen. Das Nest ist installiert und läuft. Verbinden später mit:"
  say "  sudo aregoland-nest-pair"
  exit 130
}
trap nest_pair_aborted INT
set -a; . "$ENV_FILE"; set +a
PAIRED=0
PAIR_IN=/dev/null
if { : </dev/tty; } 2>/dev/null; then PAIR_IN=/dev/tty; fi
# 5357: NEST_PAIR_INSTALL — a linked Nest is asked first, never taken over unasked.
if NEST_PAIR_INTERACTIVE=1 NEST_PAIR_INSTALL=1 NEST_PAIR_AGAIN="${NEST_PAIR_AGAIN:-}" node "$APPDIR/nest/index.js" <"$PAIR_IN"; then
  PAIRED=1
else
  say "Nicht verbunden. Später erneut:  sudo aregoland-nest-pair"
fi
trap - INT
chown -R "$NEST_USER":"$NEST_USER" "$DATADIR"

# ── 10. Dauer-Dienst starten (kommt nach Neustart von selbst wieder) ─────────
systemctl enable --now "$SERVICE_NAME" >/dev/null 2>&1

# 5927k: after a pairing the last line is „✓ Verbunden mit …“ — nothing after it.
if [[ "$PAIRED" -ne 1 ]]; then
  say ""
  say "Status:  systemctl status $SERVICE_NAME      Logs:  journalctl -u $SERVICE_NAME -f"
fi
