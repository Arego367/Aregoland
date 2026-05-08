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

PLAY_SERVICE_ACCOUNT="${PLAY_SERVICE_ACCOUNT:-/root/Aregoland/secrets/play-console-service-account.json}"
PLAY_TRACK="${PLAY_TRACK:-internal}"
PLAY_PACKAGE="${PLAY_PACKAGE:-eu.aregoland.app}"

SKIP_BUILD=0
[[ "${1:-}" == "--skip-build" ]] && SKIP_BUILD=1

log() { printf "[release-aab] %s\n" "$*"; }
fail() { printf "[release-aab] FEHLER: %s\n" "$*" >&2; exit 1; }

# base64url-Kodierung (RFC 7515) — Eingabe ueber stdin, Ausgabe ueber stdout.
b64url() { openssl base64 -A | tr -d '=' | tr '/+' '_-'; }

# Play-Console-Upload (Google Play Developer API v3, direkter REST-Call).
# Args: $1 = AAB-Pfad, $2 = Release-Notes (Plain), $3 = versionName
# Skipped wenn Service-Account-JSON fehlt (Build laeuft trotzdem durch).
play_console_upload() {
  local aab="$1"
  local notes="$2"
  local version_name="$3"
  local warn="[release-aab] Play-Console-Upload uebersprungen:"

  if [[ ! -f "$PLAY_SERVICE_ACCOUNT" ]]; then
    log "Play-Console-Upload deaktiviert (kein Service-Account: $PLAY_SERVICE_ACCOUNT)"
    return 0
  fi

  log "Play-Console-Upload: package=$PLAY_PACKAGE track=$PLAY_TRACK"

  local client_email private_key
  client_email=$(jq -r '.client_email' "$PLAY_SERVICE_ACCOUNT")
  private_key=$(jq -r '.private_key' "$PLAY_SERVICE_ACCOUNT")
  if [[ -z "$client_email" || -z "$private_key" ]]; then
    log "$warn Service-Account-JSON unvollstaendig (client_email/private_key)"
    return 0
  fi

  # JWT bauen (RS256, 1 h Gueltigkeit) und gegen OAuth-Token tauschen.
  local now exp header_b64 claims_b64 signing_input signature jwt
  now=$(date +%s)
  exp=$((now + 3600))
  header_b64=$(printf '%s' '{"alg":"RS256","typ":"JWT"}' | b64url)
  claims_b64=$(jq -nc \
    --arg iss "$client_email" \
    --argjson iat "$now" \
    --argjson exp "$exp" \
    '{iss:$iss, scope:"https://www.googleapis.com/auth/androidpublisher", aud:"https://oauth2.googleapis.com/token", iat:$iat, exp:$exp}' \
    | b64url)
  signing_input="${header_b64}.${claims_b64}"
  signature=$(printf '%s' "$signing_input" \
    | openssl dgst -sha256 -sign <(printf '%s' "$private_key") -binary \
    | b64url)
  jwt="${signing_input}.${signature}"

  local token_resp access_token
  token_resp=$(curl -sS -X POST https://oauth2.googleapis.com/token \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer" \
    --data-urlencode "assertion=${jwt}")
  access_token=$(echo "$token_resp" | jq -r '.access_token // empty')
  if [[ -z "$access_token" ]]; then
    log "$warn Kein OAuth-Token von Google: $token_resp"
    return 0
  fi

  local API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PLAY_PACKAGE"
  local UPLOAD="https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PLAY_PACKAGE"
  local AUTH=(-H "Authorization: Bearer $access_token")

  # 1. Edit anlegen
  local edit_resp edit_id
  edit_resp=$(curl -sS -X POST "${AUTH[@]}" -H "Content-Length: 0" "$API/edits")
  edit_id=$(echo "$edit_resp" | jq -r '.id // empty')
  if [[ -z "$edit_id" ]]; then
    log "$warn Edit anlegen fehlgeschlagen: $edit_resp"
    return 0
  fi
  log "Play-Edit angelegt: $edit_id"

  # 2. AAB hochladen (Simple-Media-Upload)
  local upload_resp version_code_play
  upload_resp=$(curl -sS -X POST "${AUTH[@]}" \
    -H "Content-Type: application/octet-stream" \
    --data-binary "@$aab" \
    "$UPLOAD/edits/$edit_id/bundles?uploadType=media")
  version_code_play=$(echo "$upload_resp" | jq -r '.versionCode // empty')
  if [[ -z "$version_code_play" || "$version_code_play" == "null" ]]; then
    log "$warn AAB-Upload fehlgeschlagen: $upload_resp"
    return 0
  fi
  log "AAB hochgeladen, Play-versionCode=$version_code_play"

  # 3. Release-Notes auf 500 Zeichen pro Sprache trimmen (Play-API-Limit).
  local notes_short
  if [[ ${#notes} -gt 500 ]]; then
    notes_short="${notes:0:497}..."
  else
    notes_short="$notes"
  fi

  # 4. Track aktualisieren — Release auf 'completed' (sofort verfuegbar im Track).
  local track_payload track_resp
  track_payload=$(jq -n \
    --arg name "$version_name" \
    --arg notes "$notes_short" \
    --arg vc "$version_code_play" \
    '{releases:[{name:$name, status:"completed", versionCodes:[$vc], releaseNotes:[{language:"de-DE", text:$notes}]}]}')
  track_resp=$(curl -sS -X PUT "${AUTH[@]}" \
    -H "Content-Type: application/json" \
    -d "$track_payload" \
    "$API/edits/$edit_id/tracks/$PLAY_TRACK")
  if ! echo "$track_resp" | jq -e '.track' >/dev/null 2>&1; then
    log "$warn Track '$PLAY_TRACK' aktualisieren fehlgeschlagen: $track_resp"
    return 0
  fi

  # 5. Edit committen
  local commit_resp
  commit_resp=$(curl -sS -X POST "${AUTH[@]}" -H "Content-Length: 0" "$API/edits/$edit_id:commit")
  if ! echo "$commit_resp" | jq -e '.id' >/dev/null 2>&1; then
    log "$warn Edit-Commit fehlgeschlagen: $commit_resp"
    return 0
  fi

  log "Play-Console: Release auf Track '$PLAY_TRACK' veroeffentlicht (versionCode=$version_code_play)"
}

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
play_console_upload "$AAB" "$NOTES" "$VERSION_NAME"

log "Fertig."
