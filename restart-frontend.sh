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

# 1239: Ausgang 90 = gebaut und ausgeliefert, ABER das OTA-Huellen-Bundle ist
# unsigniert geblieben. Bewusst ein EIGENER Ausgang und nicht 1: es ist kein
# Bau-Fehler, die Oberflaeche steht vollstaendig. Der Aufrufer soll deshalb
# seine restliche Arbeit zu Ende machen duerfen und den Lauf trotzdem rot
# beenden (deploy.yml: Job deploy-manual und seit 2457h auch der Bau-Schritt
# im Job deploy — beide liefern aus und enden danach rot). Vorher lief genau dieser Fall
# still als Erfolg durch — eine Herabstufung, die niemand sieht (S6).
readonly AUSGANG_OTA_UNSIGNIERT=90
OTA_UNSIGNIERT=0
# 1396b: dasselbe Ausgangs-Verhalten fuer die Pruefsummen-Liste. Ohne ihre
# Unterschrift kann niemand von aussen belegen, dass das Ausgelieferte von uns
# gebaut ist — auch das endet rot statt still.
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

if [[ $EUID -ne 0 ]]; then
  echo "Fehler: muss als root laufen" >&2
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
# danach dazukommt: `build-run.txt` (Lauf-Nummer, deploy.yml) und `nest/`
# (auf dem App-Server platziert, scripts/publish-nest-installer.sh).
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
  if [[ -f "$SCRIPT_DIR/secrets/tauri-signing.env" ]] \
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

# Baut einmal nach dist/, verschiebt dann nach dist-$suffix/. Vite hat keinen
# Multi-Output-Switch — eine Build-Maschine, zwei Targets-per-Tarball.
build_target() {
  local suffix="$1"           # "dev" oder "app"
  local include_ota="$2"      # "yes" für app (Native-Distribution), sonst "no"
  local out_dir="$SCRIPT_DIR/dist-$suffix"
  local tmp_dir="$SCRIPT_DIR/dist-build-tmp-$suffix"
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
  # 1283: Atomarer Build-Swap. Vorher hat dieser Block `$out_dir` ganz am Anfang
  # gelöscht und ~10 Minuten später `$tmp_dir` umbenannt — während der Build-
  # Phase lieferte nginx 404 zurück (Aras-Beschwerde 1283). Jetzt: erst nur
  # `$tmp_dir` aufräumen + bauen, dann am Ende mit zwei rename-Operationen
  # umschalten. Lücke <50 ms statt 10 Minuten.
  local prev_dir="$out_dir.previous"
  rm -rf "$tmp_dir" "$prev_dir"
  pnpm exec vite build --outDir "$tmp_dir" --emptyOutDir
  if [ -d "$out_dir" ]; then
    mv "$out_dir" "$prev_dir"
  fi
  mv "$tmp_dir" "$out_dir"
  rm -rf "$prev_dir"

  # Commit-Hash für KZ-Sync-Status-Badges
  git rev-parse HEAD > "$out_dir/build-commit.txt"
  echo "  ✓ build-commit.txt = $(cat "$out_dir/build-commit.txt")"

  # 1261a: version.json wird für BEIDE Channels erzeugt — der Signaling-/version-
  # Endpoint braucht für Test wie Live denselben Manifest-Shape. Für `app` kommt
  # zusätzlich das OTA-Bundle dazu (Aufgabe 1047, nur Native-Pfad). Der Bundle-
  # Hash ist die sha256 des reproduzierbaren tar.gz; auf dev verwerfen wir das
  # Archiv nach der Hash-Berechnung wieder, weil dev. keine OTA-Distribution hat.
  local build_timestamp build_commit
  build_timestamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  build_commit="$(cat "$out_dir/build-commit.txt")"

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
    if [[ -f "$SCRIPT_DIR/secrets/tauri-signing.env" ]] \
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
  "bundleUrl": "/bundles/${bundle_name}",
  "bundleSize": ${bundle_size},
  "buildCommit": "${build_commit}"${shell_fields}
}
JSON
    echo "    ✓ Bundle: $bundle_name ($bundle_size Bytes)"
  else
    # Kein OTA-Bundle für dev — tar verwerfen, aber den Hash trotzdem als
    # Bundle-Identität in die version.json schreiben.
    rm -f "$tmp_tar"
    cat > "$out_dir/version.json" <<JSON
{
  "hash": "${bundle_hash}",
  "buildTimestamp": "${build_timestamp}",
  "buildCommit": "${build_commit}"
}
JSON
  fi

  write_signed_checksums "$suffix" "$out_dir"

  echo "  ✓ Build $suffix abgeschlossen"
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
  local signaling_data="$SCRIPT_DIR/signaling-server/data"
  local signaling_manifest="$signaling_data/version-$signaling_id.json"

  # Liegt ein uebertragenes Buendel bereit, atomar einschwenken — gleiche
  # Zwei-Rename-Mechanik wie im Build (1283): nginx sieht nie ein halbes
  # Verzeichnis, die Luecke ist <50 ms statt der ganzen Uebertragungsdauer.
  if [[ -d "$incoming_dir" ]]; then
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
    # auf 20 Eintraege trimmen). Wird vom Signaling-/version-Handler gelesen
    # und vom Bundle-Integritaets-Check pro Request konsultiert. Skript-
    # Kiddie-Schutz, kein kryptografischer Schutz.
    local commits_log="$signaling_data/known-commits-$signaling_id.log"
    local tmp_log
    tmp_log="$(mktemp)"
    {
      echo "$build_commit"
      [[ -f "$commits_log" ]] && grep -E '^[0-9a-f]{40}$' "$commits_log" | grep -v "^${build_commit}$" || true
    } | sed -n 1,20p > "$tmp_log"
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

