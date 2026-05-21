#!/usr/bin/env bash
# Aregoland Android — CI-Build-Smoke-Test.
#
# Wird vom Forgejo-Workflow `android-internal.yml` aufgerufen, wenn auf main
# Native-Code unter `android/` geaendert wurde. Auch lokal aufrufbar, wenn
# jemand schnell pruefen will, ob der aktuelle Stand baut.
#
# Schritte:
#   1. versionCode aus `git rev-list --count HEAD` setzen (monoton steigend)
#   2. ./gradlew bundleRelease (mit Keystore-Env)
#   3. jarsigner -verify
#
# Frueher hat das Skript zusaetzlich einen Play-Console-Upload zum Internal-
# Testing-Track gemacht. Solange wir in Internal Testing sind, ist das Auto-
# Hochladen deaktiviert (Aufgabe 1273): bei Internal-Testing-Releases scheitert
# der Edit-Commit mit 403 PERMISSION_DENIED, weil ein User in der Tester-Liste
# noch nicht auf das neueste Build umgestiegen ist — solange diese Lage
# besteht, laedt Aras manuell aus dem Forgejo-Release. Hier nur noch
# Build-Smoke-Test, kein Spam an die Play-API.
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
COMMIT_SHORT=$(git rev-parse --short HEAD)

log ""
log "Build-Smoke-Test OK (versionCode=$AREGOLAND_VERSION_CODE, versionName=$VERSION_NAME, commit=$COMMIT_SHORT)."
log "AAB liegt unter $AAB."
log "Auto-Upload zur Play-Console ist deaktiviert (siehe Developer.md / Aufgabe 1273)."
log "Fuer einen versionierten Release: android/release-aab.sh — der legt einen Forgejo-Release an, Aras laedt von dort manuell hoch."
