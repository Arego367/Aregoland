#!/usr/bin/env bash
# Aregoland Android — Build & Release (AAB + APK).
#
# Workflow:
#   1. (optional) ./gradlew bundleRelease assembleRelease ausfuehren
#   2. Signierten AAB mit jarsigner verifizieren, APK mit apksigner (wenn verfuegbar)
#   3. versionName/versionCode aus app/build.gradle lesen
#   4. Forgejo-Release anlegen (SemVer-Tag v<versionName>)
#   5. AAB + APK als Assets hochladen, sha256 + Groesse in den Release-Notes
#   6. (optional) AAB zur Play Console hochladen (Track via PLAY_TRACK)
#
# Ein Release-Tag, beide Artifacts: Play-Upload nimmt den AAB, Sideload-Tester
# nehmen das APK aus demselben Release. Loest die alte Aufspaltung von
# release-apk.sh ab (`v<ver>-apk` Tag-Schema entfaellt). Bestehende
# `v<ver>-apk`-Tags bleiben als Historie unveraendert.
#
# Tag-Schema: SemVer `v<MAJOR>.<MINOR>.<PATCH>` (z.B. v0.1.0, v1.0.0).
# versionCode bleibt internes Build-Detail und steht nur in den Release-Notes.
#
# Usage:  ./release-aab.sh                # Build + Release
#         ./release-aab.sh --skip-build   # nur Release der bestehenden AAB/APK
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
APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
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

# Build (optional) — beide Artifacts in einem Gradle-Lauf (inkremental).
if [[ "$SKIP_BUILD" -eq 0 ]]; then
  [[ -f "$KEYSTORE_ENV" ]] || fail "Keystore-Env fehlt: $KEYSTORE_ENV"
  set -a; . "$KEYSTORE_ENV"; set +a
  log "Starte ./gradlew bundleRelease assembleRelease ..."
  cd "$ANDROID_DIR"
  ./gradlew bundleRelease assembleRelease
fi

[[ -f "$AAB" ]] || fail "AAB nicht gefunden: $AAB"
[[ -f "$APK" ]] || fail "APK nicht gefunden: $APK"

# AAB-Signatur verifizieren (jarsigner: ZIP-Signatur des Bundle-Containers).
log "Verifiziere AAB-Signatur via jarsigner ..."
if ! jarsigner -verify "$AAB" >/dev/null; then
  fail "AAB-Signatur ungueltig"
fi
log "AAB-Signatur OK."

# APK-Signatur verifizieren — apksigner ist autoritativ fuer Android, jarsigner
# nur Fallback. Wenn keins verfuegbar ist, ueberspringen statt zu failen
# (Aregoland-Server hat beide, lokale Dev-Rechner ggf. nicht).
if command -v apksigner >/dev/null 2>&1; then
  log "Verifiziere APK-Signatur via apksigner ..."
  apksigner verify "$APK" || fail "APK-Signatur ungueltig"
  log "APK-Signatur OK."
elif command -v jarsigner >/dev/null 2>&1; then
  log "apksigner nicht im PATH — fallback jarsigner ..."
  jarsigner -verify "$APK" >/dev/null || fail "APK-Signatur ungueltig"
  log "APK-Signatur OK (jarsigner-Fallback)."
else
  log "Weder apksigner noch jarsigner verfuegbar — APK-Signatur-Check uebersprungen."
fi

# Version aus build.gradle
VERSION_NAME=$(awk -F"[\x27\"]" "/^[[:space:]]*versionName /{print \$2; exit}" "$GRADLE_BUILD")
VERSION_CODE=$(awk "/^[[:space:]]*versionCode /{print \$2; exit}" "$GRADLE_BUILD")
[[ -n "$VERSION_NAME" && -n "$VERSION_CODE" ]] || fail "versionName/versionCode nicht aus $GRADLE_BUILD ableitbar"
log "versionName=$VERSION_NAME versionCode=$VERSION_CODE"

# Hashes + Groessen
AAB_SHA=$(sha256sum "$AAB" | cut -d" " -f1)
AAB_SIZE_BYTES=$(stat -c%s "$AAB")
AAB_SIZE_HUMAN=$(numfmt --to=iec --suffix=B "$AAB_SIZE_BYTES")
APK_SHA=$(sha256sum "$APK" | cut -d" " -f1)
APK_SIZE_BYTES=$(stat -c%s "$APK")
APK_SIZE_HUMAN=$(numfmt --to=iec --suffix=B "$APK_SIZE_BYTES")
log "aab sha256=$AAB_SHA size=$AAB_SIZE_HUMAN"
log "apk sha256=$APK_SHA size=$APK_SIZE_HUMAN"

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

Native Huelle Kotlin, OTA-Bundle-Konsument, FCM-Bruecke.

| Datei | Groesse | SHA-256 |
|-------|---------|---------|
| \`app-release.aab\` | ${AAB_SIZE_HUMAN} | \`${AAB_SHA}\` |
| \`app-release.apk\` | ${APK_SIZE_HUMAN} | \`${APK_SHA}\` |

| Feld | Wert |
|------|------|
| Commit | \`${COMMIT}\` |
| versionCode | ${VERSION_CODE} |

AAB ist fuer den Play Store. APK ist fuer Direkt-Installation auf Testgeraeten
(Sideload — "Installation aus unbekannten Quellen" erlauben, dann anklicken).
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

# AAB + APK hochladen
log "Lade AAB hoch ..."
AAB_UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${AAB};type=application/octet-stream" \
  "$API/releases/$RELEASE_ID/assets?name=app-release.aab")
AAB_URL=$(echo "$AAB_UPLOAD" | jq -r ".browser_download_url // empty")
[[ -n "$AAB_URL" ]] || fail "AAB-Upload fehlgeschlagen: $AAB_UPLOAD"

log "Lade APK hoch ..."
APK_UPLOAD=$(curl -sk -X POST "${AUTH[@]}" \
  -F "attachment=@${APK};type=application/vnd.android.package-archive" \
  "$API/releases/$RELEASE_ID/assets?name=app-release.apk")
APK_URL=$(echo "$APK_UPLOAD" | jq -r ".browser_download_url // empty")
[[ -n "$APK_URL" ]] || fail "APK-Upload fehlgeschlagen: $APK_UPLOAD"

RELEASE_URL="$FORGEJO_BASE/$FORGEJO_REPO/releases/tag/$TAG"
log "Forgejo-Release fertig."
log "Release: $RELEASE_URL"
log "AAB:     $AAB_URL"
log "APK:     $APK_URL"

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
