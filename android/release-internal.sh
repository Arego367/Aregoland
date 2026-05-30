#!/usr/bin/env bash
# Aregoland Android — CI-Build-Smoke-Test.
#
# Wird vom Forgejo-Workflow `android-internal.yml` aufgerufen, wenn auf main
# Native-Code unter `android/` geaendert wurde. Auch lokal aufrufbar, wenn
# jemand schnell pruefen will, ob der aktuelle Stand baut.
#
# Schritte:
#   1. versionCode: ENV-Override AREGOLAND_VERSION_CODE, sonst build.gradle-
#      Default (manuell +1 je Release, siehe Developer.md)
#   2. ./gradlew bundleRelease (mit Keystore-Env)
#   3. jarsigner -verify
#   4. (nur CI) Upload in den Play-Internal-Testing-Track
#
# Im CI-Pfad (android-internal.yml setzt AREGOLAND_PLAY_UPLOAD=1) laedt das
# Skript die signierte AAB nach dem Build zusaetzlich in den Play-Internal-
# Testing-Track hoch (Helfer android/lib-play-upload.sh, Google Play Developer
# API v3). Schlaegt der Upload fehl (fehlender Service-Account-Key, 403
# PERMISSION_DENIED, API-Fehler), bricht das Skript NICHT ab — der Build war
# gut. Es gibt stattdessen den Marker AREGOLAND_PLAY_UPLOAD_FAILED aus, den
# android-internal.yml in eine Forgejo-Issue an Aras verwandelt. Lokal (ohne
# AREGOLAND_PLAY_UPLOAD=1) bleibt es ein reiner Build-Smoke-Test ohne Upload.
#
# versionCode-Gate (Aufgabe 323): Vor dem Upload prueft das Skript den
# hoechsten versionCode im Internal-Track. Ist der gebaute versionCode nicht
# hoeher, wird der Upload uebersprungen — Play wuerde den Build ohnehin ablehnen,
# und ohne Gate entstuende bei jedem versionCode-losen Android-Push eine neue
# Fehler-Aufgabe an Aras (Ticket-Spam).
#
# Voraussetzungen:
#   - secrets/keystore.env (Keystore-Pfad + Passwoerter)
#   - Aufruf vom Repo-Root oder aus android/ — egal.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$REPO_DIR/android"
SECRETS="$REPO_DIR/secrets"
KEYSTORE_ENV="$SECRETS/keystore.env"
AAB="$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
GRADLE_BUILD="$ANDROID_DIR/app/build.gradle"

log() { printf "[release-internal] %s\n" "$*"; }
fail() { printf "[release-internal] FEHLER: %s\n" "$*" >&2; exit 1; }

[[ -f "$KEYSTORE_ENV" ]] || fail "Keystore-Env fehlt: $KEYSTORE_ENV"

# versionCode: manuell in build.gradle gepflegt (+1 je Release, siehe
# Developer.md). ENV-Override AREGOLAND_VERSION_CODE nur fuer Notfaelle
# (build.gradle: `... ?: <default>`). Frueher hier aus `git rev-list --count`
# erzwungen — das lief gegen die manuelle Pflege (Commit-Count < gepflegter
# Default → Play lehnt den niedrigeren versionCode ab), darum entfernt.
if [[ -n "${AREGOLAND_VERSION_CODE:-}" ]]; then
  export AREGOLAND_VERSION_CODE
  VERSION_CODE_DISPLAY="$AREGOLAND_VERSION_CODE"
  log "versionCode=$VERSION_CODE_DISPLAY (ENV-Override)"
else
  VERSION_CODE_DISPLAY=$(grep -oE '\?:[[:space:]]*[0-9]+' "$GRADLE_BUILD" | grep -oE '[0-9]+' | head -1)
  log "versionCode=${VERSION_CODE_DISPLAY:-?} (build.gradle-Default, manuell +1 je Release)"
fi

# versionName aus build.gradle (manuell gepflegt fuer SemVer).
VERSION_NAME=$(awk -F"[\x27\"]" "/^[[:space:]]*versionName /{print \$2; exit}" "$GRADLE_BUILD")
[[ -n "$VERSION_NAME" ]] || fail "versionName nicht aus $GRADLE_BUILD ableitbar"
log "versionName=$VERSION_NAME"

# Build
set -a; . "$KEYSTORE_ENV"; set +a
log "Starte ./gradlew bundleRelease ..."
cd "$ANDROID_DIR"
./gradlew bundleRelease

[[ -f "$AAB" ]] || fail "AAB nicht gefunden: $AAB"

# Signatur verifizieren
log "Verifiziere AAB-Signatur via jarsigner ..."
jarsigner -verify "$AAB" >/dev/null || fail "AAB-Signatur ungueltig"
log "Signatur OK."

