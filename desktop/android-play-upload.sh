#!/usr/bin/env bash
# Lib: Play-Console-Upload via Google Play Developer API v3 (Aufgabe 659).
#
# Sourceable — definiert play_get_access_token, play_track_highest_version_code
# und play_console_upload. Pure curl + openssl (RS256-JWT) + jq: KEIN fastlane,
# KEIN Bubblewrap, kein Google-SDK. Die Google-Play-Publishing-API ist die nötige
# Android-Vertriebsplattform (kein Wahl-Fremd-Dienst) — der Zugriffs-Code selbst
# ist Eigenbau. Die JWT-/REST-Logik ist aus der bewährten Kotlin-Ära gehoben
# (android/lib-play-upload.sh) und um eine HTTP-Status-Klassifikation
# transient↔dauerhaft ergänzt, damit der Aufrufer Retry/Abbruch sauber steuert.
#
# Env: PLAY_SERVICE_ACCOUNT (Pfad zur Service-Account-JSON), PLAY_PACKAGE,
#      PLAY_TRACK.
#
# Return-Codes (der Aufrufer entscheidet danach über Retry/Abbruch):
#   0  Erfolg
#   2  Service-Account-Datei fehlt → Aufrufer überspringt (kein Fehler)
#   3  transienter Fehler (5xx / 429 / 408 / Netz / Timeout) → erneut versuchen
#   1  dauerhafter Fehler (4xx / Rechte / Config) → SOFORT stoppen, nicht retryen

# Antwort-Body-Puffer. WICHTIG: _play_http setzt HTTP_STATUS als globale Variable.
# Würde man _play_http via `x="$(_play_http …)"` in einer Command-Substitution
# (Subshell) aufrufen, ginge die HTTP_STATUS-Zuweisung verloren (Subshell-Scope)
# und die transient↔dauerhaft-Klassifikation läse einen leeren Status. Darum
# schreibt _play_http den Body in diese Datei und wird IMMER direkt aufgerufen
# (nicht in $()); den Body holt der Aufrufer danach per _play_body aus der Datei.
_PLAY_BODY="$(mktemp)"

# curl ausführen: Body → ${_PLAY_BODY}, HTTP-Code → globale HTTP_STATUS.
# Verbindungs-/Netzfehler (curl != 0) → HTTP_STATUS=000.
_play_http() {
  local st
  st="$(curl -sS -o "${_PLAY_BODY}" -w '%{http_code}' "$@" 2>/dev/null)" || st="000"
  HTTP_STATUS="${st:-000}"
}
_play_body() { cat "${_PLAY_BODY}" 2>/dev/null; }

# base64url (RFC 7515) — Eingabe über stdin, Ausgabe über stdout.
b64url() { openssl base64 -A | tr -d '=' | tr '/+' '_-'; }

# transient? 000 (Netz), 408 (Timeout), 429 (Rate-Limit), 5xx (Server).
_play_transient() {
  local s="$1"
  [[ "${s}" == "000" || "${s}" == "408" || "${s}" == "429" ]] && return 0
  [[ "${s}" =~ ^[0-9]+$ ]] && (( s >= 500 )) && return 0
  return 1
}
# HTTP_STATUS → 3 (transient, retryen) oder 1 (dauerhaft, stoppen).
_play_rc_for_status() { _play_transient "${HTTP_STATUS:-000}" && return 3 || return 1; }

