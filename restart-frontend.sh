#!/usr/bin/env bash
# Aregoland — Frontend bauen und Nginx neu starten.
# Argument: `dev` (Default, baut nach dist-dev/), `prod` (baut nach dist-app/) oder `all`.
# Signaling-Server wird NICHT angefasst.
#
# Hintergrund: Seit 1131a sind dev. und app. Frontends getrennt:
#   * dist-dev/ → dev.aregoland.eu (Test-App) + aregoland.eu (Hauptseite, public.html)
#   * dist-app/ → app.aregoland.eu (Live-App, Native-WebView-Quelle)
# dev UND app werden bei jedem Push auf main automatisch deployt (Aufgabe 1262 — vorher
# lief app. nur per Tag prod-YYYY-MM-DD und Aras-Hand-Trigger).
#
# ── Zwei Maschinen, drei Betriebsarten ───────────────────────────────────────
# Seit dem Bau-Umzug wird auf dem BAU-Server gebaut und auf dem APP-Server
# ausgeliefert. Darum laesst sich das Skript aufteilen:
#
#   --build-only    nur bauen (vite build, OTA-/Shell-Bundle, version.json).
#                   Ruehrt weder systemd noch nginx an und schreibt NICHT ins
#                   Signaling-Daten-Volume — das liegt auf dem App-Server.
#                   Ergebnis: dist-dev/ und/oder dist-app/ fertig zum Uebertragen.
#   --publish-only  nur ausliefern: uebertragene Buendel aus dist-incoming-<ziel>/
#                   atomar auf dist-<ziel>/ schwenken, version.json + Known-Commits
#                   ins Signaling-Volume, systemd-Units, Vite stoppen, nginx reload.
#                   Baut NICHTS — braucht also keine Bau-Werkzeuge.
#   (ohne Schalter) beides nacheinander auf EINER Maschine, exakt wie bisher.
#                   Das ist der Rueckweg: faellt am geteilten Weg etwas aus, macht
#                   ein `restart-frontend.sh all` auf dem App-Server alles allein
#                   — solange dort ein Checkout mit Bau-Werkzeugen steht.
set -euo pipefail

# Der V8-Kompilat-Zwischenspeicher gehoert auf die PLATTE, nicht ins tmpfs (1481).
#
# Dieselbe Wurzel wie im Gate, nur die andere Aufrufstelle: pnpms Starter ruft
# `enableCompileCache()` OHNE Argument, Node legt den Zwischenspeicher dann nach
# `os.tmpdir()/node-compile-cache`. /tmp ist auf dem Bau-Server KEIN tmpfs,
# sondern liegt auf `/` (`/dev/sda1`, 38 GB, 11 GB frei — gemessen 06.09.2026);
# tmpfs ist es auf AL. Bis 1677 stand hier das Gegenteil, weil 1481 an AL
# gemessen und als Bau-Server beschriftet wurde. Node raeumt den Ordner NIE
# auf — er hatte sich bei
# 1481 auf 937 MB summiert. Dieses Skript baut bei JEDEM Deploy (`pnpm install`
# + `pnpm exec vite build`) und ist damit neben dem Gate der zweite regelmaessige
# Fueller. Wuerde nur das Gate umgestellt, waechse /tmp weiter zu, nur langsamer.
#
# Der Zwischenspeicher bleibt eingeschaltet — er zieht nur um. Ohne feste Zahl im
# Skript, damit ein Lauf unter anderem Konto nicht in einen fremden Ordner
# schreibt; `${HOME}/.cache` ist dieselbe Stelle, an der schon der
# Playwright-Browser wohnt.
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

# 2465: exit 90 = built, but the OTA shell bundle (app) or SHA256SUMS stayed
# unsigned — and therefore NOT delivered. An unsigned build is never delivered,
# on any path (S7, S8, S12): without the signature nobody outside can show it
# was built by us, and the devices' built-in update would stand still unseen.
# The previous state stays standing (P16). Deliberately its own exit and not 1:
# no code is broken, and the caller may still finish the work that is not the
# frontend (deploy.yml: jobs deploy and deploy-manual, each with its own ticket).
# Until 2465 this exit came AFTER delivering (1239, 2457h).
readonly AUSGANG_OTA_UNSIGNIERT=90
OTA_UNSIGNIERT=0
# 1396b: the same for the checksum list — without its signature nobody outside
# can prove that what is delivered was built by us.
PRUEFSUMMEN_UNSIGNIERT=()

