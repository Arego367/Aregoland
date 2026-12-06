#!/usr/bin/env bash
# Aregoland — Nest-Ein-Befehl-Installer öffentlich bereitstellen (Aufgabe 588a).
#
# Baut das fertige, öffentlich ladbare Nest-Bundle und legt es zusammen mit dem
# Installer-Skript in die ausgelieferten Frontend-Verzeichnisse, sodass es unter
#
#   https://aregoland.eu/nest/install          (das Installer-Skript)
#   https://aregoland.eu/nest/install-proxmox  (5927k: legt auf einem Proxmox-
#                                     Host den Container an und ruft darin install)
#   https://aregoland.eu/nest/nest-bundle.tar.gz   (das fertige Nest-Programm)
#   https://aregoland.eu/nest/nest-bundle.tar.gz.sha256   (SHA-256 des Bundles,
#                                     `sha256sum`-Format; install.sh prüft damit
#                                     das Bundle, BEVOR es als root entpackt wird)
#
# erreichbar ist (aregoland.eu serviert statisch aus dist-dev/ — die Datei wird
# über `location /` → try_files direkt ausgeliefert, kein nginx-Eintrag nötig).
#
# Läuft im Deploy nach dem Frontend-Build (deploy.yml). Der Build leert dist-*/
# bei jedem Lauf — darum platziert dieser Schritt /nest/ jedes Mal neu.
#
# Bundle-Inhalt (das ist das „fertige Programm", KEIN Quell-Repo):
#   aregoland-nest/
#     package.json   — schlanke Nest-Manifest-Datei (daemon/nest/bundle-package.json)
#     package-lock.json — feste Fassungen + Prüfsummen (bundle-package-lock.json, 5127)
#     identity.js    — gemeinsamer ECDSA-Keypair-Code (aus daemon/)
#     nest/*.js      — der Nest-Daemon
# Die Laufzeit-Bibliotheken holt der Installer auf dem Zielserver per `npm ci`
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
# 4220ay: das Nest-Postfach öffnet PWv1-Umschläge mit demselben Code wie der
# Haus-Knoten (nest/nest-mail.js zieht ihn als ../wishes-crypto.js).
cp "$REPO/daemon/wishes-crypto.js" "$BUNDLE_ROOT/wishes-crypto.js"

