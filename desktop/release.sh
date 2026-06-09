#!/usr/bin/env bash
# Aregoland Desktop — Release-Build (Aufgabe 1227a, Card 10.4 PC-Wolke).
#
# Wird vom Forgejo-Workflow `desktop-release.yml` per SSH auf dem Aregoland-
# Server aufgerufen oder direkt dort ausgeführt. Erzeugt die Installer der
# gewählten Plattformen, legt einen Forgejo-Release an und hängt die Artefakte
# als Assets an. Pattern wie `android/release-aab.sh`.
#
# Plattform-Auswahl (Aufgabe 375c — zunächst nur Windows):
#   DESKTOP_PLATFORMS  Komma-Liste aus { windows, linux }. Default: windows.
#                      Linux/Mac folgen später (Mac nur auf einem Mac baubar).
#
# Windows-Installer (`*-setup.exe`, NSIS) werden via cargo-xwin aus Linux
# cross-kompiliert. MSI/WiX braucht zusätzlich Wine und ist hier bewusst
# ausgelassen — der NSIS-Setup-Installer deckt den Windows-Download ab.
#
# Usage:  ./release.sh <tag>                       # z.B. ./release.sh desktop-v0.1.0
#         DESKTOP_PLATFORMS=windows,linux ./release.sh desktop-v0.1.0
#
# Server-Voraussetzungen (einmaliges Setup):
#   - rustup + stable-Toolchain
#   - cargo-tauri@2              (`cargo install tauri-cli --version "^2.0"`)
#   - Windows:  cargo-xwin       (`cargo install cargo-xwin`)
#               Windows-MSVC-Target (`rustup target add x86_64-pc-windows-msvc`)
#               clang + lld      (cargo-xwin-Linker)
#               llvm-rc          (Windows-Ressourcen-Compiler für tauri-winres;
#                                  Ubuntu liefert nur versioniert, daher Symlink
#                                  `/usr/local/bin/llvm-rc -> /usr/bin/llvm-rc-NN`)
#               nsis             (`makensis`, baut den NSIS-Setup-Installer;
#                                  apt-Paket `nsis`)
#   - Linux:    Build-Pakete     (libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev
#                                  libayatana-appindicator3-dev librsvg2-dev
#                                  patchelf file fakeroot)
#   - pnpm 9+
#   - secrets/forgejo.env        (FORGEJO_BASE, FORGEJO_REPO, FORGEJO_TOKEN)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="${REPO_ROOT}/desktop/src-tauri"
SECRETS="${REPO_ROOT}/secrets"
FORGEJO_ENV="${SECRETS}/forgejo.env"

TAG="${1:-}"
[[ -n "${TAG}" ]] || { echo "[desktop-release] FEHLER: Tag-Argument fehlt (z.B. desktop-v0.1.0)" >&2; exit 1; }

log() { printf "[desktop-release] %s\n" "$*"; }
fail() { printf "[desktop-release] FEHLER: %s\n" "$*" >&2; exit 1; }

# rustup/cargo in den PATH holen (non-login-Shell aus SSH-Workflow).
[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"

# Plattform-Auswahl. Default windows (Aufgabe 375c).
PLATFORMS="${DESKTOP_PLATFORMS:-windows}"
build_linux=false; build_windows=false
IFS=',' read -ra _plats <<< "${PLATFORMS}"
for p in "${_plats[@]}"; do
  case "$(echo "$p" | tr -d '[:space:]')" in
    linux)   build_linux=true ;;
    windows) build_windows=true ;;
    "")      ;;
    *) fail "Unbekannte Plattform '${p}' in DESKTOP_PLATFORMS (erlaubt: windows, linux)" ;;
  esac
done
${build_linux} || ${build_windows} || fail "Keine Plattform gewählt (DESKTOP_PLATFORMS=${PLATFORMS})"
log "Plattformen: linux=${build_linux} windows=${build_windows}"

