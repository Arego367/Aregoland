#!/usr/bin/env bash
# Lib: Play-Console-Upload via Google Play Developer API v3.
#
# Sourceable — definiert `play_get_access_token`, `play_track_highest_version_code`,
# `play_console_upload` und Helper `b64url`.
# Nimmt Konfiguration aus den Env-Vars PLAY_SERVICE_ACCOUNT, PLAY_TRACK, PLAY_PACKAGE.
# Funktioniert ohne fastlane/Bubblewrap-Wrapper: direkter REST-Call mit curl,
# JWT-Signatur via openssl (RS256), JSON via jq.
#
# Geteilte Logik zwischen `release-aab.sh` (manuelles Release mit Forgejo)
# und `release-internal.sh` (CI-Internal-Track-Build ohne Forgejo).

# base64url-Kodierung (RFC 7515) — Eingabe ueber stdin, Ausgabe ueber stdout.
b64url() { openssl base64 -A | tr -d '=' | tr '/+' '_-'; }

# OAuth-Access-Token fuer die Google Play Developer API holen (Service-Account-
# JWT, RS256, gegen oauth2.googleapis.com getauscht). Echo des Tokens auf stdout
# — saemtliche Diagnose-Meldungen gehen nach stderr, damit der Aufrufer das
# Token sauber per $(...) einfangen kann.
# Erwartet PLAY_SERVICE_ACCOUNT (Pfad zur Service-Account-JSON).
# return 2: Service-Account-Datei fehlt (der Aufrufer entscheidet, ob Fehler).
# return 1: JSON unvollstaendig oder Token-Tausch fehlgeschlagen.
play_get_access_token() {
  local warn="[play-upload] FEHLER:"
  : "${PLAY_SERVICE_ACCOUNT:?PLAY_SERVICE_ACCOUNT muss gesetzt sein}"

  if [[ ! -f "$PLAY_SERVICE_ACCOUNT" ]]; then
    echo "[play-upload] Service-Account fehlt: $PLAY_SERVICE_ACCOUNT — Upload uebersprungen." >&2
    return 2
  fi

  local client_email private_key
  client_email=$(jq -r '.client_email' "$PLAY_SERVICE_ACCOUNT")
  private_key=$(jq -r '.private_key' "$PLAY_SERVICE_ACCOUNT")
  if [[ -z "$client_email" || -z "$private_key" || "$client_email" == "null" ]]; then
    echo "$warn Service-Account-JSON unvollstaendig (client_email/private_key)" >&2
    return 1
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
    echo "$warn Kein OAuth-Token von Google: $token_resp" >&2
    return 1
  fi
  printf '%s' "$access_token"
}

# Hoechsten versionCode ermitteln, der aktuell im Track liegt (ueber alle
# Releases). Echo der Zahl auf stdout (0 wenn der Track leer ist) — Diagnose
# nach stderr. Legt dafuer einen Lese-Edit an und verwirft ihn gleich wieder.
# Erwartet PLAY_SERVICE_ACCOUNT, PLAY_TRACK, PLAY_PACKAGE.
# return 2: Service-Account fehlt. return 1: API-Fehler.
play_track_highest_version_code() {
  local warn="[play-upload] FEHLER:"
  : "${PLAY_TRACK:?PLAY_TRACK muss gesetzt sein}"
  : "${PLAY_PACKAGE:?PLAY_PACKAGE muss gesetzt sein}"

  local access_token
  access_token=$(play_get_access_token) || return $?

  local API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PLAY_PACKAGE"
  local AUTH=(-H "Authorization: Bearer $access_token")

  local edit_resp edit_id
  edit_resp=$(curl -sS -X POST "${AUTH[@]}" -H "Content-Length: 0" "$API/edits")
  edit_id=$(echo "$edit_resp" | jq -r '.id // empty')
  if [[ -z "$edit_id" ]]; then
    echo "$warn Lese-Edit anlegen fehlgeschlagen: $edit_resp" >&2
    return 1
  fi

  local track_resp
  track_resp=$(curl -sS "${AUTH[@]}" "$API/edits/$edit_id/tracks/$PLAY_TRACK")
  # Lese-Edit wieder verwerfen — wir wollten nur den aktuellen Track-Stand.
  curl -sS -X DELETE "${AUTH[@]}" "$API/edits/$edit_id" >/dev/null 2>&1 || true

  # Track ohne Releases (oder 404 bei leerem Track) → 0. versionCodes liefert
  # die API als Strings → tonumber. max ueber leeres Array ist null → // 0.
  local highest
  highest=$(echo "$track_resp" | jq -r '[.releases[]?.versionCodes[]? | tonumber] | max // 0' 2>/dev/null)
  [[ "$highest" =~ ^[0-9]+$ ]] || highest=0
  printf '%s' "$highest"
}