# Je Ziel: bauen (ausser im reinen Ausliefer-Modus) und ausliefern (ausser im
# reinen Bau-Modus). Bewusst mit if statt `[[ … ]] && …` — ein falscher Test als
# letzter Befehl waere ein Rueckgabewert != 0 und wuerde unter `set -e` den
# ganzen Lauf abbrechen.
run_target() {
  local suffix="$1" ota="$2"
  if [[ "$MODE" != "publish" ]]; then build_target "$suffix" "$ota"; fi
  if [[ "$MODE" != "build" ]];   then publish_target "$suffix"; fi
}

# 1239: Der Guard beim Signieren laesst den Deploy bewusst nie scheitern — die
# Oberflaeche soll auch ohne Signier-Schluessel rausgehen. Still durchlaufen darf
# er trotzdem nicht: ohne `shellBundleUrl` holt die eingebaute Aktualisierung auf
# den Geraeten nichts Neues mehr, und das sieht man an keinem Lauf. Darum ganz am
# ENDE — nach dem Ausliefern, nie davor — mit eigenem Ausgang enden, damit der
# Aufrufer daraus eine Meldung machen kann. Beide Aufrufer in deploy.yml nehmen
# 90 als "weiter ausliefern, danach rot melden" — keiner bricht daran ab (2457h).
ota_abschluss() {
  [[ "$OTA_UNSIGNIERT" -eq 1 || ${#PRUEFSUMMEN_UNSIGNIERT[@]} -gt 0 ]] || return 0
  if [[ ${#PRUEFSUMMEN_UNSIGNIERT[@]} -gt 0 ]]; then
    {
      echo ""
      echo "✗ SHA256SUMS ist UNSIGNIERT geblieben (dist-${PRUEFSUMMEN_UNSIGNIERT[*]})."
      echo "  Ohne die Unterschrift kann niemand von außen belegen, dass das Ausgelieferte"
      echo "  von uns gebaut ist — der Abgleich von außen meldet diesen Stand als unbelegt."
      echo "  Ursache: secrets/tauri-signing.env fehlt auf dieser Maschine, oder das Signieren"
      echo "  selbst ist gescheitert (cargo tauri signer)."
    } >&2
  fi
  [[ "$OTA_UNSIGNIERT" -eq 1 ]] || exit "$AUSGANG_OTA_UNSIGNIERT"
  {
    echo ""
    echo "✗ OTA-Hüllen-Bundle ist UNSIGNIERT geblieben ($TARGET)."
    echo "  Ausgeliefert wurde trotzdem alles — die Oberfläche steht, hier ist nichts kaputt."
    echo "  Für die Geräte heißt es: die eingebaute Aktualisierung bleibt auf dem letzten"
    echo "  unterschriebenen Stand stehen und holt nichts Neues mehr, bis wieder auf dem"
    echo "  Bau-Server gebaut wird."
    echo "  Ursache: secrets/tauri-signing.env fehlt auf dieser Maschine, oder das Signieren"
    echo "  selbst ist gescheitert (cargo tauri signer)."
  } >&2
  exit "$AUSGANG_OTA_UNSIGNIERT"
}

case "$TARGET" in
  dev)  run_target dev no  ;;
  prod) run_target app yes ;;
  all)  run_target dev no; run_target app yes ;;
esac

# Im reinen Bau-Modus ist hier Schluss: systemd-Units, Vite-Dienst und nginx
# gehoeren dem App-Server, nicht der Bau-Maschine.
if [[ "$MODE" == "build" ]]; then
  echo "✓ Frontend-Build abgeschlossen ($TARGET) — Buendel liegen bereit zum Uebertragen"
  ota_abschluss
  exit 0
fi

# ── systemd Service-Files aktualisieren (falls geändert) ─────────────────────
SERVICES_CHANGED=0
for svc in aregoland-vite.service; do
  src="$SCRIPT_DIR/$svc"
  dst="/etc/systemd/system/$svc"
  if [[ -f "$src" ]] && { [[ ! -f "$dst" ]] || ! diff -q "$src" "$dst" > /dev/null 2>&1; }; then
    cp "$src" "$dst"
    SERVICES_CHANGED=1
    echo "  ✓ $svc aktualisiert"
  fi
done
if [[ $SERVICES_CHANGED -eq 1 ]]; then
  systemctl daemon-reload
fi

# ── Vite Dev-Server stoppen (Production nutzt dist-* über Nginx) ─────────────
VITE_SERVICE="aregoland-vite"
if systemctl is-active --quiet "$VITE_SERVICE" 2>/dev/null; then
  echo "→ Vite Dev-Server stoppen (Production braucht ihn nicht) ..."
  systemctl stop "$VITE_SERVICE"
  echo "  ✓ Vite gestoppt"
fi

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
ota_abschluss