MODE="full"
ARGS=()
for arg in "$@"; do
  case "$arg" in
    --build-only)   MODE="build" ;;
    --publish-only) MODE="publish" ;;
    *)              ARGS+=("$arg") ;;
  esac
done

TARGET="${ARGS[0]:-dev}"
case "$TARGET" in
  dev|prod|all) ;;
  *) echo "Verwendung: $0 [dev|prod|all] [--build-only|--publish-only]" >&2; exit 1 ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NGINX_SERVICE="nginx"

# 2650s: a build account (build-core) builds without root and signs through
# the signing account (AREGOLAND_SIGNER). 2981: --build-only without a signer
# runs without root too — a rebuild from outside (scripts/nachbau.sh) builds
# that way, unsigned (exit 90), and nothing is published. Publishing stays
# root's (or the delivery receiver's) business.
if [[ $EUID -ne 0 ]] && [[ "$MODE" != "build" ]]; then
  echo "Fehler: muss als root laufen (ohne root nur: --build-only)" >&2
  exit 1
fi

cd "$SCRIPT_DIR"

# ── Dependencies installieren (falls geändert) ───────────────────────────────
# Nur wenn wirklich gebaut wird. Im reinen Ausliefer-Modus stehen auf der Maschine
# womoeglich gar keine Bau-Werkzeuge mehr — dann waere ein pnpm-Aufruf ein
# unnoetiger Fehlschlag.
if [[ "$MODE" != "publish" ]]; then
  echo "→ Dependencies prüfen ..."
  pnpm install --frozen-lockfile 2>/dev/null || pnpm install
  echo "  ✓ Dependencies aktuell"
fi