# Schritt 1 — Web-Bundle sicherstellen. Der Server hält dist-app über den
# Auto-Deploy stets aktuell (es ist die Quelle von app.aregoland.eu), und
# tauri.conf.json -> frontendDist zeigt genau darauf. Wir verwenden dieses
# Bundle direkt, statt es neu zu bauen — ein In-Place-Neubau würde die Live-App
# kurzzeitig stören (restart-frontend.sh macht dafür einen atomaren Swap).
# Nur falls dist-app fehlt (frischer Server), bauen wir es einmalig.
WEB_DIST="${REPO_ROOT}/dist-app"
if [[ ! -d "${WEB_DIST}" || -z "$(ls -A "${WEB_DIST}" 2>/dev/null)" ]]; then
  log "dist-app fehlt — Web-Bundle einmalig bauen…"
  cd "${REPO_ROOT}"
  pnpm install --frozen-lockfile
  pnpm exec vite build --outDir dist-app --emptyOutDir
else
  log "dist-app vorhanden (Auto-Deploy-Stand) — wird verwendet."
fi

# Schritt 2 — Icon-Set sicherstellen. Der Windows-Build braucht icon.ico;
# das Repo hält nur die Quell-PNG. `cargo tauri icon` erzeugt das vollständige
# Set (icon.ico, icon.icns, *.png) aus der Quell-PNG.
if [[ "${build_windows}" == true && ! -f "${DESKTOP_DIR}/icons/icon.ico" ]]; then
  log "icon.ico fehlt — Icon-Set aus icon.png erzeugen…"
  ( cd "${DESKTOP_DIR}" && cargo tauri icon icons/icon.png )
fi

# Schritt 3 — Linux-Bundle nativ (optional).
if [[ "${build_linux}" == true ]]; then
  log "Linux-Bundle (AppImage + deb)…"
  cd "${DESKTOP_DIR}"
  cargo tauri build --bundles deb,appimage
fi

# Schritt 4 — Windows-Bundle via cargo-xwin (MSVC-Cross-Compile, NSIS-Setup).
if [[ "${build_windows}" == true ]]; then
  log "Windows-Bundle (NSIS-Setup)…"
  cd "${DESKTOP_DIR}"
  cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc
fi

# Schritt 5 — Artefakte einsammeln.
LINUX_BUNDLE_DIR="${DESKTOP_DIR}/target/release/bundle"
WIN_BUNDLE_DIR="${DESKTOP_DIR}/target/x86_64-pc-windows-msvc/release/bundle"

FIND_DIRS=()
${build_linux}   && FIND_DIRS+=("${LINUX_BUNDLE_DIR}/deb" "${LINUX_BUNDLE_DIR}/appimage")
${build_windows} && FIND_DIRS+=("${WIN_BUNDLE_DIR}/nsis")

mapfile -t ARTIFACTS < <(find "${FIND_DIRS[@]}" \
  -maxdepth 1 -type f \( -name "*.deb" -o -name "*.AppImage" -o -name "*-setup.exe" \) 2>/dev/null)