# OAuth-Access-Token holen (Service-Account-JWT, RS256, gegen oauth2.googleapis.com
# getauscht). Token auf stdout, Diagnose nach stderr — der Aufrufer fängt das
# Token per $(...) sauber ein.
play_get_access_token() {
  : "${PLAY_SERVICE_ACCOUNT:?PLAY_SERVICE_ACCOUNT muss gesetzt sein}"
  if [[ ! -f "${PLAY_SERVICE_ACCOUNT}" ]]; then
    echo "[play-upload] Service-Account fehlt: ${PLAY_SERVICE_ACCOUNT}" >&2
    return 2
  fi
  local client_email private_key
  client_email="$(jq -r '.client_email // empty' "${PLAY_SERVICE_ACCOUNT}")"
  private_key="$(jq -r '.private_key // empty' "${PLAY_SERVICE_ACCOUNT}")"
  if [[ -z "${client_email}" || -z "${private_key}" ]]; then
    echo "[play-upload] FEHLER: Service-Account-JSON unvollständig (client_email/private_key)" >&2
    return 1
  fi
  local now exp header_b64 claims_b64 signing_input signature jwt
  now="$(date +%s)"; exp="$(( now + 3600 ))"
  header_b64="$(printf '%s' '{"alg":"RS256","typ":"JWT"}' | b64url)"
  claims_b64="$(jq -nc \
    --arg iss "${client_email}" --argjson iat "${now}" --argjson exp "${exp}" \
    '{iss:$iss, scope:"https://www.googleapis.com/auth/androidpublisher", aud:"https://oauth2.googleapis.com/token", iat:$iat, exp:$exp}' \
    | b64url)"
  signing_input="${header_b64}.${claims_b64}"
  signature="$(printf '%s' "${signing_input}" \
    | openssl dgst -sha256 -sign <(printf '%s' "${private_key}") -binary \
    | b64url)"
  jwt="${signing_input}.${signature}"

  local resp token
  _play_http -X POST https://oauth2.googleapis.com/token \
    --data-urlencode 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer' \
    --data-urlencode "assertion=${jwt}"
  resp="$(_play_body)"
  token="$(echo "${resp}" | jq -r '.access_token // empty')"
  if [[ -z "${token}" ]]; then
    echo "[play-upload] FEHLER: Kein OAuth-Token (HTTP ${HTTP_STATUS}): ${resp}" >&2
    _play_rc_for_status; return $?
  fi
  printf '%s' "${token}"
}

# Höchster versionCode, der aktuell im Track liegt (über alle Releases). Zahl auf
# stdout (0 bei leerem Track), Diagnose nach stderr. Legt einen Lese-Edit an und
# verwirft ihn gleich. Return 2/1/3 wie oben, wenn schon das Token/der Edit fehlt.
play_track_highest_version_code() {
  : "${PLAY_TRACK:?PLAY_TRACK muss gesetzt sein}"
  : "${PLAY_PACKAGE:?PLAY_PACKAGE muss gesetzt sein}"
  local token; token="$(play_get_access_token)" || return $?
  local API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}"
  local AUTH=(-H "Authorization: Bearer ${token}")

  local edit_resp edit_id
  _play_http -X POST "${AUTH[@]}" -H 'Content-Length: 0' "${API}/edits"
  edit_resp="$(_play_body)"
  edit_id="$(echo "${edit_resp}" | jq -r '.id // empty')"
  if [[ -z "${edit_id}" ]]; then
    echo "[play-upload] FEHLER: Lese-Edit anlegen (HTTP ${HTTP_STATUS}): ${edit_resp}" >&2
    _play_rc_for_status; return $?
  fi
  local track_resp
  _play_http "${AUTH[@]}" "${API}/edits/${edit_id}/tracks/${PLAY_TRACK}"
  track_resp="$(_play_body)"
  curl -sS -X DELETE "${AUTH[@]}" "${API}/edits/${edit_id}" >/dev/null 2>&1 || true

  # Track ohne Releases (oder 404 leerer Track) → 0. versionCodes kommen als
  # Strings → tonumber; max über leeres Array → null → // 0.
  local highest
  highest="$(echo "${track_resp}" | jq -r '[.releases[]?.versionCodes[]? | tonumber] | max // 0' 2>/dev/null)"
  [[ "${highest}" =~ ^[0-9]+$ ]] || highest=0
  printf '%s' "${highest}"
}

