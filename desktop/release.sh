#!/usr/bin/env bash
# Aregoland für den PC — Release-Build (Card 10.4 PC-Wolke).
#
# Wird vom Forgejo-Workflow `desktop-release.yml` bzw. `desktop-autobuild.yml`
# per SSH auf dem BAU-SERVER aufgerufen oder direkt dort ausgeführt. Erzeugt die
# Installer der gewählten Plattformen, legt PRO PLATTFORM einen Forgejo-Release
# an und hängt die Artefakte als Assets an. Pattern wie
# `desktop/android-release.sh`.
#
# ── Jede Fassung zählt für sich (Aras, Deckblatt 904/1003) ───────────────────
#
# Windows und Linux sind zwei Fassungen mit zwei eigenen Zahlen in der
# committeten `versions.json`. Ein Bau erhöht nur die Zahl der Fassung, die
# tatsächlich gebaut wurde — deshalb bekommt jede ihren eigenen Release und
# ihren eigenen Tag:
#
#   windows-v0.0.<n>   Assets: der Windows-Installer (+ Updater-Signatur)
#   linux-v0.0.<n>     Assets: das AppImage (+ Updater-Signatur) — seit 3425af
#                      das einzige Linux-Paket: es trägt unsere eigene WebKit-
#                      Fassung; .deb und .rpm (System-WebKit) gibt es nicht mehr.
#
# Vorher lief beides unter EINEM Tag `desktop-v<version>`, und die Zahl kam aus
# `tauri.conf.json` — die wiederum bei jedem Android-Release mitgehoben wurde.
# Windows stand damit auf einer Nummer, die es als Windows-Bau nie gab.
#
# Die Zahl kommt aus `versions.json` im Baum, nie aus der Umgebung des
# Bau-Rechners: nur so lässt sich ein veröffentlichtes Artefakt nachbauen. Der
# committete `version`-Wert in `tauri.conf.json` ist NICHT die Quelle (er gilt
# nur für `tauri dev`); dieses Skript schreibt ihn vor jedem Plattform-Bau
# ephemer und stellt ihn danach wieder her.
#
# Plattform-Auswahl:
#   DESKTOP_PLATFORMS  Komma-Liste aus { windows, linux }. Default: windows.
#                      Mac folgt später (nur auf einem Mac baubar).
#
# Windows-Installer (NSIS) werden via cargo-xwin aus Linux cross-kompiliert.
# MSI/WiX braucht zusätzlich Wine und ist hier bewusst ausgelassen — der
# NSIS-Setup-Installer deckt den Windows-Download ab.
#
# Usage:  ./release.sh                                  # nur Windows
#         DESKTOP_PLATFORMS=windows,linux ./release.sh  # beide
#
# Server-Voraussetzungen (einmaliges Setup):
#   - rustup with the Rust version from rust-toolchain.toml, also as the
#     default (`rustup default <version>`, cover sheet 2177)
#   - cargo-tauri                (`cargo +<rust> install tauri-cli@<version from toolchain.lock> --locked`)
#   - Windows:  cargo-xwin       (`cargo +<rust> install cargo-xwin@<version> --locked`; not pinned in toolchain.lock yet)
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

# Der V8-Kompilat-Zwischenspeicher gehoert auf die PLATTE, nicht ins tmpfs (1481).
#
# pnpms Starter ruft `enableCompileCache()` OHNE Argument; Node legt den
# Zwischenspeicher dann nach `os.tmpdir()/node-compile-cache`. /tmp ist auf dem
# Bau-Server KEIN tmpfs, sondern liegt auf `/` (`/dev/sda1`, 38 GB, davon 11 GB
# frei — gemessen 06.09.2026); tmpfs ist es auf AL. Bis 1677 stand hier das
# Gegenteil, weil 1481 an AL gemessen und als Bau-Server beschriftet wurde. Dort
# liegt ${HOME}/.cache auf DERSELBEN Platte wie /tmp — der Umzug spart also
# keinen Platz, er haelt den Ordner nur aus dem Budget der Platz-Wache und aus
# dem Zugriff von systemd-tmpfiles. Node raeumt diesen Ordner NIE auf — bei 1481 hatte er sich auf 937 MB summiert und Phase 1b
# des Gates starb daran mit `SqliteError: database or disk is full`, also mit
# einer Meldung ueber den Code, der gar nicht schuld war. Jeder Bau hier fuellt
# ihn mit; darum steht die Zeile an JEDER Bau-Stelle und nicht nur im Gate.
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="${REPO_ROOT}/desktop/src-tauri"
SECRETS="${REPO_ROOT}/secrets"
# 2650w: a build account has no secrets/ — its release token file is handed in.
FORGEJO_ENV="${AREGOLAND_FORGEJO_ENV:-${SECRETS}/forgejo.env}"
VERSIONS_FILE="${REPO_ROOT}/versions.json"

