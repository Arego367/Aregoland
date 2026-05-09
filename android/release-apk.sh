#!/usr/bin/env bash
# Aregoland Android — APK-Build (Sideload) + Forgejo-Release.
#
# Anders als release-aab.sh: produziert ein APK fuer Direkt-Installation auf
# Test-Geraeten (Play Store will AAB; Sideload will APK). Triggert die Forgejo-
# Action `android-apk.yml` oder kann manuell aufgerufen werden.
#
# Tag-Schema: SemVer `v<MAJOR>.<MINOR>.<PATCH>-apk` — Suffix `-apk` trennt
# Sideload-Releases vom Play-AAB-Release derselben Version.
#
# Voraussetzungen: secrets/keystore.env (gleiche Variablen wie release-aab.sh)
# und secrets/forgejo.env (FORGEJO_BASE / FORGEJO_REPO / FORGEJO_TOKEN).

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$REPO_DIR/android"
SECRETS="$REPO_DIR/secrets"
KEYSTORE_ENV="$SECRETS/keystore.env"
FORGEJO_ENV="$SECRETS/forgejo.env"
APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
GRADLE_BUILD="$ANDROID_DIR/app/build.gradle"

SKIP_BUILD=0
[[ "${1:-}" == "--skip-build" ]] && SKIP_BUILD=1

log() { printf "[release-apk] %s\n" "$*"; }
fail() { printf "[release-apk] FEHLER: %s\n" "$*" >&2; exit 1; }

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  [[ -f "$KEYSTORE_ENV" ]] || fail "Keystore-Env fehlt: $KEYSTORE_ENV"
  set -a; . "$KEYSTORE_ENV"; set +a
  log "Starte ./gradlew assembleRelease ..."
  cd "$ANDROID_DIR"
  ./gradlew assembleRelease
fi

[[ -f "$APK" ]] || fail "APK nicht gefunden: $APK"

# Signatur-Plausibilitaet (wenn apksigner verfuegbar)
if command -v apksigner >/dev/null 2>&1; then
  log "Verifiziere APK-Signatur via apksigner ..."
  apksigner verify "$APK" || fail "APK-Signatur ungueltig"
  log "Signatur OK."
else
  log "apksigner nicht im PATH — Signatur-Check uebersprungen."
fi

# Version aus build.gradle
VERSION_NAME=$(awk -F"[\x27\"]" "/^[[:space:]]*versionName /{print \$2; exit}" "$GRADLE_BUILD")
VERSION_CODE=$(awk "/^[[:space:]]*versionCode /{print \$2; exit}" "$GRADLE_BUILD")
[[ -n "$VERSION_NAME" && -n "$VERSION_CODE" ]] || fail "versionName/versionCode nicht aus $GRADLE_BUILD ableitbar"
log "versionName=$VERSION_NAME versionCode=$VERSION_CODE"

SHA256=$(sha256sum "$APK" | cut -d" " -f1)
SIZE_BYTES=$(stat -c%s "$APK")
SIZE_HUMAN=$(numfmt --to=iec --suffix=B "$SIZE_BYTES")
log "sha256=$SHA256 size=$SIZE_HUMAN"

[[ -f "$FORGEJO_ENV" ]] || fail "Forgejo-Env fehlt: $FORGEJO_ENV"
set -a; . "$FORGEJO_ENV"; set +a
: "${FORGEJO_BASE:?FORGEJO_BASE muss in $FORGEJO_ENV gesetzt sein}"
: "${FORGEJO_REPO:?FORGEJO_REPO muss in $FORGEJO_ENV gesetzt sein}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN muss in $FORGEJO_ENV gesetzt sein}"

API="$FORGEJO_BASE/api/v1/repos/$FORGEJO_REPO"
AUTH=(-H "Authorization: token $FORGEJO_TOKEN")

TAG="v${VERSION_NAME}-apk"
CODE=$(curl -sk -o /dev/null -w "%{http_code}" "${AUTH[@]}" "$API/releases/tags/$TAG")
if [[ "$CODE" == "200" ]]; then
  fail "Tag $TAG existiert bereits — bitte versionName erhoehen oder altes Release loeschen."
fi
log "Tag: $TAG"

cd "$REPO_DIR"
COMMIT=$(git rev-parse HEAD)

NOTES=$(cat <<NOTE
**Aregoland Android APK (Sideload) — versionName ${VERSION_NAME}, versionCode ${VERSION_CODE}**

Direktinstallation auf Testgeraeten (kein Play Store). Auf dem Geraet
"Installation aus unbekannten Quellen" zulassen, dann APK anklicken.

| Feld | Wert |
|------|------|
| Datei | \`app-release.apk\` |
| Groesse | ${SIZE_HUMAN} |
| SHA-256 | \`${SHA256}\` |
| Commit | \`${COMMIT}\` |
| versionCode | ${VERSION_CODE} |
NOTE
)

log "Erstelle Release ..."
PAYLOAD=$(jq -n \
  --arg tag "$TAG" \
  --arg target "$COMMIT" \
  --arg name "Aregoland Android APK v${VERSION_NAME}" \
  --arg body "$NOTES" \
  "{tag_name:\$tag, target_commitish:\$target, name:\$name, body:\$body, draft:false, prerelease:true}")

RESP=$(curl -sk -X POST "${AUTH[@]}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  "$API/releases")
RELEASE_ID=$(echo "$RESP" | jq -r ".id // empty")
[[ -n "$RELEASE_ID" ]] || fail "Release-Erstellung fehlgeschlagen: $RESP"
log "Release angelegt (id=$RELEASE_ID)"

log "Lade APK hoch ..."
UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${APK};type=application/vnd.android.package-archive" \
  "$API/releases/$RELEASE_ID/assets?name=app-release.apk")
ASSET_URL=$(echo "$UPLOAD" | jq -r ".browser_download_url // empty")
[[ -n "$ASSET_URL" ]] || fail "Asset-Upload fehlgeschlagen: $UPLOAD"

RELEASE_URL="$FORGEJO_BASE/$FORGEJO_REPO/releases/tag/$TAG"
log "Forgejo-Release fertig."
log "Release: $RELEASE_URL"
log "APK:     $ASSET_URL"
log "Fertig."
