#!/usr/bin/env bash
# Aregoland Android — Build & Release.
#
# Workflow:
#   1. (optional) ./gradlew bundleRelease ausfuehren
#   2. Signierten AAB mit jarsigner verifizieren
#   3. versionName/versionCode aus app/build.gradle lesen
#   4. Forgejo-Release anlegen (SemVer-Tag v<versionName>)
#   5. AAB als Asset hochladen, sha256 in den Release-Notes
#   6. (optional) AAB zur Play Console hochladen (Track via PLAY_TRACK)
#
# Tag-Schema: SemVer `v<MAJOR>.<MINOR>.<PATCH>` (z.B. v0.1.0, v1.0.0).
# versionCode bleibt internes Build-Detail und steht nur in den Release-Notes.
#
# Usage:  ./release-aab.sh                # Build + Release
#         ./release-aab.sh --skip-build   # nur Release des bestehenden AAB
#
# Voraussetzungen: secrets/keystore.env (fuer Build) + secrets/forgejo.env
# (FORGEJO_BASE, FORGEJO_REPO, FORGEJO_TOKEN). Fuer Play-Console-Upload
# zusaetzlich /root/Aregoland/secrets/play-console-service-account.json
# (oder ueber PLAY_SERVICE_ACCOUNT). Siehe docs/native-app/build-pipeline.md.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$REPO_DIR/android"
SECRETS="$REPO_DIR/secrets"
KEYSTORE_ENV="$SECRETS/keystore.env"
FORGEJO_ENV="$SECRETS/forgejo.env"
AAB="$ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
GRADLE_BUILD="$ANDROID_DIR/app/build.gradle"

export PLAY_SERVICE_ACCOUNT="${PLAY_SERVICE_ACCOUNT:-/root/Aregoland/secrets/play-console-service-account.json}"
export PLAY_TRACK="${PLAY_TRACK:-internal}"
export PLAY_PACKAGE="${PLAY_PACKAGE:-eu.aregoland.app}"

# Play-Upload-Funktion + b64url-Helper sourcen (geteilte Logik mit
# release-internal.sh — siehe lib-play-upload.sh fuer Implementierungs-Details).
. "$ANDROID_DIR/lib-play-upload.sh"

SKIP_BUILD=0
[[ "${1:-}" == "--skip-build" ]] && SKIP_BUILD=1

log() { printf "[release-aab] %s\n" "$*"; }
fail() { printf "[release-aab] FEHLER: %s\n" "$*" >&2; exit 1; }

# Build (optional)
if [[ "$SKIP_BUILD" -eq 0 ]]; then
  [[ -f "$KEYSTORE_ENV" ]] || fail "Keystore-Env fehlt: $KEYSTORE_ENV"
  set -a; . "$KEYSTORE_ENV"; set +a
  log "Starte ./gradlew bundleRelease ..."
  cd "$ANDROID_DIR"
  ./gradlew bundleRelease
fi

[[ -f "$AAB" ]] || fail "AAB nicht gefunden: $AAB"

# Signatur verifizieren
log "Verifiziere AAB-Signatur via jarsigner ..."
if ! jarsigner -verify "$AAB" >/dev/null; then
  fail "AAB-Signatur ungueltig"
fi
log "Signatur OK."

# Version aus build.gradle
VERSION_NAME=$(awk -F"[\x27\"]" "/^[[:space:]]*versionName /{print \$2; exit}" "$GRADLE_BUILD")
VERSION_CODE=$(awk "/^[[:space:]]*versionCode /{print \$2; exit}" "$GRADLE_BUILD")
[[ -n "$VERSION_NAME" && -n "$VERSION_CODE" ]] || fail "versionName/versionCode nicht aus $GRADLE_BUILD ableitbar"
log "versionName=$VERSION_NAME versionCode=$VERSION_CODE"

# Hash + Groesse
SHA256=$(sha256sum "$AAB" | cut -d" " -f1)
SIZE_BYTES=$(stat -c%s "$AAB")
SIZE_HUMAN=$(numfmt --to=iec --suffix=B "$SIZE_BYTES")
log "sha256=$SHA256 size=$SIZE_HUMAN"