# 799ae: Shell-Bundle (unkomprimiertes ustar) mit dem Release-minisign-Schlüssel
# signieren — für den eingebetteten OTA-Downloader (799aa, ota_downloader.rs).
# Gibt bei Erfolg den .sig-Inhalt (base64 der minisign-Signatur = das
# shellBundleSignature-Feld) auf stdout aus; sonst nichts + Exit != 0. Läuft
# ganz in einer Subshell, damit das gesourcte Signier-Env + ~/.cargo/env die
# restliche Deploy-Umgebung nicht anfassen. NIE den Deploy scheitern lassen —
# der Aufrufer behandelt Exit != 0 als „nicht signiert, Hülle bleibt eingebettet".
sign_shell_bundle() {
  local env_file="$1" tar_path="$2"
  # 2650s: through the signing account — the file goes over stdin, the key
  # never comes near this account (deploy/hosts/aregoland-sign on the CC trunk).
  if [[ -n "${AREGOLAND_SIGNER:-}" ]]; then
    sudo -n -u "$AREGOLAND_SIGNER" /usr/local/sbin/aregoland-sign ota "$(git -C "$SCRIPT_DIR" rev-parse HEAD)" < "$tar_path"
    return
  fi
  (
    set -a; . "$env_file"; set +a
    command -v cargo >/dev/null 2>&1 || { [[ -f "$HOME/.cargo/env" ]] && . "$HOME/.cargo/env"; }
    command -v cargo >/dev/null 2>&1 || exit 1
    sig_path="${tar_path}.sig"
    rm -f "$sig_path"
    # env-Quirk: TAURI_SIGNING_PRIVATE_KEY hält einen PATH (nicht den Schlüssel-
    # String) — dann via -f signieren und die String-Var leeren, sonst clap-
    # Konflikt (signer befüllt -k aus dem env auto).
    if [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" && -f "${TAURI_SIGNING_PRIVATE_KEY}" ]]; then
      kp="$TAURI_SIGNING_PRIVATE_KEY"; unset TAURI_SIGNING_PRIVATE_KEY
      cargo tauri signer sign -f "$kp" -p "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" "$tar_path" >/dev/null 2>&1 || exit 1
    else
      cargo tauri signer sign -p "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" "$tar_path" >/dev/null 2>&1 || exit 1
    fi
    [[ -f "$sig_path" ]] || exit 1
    tr -d '\n' < "$sig_path"   # .sig-Inhalt ist bereits base64 → direkt ins Feld
    rm -f "$sig_path"
  )
}

# Can this build sign at all: the signing account (2650s) or the key here.
signieren_moeglich() {
  [[ -n "${AREGOLAND_SIGNER:-}" || -f "$SCRIPT_DIR/secrets/tauri-signing.env" ]]
}

# 1396b: signierte Pruefsummen-Liste der Auslieferung. `SHA256SUMS` traegt die
# SHA-256 JEDER Datei in dist-<ziel>/ im Format von `sha256sum` (Pfad relativ
# zur Wurzel = Pfad in der URL), `SHA256SUMS.minisig` die minisign-Signatur
# darueber — derselbe Schluessel und dasselbe Werkzeug wie beim Huellen-Bundle,
# der oeffentliche Gegenpart steht in desktop/src-tauri/tauri.conf.json.
# Den Commit bindet `build-commit.txt`, das selbst in der Liste steht.
#
# Beide Dateien werden MIT ausgeliefert: wer auf dem App-Server Wurzelrechte
# hat, kann jede Datei und jeden Hash umschreiben, aber keine gueltige Signatur
# erzeugen — der private Schluessel liegt nur auf dem Bau-Server. Pruefen kann
# darum jeder: `minisign -Vm SHA256SUMS -p <pubkey>` und `sha256sum -c SHA256SUMS`.
#
# Ganz am Ende des Baus, nach version.json und den OTA-Archiven — damit steht
# alles, was dieser Bau erzeugt, in der Liste. NICHT darin steht, was erst
# danach dazukommt: `build-run.txt` (Lauf-Nummer, deploy.yml). `nest/` steht
# seit 2650bz darin: der Bau legt es vor der Liste ab (build_target).
write_signed_checksums() {
  local suffix="$1" out_dir="$2"
  local sums="$out_dir/SHA256SUMS"
  local tmp_sums
  rm -f "$sums" "$sums.minisig"
  # Ausserhalb von out_dir schreiben — sonst stuende die halbe Liste in sich selbst.
  tmp_sums="$(mktemp)"
  (
    cd "$out_dir"
    find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum \
      | sed -E 's#^(\\?[0-9a-f]{64})  \./#\1  #'
  ) > "$tmp_sums"
  mv "$tmp_sums" "$sums"
  chmod 644 "$sums"
  echo "  ✓ SHA256SUMS: $(wc -l < "$sums") Dateien"

  local sig=""
  if signieren_moeglich \
     && sig="$(sign_shell_bundle "$SCRIPT_DIR/secrets/tauri-signing.env" "$sums")" \
     && [[ -n "$sig" ]] \
     && printf '%s' "$sig" | base64 -d > "$sums.minisig" 2>/dev/null \
     && [[ -s "$sums.minisig" ]]; then
    chmod 644 "$sums.minisig"
    echo "  ✓ SHA256SUMS signiert"
  else
    rm -f "$sums.minisig"
    PRUEFSUMMEN_UNSIGNIERT+=("$suffix")
    echo "  ⚠ SHA256SUMS NICHT signiert (kein Schlüssel/Fehler)"
  fi
}

# 2912ap: the SIGNED OTA manifest for the embedded downloader
# (desktop/src-tauri/src/ota_downloader.rs). `/version` is merged per request
# in the signaling server (native fields, knownCommits) and cannot be signed,
# so the build writes a static `ota-manifest.json` with exactly what the
# downloader uses and signs it with the same release key, the same way as the
# shell bundle (`aregoland-sign ota`, or the key here). `ota-manifest.json.sig`
# holds the signer's output as is: base64 of the minisign file, the same form
# as shellBundleSignature. The device verifies it before reading any field and
# refuses a manifest signed earlier than the newest it accepted (the signed
# `timestamp:` in the trusted comment). `kind` and `channel` sit inside the
# signed bytes, so no other file signed with this key passes as a manifest.
# Written before write_signed_checksums, so both files are in SHA256SUMS.
# Fails (exit != 0, both files removed) when signing fails — the caller then
# counts the build as unsigned.
write_ota_manifest() {
  local out_dir="$1" build_commit="$2" shell_name="$3" shell_sig="$4"
  local manifest="$out_dir/ota-manifest.json" sig=""
  rm -f "$manifest" "$manifest.sig"
  cat > "$manifest" <<JSON
{
  "kind": "aregoland-ota-manifest",
  "channel": "app",
  "buildCommit": "${build_commit}",
  "shellBundleUrl": "/bundles/${shell_name}",
  "shellBundleSignature": "${shell_sig}"
}
JSON
  chmod 644 "$manifest"
  if sig="$(sign_shell_bundle "$SCRIPT_DIR/secrets/tauri-signing.env" "$manifest")" \
     && [[ -n "$sig" ]]; then
    printf '%s' "$sig" > "$manifest.sig"
    chmod 644 "$manifest.sig"
    echo "    ✓ OTA-Manifest signiert: ota-manifest.json"
    return 0
  fi
  rm -f "$manifest" "$manifest.sig"
  return 1
}

# Baut einmal nach dist-build-tmp-$suffix/ (verschoben wird mit swap_built). Vite hat keinen
# Multi-Output-Switch — eine Build-Maschine, zwei Targets-per-Tarball.
build_target() {
  local suffix="$1"           # "dev" oder "app"
  local include_ota="$2"      # "yes" für app (Native-Distribution), sonst "no"
  # 2465: built and stamped in a staging folder; `swap_built` moves it to
  # dist-$suffix/.
  local out_dir="$SCRIPT_DIR/dist-build-tmp-$suffix"
  # 1261a: Signaling-Container liest version-<INSTANCE_ID>.json aus seinem Daten-
  # Volume — dist-app → INSTANCE_ID=prod, dist-dev → INSTANCE_ID=dev.
  local signaling_id
  case "$suffix" in
    app) signaling_id="prod" ;;
    dev) signaling_id="dev"  ;;
    *)   signaling_id="$suffix" ;;
  esac
  local signaling_data="$SCRIPT_DIR/signaling-server/data"
  local signaling_manifest="$signaling_data/version-$signaling_id.json"

  echo "→ Build $suffix → $out_dir ..."
  # 1283: Atomarer Build-Swap. Vorher wurde dist-$suffix/ ganz am Anfang
  # gelöscht und ~10 Minuten später ersetzt — während der Build-Phase lieferte
  # nginx 404 zurück (Aras-Beschwerde 1283). Jetzt: nur den Bereitstellungs-
  # Ordner aufräumen + bauen, umgeschaltet wird mit zwei rename-Operationen
  # (`swap_built`). Lücke <50 ms statt 10 Minuten.
  # 2465: the whole build is finished and signed in the staging folder; the
  # swap into dist-$suffix/ is `swap_built`, and it runs only once the signature
  # decided (see the order at the bottom). On the one-machine path dist-* is
  # what nginx serves — swapping first would deliver an unsigned build.
  rm -rf "$out_dir"
  # 3653c (card 0.130): only dev's bundle is the test app's — it carries the
  # test mode; live's (`app`), the one every store shell embeds and the OTA
  # bundle, carries none of it, and the check fails the build if it does. The
  # dev build checks the other way round: the markers still find the test mode.
  # AREGOLAND_TEST_APP=0|1 overrides the target's choice (scripts/nachbau.sh
  # rebuilds live's bundle in the folder `dev`); `app` is checked as the store
  # bundle whatever it says.
  local test_app=0 bundle_check=""
  [[ "$suffix" == "dev" ]] && test_app=1
  case "${AREGOLAND_TEST_APP:-}" in
    0|1) test_app="$AREGOLAND_TEST_APP" ;;
    "") ;;
    *) echo "AREGOLAND_TEST_APP is 0 or 1, not '$AREGOLAND_TEST_APP'"; return 1 ;;
  esac
  [[ "$suffix" != "app" && "$test_app" == 1 ]] && bundle_check="--test"
  AREGOLAND_TEST_APP="$test_app" pnpm exec vite build --outDir "$out_dir" --emptyOutDir
  node "$SCRIPT_DIR/scripts/check-store-bundle.mjs" "$out_dir" $bundle_check

  # Commit-Hash für KZ-Sync-Status-Badges
  git rev-parse HEAD > "$out_dir/build-commit.txt"
  echo "  ✓ build-commit.txt = $(cat "$out_dir/build-commit.txt")"

  # 1261a: version.json wird für BEIDE Channels erzeugt — der Signaling-/version-
  # Endpoint braucht für Test wie Live denselben Manifest-Shape. Für `app` kommt
  # zusätzlich das OTA-Bundle dazu (Aufgabe 1047, nur Native-Pfad). Der Bundle-
  # Hash ist die sha256 des reproduzierbaren tar.gz; auf dev verwerfen wir das
  # Archiv nach der Hash-Berechnung wieder, weil dev. keine OTA-Distribution hat.
  local build_timestamp build_commit build_commit_ms
  build_timestamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  build_commit="$(cat "$out_dir/build-commit.txt")"
  # 5317: the commit's own time (ms) — the app compares it with its own to
  # warn only when it runs BEHIND live, not when it runs a newer build.
  build_commit_ms="$(git log -1 --format=%ct "$build_commit" 2>/dev/null || true)"
  if [[ "$build_commit_ms" =~ ^[0-9]+$ ]]; then build_commit_ms="$((build_commit_ms * 1000))"; else build_commit_ms=null; fi

  local tmp_tar bundle_hash
  tmp_tar="$(mktemp)"
  # Reproduzierbares tar.gz: sortierte Reihenfolge, fester mtime, kein gzip-Timestamp.
  tar --sort=name --mtime='UTC 2020-01-01' \
      --owner=0 --group=0 --numeric-owner \
      --exclude='./bundles' --exclude='./version.json' \
      -C "$out_dir" -cf - . | gzip -n > "$tmp_tar"
  bundle_hash="$(sha256sum "$tmp_tar" | awk '{print $1}')"

  if [[ "$include_ota" == "yes" ]]; then
    # OTA-Bundle: Archiv + version.json (Aufgabe 1047). Nur für app — Native-Hülle
    # hängt an app.aregoland.eu, dev. wird im Browser benutzt (kein OTA-Pfad).
    echo "  → OTA-Bundle erzeugen ..."
    local bundles_dir="$out_dir/bundles"
    rm -rf "$bundles_dir"
    mkdir -p "$bundles_dir"

    local bundle_name bundle_size
    bundle_name="bundle-${bundle_hash}.tar.gz"
    mv "$tmp_tar" "$bundles_dir/$bundle_name"
    chmod 644 "$bundles_dir/$bundle_name"
    bundle_size="$(stat -c%s "$bundles_dir/$bundle_name")"

    # 799ae: zusätzlich ein SIGNIERTES, UNKOMPRIMIERTES ustar-Shell-Bundle für
    # den eingebetteten OTA-Downloader (799aa). ADDITIV — das .tar.gz oben bleibt
    # unberührt (Web-Bundle-Drift). Der Downloader lädt /bundles/shell-<commit>.tar
    # (Accept-Encoding: identity) und prüft die minisign-Signatur gegen den im
    # Build verdrahteten Pubkey. `--format=ustar`, weil der Eigenbau-tar-Leser der
    # Hülle NUR ustar kann (kein gzip/pax/gnu-long).
    local shell_fields="" shell_sig=""
    local shell_name="shell-${build_commit}.tar"
    local shell_tar_path="$bundles_dir/$shell_name"
    tar --format=ustar --sort=name --mtime='UTC 2020-01-01' \
        --owner=0 --group=0 --numeric-owner \
        --exclude='./bundles' --exclude='./version.json' \
        -C "$out_dir" -cf "$shell_tar_path" .
    chmod 644 "$shell_tar_path"
    # GUARD: fehlt der Schlüssel oder scheitert die Signierung → Shell-Bundle NICHT
    # bewerben (Hülle bleibt beim eingebetteten Bundle). Deploy NIE scheitern lassen.
    if signieren_moeglich \
       && shell_sig="$(sign_shell_bundle "$SCRIPT_DIR/secrets/tauri-signing.env" "$shell_tar_path")" \
       && [[ -n "$shell_sig" ]]; then
      shell_fields=",
  \"shellBundleUrl\": \"/bundles/${shell_name}\",
  \"shellBundleSignature\": \"${shell_sig}\""
      echo "    ✓ Shell-Bundle signiert: $shell_name ($(stat -c%s "$shell_tar_path") Bytes)"
    else
      rm -f "$shell_tar_path"
      OTA_UNSIGNIERT=1
      echo "    ⚠ Shell-Bundle NICHT signiert (kein Schlüssel/Fehler) — Hülle bleibt eingebettet"
    fi

    cat > "$out_dir/version.json" <<JSON
{
  "hash": "${bundle_hash}",
  "buildTimestamp": "${build_timestamp}",
  "buildCommitMs": ${build_commit_ms},
  "bundleUrl": "/bundles/${bundle_name}",
  "bundleSize": ${bundle_size},
  "buildCommit": "${build_commit}"${shell_fields}
}
JSON
    echo "    ✓ Bundle: $bundle_name ($bundle_size Bytes)"
    if [[ -n "$shell_fields" ]] \
       && ! write_ota_manifest "$out_dir" "$build_commit" "$shell_name" "$shell_sig"; then
      OTA_UNSIGNIERT=1
      echo "    ⚠ OTA-Manifest NICHT signiert (kein Schlüssel/Fehler) — Geräte bleiben beim aktiven Bundle"
    fi
  else
    # Kein OTA-Bundle für dev — tar verwerfen, aber den Hash trotzdem als
    # Bundle-Identität in die version.json schreiben.
    rm -f "$tmp_tar"
    cat > "$out_dir/version.json" <<JSON
{
  "hash": "${bundle_hash}",
  "buildTimestamp": "${build_timestamp}",
  "buildCommitMs": ${build_commit_ms},
  "buildCommit": "${build_commit}"
}
JSON
  fi

  # 7185: brotli copies of the hashed pieces, served by nginx as they lie. Here:
  # after the archives above (the native apps carry none), before SHA256SUMS.
  # Level 11 for live, built once a night; dev is built with every landing.
  local brotli_level=9
  [[ "$suffix" == "app" ]] && brotli_level=11
  node "$SCRIPT_DIR/scripts/pack-brotli.mjs" "$out_dir" "$brotli_level"

  # 2650bz — the Nest installer (aregoland.eu/nest/) belongs to the live bundle,
  # inside the signed list: the new delivery path ships only what the list
  # names, and the main site is served from that bundle.
  if [[ "$suffix" == "app" ]]; then
    bash "$SCRIPT_DIR/scripts/publish-nest-installer.sh" "$out_dir"
    # 3510bp: the house node's installer (aregoland.eu/knoten/) the same way.
    bash "$SCRIPT_DIR/scripts/publish-node-installer.sh" "$out_dir"
  fi

  write_signed_checksums "$suffix" "$out_dir"

  echo "  ✓ Build $suffix abgeschlossen"
}