# Play-Console-Upload (Google Play Developer API v3, direkter REST-Call).
# Args: $1 = AAB-Pfad, $2 = Release-Notes (Plain), $3 = versionName
# Defaults: PLAY_SERVICE_ACCOUNT, PLAY_TRACK, PLAY_PACKAGE muessen vom Aufrufer
# gesetzt sein. return 2: Service-Account fehlt (Aufrufer entscheidet, ob das ein
# Fehler ist). return 1: API-/Permission-Fehler (CI wird rot). return 0: Release
# veroeffentlicht.
play_console_upload() {
  local aab="$1"
  local notes="$2"
  local version_name="$3"
  local warn="[play-upload] FEHLER:"

  : "${PLAY_TRACK:?PLAY_TRACK muss gesetzt sein}"
  : "${PLAY_PACKAGE:?PLAY_PACKAGE muss gesetzt sein}"

  local access_token
  access_token=$(play_get_access_token) || return $?

  echo "[play-upload] package=$PLAY_PACKAGE track=$PLAY_TRACK aab=$aab"

  local API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PLAY_PACKAGE"
  local UPLOAD="https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PLAY_PACKAGE"
  local AUTH=(-H "Authorization: Bearer $access_token")

  # 1. Edit anlegen
  local edit_resp edit_id
  edit_resp=$(curl -sS -X POST "${AUTH[@]}" -H "Content-Length: 0" "$API/edits")
  edit_id=$(echo "$edit_resp" | jq -r '.id // empty')
  if [[ -z "$edit_id" ]]; then
    echo "$warn Edit anlegen fehlgeschlagen: $edit_resp"
    return 1
  fi
  echo "[play-upload] Edit angelegt: $edit_id"

  # 2. AAB hochladen (Simple-Media-Upload)
  local upload_resp version_code_play
  upload_resp=$(curl -sS -X POST "${AUTH[@]}" \
    -H "Content-Type: application/octet-stream" \
    --data-binary "@$aab" \
    "$UPLOAD/edits/$edit_id/bundles?uploadType=media")
  version_code_play=$(echo "$upload_resp" | jq -r '.versionCode // empty')
  if [[ -z "$version_code_play" || "$version_code_play" == "null" ]]; then
    echo "$warn AAB-Upload fehlgeschlagen: $upload_resp"
    return 1
  fi
  echo "[play-upload] AAB hochgeladen, versionCode=$version_code_play"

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
    echo "$warn Track '$PLAY_TRACK' aktualisieren fehlgeschlagen: $track_resp"
    return 1
  fi

  # 5. Edit committen
  local commit_resp
  commit_resp=$(curl -sS -X POST "${AUTH[@]}" -H "Content-Length: 0" "$API/edits/$edit_id:commit")
  if ! echo "$commit_resp" | jq -e '.id' >/dev/null 2>&1; then
    echo "$warn Edit-Commit fehlgeschlagen: $commit_resp"
    return 1
  fi

  echo "[play-upload] Release auf Track '$PLAY_TRACK' veroeffentlicht (versionCode=$version_code_play)"
  return 0
}
