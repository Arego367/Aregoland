#!/usr/bin/env bash
#
# THE ANDROID RELEASE TO GOOGLE PLAY — ONLY AFTER THE PHONE CHECK (Aras 4357z).
#
# 0.0.74 went from its build run straight to Play and crashed on every phone
# right after the consent screen; no script saw it, the phones did. Since 4357
# android.yml ends with the Forgejo release, the tester installs exactly that
# release's APK on the Galaxy and walks the first start, and only on the
# tester's green does CC start .forgejo/workflows/android-publish.yml, which
# runs this script: it hands THE SAME RELEASE'S signed AAB to the publisher
# door — nothing is built again, so what goes to Play is what the phone ran.
#
#   desktop/android-publish.sh android-v0.0.<n>
#
# Runs as build-android (no Play key): the AAB goes over stdin to
# `sudo -u publish-android /usr/local/sbin/aregoland-play-publish <commit>
# <versionCode> <versionName>` (Play track `internal`, then the app server's
# receiver writes the native version the update notice reads). Exit 3 of the
# door is passing; tried three times. Run again after a red: the door sees
# the track already holds the version and only hands the version on.
#
# Checks before anything leaves: the tag is a version tag, its commit is on
# main, versions.json and tauri.android.conf.json AT THAT COMMIT name the same
# version as the tag, the AAB on the release matches the release's SHA256SUMS.
set -euo pipefail
log() { printf '[android-publish] %s\n' "$*"; }
fail() { printf '[android-publish] RED — %s\n' "$*" >&2; exit 1; }

TAG="${1:-}"
[[ "$TAG" =~ ^android-v(0\.0\.[0-9]+)$ ]] || fail "not an Android version tag: '${TAG}' (android-v0.0.<n>)"
VERSION_NAME="${BASH_REMATCH[1]}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="${AREGOLAND_REPO:-$REPO_ROOT}"
PUBLISHER="${AREGOLAND_PUBLISHER:-publish-android}"
FORGEJO_BASE="${FORGEJO_BASE:-https://forgejo.aregoland.de}"
FORGEJO_REPO="${FORGEJO_REPO:-Aregoland/aregoland}"
API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"

cd "$REPO_ROOT"
timeout 300 git fetch -q origin main "+refs/tags/${TAG}:refs/tags/${TAG}" || fail "git fetch of main and ${TAG} failed"
COMMIT="$(git rev-parse --verify "${TAG}^{commit}")" || fail "tag ${TAG} has no commit"
git merge-base --is-ancestor "$COMMIT" origin/main || fail "${TAG} (${COMMIT:0:12}) is not on main — nothing published"
feld() { python3 -I -c 'import json,sys; d=json.load(sys.stdin)
for k in sys.argv[1:]: d=d.get(k, {}) if isinstance(d, dict) else {}
print(d if isinstance(d, (str, int)) else "")' "$@"; }
name_at="$(git show "${COMMIT}:versions.json" | feld android)"
[[ "$name_at" == "$VERSION_NAME" ]] || fail "versions.json at ${COMMIT:0:12} says ${name_at}, the tag says ${VERSION_NAME}"
VERSION_CODE="$(git show "${COMMIT}:desktop/src-tauri/tauri.android.conf.json" | feld bundle android versionCode)"
[[ "$VERSION_CODE" =~ ^[0-9]+$ ]] || fail "no versionCode in tauri.android.conf.json at ${COMMIT:0:12}"
log "${TAG}: commit ${COMMIT:0:12}, version ${VERSION_NAME}, versionCode ${VERSION_CODE}"

WORK="$(mktemp -d)"; trap 'rm -rf -- "${WORK:?}"' EXIT
curl -fsS -m 60 "${API}/releases/tags/${TAG}" -o "${WORK}/release.json" || fail "the Forgejo release ${TAG} is not readable"
AAB_NAME="Aregoland-Android-Play-v${VERSION_NAME}.aab"
# the newest asset of that name (a re-run replaces, a stray double never wins)
asset_url() { python3 -I -c 'import json,sys
a=[x for x in json.load(open(sys.argv[1])).get("assets") or [] if x.get("name")==sys.argv[2]]
print(max(a, key=lambda x: x.get("id", 0)).get("browser_download_url", "") if a else "")' "${WORK}/release.json" "$1"; }
AAB_URL="$(asset_url "$AAB_NAME")"; SUMS_URL="$(asset_url SHA256SUMS)"
[[ -n "$AAB_URL" ]] || fail "release ${TAG} holds no ${AAB_NAME} (pruned, or the build run did not finish)"
[[ -n "$SUMS_URL" ]] || fail "release ${TAG} holds no SHA256SUMS"
curl -fsSL -m 900 "$AAB_URL" -o "${WORK}/${AAB_NAME}" || fail "download of ${AAB_NAME} failed"
curl -fsSL -m 60 "$SUMS_URL" -o "${WORK}/SHA256SUMS" || fail "download of SHA256SUMS failed"
( cd "$WORK" && grep -F "  ${AAB_NAME}" SHA256SUMS | sha256sum -c --status ) \
  || fail "${AAB_NAME} does not match the release's SHA256SUMS — nothing published"
log "AAB ${AAB_NAME} matches SHA256SUMS ($(stat -c %s "${WORK}/${AAB_NAME}") bytes)"

rc=0
for attempt in 1 2 3; do
  rc=0
  sudo -n -u "$PUBLISHER" /usr/local/sbin/aregoland-play-publish \
    "$COMMIT" "$VERSION_CODE" "$VERSION_NAME" < "${WORK}/${AAB_NAME}" || rc=$?
  [[ "$rc" == 3 ]] || break
  log "publisher door passing error (try ${attempt}/3), waiting $((attempt*30)) s…"
  sleep $((attempt*30))
done
[[ "$rc" == 0 ]] || fail "publisher door: ${VERSION_NAME} (build ${VERSION_CODE}) not published (exit ${rc}) — its reason stands above"
log "GREEN — ${VERSION_NAME} (build ${VERSION_CODE}) on Play track internal, update notice told."
