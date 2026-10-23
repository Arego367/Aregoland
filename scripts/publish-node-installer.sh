#!/usr/bin/env bash
# Aregoland — Haus-Knoten-Installer öffentlich bereitstellen (3510bp, Card 6.73).
#
# Wie der Nest-Installer (publish-nest-installer.sh): baut das fertige Knoten-
# Programm und legt es mit dem Installer in die angegebenen Ausgabe-Ordner, so
# dass es unter
#
#   https://aregoland.eu/knoten/install                     (Installer)
#   https://aregoland.eu/knoten/knoten-bundle.tar.gz        (das Programm)
#   https://aregoland.eu/knoten/knoten-bundle.tar.gz.sha256 (seine SHA-256)
#
# liegt. Der Build ruft es mit seinem Ausgabe-Ordner auf, VOR der signierten
# Prüfsummen-Liste (restart-frontend.sh). Ohne Argumente: dist-dev/ und
# dist-app/ des Checkouts.
#
# Bundle-Inhalt (Programm, kein Quell-Repo):
#   aregoland-node/
#     package.json, package-lock.json — die Laufzeit-Bibliotheken aus daemon/ (3510gc)
#     *.js                    — alle Laufzeit-Dateien aus daemon/
#     nest/account-crypto.js, nest/account-pairing.js — die Kopplung (3510al)
#     olm/aregoland_core.js, olm/aregoland_core_bg.wasm, olm/THIRD-PARTY.md —
#                             der Olm-Kern der Web-App (3510cn, daemon/olm-core.js)
#     aregoland-node.service  — die Dienst-Vorlage für den Installer
#     lk-forward-amd64, lk-forward-arm64, forwarder-THIRD-PARTY.md — der
#                             Weiterleiter (3510fx, daemon/forwarder/), wo Go da ist
# Prüflauf-Dateien (`*.smoke.mjs`, `smoke.mjs`) bleiben draußen — sie sind .mjs.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DAEMON="$REPO/daemon"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
ROOT="$STAGE/aregoland-node"
mkdir -p "$ROOT/nest" "$ROOT/olm"

