#!/usr/bin/env bash
# Aregoland Desktop — Release-Build (Aufgabe 1227a, Card 10.4 PC-Wolke).
#
# Wird vom Forgejo-Workflow `desktop-release.yml` per SSH auf dem Aregoland-
# Server aufgerufen oder direkt dort ausgeführt. Erzeugt die Installer der
# gewählten Plattformen, legt einen Forgejo-Release an und hängt die Artefakte
# als Assets an. Pattern wie `desktop/android-release.sh`.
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
#               llvm-rc, llvm-lib (Windows-Ressourcen-Compiler für tauri-winres
#                                  bzw. Archiver für die C-Krypto aus `ring`,
#                                  Aufgabe 493). Ubuntu liefert nur versioniert
#                                  (…-NN); Schritt 4 legt die unversionierten
#                                  Symlinks in /usr/local/bin selbst an, falls
#                                  sie fehlen — kein manueller Schritt mehr.)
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

# Asset-Namen für die Forgejo-Upload-URL (?name=…) percent-encoden. Die
# Windows-Installer heißen "Aregoland Desktop_X.Y.Z_x64-setup.exe" — das
# Leerzeichen darf nicht roh in die URL, sonst lehnt curl sie ab (HTTP 000)
# und der Release bleibt ohne Asset (Aufgabe 481e). jq @uri ist der Standard-
# Encoder und ohnehin schon Pflicht-Dependency.
urlencode() { jq -rn --arg s "$1" '$s|@uri'; }

