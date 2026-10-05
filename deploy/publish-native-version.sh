#!/usr/bin/env bash
# Advertised-latest setzen — die Zahl, aus der die Android-App ihren
# Update-Hinweis baut (Deckblatt 952).
#
# WARUM ES DIESES SKRIPT GIBT. Der `/version`-Endpunkt liefert `nativeLatest`
# aus `signaling-server/data/native-version-{prod,dev}.json` — gelesen vom
# Signaling-Dienst auf dem APP-Server. Geschrieben wurde die Datei aber vom
# Release-Build, und der läuft seit dem Bau-Umzug auf dem BAU-Server, also in
# einem ganz anderen Checkout. Die Datei reiste nie hinüber: der Endpunkt
# antwortete weiter fehlerfrei, nur mit einem alten `nativeLatest`, und der
# Update-Hinweis der App feuerte nie (belegt 29.07.2026: Bau-Server 669/0.0.41,
# App-Server 666/0.0.38 — zwei Releases Rückstand, kein einziger roter Lauf).
#
# Dieses Skript ist die EINE Stelle, die das Manifest schreibt. Es läuft
#   * auf dem APP-Server, per `bash -s` über SSH aus
#     `.forgejo/workflows/android-release.yml` (der Normalweg — der
#     Release-Build schickt seine Werte hierher), und
#   * lokal aus `desktop/android-release.sh` heraus für den Checkout, in dem
#     gebaut wurde (AREGOLAND_NATIVE_VERIFY=0).
#
# Eingabe (eins von beidem):
#   NATIVE_VERSION_B64  base64 von {"nativeLatest":N,"versionName":"x","publishedAt":"…"}
#                       (base64, weil der Wert durch eine SSH-Kommandozeile muss)
#   Argumente           <versionCode> <versionName> [publishedAt]  — Hand-Reparatur:
#                       bash deploy/publish-native-version.sh 671 0.0.43
#
# Umgebung:
#   AREGOLAND_SIGNALING_DATA  Ziel-Ordner (Default /root/Aregoland/signaling-server/data)
#   AREGOLAND_NATIVE_VERIFY   1 = danach gegenlesen (Default), 0 = nur schreiben
set -euo pipefail

DATA_DIR="${AREGOLAND_SIGNALING_DATA:-/root/Aregoland/signaling-server/data}"
VERIFY="${AREGOLAND_NATIVE_VERIFY:-1}"
PUBLIC_URL="${AREGOLAND_VERSION_URL:-https://app.aregoland.eu/version}"

log()  { printf "[advertised-latest] %s\n" "$*"; }
fail() { printf "[advertised-latest] FEHLER: %s\n" "$*" >&2; exit 1; }

# ── Eingabe einlesen ─────────────────────────────────────────────────────────
if [[ -n "${NATIVE_VERSION_B64:-}" ]]; then
  PAYLOAD="$(printf '%s' "${NATIVE_VERSION_B64}" | base64 -d)" \
    || fail "NATIVE_VERSION_B64 ist kein gültiges base64"