shopt -s nullglob
JS=("$DAEMON"/*.js)
shopt -u nullglob
[[ ${#JS[@]} -gt 0 ]] || { echo "FEHLER: keine .js in $DAEMON gefunden." >&2; exit 1; }
for f in "${JS[@]}"; do cp "$f" "$ROOT/$(basename "$f")"; done
cp "$DAEMON/nest/account-crypto.js" "$DAEMON/nest/account-pairing.js" "$ROOT/nest/"
# 3510cn: the Olm core — the web app's committed build, loaded by olm-core.js
# from ./olm/ (a path, not an import: the import check below cannot see it).
OLM_SRC="$REPO/src/app/lib/core/wasm"
for f in aregoland_core.js aregoland_core_bg.wasm THIRD-PARTY.md; do
  [[ -f "$OLM_SRC/$f" ]] || { echo "FEHLER: Olm-Kern fehlt: $OLM_SRC/$f" >&2; exit 1; }
  cp "$OLM_SRC/$f" "$ROOT/olm/$f"
done
cp "$DAEMON/aregoland-node.service" "$ROOT/aregoland-node.service"

# Jeder relative Import jeder Datei im Bundle muss im Bundle liegen — statisch
# wie nachgeladen. Fehlt etwas, wird nichts bereitgestellt (lieber kein neues
# Programm als eines, das auf einem fremden Server nicht startet).
FEHLEND=""
while IFS= read -r -d '' datei; do
  verzeichnis="$(dirname "$datei")"
  while IFS= read -r ziel; do
    [[ -n "$ziel" ]] || continue
    [[ -f "$verzeichnis/$ziel" ]] || FEHLEND+="  $(realpath --relative-to="$ROOT" "$datei") → $ziel"$'\n'
  done < <(grep -oE "(from|import\() *'(\.[^']*)'" "$datei" | grep -oE "'\.[^']*'" | tr -d "'")
done < <(find "$ROOT" -name '*.js' -print0)
if [[ -n "$FEHLEND" ]]; then
  echo "FEHLER: das Knoten-Programm ist unvollständig — diese Importe zeigen ins Leere:" >&2
  printf '%s' "$FEHLEND" >&2
  exit 1
fi
echo "✓ Knoten-Programm vollständig: jeder relative Import ist enthalten."

# 3510fx: the forwarder (daemon/forwarder/, Go) for both kinds of server the
# installer serves; the installer keeps the one of its machine as lk-forward.
# Built static from the pinned modules (go.sum). Without Go here the bundle
# goes out without it — an installer node then carries video but splits no
# call over servers (sfu.forward: false) — and says so.
if command -v go >/dev/null 2>&1; then
  for arch in amd64 arm64; do
    ( cd "$DAEMON/forwarder" && CGO_ENABLED=0 GOOS=linux GOARCH="$arch" GOFLAGS=-mod=readonly \
        go build -trimpath -ldflags='-s -w' -o "$ROOT/lk-forward-$arch" . ) \
      || { echo "FEHLER: der Weiterleiter (daemon/forwarder) baut nicht für $arch." >&2; exit 1; }
  done
  cp "$DAEMON/forwarder/THIRD-PARTY.md" "$ROOT/forwarder-THIRD-PARTY.md"
  echo "✓ Weiterleiter gebaut (amd64, arm64)."
else
  echo "WARNUNG: kein Go auf diesem Rechner — das Knoten-Programm geht ohne Weiterleiter hinaus." >&2
fi

# 3510gc: the node's runtime libraries are daemon/package.json's, pinned by
# its package-lock.json (both go along) — the bundle once named better-sqlite3
# alone, and a node from it died at load without ts-mls.
node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const out = { name: d.name, version: d.version, private: true, license: d.license, type: "module",
  description: "Aregoland-Haus-Knoten — ein Server des Hauses (öffentliches Bundle).",
  scripts: { start: "node index.js" }, dependencies: d.dependencies };
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 2) + "\n");
' "$DAEMON/package.json" "$ROOT/package.json"
cp "$DAEMON/package-lock.json" "$ROOT/package-lock.json"

TAR="$STAGE/knoten-bundle.tar.gz"
tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
    -C "$STAGE" -cf - aregoland-node | gzip -n > "$TAR"
( cd "$STAGE" && sha256sum knoten-bundle.tar.gz > knoten-bundle.tar.gz.sha256 )

ZIELE=()
if [[ $# -gt 0 ]]; then ZIELE=("$@"); else ZIELE=("$REPO/dist-dev" "$REPO/dist-app"); fi
PUBLISHED=0
for ziel in "${ZIELE[@]}"; do
  [[ -d "$ziel" ]] || continue
  D="$ziel/knoten"
  mkdir -p "$D"
  cp "$DAEMON/install.sh" "$D/install"
  cp "$TAR" "$D/knoten-bundle.tar.gz"
  cp "$STAGE/knoten-bundle.tar.gz.sha256" "$D/knoten-bundle.tar.gz.sha256"
  chmod 644 "$D/install" "$D/knoten-bundle.tar.gz" "$D/knoten-bundle.tar.gz.sha256"
  echo "→ $(basename "$ziel")/knoten/{install,knoten-bundle.tar.gz,.sha256} bereitgestellt ($(stat -c%s "$D/knoten-bundle.tar.gz") Bytes)"
  PUBLISHED=1
done
[[ "$PUBLISHED" -eq 1 ]] || { echo "WARNUNG: keiner der Zielordner (${ZIELE[*]}) vorhanden — nichts bereitgestellt." >&2; exit 1; }
echo "✓ Knoten-Installer bereitgestellt (aregoland.eu/knoten/install)."