# rustup/cargo in den PATH holen (non-login-Shell aus SSH-Workflow).
[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"

# Aufgabe 493 — Tauri-Update-Signier-Schlüssel. Liegt server-seitig (nicht im
# Repo, nicht als Action-Secret — der Build läuft auf dem Server, nicht im
# Runner). Sind beide Variablen gesetzt, signiert `cargo tauri build`
# automatisch die Updater-Artefakte (*-setup.exe.sig). Fehlt die Datei, bricht
# der Build mit einer klaren Meldung ab — ein unsigniertes Setup würde der
# Updater später ohnehin ablehnen.
TAURI_SIGNING_ENV="${SECRETS}/tauri-signing.env"
if [[ -f "${TAURI_SIGNING_ENV}" ]]; then
  set -a; . "${TAURI_SIGNING_ENV}"; set +a
fi
: "${TAURI_SIGNING_PRIVATE_KEY:?Signier-Schlüssel fehlt — ${TAURI_SIGNING_ENV} mit TAURI_SIGNING_PRIVATE_KEY + TAURI_SIGNING_PRIVATE_KEY_PASSWORD anlegen (Aufgabe 493)}"
: "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:?TAURI_SIGNING_PRIVATE_KEY_PASSWORD fehlt in ${TAURI_SIGNING_ENV}}"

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

# Schritt 1 — Web-Bundle bauen (Weg A, 799v). tauri.conf.json -> frontendDist
# ist jetzt der LOKALE Ordner `../../dist`; die Hülle bettet dieses Bundle ein
# (kein Remote-Laden mehr — der `build.rs`-Guard erzwingt den lokalen Pfad).
# Also VOR dem Tauri-Build einen frischen `vite build` in die Repo-Wurzel
# `dist/` legen. Signatur/OTA laufen separat; dies ist der eingebettete
# Auslieferungsstand. `--emptyOutDir` räumt einen Alt-Stand weg.
log "Web-Bundle (vite build → dist/) für die eingebettete Hülle…"
( cd "${REPO_ROOT}" && pnpm install --frozen-lockfile && pnpm exec vite build --outDir dist --emptyOutDir )

# Schritt 2 — Icon-Set IMMER frisch aus der Quell-PNG erzeugen. Der Build
# braucht das vollständige Set (icon.ico, icon.icns, *.png); das Repo hält nur
# die Quell-PNG (icons/icon.png). `cargo tauri icon` überschreibt die Ausgaben
# deterministisch.
#
# Früher lief das nur, wenn icon.ico FEHLTE. Das war der Fehler aus Aufgabe
# 493q: die generierten Icons sind untracked und überleben `git reset --hard`;
# stand also noch ein Icon-Set einer früheren Version herum, übersprang der
# Build die Neu-Erzeugung und der Installer trug das ALTE Icon — ein geändertes
# icon.png kam nie im Release an. Jetzt jedes Mal neu erzeugen, dann passt das
# Installer-Icon garantiert zur committeten icons/icon.png.
log "Icon-Set aus icons/icon.png erzeugen…"
( cd "${DESKTOP_DIR}" && cargo tauri icon icons/icon.png )

# Schritt 2b — alte Installer aus den Bundle-Verzeichnissen räumen. Tauri
# überschreibt nur die gleichnamige Datei; ein Installer einer früheren Version
# (z.B. *_0.1.0_*-setup.exe) bliebe sonst liegen und würde von Schritt 5 mit
# eingesammelt und an den neuen Release gehängt (Aufgabe 481e).
LINUX_BUNDLE_DIR="${DESKTOP_DIR}/target/release/bundle"
WIN_BUNDLE_DIR="${DESKTOP_DIR}/target/x86_64-pc-windows-msvc/release/bundle"
# Aufgabe 493: auch die alten Updater-Signaturen (*.sig) wegräumen, sonst
# hängt Schritt 7 eine Signatur einer früheren Version an den neuen Release.
${build_linux}   && rm -f "${LINUX_BUNDLE_DIR}/deb/"*.deb "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage.sig 2>/dev/null || true
${build_windows} && rm -f "${WIN_BUNDLE_DIR}/nsis/"*-setup.exe "${WIN_BUNDLE_DIR}/nsis/"*-setup.exe.sig 2>/dev/null || true

# Schritt 3 — Linux-Bundle nativ (optional).
if [[ "${build_linux}" == true ]]; then
  log "Linux-Bundle (AppImage + deb)…"
  cd "${DESKTOP_DIR}"
  cargo tauri build --bundles deb,appimage
fi

# Schritt 4 — Windows-Bundle via cargo-xwin (MSVC-Cross-Compile, NSIS-Setup).
if [[ "${build_windows}" == true ]]; then
  # LLVM-Cross-Tools sicherstellen. Ubuntu liefert nur versionierte Binaries
  # (llvm-rc-NN, llvm-lib-NN); cc-rs/tauri-winres suchen aber die unversionierten
  # Namen. Ohne llvm-rc bricht der Ressourcen-Compile ab, ohne llvm-lib das
  # Archivieren der C-Krypto aus `ring` (kam mit dem Updater-Plugin dazu,
  # Aufgabe 493) — Fehler: `failed to find tool "llvm-lib"`. Statt der früheren
  # manuellen Symlinks legen wir sie hier selbst an, falls sie fehlen (greift
  # auch nach einem Host-Neuaufbau).
  for tool in llvm-rc llvm-lib; do
    if ! command -v "${tool}" >/dev/null 2>&1; then
      versioned=$(ls /usr/bin/${tool}-* 2>/dev/null | sort -V | tail -n1 || true)
      [[ -n "${versioned}" ]] || fail "${tool} fehlt und keine versionierte Variante /usr/bin/${tool}-* gefunden (LLVM installieren)"
      ln -sf "${versioned}" "/usr/local/bin/${tool}"
      log "${tool}-Symlink angelegt: /usr/local/bin/${tool} -> ${versioned}"
    fi
  done
  log "Windows-Bundle (NSIS-Setup)…"
  cd "${DESKTOP_DIR}"
  cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc
fi

# Schritt 5 — Artefakte einsammeln (Bundle-Verzeichnisse: siehe Schritt 2b).
FIND_DIRS=()
${build_linux}   && FIND_DIRS+=("${LINUX_BUNDLE_DIR}/deb" "${LINUX_BUNDLE_DIR}/appimage")
${build_windows} && FIND_DIRS+=("${WIN_BUNDLE_DIR}/nsis")

# Aufgabe 493: die `*.sig`-Signaturen der Updater-Artefakte werden mit
# hochgeladen — der Server-Endpoint /api/desktop-update liest sie und baut
# daraus das Tauri-Update-Manifest (signature + url). Der Download-Tab blendet
# `.sig` aus (classifyDownloadAsset), sie tauchen also nur im Updater auf.
mapfile -t ARTIFACTS < <(find "${FIND_DIRS[@]}" \
  -maxdepth 1 -type f \( -name "*.deb" -o -name "*.AppImage" -o -name "*-setup.exe" \
    -o -name "*.AppImage.sig" -o -name "*-setup.exe.sig" \) 2>/dev/null)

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

# Bestehende Asset-Liste des Releases laden (Name → id). Forgejo erlaubt — anders
# als GitHub — mehrere Assets mit demselben Namen; lief dieser Workflow für den Tag
# schon einmal (Re-Run, doppelter Trigger), lägen die Installer sonst DOPPELT im
# Release (Aufgabe 486ac: Aras sah „zwei Dateien, beide gleich"). Darum vor jedem
# Upload das gleichnamige Alt-Asset löschen → Re-Run ersetzt statt anzuhäufen.
EXISTING_ASSETS=$(curl -sk "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets")

# Löscht alle vorhandenen Assets mit dem gegebenen Namen (idempotenter Upload).
delete_existing_asset() {
  local target="$1"
  echo "${EXISTING_ASSETS}" | jq -r --arg n "${target}" '.[]? | select(.name == $n) | .id' | while read -r aid; do
    [[ -n "${aid}" ]] || continue
    log "  Lösche Alt-Asset ${target} (id=${aid})…"
    curl -sk -X DELETE "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets/${aid}" >/dev/null
  done
}

# Schritt 7 — alle Artefakte einzeln hochladen.
for f in "${ARTIFACTS[@]}"; do
  name=$(basename "$f")
  delete_existing_asset "${name}"
  log "Lade hoch: ${name}…"
  UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
    -F "attachment=@${f};type=application/octet-stream" \
    "${API}/releases/${RELEASE_ID}/assets?name=$(urlencode "${name}")")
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
delete_existing_asset "SHA256SUMS"
SUMS_UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${SUMS_FILE};type=text/plain" \
  "${API}/releases/${RELEASE_ID}/assets?name=SHA256SUMS")
SUMS_URL=$(echo "${SUMS_UPLOAD}" | jq -r ".browser_download_url // empty")
[[ -n "${SUMS_URL}" ]] || fail "SHA256SUMS-Upload fehlgeschlagen: ${SUMS_UPLOAD}"
rm -f "${SUMS_FILE}"
log "  → ${SUMS_URL}"

log "Fertig: ${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${TAG}"
