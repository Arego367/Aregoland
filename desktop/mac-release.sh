#!/usr/bin/env bash
# The Mac download on Forgejo (cover sheet 3375, Aras 3375f: also a download
# from us) — the same place and form as the Windows and Linux releases of
# desktop/release.sh: a pre-release `macos-v<version>` with
# `Aregoland-macOS-v<version>.dmg` and its SHA256SUMS.
#
# The disk image is built, signed with Developer ID, notarized and stapled on
# the Mac (devices/mac-direct.sh, then devices/mac-notary.sh <id>); no Linux
# host can do any of that. This script only publishes it, and only the exact
# bytes the Mac job named: the SHA-256 that mac-notary printed is the second
# argument, and a file with another hash is refused.
#
# The version is `apple` in versions.json (the store build carries the same).
# A downloaded Mac app does not update itself: a new version is a new download.
#
# Usage (root on the build server, with secrets/forgejo.env):
#   desktop/mac-release.sh <path/to/Aregoland-x.y.z.dmg> <sha256>
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FORGEJO_ENV="${AREGOLAND_FORGEJO_ENV:-${REPO_ROOT}/secrets/forgejo.env}"

log() { printf "[mac-release] %s\n" "$*"; }
fail() { printf "[mac-release] ERROR: %s\n" "$*" >&2; exit 1; }
urlencode() { jq -rn --arg s "$1" '$s|@uri'; }

dmg="${1:-}"; want="${2:-}"
[[ -f "${dmg}" && "${dmg}" == *.dmg ]] || fail "first argument must be the .dmg file"
[[ "${want}" =~ ^[0-9a-f]{64}$ ]] || fail "second argument must be the SHA-256 mac-notary printed"
have=$(sha256sum "${dmg}" | cut -d' ' -f1)
[[ "${have}" == "${want}" ]] || fail "SHA-256 differs (${have}) — not the stapled image, nothing published"

version=$(jq -r '.apple // empty' "${REPO_ROOT}/versions.json")
[[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "no apple version in versions.json"
tag="macos-v${version}"
name="Aregoland-macOS-v${version}.dmg"

[[ -f "${FORGEJO_ENV}" ]] || fail "Forgejo env missing: ${FORGEJO_ENV}"
set -a; . "${FORGEJO_ENV}"; set +a
: "${FORGEJO_BASE:?}" "${FORGEJO_REPO:?}" "${FORGEJO_TOKEN:?}"
API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"
AUTH=(-H "Authorization: token ${FORGEJO_TOKEN}")
if [[ -n "${FORGEJO_CACERT:-}" ]]; then AUTH+=(--cacert "${FORGEJO_CACERT}"); fi

# A release that already stands for this version gets its files replaced,
# never doubled (Forgejo allows two assets with one name, 486ac).
existing_json=$(mktemp)
trap 'rm -f "${existing_json}" "${sums:-}"' EXIT
code=$(curl -s -o "${existing_json}" -w '%{http_code}' "${AUTH[@]}" "${API}/releases/tags/${tag}")
if [[ "${code}" == "200" ]]; then
  release_id=$(jq -r '.id // empty' "${existing_json}")
  log "release ${tag} exists (id=${release_id}) — replacing its files"
else
  notes=$(printf '%s\n\n%s\n\n%s\n' \
    "**Aregoland für macOS — v${version}**" \
    "\`${name}\` — öffnen, Aregoland in „Programme“ ziehen. Von Apple geprüft (notarisiert)." \
    "SHA-256: \`${have}\`")
  payload=$(jq -n --arg tag "${tag}" --arg name "Aregoland macOS v${version}" --arg body "${notes}" \
    '{tag_name:$tag, target_commitish:"main", name:$name, body:$body, draft:false, prerelease:true}')
  resp=$(curl -s -X POST "${AUTH[@]}" -H 'Content-Type: application/json' -d "${payload}" "${API}/releases")
  release_id=$(echo "${resp}" | jq -r '.id // empty')
  [[ -n "${release_id}" ]] || fail "creating ${tag} failed: ${resp}"
  log "release ${tag} created (id=${release_id})"
fi

assets=$(curl -s "${AUTH[@]}" "${API}/releases/${release_id}/assets")
upload() {   # $1 file, $2 asset name, $3 content type
  local aid url
  for aid in $(echo "${assets}" | jq -r --arg n "$2" '.[]? | select(.name == $n) | .id'); do
    curl -s -X DELETE "${AUTH[@]}" "${API}/releases/${release_id}/assets/${aid}" >/dev/null
  done
  url=$(curl -s -X POST "${AUTH[@]}" -F "attachment=@$1;type=$3" \
    "${API}/releases/${release_id}/assets?name=$(urlencode "$2")" | jq -r '.browser_download_url // empty')
  [[ -n "${url}" ]] || fail "upload of $2 failed"
  log "  → ${url}"
}
upload "${dmg}" "${name}" application/octet-stream
sums=$(mktemp)
printf '%s  %s\n' "${have}" "${name}" >"${sums}"
upload "${sums}" SHA256SUMS text/plain
log "done: ${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${tag}"