# 1283: swap the finished build in with two renames — a gap under 50 ms.
swap_built() {
  local suffix="$1"
  local out_dir="$SCRIPT_DIR/dist-$suffix"
  local tmp_dir="$SCRIPT_DIR/dist-build-tmp-$suffix"
  local prev_dir="$out_dir.previous"
  rm -rf "$prev_dir"
  if [ -d "$out_dir" ]; then
    mv "$out_dir" "$prev_dir"
  fi
  mv "$tmp_dir" "$out_dir"
  rm -rf "$prev_dir"
}

# 2465: who can resolve an unsigned build (P14) — said the same way everywhere.
unsigniert_ursache() {
  echo "  Cause: secrets/tauri-signing.env is missing on this machine, or signing itself"
  echo "  failed (cargo tauri signer). Resolves it: whoever holds the signing key — it lies"
  echo "  only on the build server; a push to main builds and delivers through it."
}

# 2465: the delivery door. Whatever is about to go live must carry its
# signatures: a non-empty SHA256SUMS.minisig, and for app a version.json that
# advertises a signed shell bundle. It checks presence, not validity — the
# devices verify the shell bundle, CC's drift sampler and anyone following
# REPRODUCE.md verify SHA256SUMS. Refused → nothing is swapped, exit 90.
auslieferung_signiert_oder_halt() {
  local suffix="$1" dir="$2" fehlt=""
  [[ -s "$dir/SHA256SUMS.minisig" ]] || fehlt="SHA256SUMS.minisig"
  if [[ "$suffix" == "app" ]] && ! grep -q '"shellBundleSignature"' "$dir/version.json" 2>/dev/null; then
    fehlt="${fehlt:+$fehlt and }shellBundleSignature in version.json"
  fi
  # 2912ap: the downloader reads only the signed manifest.
  if [[ "$suffix" == "app" ]] && ! [[ -s "$dir/ota-manifest.json" && -s "$dir/ota-manifest.json.sig" ]]; then
    fehlt="${fehlt:+$fehlt and }ota-manifest.json(.sig)"
  fi
  [[ -z "$fehlt" ]] && return 0
  {
    echo ""
    echo "✗ NOT delivered: $dir is unsigned ($fehlt missing)."
    echo "  Stopped at the delivery door of restart-frontend.sh (publish_target), before the"
    echo "  swap — dist-$suffix/ and the signaling manifest stay at the previous state."
    unsigniert_ursache
  } >&2
  exit "$AUSGANG_OTA_UNSIGNIERT"
}