# Play-Console-Upload (Google Play Developer API v3, direkter REST-Call).
# Args: $1 AAB-Pfad, $2 Release-Notes (Plain, wird auf 500 Zeichen getrimmt),
#       $3 versionName. Return-Codes wie oben.
play_console_upload() {
  local aab="$1" notes="$2" version_name="$3"
  : "${PLAY_TRACK:?PLAY_TRACK muss gesetzt sein}"
  : "${PLAY_PACKAGE:?PLAY_PACKAGE muss gesetzt sein}"
  local token; token="$(play_get_access_token)" || return $?

  local API="https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}"
  local UPLOAD="https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PLAY_PACKAGE}"
  local AUTH=(-H "Authorization: Bearer ${token}")
  echo "[play-upload] package=${PLAY_PACKAGE} track=${PLAY_TRACK} aab=${aab}"

  # 1. Edit anlegen.
  local edit_resp edit_id
  _play_http -X POST "${AUTH[@]}" -H 'Content-Length: 0' "${API}/edits"
  edit_resp="$(_play_body)"
  edit_id="$(echo "${edit_resp}" | jq -r '.id // empty')"
  if [[ -z "${edit_id}" ]]; then
    echo "[play-upload] FEHLER: Edit anlegen (HTTP ${HTTP_STATUS}): ${edit_resp}" >&2
    _play_rc_for_status; return $?
  fi
  echo "[play-upload] Edit angelegt: ${edit_id}"

  # 2. AAB hochladen (Simple-Media-Upload).
  local up_resp vc_play
  _play_http -X POST "${AUTH[@]}" \
    -H 'Content-Type: application/octet-stream' \
    --data-binary "@${aab}" \
    "${UPLOAD}/edits/${edit_id}/bundles?uploadType=media"
  up_resp="$(_play_body)"
  vc_play="$(echo "${up_resp}" | jq -r '.versionCode // empty')"
  if [[ -z "${vc_play}" || "${vc_play}" == "null" ]]; then
    echo "[play-upload] FEHLER: AAB-Upload (HTTP ${HTTP_STATUS}): ${up_resp}" >&2
    _play_rc_for_status; return $?
  fi
  echo "[play-upload] AAB hochgeladen, versionCode=${vc_play}"

  # 3. Release-Notes auf 500 Zeichen trimmen (Play-API-Limit pro Sprache).
  local notes_short="${notes}"
  [[ ${#notes_short} -gt 500 ]] && notes_short="${notes:0:497}..."

  # 4. Track aktualisieren — Release 'completed' (sofort im Track verfügbar).
  local track_payload track_resp
  track_payload="$(jq -n \
    --arg name "${version_name}" --arg notes "${notes_short}" --arg vc "${vc_play}" \
    '{releases:[{name:$name, status:"completed", versionCodes:[$vc], releaseNotes:[{language:"de-DE", text:$notes}]}]}')"
  _play_http -X PUT "${AUTH[@]}" \
    -H 'Content-Type: application/json' -d "${track_payload}" \
    "${API}/edits/${edit_id}/tracks/${PLAY_TRACK}"
  track_resp="$(_play_body)"
  if ! echo "${track_resp}" | jq -e '.track' >/dev/null 2>&1; then
    echo "[play-upload] FEHLER: Track '${PLAY_TRACK}' aktualisieren (HTTP ${HTTP_STATUS}): ${track_resp}" >&2
    _play_rc_for_status; return $?
  fi

  # 5. Edit committen.
  local commit_resp
  _play_http -X POST "${AUTH[@]}" -H 'Content-Length: 0' "${API}/edits/${edit_id}:commit"
  commit_resp="$(_play_body)"
  if ! echo "${commit_resp}" | jq -e '.id' >/dev/null 2>&1; then
    echo "[play-upload] FEHLER: Edit-Commit (HTTP ${HTTP_STATUS}): ${commit_resp}" >&2
    _play_rc_for_status; return $?
  fi

  echo "[play-upload] Veröffentlicht auf Track '${PLAY_TRACK}' (versionCode=${vc_play})"
  return 0
}