log() { printf "[desktop-release] %s\n" "$*"; }
fail() { printf "[desktop-release] FEHLER: %s\n" "$*" >&2; exit 1; }

# Altes Aufruf-Muster hart abweisen statt still zu ignorieren: wer noch
# `./release.sh desktop-v0.0.48` ruft, erwartet, dass diese Zahl gilt — sie tut
# es nicht mehr.
if [[ -n "${1:-}" ]]; then
  fail "Dieses Skript nimmt kein Tag-Argument mehr (bekommen: '$1'). Jede Fassung hat ihre eigene Zahl in versions.json; die Tags heißen windows-v0.0.<n> / linux-v0.0.<n> und entstehen hier. Plattformen über DESKTOP_PLATFORMS wählen."
fi

# Arbeitsbaum nach dem Bau sauber lassen (wie android-release.sh): dieses Skript
# schreibt den `version`-Wert je Plattform ephemer in tauri.conf.json. Ohne
# Aufräumen bliebe die Datei auf dem Server mit der zuletzt gebauten Zahl
# stehen und der nächste Lauf startete auf einem verschmutzten Baum.
cleanup_worktree() {
  git -C "${REPO_ROOT}" restore desktop/src-tauri/tauri.conf.json 2>/dev/null || true
  return 0
}
trap cleanup_worktree EXIT

# Asset-Namen für die Forgejo-Upload-URL (?name=…) percent-encoden. jq @uri ist
# der Standard-Encoder und ohnehin schon Pflicht-Dependency; roh in der URL
# lehnt curl ein Sonderzeichen ab (HTTP 000) und der Release bliebe ohne Asset
# (Aufgabe 481e).
urlencode() { jq -rn --arg s "$1" '$s|@uri'; }