# 2650p: where each channel's signaling container reads its version files. dev
# has its own data folder since the split; live keeps the checkout's volume.
signaling_daten() {
  case "$1" in
    dev) echo "${AREGOLAND_DEV_SIGNALING_DATA:-/srv/aregoland-dev/signaling-data}" ;;
    *)   echo "$SCRIPT_DIR/signaling-server/data" ;;
  esac
}

# Ausliefern: uebertragenes Buendel einschwenken und das Signaling-Volume
# nachziehen. Laeuft auf dem APP-Server — dort liegt das Volume, dort schaut
# nginx hin. Baut nichts.
publish_target() {
  local suffix="$1"           # "dev" oder "app"
  local out_dir="$SCRIPT_DIR/dist-$suffix"
  local incoming_dir="$SCRIPT_DIR/dist-incoming-$suffix"
  local signaling_id
  case "$suffix" in
    app) signaling_id="prod" ;;
    dev) signaling_id="dev"  ;;
    *)   signaling_id="$suffix" ;;
  esac
  local signaling_data
  signaling_data="$(signaling_daten "$suffix")"
  local signaling_manifest="$signaling_data/version-$signaling_id.json"

  # Liegt ein uebertragenes Buendel bereit, atomar einschwenken — gleiche
  # Zwei-Rename-Mechanik wie im Build (1283): nginx sieht nie ein halbes
  # Verzeichnis, die Luecke ist <50 ms statt der ganzen Uebertragungsdauer.
  if [[ -d "$incoming_dir" ]]; then
    auslieferung_signiert_oder_halt "$suffix" "$incoming_dir"
    echo "→ Einschwenken $incoming_dir → $out_dir ..."
    local prev_dir="$out_dir.previous"
    rm -rf "$prev_dir"
    [[ -d "$out_dir" ]] && mv "$out_dir" "$prev_dir"
    mv "$incoming_dir" "$out_dir"
    rm -rf "$prev_dir"
    echo "  ✓ eingeschwenkt"
  elif [[ "$MODE" == "publish" ]]; then
    # Kein Buendel und nichts zu bauen — das ist ein Fehler, kein „nichts zu tun".
    # Sonst liefe der Deploy gruen durch und liesse still den alten Stand stehen.
    echo "  ✗ Weder $incoming_dir noch ein frischer Build vorhanden — nichts auszuliefern" >&2
    exit 1
  else
    auslieferung_signiert_oder_halt "$suffix" "$out_dir"
  fi

  [[ -f "$out_dir/build-commit.txt" ]] || { echo "  ✗ $out_dir/build-commit.txt fehlt" >&2; exit 1; }
  local build_commit
  build_commit="$(cat "$out_dir/build-commit.txt")"

  # 1261a: stabile Kopie ins Signaling-Daten-Volume — Container liest sie pro
  # /version-Request. Direkt-Bind auf dist-* würde nach `mv` (neuer Inode) im
  # Container ins Leere zeigen, daher der Umweg.
  if [[ -d "$signaling_data" ]]; then
    cp "$out_dir/version.json" "$signaling_manifest"
    echo "  ✓ Signaling-Manifest: $signaling_manifest"

    # 1261d: Bundle-Commit ans Known-Commits-Log anhaengen (juengster oben,
    # auf 150 Eintraege trimmen, 6577: ein Monat Auslieferungen). Wird vom Signaling-/version-Handler gelesen
    # und vom Bundle-Integritaets-Check pro Request konsultiert. Skript-
    # Kiddie-Schutz, kein kryptografischer Schutz.
    local commits_log="$signaling_data/known-commits-$signaling_id.log"
    local tmp_log
    tmp_log="$(mktemp)"
    {
      echo "$build_commit"
      [[ -f "$commits_log" ]] && grep -E '^[0-9a-f]{40}$' "$commits_log" | grep -v "^${build_commit}$" || true
    } | sed -n 1,150p > "$tmp_log"
    # 0644 statt mktemp-default 0600 — der Signaling-Container laeuft als
    # node-User und braucht Lesezugriff auf das Volume-File. Ohne diesen
    # chmod liefert /version eine leere known-commits-Liste (1261d).
    chmod 0644 "$tmp_log"
    mv "$tmp_log" "$commits_log"
    echo "  ✓ Known-Commits-Log: $commits_log ($(wc -l < "$commits_log") Einträge)"
  else
    echo "  ⚠ $signaling_data fehlt — Signaling-Manifest übersprungen" >&2
  fi

  echo "  ✓ Ausliefern $suffix abgeschlossen"
}

