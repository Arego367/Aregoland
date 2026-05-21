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
set -euo pipefail

TARGET="${1:-dev}"
case "$TARGET" in
  dev|prod|all) ;;
  *) echo "Verwendung: $0 [dev|prod|all]" >&2; exit 1 ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NGINX_SERVICE="nginx"

if [[ $EUID -ne 0 ]]; then
  echo "Fehler: muss als root laufen" >&2
  exit 1
fi

cd "$SCRIPT_DIR"

# ── Dependencies installieren (falls geändert) ───────────────────────────────
echo "→ Dependencies prüfen ..."
pnpm install --frozen-lockfile 2>/dev/null || pnpm install
echo "  ✓ Dependencies aktuell"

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

    cat > "$out_dir/version.json" <<JSON
{
  "hash": "${bundle_hash}",
  "buildTimestamp": "${build_timestamp}",
  "bundleUrl": "/bundles/${bundle_name}",
  "bundleSize": ${bundle_size},
  "buildCommit": "${build_commit}"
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
    } | head -n 20 > "$tmp_log"
    # 0644 statt mktemp-default 0600 — der Signaling-Container laeuft als
    # node-User und braucht Lesezugriff auf das Volume-File. Ohne diesen
    # chmod liefert /version eine leere known-commits-Liste (1261d).
    chmod 0644 "$tmp_log"
    mv "$tmp_log" "$commits_log"
    echo "  ✓ Known-Commits-Log: $commits_log ($(wc -l < "$commits_log") Einträge)"
  else
    echo "  ⚠ $signaling_data fehlt — Signaling-Manifest übersprungen" >&2
  fi

  echo "  ✓ Build $suffix abgeschlossen"
}

case "$TARGET" in
  dev)  build_target dev no  ;;
  prod) build_target app yes ;;
  all)  build_target dev no; build_target app yes ;;
esac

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