[[ ${#ARTIFACTS[@]} -gt 0 ]] || fail "Keine Artefakte gefunden — Build-Output prüfen"
log "Artefakte (${#ARTIFACTS[@]}):"
for f in "${ARTIFACTS[@]}"; do
  log "  $(basename "$f") — $(stat -c%s "$f") Bytes"
done

# Schritt 6 — Forgejo-Release anlegen + Artefakte als Assets anhängen.
[[ -f "${FORGEJO_ENV}" ]] || fail "Forgejo-Env fehlt: ${FORGEJO_ENV}"
set -a; . "${FORGEJO_ENV}"; set +a
: "${FORGEJO_BASE:?FORGEJO_BASE muss gesetzt sein}"
: "${FORGEJO_REPO:?FORGEJO_REPO muss gesetzt sein}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN muss gesetzt sein}"

API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"
AUTH=(-H "Authorization: token ${FORGEJO_TOKEN}")

# Existiert der Release schon? (Bei workflow_dispatch ohne Tag kann das
# vorkommen — dann hängen wir die Artefakte an den bestehenden Release an.)
EXISTING=$(curl -sk -o /tmp/desktop-release-existing.json -w "%{http_code}" "${AUTH[@]}" \
  "${API}/releases/tags/${TAG}")
if [[ "${EXISTING}" == "200" ]]; then
  RELEASE_ID=$(jq -r ".id // empty" /tmp/desktop-release-existing.json)
  log "Release ${TAG} existiert bereits (id=${RELEASE_ID}) — Artefakte anhängen."
else
  cd "${REPO_ROOT}"
  COMMIT=$(git rev-parse HEAD)
  NOTES=$(cat <<NOTE
**Aregoland Desktop — ${TAG}**

Tauri-Wrapper mit lokalem Wolke-Adapter (Card 10.4 PC-Wolke).
Lädt die bestehende Aregoland-Web-App in einem nativen Webview und schreibt
verschlüsselte Datei-Pakete direkt in einen Ordner deiner Wahl.

| Plattform | Datei |
|-----------|-------|
$(for f in "${ARTIFACTS[@]}"; do
    name=$(basename "$f")
    case "$name" in
      *.AppImage) echo "| Linux (AppImage) | \`$name\` |" ;;
      *.deb) echo "| Linux (Debian/Ubuntu) | \`$name\` |" ;;
      *-setup.exe) echo "| Windows (Installer) | \`$name\` |" ;;
    esac
  done)

| Feld | Wert |
|------|------|
| Commit | \`${COMMIT}\` |
NOTE
)
  PAYLOAD=$(jq -n \
    --arg tag "${TAG}" \
    --arg target "${COMMIT}" \
    --arg name "Aregoland Desktop ${TAG}" \
    --arg body "${NOTES}" \
    "{tag_name:\$tag, target_commitish:\$target, name:\$name, body:\$body, draft:false, prerelease:true}")
  RESP=$(curl -sk -X POST "${AUTH[@]}" -H "Content-Type: application/json" \
    -d "${PAYLOAD}" "${API}/releases")
  RELEASE_ID=$(echo "${RESP}" | jq -r ".id // empty")
  [[ -n "${RELEASE_ID}" ]] || fail "Release-Erstellung fehlgeschlagen: ${RESP}"
  log "Release angelegt (id=${RELEASE_ID})"
fi

# Schritt 7 — alle Artefakte einzeln hochladen.
for f in "${ARTIFACTS[@]}"; do
  name=$(basename "$f")
  log "Lade hoch: ${name}…"
  UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
    -F "attachment=@${f};type=application/octet-stream" \
    "${API}/releases/${RELEASE_ID}/assets?name=${name}")
  URL=$(echo "${UPLOAD}" | jq -r ".browser_download_url // empty")
  [[ -n "${URL}" ]] || fail "Upload fehlgeschlagen für ${name}: ${UPLOAD}"
  log "  → ${URL}"
done

# Schritt 8 — SHA256SUMS-Asset (Standard-`sha256sum`-Format). Der Download-Tab
# (Aufgabe 375) liest diese Datei und zeigt pro Installer die Prüfsumme an.
# Dateinamen = Basenames der Artefakte, identisch zu den Asset-Namen oben.
log "Erzeuge + lade SHA256SUMS…"
SUMS_FILE="$(mktemp -t aregoland-desktop-sha256.XXXXXX)"
for f in "${ARTIFACTS[@]}"; do
  printf "%s  %s\n" "$(sha256sum "$f" | cut -d" " -f1)" "$(basename "$f")" >> "${SUMS_FILE}"
done
SUMS_UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${SUMS_FILE};type=text/plain" \
  "${API}/releases/${RELEASE_ID}/assets?name=SHA256SUMS")
SUMS_URL=$(echo "${SUMS_UPLOAD}" | jq -r ".browser_download_url // empty")
[[ -n "${SUMS_URL}" ]] || fail "SHA256SUMS-Upload fehlgeschlagen: ${SUMS_UPLOAD}"
rm -f "${SUMS_FILE}"
log "  → ${SUMS_URL}"

log "Fertig: ${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${TAG}"