# 2465: an unsigned build is never delivered. Called once every target is
# built and signed (or not), BEFORE any swap: says what stayed unsigned, where it
# stopped and who can resolve it (P14), and ends with 90. On the one-machine
# path it also throws the staged folders away — nginx serves dist-*, which stay
# at the previous state. On --build-only the caller must not transfer dist-*.
signierung_oder_halt() {
  [[ "$OTA_UNSIGNIERT" -eq 1 || ${#PRUEFSUMMEN_UNSIGNIERT[@]} -gt 0 ]] || return 0
  {
    echo ""
    if [[ ${#PRUEFSUMMEN_UNSIGNIERT[@]} -gt 0 ]]; then
      echo "✗ SHA256SUMS stayed UNSIGNED (dist-${PRUEFSUMMEN_UNSIGNIERT[*]})."
    fi
    if [[ "$OTA_UNSIGNIERT" -eq 1 ]]; then
      echo "✗ The OTA shell bundle stayed UNSIGNED ($TARGET)."
    fi
    if [[ "$MODE" == "build" ]]; then
      echo "  Built into dist-*/, but this build must NOT be delivered: stopped at the end"
      echo "  of restart-frontend.sh --build-only. The caller does not transfer it."
    else
      echo "  NOT delivered: stopped in restart-frontend.sh after the build, before the swap."
      echo "  dist-*/, the signaling manifest and nginx stay at the previous state."
    fi
    unsigniert_ursache
  } >&2
  if [[ "$MODE" != "build" ]]; then
    for z in "${ZIELE[@]}"; do rm -rf "$SCRIPT_DIR/dist-build-tmp-$z"; done
  fi
  exit "$AUSGANG_OTA_UNSIGNIERT"
}

case "$TARGET" in
  dev)  ZIELE=(dev) ;;
  prod) ZIELE=(app) ;;
  all)  ZIELE=(dev app) ;;
esac

# Order (2465): build every target into its staging folder, let the signature
# decide, only then swap and publish. Bewusst mit if statt `[[ … ]] && …` — ein
# falscher Test als letzter Befehl waere unter `set -e` ein Abbruch.
if [[ "$MODE" != "publish" ]]; then
  for z in "${ZIELE[@]}"; do
    if [[ "$z" == "app" ]]; then build_target app yes; else build_target "$z" no; fi
  done
  # Im reinen Bau-Modus wird nichts ausgeliefert: dist-* liegen auf dem
  # Bau-Server fuer die Uebertragung bereit, nginx schaut dort nicht hin.
  if [[ "$MODE" == "build" ]]; then
    for z in "${ZIELE[@]}"; do swap_built "$z"; done
    signierung_oder_halt
    echo "✓ Frontend-Build abgeschlossen ($TARGET) — Buendel liegen bereit zum Uebertragen"
    exit 0
  fi
  signierung_oder_halt
  for z in "${ZIELE[@]}"; do swap_built "$z"; done
fi
for z in "${ZIELE[@]}"; do publish_target "$z"; done

# ── Nginx reload (statisches Material wird sofort neu aus dist-* gelesen) ────
echo "→ Nginx reload ..."
if nginx -t 2>&1; then
  systemctl reload "$NGINX_SERVICE"
  echo "  ✓ Nginx reload OK"
else
  echo "  ✗ Nginx-Config invalid — Reload abgebrochen" >&2
  exit 1
fi

echo "✓ Frontend-Deploy abgeschlossen ($TARGET)"