# Nest-Laufzeit-Dateien: ALLE .js aus daemon/nest/ plus die Dienst-Datei.
# Installer, README und Proxmox-Skript sind keine .js und bleiben damit von
# selbst draußen — die gehören nicht ins ausgelieferte Programm.
#
# 2098bb: Hier stand eine von Hand gepflegte Liste der elf Dateien. `sync-store.js`
# kam am 07.07.2026 dazu (717h) und wurde nie eingetragen — seitdem ging das
# Bundle halb aus, ohne ein Wort. Gemerkt hat es der erste Mensch, der damit
# einen Server aufsetzte: Aras, am 22.09.2026. Der Dienst startete im
# Sekundentakt neu:
# `ERR_MODULE_NOT_FOUND: Cannot find module .../nest/sync-store.js`. Eine
# Abschrift eines Verzeichnisses stimmt nur bis zur ersten neuen Datei — also
# wird sie nicht mehr geführt, sondern gelesen.
shopt -s nullglob
NEST_JS=("$NEST"/*.js)
shopt -u nullglob
[[ ${#NEST_JS[@]} -gt 0 ]] || { echo "FEHLER: keine .js in $NEST gefunden." >&2; exit 1; }
for f in "${NEST_JS[@]}"; do
  cp "$f" "$BUNDLE_ROOT/nest/$(basename "$f")"
done
cp "$NEST/aregoland-nest.service" "$BUNDLE_ROOT/nest/aregoland-nest.service"
# 4225v: the updater's units and the version travel in the bundle — the updater
# refreshes its own units from the new bundle, and the Nest reports its version.
for unit in aregoland-nest-update.service aregoland-nest-update.timer aregoland-nest-update.path; do
  cp "$NEST/$unit" "$BUNDLE_ROOT/nest/$unit"
done
cp "$NEST/version.json" "$BUNDLE_ROOT/nest/version.json"
NEST_VERSION="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version' "$NEST/version.json")"

# ── Vollständigkeits-Prüfung: jeder relative Import muss im Bundle liegen ────
#
# Die Regel oben nimmt daemon/nest/ als Ganzes, die drei Dateien aus daemon/
# darüber aber weiter einzeln (identity.js, websocket-client.js, s3-client.js) —
# das ist Absicht, daemon/ enthält auch den Haus-Knoten. Genau dort kann also
# dieselbe Lücke wieder aufreißen, sobald jemand ein neues `../etwas.js` zieht.
#
# Darum wird nicht der LISTE geglaubt, sondern dem Ergebnis: jeder relative
# Import jeder Datei im fertigen Bundle muss auf eine Datei zeigen, die auch
# drin liegt. Statisch (`from './x.js'`) wie nachgeladen (`import('./x.js')`) —
# der nachgeladene Weg ist der heimtückischere, er fällt erst beim Benutzen um.
# Fehlt etwas, bricht das Bereitstellen ab: lieber kein neues Bundle als eines,
# das auf einem fremden Server nicht startet.
FEHLEND=""
while IFS= read -r -d '' datei; do
  verzeichnis="$(dirname "$datei")"
  while IFS= read -r ziel; do
    [[ -n "$ziel" ]] || continue
    if [[ ! -f "$verzeichnis/$ziel" ]]; then
      FEHLEND+="  $(realpath --relative-to="$BUNDLE_ROOT" "$datei") → $ziel"$'\n'
    fi
  done < <(grep -oE "(from|import\() *'(\.[^']*)'" "$datei" | grep -oE "'\.[^']*'" | tr -d "'")
done < <(find "$BUNDLE_ROOT" -name '*.js' -print0)

if [[ -n "$FEHLEND" ]]; then
  echo "FEHLER: das Bundle ist unvollständig — diese Importe zeigen ins Leere:" >&2
  printf '%s' "$FEHLEND" >&2
  echo "Nichts bereitgestellt. Die fehlende Datei gehört ins Bundle (siehe oben)." >&2
  exit 1
fi
echo "✓ Bundle vollständig: jeder relative Import ist enthalten."

# 5138: installer and updater trust the same keys. The installer checks the
# first bundle, the updater every later one — a key only one of them knows
# would let a fresh install and a running Nest disagree on what is ours.
# (The path goes through the environment: as argv[1] the updater would take
# itself for the program and start a run.)
UPDATER_KEYS="$(NEST_UPDATER_FILE="$BUNDLE_ROOT/nest/nest-updater.js" node --input-type=module -e 'const m = await import(process.env.NEST_UPDATER_FILE); console.log(m.TRUSTED_KEYS.join(" "))')"
INSTALLER_KEYS="$(sed -nE 's/^NEST_TRUSTED_KEYS="([^"]*)"$/\1/p' "$NEST/install.sh" | sed -n 1p)"
if [[ -z "$UPDATER_KEYS" || "$(tr -s ' ' '\n' <<<"$UPDATER_KEYS" | sort)" != "$(tr -s ' ' '\n' <<<"$INSTALLER_KEYS" | sort)" ]]; then
  echo "FEHLER: install.sh (NEST_TRUSTED_KEYS) und nest-updater.js (TRUSTED_KEYS) vertrauen nicht denselben Schlüsseln." >&2
  echo "  install.sh:      ${INSTALLER_KEYS:-—}" >&2
  echo "  nest-updater.js: ${UPDATER_KEYS:-—}" >&2
  echo "Nichts bereitgestellt." >&2
  exit 1
fi
echo "✓ Installer und Updater vertrauen denselben Schlüsseln."

# Bundle manifest and its lockfile (5127): the Nest's runtime libraries
# (better-sqlite3, werift with its helper packages — 4220ax) pinned to exact
# versions with npm's integrity hashes. The updater and the installer run
# `npm ci` against this lock, so a new release on npm never reaches a Nest
# unless we raise it here. Change the dependencies in
# daemon/nest/bundle-package.json, then regenerate the lock:
#   mkdir -p /tmp/p && cp daemon/nest/bundle-package.json /tmp/p/package.json \
#     && (cd /tmp/p && npm install --package-lock-only) \
#     && cp /tmp/p/package-lock.json daemon/nest/bundle-package-lock.json
cp "$NEST/bundle-package.json" "$BUNDLE_ROOT/package.json"
cp "$NEST/bundle-package-lock.json" "$BUNDLE_ROOT/package-lock.json"

# Reproduzierbares tar.gz (sortiert, fester mtime, kein gzip-Timestamp).
# 4225v: feste Rechte — lesbar für alle, schreibbar nur für den Besitzer. Ohne
# `--mode` trug das Bundle die Rechte der Bau-Umgebung: aus einem Ordner mit
# umask 077 gebaut, konnte der Dienst-Nutzer des Nests sein eigenes Programm
# nicht lesen und startete nie (gemessen auf der Nest-Test-VM, 01.11.2026).
# (`--mode=u=rwX` kept an execute bit a file brought along — the modes are set
# here, files 644, folders 755, whatever the checkout says.)
find "$BUNDLE_ROOT" -type d -exec chmod 755 {} +
find "$BUNDLE_ROOT" -type f -exec chmod 644 {} +
BUNDLE_TAR="$STAGE/nest-bundle.tar.gz"
tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner \
    -C "$STAGE" -cf - aregoland-nest | gzip -n > "$BUNDLE_TAR"

# Prüfsumme neben das Bundle (2912): install.sh lädt sie mit und bricht ab, wenn
# das geladene Bundle nicht passt (abgerissener Download, veralteter Cache, ein
# Bundle, das nicht zu diesem Installer gehört). Format wie `sha256sum`, mit dem
# Dateinamen, den install.sh lokal benutzt — es prüft mit `sha256sum -c`.
BUNDLE_SHA="$STAGE/nest-bundle.tar.gz.sha256"
( cd "$STAGE" && sha256sum nest-bundle.tar.gz > "$BUNDLE_SHA" )

# 4225v: the manifest the Nest's updater reads every 15 minutes — version and
# the bundle's SHA-256, without downloading the bundle itself.
BUNDLE_MANIFEST="$STAGE/nest-version.json"
read -r BUNDLE_SUM _ < "$BUNDLE_SHA"
printf '{"version":"%s","sha256":"%s"}\n' "$NEST_VERSION" "$BUNDLE_SUM" > "$BUNDLE_MANIFEST"

# 2650bz — with folders as arguments it places /nest/ exactly there: the build
# calls it for dist-app before the signed checksum list (restart-frontend.sh),
# so /nest/ travels inside the bundle the new delivery path checks. Without
# arguments it fills dist-dev/ and dist-app/ of the checkout, as before. The
# tar above is reproducible, so both ways write the same bytes.
ZIELE=()
if [[ $# -gt 0 ]]; then ZIELE=("$@"); else ZIELE=("$REPO/dist-dev" "$REPO/dist-app"); fi
PUBLISHED=0
for ziel in "${ZIELE[@]}"; do
  [[ -d "$ziel" ]] || continue
  dist="$(basename "$ziel")"
  D="$ziel/nest"
  mkdir -p "$D"
  cp "$NEST/install.sh" "$D/install"
  cp "$NEST/install-proxmox.sh" "$D/install-proxmox"
  cp "$BUNDLE_TAR" "$D/nest-bundle.tar.gz"
  cp "$BUNDLE_SHA" "$D/nest-bundle.tar.gz.sha256"
  cp "$BUNDLE_MANIFEST" "$D/nest-version.json"
  chmod 644 "$D/install" "$D/install-proxmox" "$D/nest-bundle.tar.gz" "$D/nest-bundle.tar.gz.sha256" "$D/nest-version.json"
  echo "→ $dist/nest/{install,nest-bundle.tar.gz,.sha256} bereitgestellt ($(stat -c%s "$D/nest-bundle.tar.gz") Bytes)"
  PUBLISHED=1
done

[[ "$PUBLISHED" -eq 1 ]] || { echo "WARNUNG: keiner der Zielordner (${ZIELE[*]}) vorhanden — nichts bereitgestellt." >&2; exit 1; }
echo "✓ Nest-Installer bereitgestellt (aregoland.eu/nest/install)."
