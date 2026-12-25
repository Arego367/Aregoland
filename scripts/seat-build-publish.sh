#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# Put the files of a seat's build check where a test device can fetch them
# itself (cover sheet 3381):
#
#   AREGOLAND_FORGEJO_ENV=<file> bash scripts/seat-build-publish.sh <run>
#                                            (build-android, on the build server)
#
# WHY. Pushing an APK from a seat to the laptop through its ssh tunnel ran at
# under 10 KB/s (3381n: 2.3 of 180 MB in 1.5 h, 5 MB not through in 10 min).
# So the device pulls: the files go up as a Forgejo pre-release
# `seat-build-<run>` (the repo is public, a download needs no token), and
# devices/install-*.ps1|sh take the run number and download them over HTTPS.
#
# Run by .forgejo/workflows/seat-build.yml's job `publish` on build-android's
# runner (2981; until then as root over ssh), from main's copy of this file. It
# only READS what build-check wrote: plain files (no links) named like the
# build's own outputs, at most 600 MB each — nothing of them is run. The token
# is release-bot's, from the file AREGOLAND_FORGEJO_ENV names (build-android's
# ~/.config/aregoland/forgejo.env); it never reaches build-check. Pre-releases
# older than 7 days go, with their tags.
#
# Prints for CC (server/seatBuild.ts):
#   [seat-build] download <file> <url>
# ────────────────────────────────────────────────────────────────────
set -uo pipefail
RUN=${1:-}
[[ "$RUN" =~ ^[0-9]+$ ]] || { echo "[seat-build] publish: no run number"; exit 2; }
ERG=/mnt/HC_Volume_106260231/build-check/check-results/$RUN
TAG="seat-build-$RUN"
MAX=$((600 * 1024 * 1024))

[ -d "$ERG" ] && [ ! -L "$ERG" ] || { echo "[seat-build] publish: run $RUN left no results folder — nothing to publish"; exit 0; }
mapfile -t DATEIEN < <(find -P "$ERG" -maxdepth 1 -type f -regextype posix-extended \
	-regex '.*/aregoland-[A-Za-z0-9._-]+\.(apk|exe|AppImage|msix|zip)' -size -"$MAX"c -printf '%f\n' | sort)
[ "${#DATEIEN[@]}" -gt 0 ] || { echo "[seat-build] publish: run $RUN built no files — nothing to publish"; exit 0; }

[ -r "${AREGOLAND_FORGEJO_ENV:-}" ] || { echo "[seat-build] publish: AREGOLAND_FORGEJO_ENV names no readable token file"; exit 2; }
set -a; . "$AREGOLAND_FORGEJO_ENV"; set +a
: "${FORGEJO_BASE:?}" "${FORGEJO_REPO:?}" "${FORGEJO_TOKEN:?}"
API="$FORGEJO_BASE/api/v1/repos/$FORGEJO_REPO"
AUTH=(-H "Authorization: token $FORGEJO_TOKEN")
CURL=(curl -sS --max-time 900 ${FORGEJO_CACERT:+--cacert "$FORGEJO_CACERT"})

# ── this run's pre-release, anew ──
alt=$("${CURL[@]}" "${AUTH[@]}" "$API/releases/tags/$TAG" | jq -r '.id // empty')
if [ -n "$alt" ]; then
	"${CURL[@]}" -X DELETE "${AUTH[@]}" "$API/releases/$alt" >/dev/null
	"${CURL[@]}" -X DELETE "${AUTH[@]}" "$API/tags/$TAG" >/dev/null
fi
BODY="Test build of a seat's build check (cover sheet 3381), run $RUN — debug, not for users, removed after 7 days. Not signed for release."
ID=$("${CURL[@]}" -X POST "${AUTH[@]}" -H 'Content-Type: application/json' \
	-d "$(jq -n --arg tag "$TAG" --arg body "$BODY" '{tag_name:$tag, target_commitish:"main", name:$tag, body:$body, draft:false, prerelease:true}')" \
	"$API/releases" | jq -r '.id // empty')
[ -n "$ID" ] || { echo "[seat-build] publish: the pre-release $TAG was not created"; exit 1; }

rc=0
for f in "${DATEIEN[@]}"; do
	url=$("${CURL[@]}" -X POST "${AUTH[@]}" -F "attachment=@$ERG/$f;type=application/octet-stream" \
		"$API/releases/$ID/assets?name=$f" | jq -r '.browser_download_url // empty')
	if [ -n "$url" ]; then echo "[seat-build] download $f $url"; else echo "[seat-build] publish: upload of $f failed"; rc=1; fi
done

# ── the old ones last: older than 7 days, with their tags ──
# Page by page (6794): the list is newest first and a week holds up to 400
# runs, so the first page alone never reached an old one. Collected before the
# first delete, which would shift the pages. The oldest 150 per run, so a
# backlog cannot hold this job; a date that does not read deletes nothing.
grenze=$(( $(date +%s) - 7 * 86400 ))
for seite in $(seq 1 100); do
	liste=$("${CURL[@]}" -f "${AUTH[@]}" "$API/releases?limit=50&page=$seite&pre-release=true") || break
	[ "$(jq 'length' <<<"$liste")" -gt 0 ] 2>/dev/null || break
	jq -r '.[] | select(.tag_name | test("^seat-build-[0-9]+$")) | "\(.id) \(.tag_name) \(.created_at)"' <<<"$liste"
done | while read -r id tag am; do
	s=$(date -d "$am" +%s 2>/dev/null) && [ -n "$am" ] && [ "$s" -lt "$grenze" ] && echo "$s $id $tag"
done | sort -n | head -n 150 | while read -r _ id tag; do
	if "${CURL[@]}" -f -X DELETE "${AUTH[@]}" "$API/releases/$id" >/dev/null && "${CURL[@]}" -f -X DELETE "${AUTH[@]}" "$API/tags/$tag" >/dev/null; then
		echo "[seat-build] publish: removed $tag (older than 7 days)"
	else
		echo "[seat-build] cleanup: $tag not removed"
	fi
done
exit $rc