# rustup/cargo in den PATH holen (non-login-Shell aus SSH-Workflow).
[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"

# Aufgabe 493 — Tauri-Update-Signier-Schlüssel. Liegt server-seitig (nicht im
# Repo, nicht als Action-Secret — der Build läuft auf dem Server, nicht im
# Runner). Sind beide Variablen gesetzt, signiert `cargo tauri build`
# automatisch die Updater-Artefakte (*-setup.exe.sig). Fehlt die Datei, bricht
# der Build mit einer klaren Meldung ab — ein unsigniertes Setup würde der
# Updater später ohnehin ablehnen.
#
# 2650w — OR THE SIGNING ACCOUNT: with AREGOLAND_SIGNER set (a build account,
# no root, no key) Tauri builds WITHOUT updater signatures, and each updater
# artifact goes to `sudo -u signer /usr/local/sbin/aregoland-sign updater-<os>`
# over stdin; its answer is the `.sig`. Linux since 2650w, Windows since 2981
# (on the same build account, build-linux; no Authenticode — Aras 2650ck).
TAURI_SIGNING_ENV="${SECRETS}/tauri-signing.env"
if [[ -n "${AREGOLAND_SIGNER:-}" ]]; then
  unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  log "Signieren über das Signier-Konto (${AREGOLAND_SIGNER}), kein Schlüssel hier"
elif [[ -f "${TAURI_SIGNING_ENV}" ]]; then
  set -a; . "${TAURI_SIGNING_ENV}"; set +a
fi
[[ -n "${AREGOLAND_SIGNER:-}" ]] || : "${TAURI_SIGNING_PRIVATE_KEY:?Signier-Schlüssel fehlt — ${TAURI_SIGNING_ENV} mit TAURI_SIGNING_PRIVATE_KEY + TAURI_SIGNING_PRIVATE_KEY_PASSWORD anlegen (Aufgabe 493)}"
[[ -n "${AREGOLAND_SIGNER:-}" ]] || : "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:?TAURI_SIGNING_PRIVATE_KEY_PASSWORD fehlt in ${TAURI_SIGNING_ENV}}"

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

# Sichtbare Version je Fassung aus der committeten versions.json.
[[ -f "${VERSIONS_FILE}" ]] || fail "versions.json fehlt (${VERSIONS_FILE}) — ohne sie ist die Version nicht nachbaubar."
version_for() {
  local platform="$1" v
  v="$(jq -r --arg p "${platform}" '.[$p] // empty' "${VERSIONS_FILE}")"
  [[ "${v}" =~ ^0\.0\.[0-9]+$ ]] \
    || fail "versions.json → .${platform} ist '${v:-<fehlt>}', erwartet wird das Schema 0.0.<n>."
  printf '%s' "${v}"
}
WINDOWS_VERSION=""; LINUX_VERSION=""
# Getrennte if-Blöcke, keine `&&`-Kette: `fail` in einer Kommando-Ersetzung
# beendet nur die Unter-Shell. Als eigenständige Zuweisung schlägt sie damit
# durch `set -e` sauber durch, in einer `&&`-Kette liefe das Skript weiter.
if ${build_windows}; then WINDOWS_VERSION="$(version_for windows)"; log "Windows-Fassung: ${WINDOWS_VERSION}"; fi
if ${build_linux};   then LINUX_VERSION="$(version_for linux)";     log "Linux-Fassung:   ${LINUX_VERSION}"; fi

# The crate graph is pinned like the tools: build only from the committed
# Cargo.lock (cover sheet 2177).
"${REPO_ROOT}/desktop/cargo-lock-check.sh" before

# Schritt 1 — Web-Bundle bauen (Weg A, 799v). tauri.conf.json -> frontendDist
# ist der LOKALE Ordner `../../dist`; die Hülle bettet dieses Bundle ein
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

# Step 2a — the Rust tests (1308) are gone since 6091 (Aras, Q1449): checking
# is done on the test devices only.

# Schritt 2b — alte Installer aus den Bundle-Verzeichnissen räumen. Tauri
# überschreibt nur die gleichnamige Datei; ein Installer einer früheren Version
# bliebe sonst liegen und würde beim Einsammeln an den neuen Release gehängt
# (Aufgabe 481e). Aufgabe 493: auch die alten Updater-Signaturen (*.sig)
# wegräumen, sonst hängt eine Signatur einer früheren Version am neuen Release.
LINUX_BUNDLE_DIR="${DESKTOP_DIR}/target/release/bundle"
WIN_BUNDLE_DIR="${DESKTOP_DIR}/target/x86_64-pc-windows-msvc/release/bundle"
${build_linux}   && rm -f "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage.sig 2>/dev/null || true
${build_windows} && rm -f "${WIN_BUNDLE_DIR}/nsis/"*-setup.exe "${WIN_BUNDLE_DIR}/nsis/"*-setup.exe.sig 2>/dev/null || true

# Die sichtbare Version dieser Fassung ephemer in tauri.conf.json setzen. Tauri
# stempelt sie in den Installer und in den `.sig`-Abgleich des Updaters; der
# EXIT-Trap stellt den committeten Stand wieder her.
set_config_version() {
  local v="$1" tmp
  tmp="$(mktemp)"
  jq --arg v "${v}" '.version = $v' "${DESKTOP_DIR}/tauri.conf.json" > "${tmp}" \
    && mv "${tmp}" "${DESKTOP_DIR}/tauri.conf.json"
  log "tauri.conf.json → version = ${v} (ephemer)"
}

# Schritt 3 — Linux-Bundle nativ (optional).
if [[ "${build_linux}" == true ]]; then
  set_config_version "${LINUX_VERSION}"
  log "Linux-Bundle (AppImage)…"
  # 7125: the plugins the bundler takes, with our PulseAudio plugin instead of Ubuntu's.
  export GSTREAMER_PLUGINS_DIR="${DESKTOP_DIR}/target/gst-plugins"
  "${REPO_ROOT}/desktop/linux-pulse/build-pulse.sh" "${GSTREAMER_PLUGINS_DIR}" || fail "PulseAudio-Baustein"
  if [[ -n "${AREGOLAND_SIGNER:-}" ]]; then
    # Ohne Schlüssel baut Tauri die Updater-Signaturen nicht — sie kommen danach
    # vom Signier-Konto, Datei für Datei (2650w).
    ( cd "${DESKTOP_DIR}" && cargo tauri build --bundles appimage --config '{"bundle":{"createUpdaterArtifacts":false}}' )
    commit="$(git -C "${REPO_ROOT}" rev-parse HEAD)"
    for f in "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage; do
      [[ -f "$f" ]] || continue
      sig="$(sudo -n -u "${AREGOLAND_SIGNER}" /usr/local/sbin/aregoland-sign updater-linux "${commit}" < "$f")" \
        && [[ -n "${sig}" ]] || fail "Signier-Konto hat $(basename "$f") nicht signiert"
      printf '%s' "${sig}" > "$f.sig"
      log "  signiert: $(basename "$f").sig"
    done
  else
    ( cd "${DESKTOP_DIR}" && cargo tauri build --bundles appimage )
  fi
  # 3425 (ceo 3425v): the Linux app has WebRTC like every other platform. An
  # AppImage that bundled Ubuntu's WebKit (built without WebRTC — e.g. because
  # the cache of desktop/linux-webkit/build-webkit.sh was emptied, see
  # tauri.conf.json bundle.linux.appimage.files) or no WebRTC plugins would be a Linux app without
  # chat; it does not go out.
  for img in "${LINUX_BUNDLE_DIR}/appimage/"*.AppImage; do
    [[ -f "$img" ]] || continue
    probe_dir="$(mktemp -d)"
    ( cd "${probe_dir}" && "$img" --appimage-extract >/dev/null ) || fail "$(basename "$img") lässt sich nicht entpacken"
    root="${probe_dir}/squashfs-root"
    wk="$(find "${root}/usr/lib" -maxdepth 2 -name 'libwebkit2gtk-4.1.so.0' | sed -n 1p)"
    [[ -n "${wk}" ]] || fail "$(basename "$img"): kein libwebkit2gtk-4.1 im AppImage"
    # No `grep -q`: it quits at the first hit, strings dies of SIGPIPE, and
    # pipefail turns that into a fail although WebRTC is there (run 11424, 3461ds).
    strings -n 6 "${wk}" | grep webrtcbin >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat kein WebRTC (Cache von linux-webkit/build-webkit.sh fehlt?)"
    # 5133: without our pad-1.24 patch no call audio leaves the Linux app
    # (GStreamer 1.24's webrtcbin, desktop/linux-webkit/build-webkit.sh) — its
    # placeholder name is compiled into the library.
    strings -n 6 "${wk}" | grep X-AREGOLAND-NO-MATCH >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch pad-1.24 nicht (ohne ihn verlässt kein Anruf-Ton die Linux-App; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 6842: without our screencast patch and the PipeWire plugin no screen can be
    # shared from the Linux app — the patch's own refusal text is in the library.
    strings -n 6 "${wk}" | grep 'No pipewiresrc' >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch screencast nicht (ohne ihn lässt sich in der Linux-App kein Bildschirm teilen; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 7068: without our live-no-wait patch the page can freeze for good when a
    # call closes a line — the patch's own trace text is in the library.
    strings -n 6 "${wk}" | grep AREGOLAND-LIVE-NO-WAIT >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch live-no-wait nicht (ohne ihn kann die Seite einfrieren, wenn ein Anruf eine Leitung schließt; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 7127: without our one-clock patch a call recorded in the Linux app has sound
    # only — the patch's own trace text is in the library.
    strings -n 6 "${wk}" | grep AREGOLAND-ONE-CLOCK >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch one-clock nicht (ohne ihn hat ein in der Linux-App aufgenommener Videoanruf kein Bild; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 7131: without our whole-recording patch a recording is now and then empty or
    # lacks its end, without main-dispose the page can freeze when one ends — each
    # patch's own trace text is in the library.
    strings -n 6 "${wk}" | grep AREGOLAND-WHOLE-RECORDING >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch whole-recording nicht (ohne ihn ist eine in der Linux-App gemachte Aufnahme manchmal leer oder ohne Ende; Cache von linux-webkit/build-webkit.sh zu alt?)"
    strings -n 6 "${wk}" | grep AREGOLAND-MAIN-DISPOSE >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch main-dispose nicht (ohne ihn kann die Seite einfrieren, wenn eine Aufnahme endet; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 6842: without our window-view patch whoever shares ONE window sees nothing of
    # it — the patch's own trace text is in the library.
    strings -n 6 "${wk}" | grep AREGOLAND-WINDOW-VIEW >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch window-view nicht (ohne ihn bleibt die eigene Ansicht leer, wenn man nur ein Fenster teilt; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 7156: without our safe-stats patch the page can end, and a call with it, while
    # the call's figures are read — the patch's own trace text is in the library.
    strings -n 6 "${wk}" | grep AREGOLAND-SAFE-STATS >/dev/null \
      || fail "$(basename "$img"): die WebKit-Fassung im AppImage hat unseren Patch safe-stats nicht (ohne ihn kann ein Anruf abbrechen, während die App seine Messwerte liest; Cache von linux-webkit/build-webkit.sh zu alt?)"
    # 7125: with Ubuntu's own PulseAudio plugin a sound that ends while it starts
    # can end the page; ours carries this name (desktop/linux-pulse/build-pulse.sh).
    strings -n 6 "${root}/usr/lib/gstreamer-1.0/libgstpulseaudio.so" | grep AREGOLAND-PULSE-RACES >/dev/null \
      || fail "$(basename "$img"): der PulseAudio-Baustein im AppImage ist nicht unserer (ohne ihn kann ein endender Ton die Seite mitten im Anruf beenden)"
    for plugin in webrtc nice dtls srtp sctp pipewire; do
      [[ -f "${root}/usr/lib/gstreamer-1.0/libgst${plugin}.so" ]] \
        || fail "$(basename "$img"): GStreamer-Baustein ${plugin} fehlt im AppImage"
    done
    rm -rf "${probe_dir}"
    log "  WebRTC im AppImage geprüft: $(basename "$img")"
  done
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
  set_config_version "${WINDOWS_VERSION}"
  log "Windows-Bundle (NSIS-Setup)…"
  if [[ -n "${AREGOLAND_SIGNER:-}" ]]; then
    # 2981 — like Linux (2650w): Tauri builds without the key, the installer's
    # updater signature comes from the signing account afterwards.
    ( cd "${DESKTOP_DIR}" && cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc \
        --config '{"bundle":{"createUpdaterArtifacts":false}}' )
    commit="$(git -C "${REPO_ROOT}" rev-parse HEAD)"
    for f in "${WIN_BUNDLE_DIR}/nsis/"*-setup.exe; do
      [[ -f "$f" ]] || continue
      sig="$(sudo -n -u "${AREGOLAND_SIGNER}" /usr/local/sbin/aregoland-sign updater-windows "${commit}" < "$f")" \
        && [[ -n "${sig}" ]] || fail "Signier-Konto hat $(basename "$f") nicht signiert"
      printf '%s' "${sig}" > "$f.sig"
      log "  signiert: $(basename "$f").sig"
    done
  else
    ( cd "${DESKTOP_DIR}" && cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc )
  fi
fi

# Nothing is published from a build that rewrote Cargo.lock (cover sheet 2177).
"${REPO_ROOT}/desktop/cargo-lock-check.sh" after

# ── Forgejo-Zugang ───────────────────────────────────────────────────────────
[[ -f "${FORGEJO_ENV}" ]] || fail "Forgejo-Env fehlt: ${FORGEJO_ENV}"
set -a; . "${FORGEJO_ENV}"; set +a
: "${FORGEJO_BASE:?FORGEJO_BASE muss gesetzt sein}"
: "${FORGEJO_REPO:?FORGEJO_REPO muss gesetzt sein}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN muss gesetzt sein}"

API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"
AUTH=(-H "Authorization: token ${FORGEJO_TOKEN}")
# 2912y: certificate checking stays ON for every call that carries the token
# (no more `curl -k`). The Forgejo host has a public certificate. Should
# FORGEJO_BASE ever point at an endpoint with its own CA, set FORGEJO_CACERT
# in forgejo.env to that CA's PEM file — it is pinned here, never skipped.
if [[ -n "${FORGEJO_CACERT:-}" ]]; then
  [[ -f "${FORGEJO_CACERT}" ]] || fail "FORGEJO_CACERT is not a file: ${FORGEJO_CACERT}"
  AUTH+=(--cacert "${FORGEJO_CACERT}")
fi

cd "${REPO_ROOT}"
COMMIT=$(git rev-parse HEAD)

# ── Namens-Schema der Installationsdateien (Aras' Vorgabe, Deckblatt 1003) ────
#
#   Aregoland [System] [Store] v0.0.N
#
# Was es nicht gibt, steht auch nicht da: Windows und Linux beziehen die Leute
# direkt von uns, also fällt der Store-Teil ersatzlos weg. Keine Werkzeug-Namen
# („Tauri" ist unser Bauwerkzeug), keine Sammelbegriffe („Desktop" kann Windows,
# Linux oder macOS heißen und sagt deshalb nichts), und keine Zusätze des
# Bau-Werkzeugs — `-setup` und `_x64` fallen weg.
#
# Umbenannt wird beim EINSAMMELN, nicht im Bau-Verzeichnis: dort schreibt Tauri
# weiter seine eigenen Namen, und die Aufräum-Muster oben (`*-setup.exe`, …)
# passen darauf.
#
# Die `.sig` reist mit dem NEUEN Namen mit (`<datei>.sig`): der Updater-Endpoint
# sucht die Signatur genau unter `<asset-name>.sig`. Verlöre sie den Anschluss,
# hätte die Fassung keinen Updater-Eintrag mehr — still, ohne roten Bau.
target_asset_name() {   # $1 = Quelldatei, $2 = System-Teil, $3 = Version
  local base sig=""
  base="$(basename "$1")"
  # Signaturen erben den Namen ihrer Datei; Endung abschneiden, unten wieder dran.
  if [[ "${base}" == *.sig ]]; then base="${base%.sig}"; sig=".sig"; fi
  case "${base}" in
    *-setup.exe|*.exe) printf 'Aregoland-%s-v%s.exe%s' "$2" "$3" "${sig}" ;;
    *.AppImage)        printf 'Aregoland-%s-v%s.AppImage%s' "$2" "$3" "${sig}" ;;
    *) fail "Unbekannte Artefakt-Endung '${base}' — das Namens-Schema kennt sie nicht. Lieber hier abbrechen als eine Datei mit Bau-Werkzeug-Namen veröffentlichen." ;;
  esac
}

# Legt die Artefakte unter ihren Veröffentlichungs-Namen in einem Stage-Ordner
# ab und gibt die Pfade über die globale Variable STAGED zurück.
stage_artifacts() {   # $1 = System-Teil, $2 = Version, ab $3 die Quelldateien
  local system="$1" version="$2"; shift 2
  local stage f name
  stage="$(mktemp -d)"
  STAGED=()
  for f in "$@"; do
    name="$(target_asset_name "${f}" "${system}" "${version}")"
    cp "${f}" "${stage}/${name}"
    STAGED+=("${stage}/${name}")
  done
  STAGE_DIRS+=("${stage}")
}
STAGE_DIRS=()

# Veröffentlicht EINE Fassung: Release anlegen (falls nötig), Artefakte
# hochladen, SHA256SUMS erzeugen.
#   $1 = Fassung (windows|linux), $2 = sichtbare Version, ab $3 die Dateien
publish_edition() {
  local edition="$1" version="$2"; shift 2
  local artifacts=("$@")
  local tag="${edition}-v${version}"
  local label existing release_id notes payload resp name upload url sums_file

  case "${edition}" in
    windows) label="Windows" ;;
    linux)   label="Linux" ;;
    *)       fail "publish_edition: unbekannte Fassung '${edition}'" ;;
  esac

  [[ ${#artifacts[@]} -gt 0 ]] || fail "Keine Artefakte für ${label} gefunden — Build-Output prüfen"
  # 2912ap: every updater artefact (NSIS .exe for Windows, AppImage for Linux —
  # what tauriTargetForAsset in signaling-server/server.js serves) carries its
  # minisign `.sig`, on BOTH platforms. Without it the server would silently
  # leave the edition out of the updater manifest, so stop here instead.
  local unsigned=""
  for f in "${artifacts[@]}"; do
    case "$f" in
      *.exe|*.AppImage) [[ -s "$f.sig" ]] || unsigned="${unsigned} $(basename "$f")" ;;
    esac
  done
  [[ -z "${unsigned}" ]] || fail "Updater-Artefakt ohne Signatur (.sig) für ${label}:${unsigned} — nichts veröffentlicht"
  log "── ${label} ${version} (Tag ${tag}) — ${#artifacts[@]} Artefakte"
  local f
  for f in "${artifacts[@]}"; do
    log "  $(basename "$f") — $(stat -c%s "$f") Bytes"
  done

  # Existiert der Release schon? Dann Artefakte anhängen statt neu anlegen.
  local existing_json
  existing_json="$(mktemp -t aregoland-${edition}-release.XXXXXX)"
  existing=$(curl -s -o "${existing_json}" -w "%{http_code}" "${AUTH[@]}" \
    "${API}/releases/tags/${tag}")
  if [[ "${existing}" == "200" ]]; then
    release_id=$(jq -r ".id // empty" "${existing_json}")
    log "Release ${tag} existiert bereits (id=${release_id}) — Artefakte anhängen."
  else
    notes=$(cat <<NOTE
**Aregoland für ${label} — v${version}**

| Datei | |
|-------|--|
$(for f in "${artifacts[@]}"; do
    n=$(basename "$f")
    case "$n" in
      *.sig) ;;
      *.AppImage) echo "| \`$n\` | portabel, einfach ausführen |" ;;
      *.exe) echo "| \`$n\` | Installer |" ;;
    esac
  done)

| Feld | Wert |
|------|------|
| Commit | \`${COMMIT}\` |
NOTE
)
    payload=$(jq -n \
      --arg tag "${tag}" \
      --arg target "${COMMIT}" \
      --arg name "Aregoland ${label} v${version}" \
      --arg body "${notes}" \
      '{tag_name:$tag, target_commitish:$target, name:$name, body:$body, draft:false, prerelease:true}')
    resp=$(curl -s -X POST "${AUTH[@]}" -H "Content-Type: application/json" \
      -d "${payload}" "${API}/releases")
    release_id=$(echo "${resp}" | jq -r ".id // empty")
    [[ -n "${release_id}" ]] || fail "Release-Erstellung fehlgeschlagen (${tag}): ${resp}"
    log "Release angelegt (id=${release_id})"
  fi
  rm -f "${existing_json}"

  # Bestehende Asset-Liste laden. Forgejo erlaubt — anders als GitHub —
  # mehrere Assets mit demselben Namen; lief dieser Workflow für den Tag schon
  # einmal (Re-Run, doppelter Trigger), lägen die Installer sonst DOPPELT im
  # Release (Aufgabe 486ac: Aras sah „zwei Dateien, beide gleich"). Darum vor
  # jedem Upload das gleichnamige Alt-Asset löschen → Re-Run ersetzt.
  local existing_assets
  existing_assets=$(curl -s "${AUTH[@]}" "${API}/releases/${release_id}/assets")
  delete_existing_asset() {
    local target="$1" aid
    echo "${existing_assets}" | jq -r --arg n "${target}" '.[]? | select(.name == $n) | .id' | while read -r aid; do
      [[ -n "${aid}" ]] || continue
      log "  Lösche Alt-Asset ${target} (id=${aid})…"
      curl -s -X DELETE "${AUTH[@]}" "${API}/releases/${release_id}/assets/${aid}" >/dev/null
    done
  }

  for f in "${artifacts[@]}"; do
    name=$(basename "$f")
    delete_existing_asset "${name}"
    log "Lade hoch: ${name}…"
    upload=$(curl -s -X POST "${AUTH[@]}" \
      -F "attachment=@${f};type=application/octet-stream" \
      "${API}/releases/${release_id}/assets?name=$(urlencode "${name}")")
    url=$(echo "${upload}" | jq -r ".browser_download_url // empty")
    [[ -n "${url}" ]] || fail "Upload fehlgeschlagen für ${name}: ${upload}"
    log "  → ${url}"
  done

  # SHA256SUMS-Asset (Standard-`sha256sum`-Format). Der Download-Bereich
  # (Aufgabe 375) liest diese Datei und zeigt pro Installer die Prüfsumme an.
  log "Erzeuge + lade SHA256SUMS…"
  sums_file="$(mktemp -t aregoland-${edition}-sha256.XXXXXX)"
  for f in "${artifacts[@]}"; do
    printf "%s  %s\n" "$(sha256sum "$f" | cut -d" " -f1)" "$(basename "$f")" >> "${sums_file}"
  done
  delete_existing_asset "SHA256SUMS"
  upload=$(curl -s -X POST "${AUTH[@]}" \
    -F "attachment=@${sums_file};type=text/plain" \
    "${API}/releases/${release_id}/assets?name=SHA256SUMS")
  url=$(echo "${upload}" | jq -r ".browser_download_url // empty")
  [[ -n "${url}" ]] || fail "SHA256SUMS-Upload fehlgeschlagen (${tag}): ${upload}"
  rm -f "${sums_file}"
  log "  → ${url}"

  log "Fertig: ${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${tag}"
}

# Schritt 5 — Artefakte je Fassung einsammeln und veröffentlichen.
#
# Die `*.sig`-Signaturen der Updater-Artefakte gehen mit hoch: der
# Server-Endpoint /api/desktop-update liest sie und baut daraus das
# Tauri-Update-Manifest (signature + url). Der Download-Bereich blendet `.sig`
# aus (classifyDownloadAsset), sie tauchen also nur im Updater auf.
if [[ "${build_linux}" == true ]]; then
  mapfile -t LINUX_ARTIFACTS < <(find \
    "${LINUX_BUNDLE_DIR}/appimage" \
    -maxdepth 1 -type f \( -name "*.AppImage" -o -name "*.AppImage.sig" \) 2>/dev/null)
  [[ ${#LINUX_ARTIFACTS[@]} -gt 0 ]] || fail "Keine Linux-Artefakte gefunden — Build-Output prüfen"
  stage_artifacts Linux "${LINUX_VERSION}" "${LINUX_ARTIFACTS[@]}"
  publish_edition linux "${LINUX_VERSION}" "${STAGED[@]}"
fi

if [[ "${build_windows}" == true ]]; then
  mapfile -t WINDOWS_ARTIFACTS < <(find \
    "${WIN_BUNDLE_DIR}/nsis" \
    -maxdepth 1 -type f \( -name "*-setup.exe" -o -name "*-setup.exe.sig" \) 2>/dev/null)
  [[ ${#WINDOWS_ARTIFACTS[@]} -gt 0 ]] || fail "Keine Windows-Artefakte gefunden — Build-Output prüfen"
  stage_artifacts Windows "${WINDOWS_VERSION}" "${WINDOWS_ARTIFACTS[@]}"
  publish_edition windows "${WINDOWS_VERSION}" "${STAGED[@]}"
fi

for d in "${STAGE_DIRS[@]}"; do rm -rf "${d}"; done
log "Alle gewählten Fassungen veröffentlicht."
