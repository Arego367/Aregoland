#!/usr/bin/env bash
# Aregoland Android — CI-Build fuer Play-Store Internal-Testing.
#
# Unterschied zu release-aab.sh: kein Forgejo-Release, kein Tag.
# Wird vom Forgejo-Workflow `android-internal.yml` aufgerufen, wenn auf main
# Native-Code unter `android/` geaendert wurde. Auch lokal aufrufbar, wenn
# Aras schnell ein neues Internal-Testing-Build braucht ohne SemVer-Bump.
#
# Schritte:
#   1. versionCode aus `git rev-list --count HEAD` setzen (monoton steigend)
#   2. ./gradlew bundleRelease (mit Keystore-Env)
#   3. jarsigner -verify
#   4. Play-Console-Upload (Track internal) via lib-play-upload.sh
#
# Voraussetzungen:
#   - secrets/keystore.env (Keystore-Pfad + Passwoerter)
#   - secrets/play-console-service-account.json (von 1131d)
#   - Aufruf vom Repo-Root oder aus android/ — egal.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$REPO_DIR/android"
SECRETS="$REPO_DIR/secrets"
KEYSTORE_ENV="$SECRETS/keystore.env"
AAB="$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
GRADLE_BUILD="$ANDROID_DIR/app/build.gradle"

export PLAY_SERVICE_ACCOUNT="${PLAY_SERVICE_ACCOUNT:-$SECRETS/play-console-service-account.json}"
export PLAY_TRACK="${PLAY_TRACK:-internal}"
export PLAY_PACKAGE="${PLAY_PACKAGE:-eu.aregoland.app}"

log() { printf "[release-internal] %s\n" "$*"; }
fail() { printf "[release-internal] FEHLER: %s\n" "$*" >&2; exit 1; }

[[ -f "$KEYSTORE_ENV" ]] || fail "Keystore-Env fehlt: $KEYSTORE_ENV"
[[ -f "$PLAY_SERVICE_ACCOUNT" ]] || fail "Play-Service-Account fehlt: $PLAY_SERVICE_ACCOUNT"

# versionCode aus Commit-Count auf HEAD. Monoton, klein, idempotent fuer denselben
# Commit. Per ENV bereits gesetzt? Dann respektieren (z.B. Notfall-Override).
if [[ -z "${AREGOLAND_VERSION_CODE:-}" ]]; then
  cd "$REPO_DIR"
  AREGOLAND_VERSION_CODE=$(git rev-list --count HEAD)
  export AREGOLAND_VERSION_CODE
fi
log "versionCode=$AREGOLAND_VERSION_CODE (Commit-Count auf HEAD)"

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
COMMIT=$(git rev-parse HEAD)
COMMIT_SHORT=$(git rev-parse --short HEAD)

# Knappe Release-Notes (Play-API trimmt eh auf 500 Zeichen).
NOTES="Internal CI-Build versionCode=${AREGOLAND_VERSION_CODE} commit=${COMMIT_SHORT}. Native-Aenderung aus push auf main."

# Play-Upload via Lib
. "$ANDROID_DIR/lib-play-upload.sh"
play_console_upload "$AAB" "$NOTES" "$VERSION_NAME"

log "Fertig. Internal-Testing-Build veroeffentlicht (versionCode=$AREGOLAND_VERSION_CODE, commit=$COMMIT_SHORT)."