elif [[ $# -ge 2 ]]; then
  PAYLOAD="$(jq -n --argjson vc "$1" --arg vname "$2" \
    --arg now "${3:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}" \
    '{nativeLatest:$vc, versionName:$vname, publishedAt:$now}')"
else
  fail "keine Eingabe — NATIVE_VERSION_B64 setzen oder <versionCode> <versionName> übergeben"
fi

VC="$(jq -r '.nativeLatest // empty' <<<"${PAYLOAD}" 2>/dev/null || true)"
VNAME="$(jq -r '.versionName // empty' <<<"${PAYLOAD}" 2>/dev/null || true)"
PUBLISHED="$(jq -r '.publishedAt // empty' <<<"${PAYLOAD}" 2>/dev/null || true)"

[[ "${VC}" =~ ^[0-9]+$ ]] || fail "nativeLatest fehlt oder ist keine ganze Zahl: '${VC}'"
[[ -n "${VNAME}" ]]      || fail "versionName fehlt"
[[ -n "${PUBLISHED}" ]]  || fail "publishedAt fehlt"

# Kein `mkdir -p`: der Ordner ist das Daten-Volume des Signaling-Containers
# (Bind-Mount auf /home/node/app/data). Fehlt er, stimmt der Pfad nicht — dann
# soll das auffallen und nicht still ein toter Ordner danebenstehen, in den wir
# ab jetzt jeden Release schreiben.
[[ -d "${DATA_DIR}" ]] || fail "Daten-Ordner ${DATA_DIR} existiert nicht — falscher Host oder falscher Pfad?"

log "setze nativeLatest=${VC} (${VNAME}, veröffentlicht ${PUBLISHED}) in ${DATA_DIR}"

# ── Schreiben: beide Channels, atomar, Hart-Stichtag bleibt stehen ───────────
# 2650p: dev has its own data folder on the app server since the split — its
# file goes there. Where that folder does not exist (the build server's local
# hand-over, android-release.sh) both stay in DATA_DIR as before.
DEV_DATA_DIR="${AREGOLAND_DEV_SIGNALING_DATA:-/srv/aregoland-dev/signaling-data}"
[[ -d "${DEV_DATA_DIR}" ]] || DEV_DATA_DIR="${DATA_DIR}"
for id in prod dev; do
  ziel_dir="${DATA_DIR}"; [[ "${id}" == dev ]] && ziel_dir="${DEV_DATA_DIR}"
  f="${ziel_dir}/native-version-${id}.json"
  old_vc="$(jq -r '.nativeLatest // empty' "${f}" 2>/dev/null || true)"

  # Nur vorwärts. Ein Re-Run eines ALTEN Tags (oder zwei Releases, die sich
  # überholen) darf den angekündigten Stand nicht zurückdrehen — sonst
  # verschwindet der Update-Hinweis für alle, die schon die neuere Hülle haben.
  if [[ "${old_vc}" =~ ^[0-9]+$ ]] && (( old_vc > VC )); then
    log "  $(basename "${f}"): übersprungen — dort steht bereits ${old_vc} (> ${VC})"
    continue
  fi

  # Der Pflicht-Update-Stichtag wird von Hand gesetzt und lebt HIER, auf dem
  # Ziel-Host. Er darf durch einen Release nicht verlorengehen — deshalb wird er
  # aus der Ziel-Datei gelesen, nicht aus der Übergabe mitgeschickt.
  #
  # 2941j: …und er gehört zu dem Build, für den er gesetzt wurde
  # (`nativeHardRequiredCode`). Ohne diese Zahl galt ein abgelaufener Stichtag
  # nach dem NÄCHSTEN Release sofort für den neuen Build: jede ältere Hülle war
  # vom ersten Moment an hart gesperrt, ohne Frist. Fehlt die Zahl (Stichtag von
  # Hand ohne sie gesetzt), war es der Build, der bis jetzt angekündigt war.
  keep="$(jq -r '.nativeHardRequiredAfter // empty' "${f}" 2>/dev/null || true)"
  keep_code="$(jq -r '.nativeHardRequiredCode // empty' "${f}" 2>/dev/null || true)"
  if [[ -n "${keep}" && ! "${keep_code}" =~ ^[0-9]+$ ]]; then
    if [[ "${old_vc}" =~ ^[0-9]+$ ]]; then keep_code="${old_vc}"; else keep_code="${VC}"; fi
  fi
  [[ -n "${keep}" ]] || keep_code=""

  # Temp-Datei im ZIEL-Verzeichnis: mv wird damit ein atomarer rename (der
  # Signaling-Container liest die Datei pro /version-Request frisch).
  tmp="$(mktemp "${ziel_dir}/.native-version.XXXXXX")"
  jq -n --argjson vc "${VC}" --arg vname "${VNAME}" --arg now "${PUBLISHED}" --arg keep "${keep}" --arg keepcode "${keep_code}" \
    '{nativeLatest:$vc, versionName:$vname, publishedAt:$now}
     + (if $keep == "" then {} else {nativeHardRequiredAfter:$keep, nativeHardRequiredCode:($keepcode|tonumber)} end)' > "${tmp}"
  # mktemp erzeugt 0600 — der Signaling-Container läuft als Nutzer `node`; ohne
  # Welt-Leserecht bliebe /version auf nativeLatest:null hängen.
  chmod 644 "${tmp}"
  mv "${tmp}" "${f}"
  log "  $(basename "${f}") → nativeLatest=${VC} (${VNAME})$([[ -n "${keep}" ]] && echo ", nativeHardRequiredAfter=${keep} für Build ${keep_code} behalten")"
done

[[ "${VERIFY}" == "1" ]] || { log "fertig (Gegenlesen abgeschaltet)."; exit 0; }

# ── Gegenlesen: was die App wirklich bekommt ─────────────────────────────────
# Genau das war die Lücke — geschrieben wurde immer, nur nicht dort, wo gelesen
# wird. Also nach dem Schreiben den echten Endpunkt fragen. `>=`, weil ein
# höherer Stand oben bewusst stehen bleibt.
check_endpoint() {
  local label="$1" url="$2" got=""
  for attempt in 1 2 3; do
    got="$(curl -sk --max-time 10 "${url}" | jq -r '.nativeLatest // empty' 2>/dev/null || true)"
    [[ "${got}" =~ ^[0-9]+$ ]] && (( got >= VC )) && { log "  ✓ ${label}: nativeLatest=${got}"; return 0; }
    [[ ${attempt} -lt 3 ]] && sleep 2
  done
  fail "${label} (${url}) meldet nativeLatest='${got}', erwartet ≥ ${VC} — der Update-Hinweis der App bleibt tot."
}

log "gegenlesen…"
check_endpoint "signaling-prod (127.0.0.1:3001)" "http://127.0.0.1:3001/version"
check_endpoint "signaling-dev (127.0.0.1:3002)"  "http://127.0.0.1:3002/version"
# Öffentlicher Weg: prüft zusätzlich, dass nginx /version durchreicht — das ist
# die Adresse, die die Handy-App wirklich abfragt.
check_endpoint "app.aregoland.eu"                "${PUBLIC_URL}"
log "fertig — der Update-Hinweis der App steht auf mindestens Build ${VC} (${VNAME})."