SHA256=$(sha256sum "$AAB" | cut -d" " -f1)
SIZE_BYTES=$(stat -c%s "$AAB")
SIZE_HUMAN=$(numfmt --to=iec --suffix=B "$SIZE_BYTES")
log "sha256=$SHA256 size=$SIZE_HUMAN"

cd "$REPO_DIR"
COMMIT_SHORT=$(git rev-parse --short HEAD)

log ""
log "Build-Smoke-Test OK (versionCode=$VERSION_CODE_DISPLAY, versionName=$VERSION_NAME, commit=$COMMIT_SHORT)."
log "AAB liegt unter $AAB."

# ── Play-Console-Upload (Internal-Testing-Track) ──────────────────────────
# Nur im CI-Pfad (android-internal.yml setzt AREGOLAND_PLAY_UPLOAD=1). Lokale
# Smoke-Tests laden NICHT hoch. Upload-Fehler brechen NICHT ab (Build war gut) —
# stattdessen Marker AREGOLAND_PLAY_UPLOAD_FAILED, den der Workflow als
# KZ-Aufgabe an Aras spiegelt.
if [[ "${AREGOLAND_PLAY_UPLOAD:-0}" == "1" ]]; then
  # shellcheck source=android/lib-play-upload.sh
  . "$ANDROID_DIR/lib-play-upload.sh"
  # Optionale Override-Datei (Service-Account-Pfad / Track / Package).
  [[ -f "$SECRETS/play.env" ]] && { set -a; . "$SECRETS/play.env"; set +a; }
  export PLAY_PACKAGE="${PLAY_PACKAGE:-eu.aregoland.app}"
  export PLAY_TRACK="${PLAY_TRACK:-internal}"
  export PLAY_SERVICE_ACCOUNT="${PLAY_SERVICE_ACCOUNT:-$SECRETS/play-service-account.json}"

  # versionCode-Gate (Aufgabe 323): Play lehnt jeden Upload ab, dessen
  # versionCode schon im Track liegt. Ohne Gate erzeugt jeder Android-Push ohne
  # versionCode-Bump einen Upload-Fehler → eine Aras-Aufgabe (Ticket-Spam).
  # Darum vorab den hoechsten versionCode im Track abfragen und nur hochladen,
  # wenn unser Build echt hoeher ist. Gleich/niedriger → ueberspringen, KEIN
  # Marker, KEIN Ticket. Faellt die Abfrage selbst aus (Token/Netz/Rechte),
  # laden wir wie bisher hoch — ein echter Fehler erzeugt dann sein Ticket.
  if TRACK_MAX=$(play_track_highest_version_code) && [[ "$TRACK_MAX" =~ ^[0-9]+$ ]]; then
    if [[ "$VERSION_CODE_DISPLAY" =~ ^[0-9]+$ ]] && (( VERSION_CODE_DISPLAY <= TRACK_MAX )); then
      log "Play-Upload uebersprungen: versionCode=$VERSION_CODE_DISPLAY ist nicht hoeher als der Track-Hoechststand ($TRACK_MAX) — kein versionCode-Bump, kein Upload, kein Ticket."
      log "Fuer einen neuen Internal-Build: versionCode in android/app/build.gradle +1 (siehe Developer.md)."
      exit 0
    fi
    log "versionCode-Gate OK: Build=$VERSION_CODE_DISPLAY > Track-Hoechststand=$TRACK_MAX — Upload laeuft."
  else
    log "versionCode-Gate uebersprungen (Track-Abfrage nicht moeglich) — Upload wird regulaer versucht."
  fi

  UPLOAD_NOTES="Auto-Upload Internal-Testing — versionName $VERSION_NAME, commit $COMMIT_SHORT"
  log "Starte Play-Console-Upload (track=$PLAY_TRACK, package=$PLAY_PACKAGE) ..."
  if play_console_upload "$AAB" "$UPLOAD_NOTES" "$VERSION_NAME"; then
    log "Play-Console-Upload OK — Build liegt im Internal-Testing-Track."
  else
    UPLOAD_RC=$?
    log "Play-Console-Upload FEHLGESCHLAGEN (rc=$UPLOAD_RC) — Build war gut, Job bleibt gruen."
    log "Der Fehler geht ueber android-internal.yml als KZ-Aufgabe an Aras."
    # Maschinen-lesbarer Marker fuer android-internal.yml (grep-Detektion).
    echo "AREGOLAND_PLAY_UPLOAD_FAILED rc=$UPLOAD_RC"
  fi
else
  log "Play-Console-Upload uebersprungen (AREGOLAND_PLAY_UPLOAD!=1 — Smoke-Test-Modus)."
  log "Fuer einen versionierten Release: android/release-aab.sh (Forgejo-Release + Assets)."
fi