# Forgejo-Auth
[[ -f "$FORGEJO_ENV" ]] || fail "Forgejo-Env fehlt: $FORGEJO_ENV"
set -a; . "$FORGEJO_ENV"; set +a
: "${FORGEJO_BASE:?FORGEJO_BASE muss in $FORGEJO_ENV gesetzt sein}"
: "${FORGEJO_REPO:?FORGEJO_REPO muss in $FORGEJO_ENV gesetzt sein}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN muss in $FORGEJO_ENV gesetzt sein}"

API="$FORGEJO_BASE/api/v1/repos/$FORGEJO_REPO"
AUTH=(-H "Authorization: token $FORGEJO_TOKEN")

# Tag-Kollision: harter Fehler, kein Auto-Suffix mehr.
TAG="v${VERSION_NAME}"
CODE=$(curl -sk -o /dev/null -w "%{http_code}" "${AUTH[@]}" "$API/releases/tags/$TAG")
if [[ "$CODE" == "200" ]]; then
  fail "Tag $TAG existiert bereits — bitte versionName in android/app/build.gradle erhoehen, dann erneut bauen."
fi
log "Tag: $TAG"

# Aktueller Commit (Release zeigt auf den Code-Stand zum Build-Zeitpunkt)
cd "$REPO_DIR"
COMMIT=$(git rev-parse HEAD)

# Release-Notes
NOTES=$(cat <<NOTE
**Aregoland Android — versionName ${VERSION_NAME}, versionCode ${VERSION_CODE}**

Erste interne Testversion. Native Huelle Kotlin, OTA-Bundle-Konsument, FCM-Bruecke (FCM-Bootstrap ausstehend).

| Feld | Wert |
|------|------|
| Datei | \`app-release.aab\` |
| Groesse | ${SIZE_HUMAN} |
| SHA-256 | \`${SHA256}\` |
| Commit | \`${COMMIT}\` |
| versionCode | ${VERSION_CODE} |
NOTE
)

# Release anlegen
log "Erstelle Release ..."
PAYLOAD=$(jq -n \
  --arg tag "$TAG" \
  --arg target "$COMMIT" \
  --arg name "Aregoland Android v${VERSION_NAME}" \
  --arg body "$NOTES" \
  "{tag_name:\$tag, target_commitish:\$target, name:\$name, body:\$body, draft:false, prerelease:true}")

RESP=$(curl -sk -X POST "${AUTH[@]}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  "$API/releases")
RELEASE_ID=$(echo "$RESP" | jq -r ".id // empty")
[[ -n "$RELEASE_ID" ]] || fail "Release-Erstellung fehlgeschlagen: $RESP"
log "Release angelegt (id=$RELEASE_ID)"

# AAB hochladen
log "Lade AAB hoch ..."
UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${AAB};type=application/octet-stream" \
  "$API/releases/$RELEASE_ID/assets?name=app-release.aab")
ASSET_URL=$(echo "$UPLOAD" | jq -r ".browser_download_url // empty")
[[ -n "$ASSET_URL" ]] || fail "Asset-Upload fehlgeschlagen: $UPLOAD"

RELEASE_URL="$FORGEJO_BASE/$FORGEJO_REPO/releases/tag/$TAG"
log "Forgejo-Release fertig."
log "Release: $RELEASE_URL"
log "AAB:     $ASSET_URL"

# Play-Console-Upload (gleiche Release-Notes wie im Forgejo-Release).
# Fehler hier darf den manuellen Forgejo-Release nicht ruinieren — der ist
# schon angelegt. Daher Return-Code abfangen und nur loggen.
set +e
play_console_upload "$AAB" "$NOTES" "$VERSION_NAME"
PLAY_RC=$?
set -e
case $PLAY_RC in
  0) log "Play-Console-Upload OK." ;;
  2) log "Play-Console-Upload uebersprungen (Service-Account fehlt)." ;;
  *) log "Play-Console-Upload fehlgeschlagen (rc=$PLAY_RC) — Forgejo-Release bleibt erhalten." ;;
esac

log "Fertig."
