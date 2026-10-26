#!/usr/bin/env bash
# Kotlin shell for Android — build (cover sheet 2711).
#
# Builds the DEBUG APK of the test shell (applicationId eu.aregoland.app.kotlin,
# installed beside the Tauri app) and, when asked, puts it on the Forgejo
# pre-release `native-android-preview`. Nothing here touches the Tauri build:
# no file under desktop/ is written, no release keystore is read, nothing goes to
# Play, no `nativeLatest` moves.
#
# Runs on the BUILD SERVER from .forgejo/workflows/native-android.yml, inside the
# shared build lock (the web bundle goes into the shared checkout's dist/, which
# the Tauri builds use as well).
#
# Usage:  native/android/build-shell.sh             # build only
#         NATIVE_PUBLISH=1 native/android/build-shell.sh   # build + pre-release asset
#
# Env:
#   GRADLE_BIN      a gradle binary to use. Without it the newest Gradle 8
#                   distribution the Tauri build already downloaded under
#                   ~/.gradle/wrapper/dists is taken — no wrapper jar in the repo.
#   ANDROID_HOME    default /opt/android-sdk, as in desktop/android-release.sh.
#   SHELL_APK_OUT   a folder the APK is copied into (scripts/seat-build.sh, 3381).
set -euo pipefail

# The V8 compile cache belongs on the disk, not in /tmp (1481; the reason stands
# in desktop/android-release.sh).
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROJECT="${REPO_ROOT}/native/android"
SECRETS="${REPO_ROOT}/secrets"
RELEASE_TAG="native-android-preview"

log()  { printf "[native-android] %s\n" "$*"; }
fail() { printf "[native-android] ERROR: %s\n" "$*" >&2; exit 1; }

# The build runs in the SHARED checkout /root/Aregoland, which the gate lints
# and tests next. Gradle's output there (it holds a copy of the web bundle under
# app/build/…/assets) turned the gate's eslint red with 16756 errors (2711k,
# runs 15808/15814). So nothing of the build stays in the tree: the APK goes to
# a folder outside it, and the build folders go on every exit — green or red.
# eslint.config.js ignores native/**/build as a second barrier (2648cy).
OUT_DIR="$(mktemp -d -t aregoland-native-android.XXXXXX)"
cleanup_build() {
  rm -rf "${PROJECT}"/*/build "${PROJECT}/build" "${PROJECT}/.gradle" "${OUT_DIR}"
}
trap cleanup_build EXIT

# ── Tools: the same pins as the Tauri Android build (toolchain.lock) ────────
# shellcheck source=/dev/null
. "${REPO_ROOT}/toolchain.lock"
: "${ANDROID_HOME:=/opt/android-sdk}"
export ANDROID_HOME
[[ -d "${ANDROID_HOME}" ]] || fail "Android SDK missing: ${ANDROID_HOME}"
[[ -d "${ANDROID_HOME}/build-tools/${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}" ]] \
  || fail "Android build tools ${AREGOLAND_TOOLCHAIN_BUILD_TOOLS} missing under ${ANDROID_HOME}/build-tools"
if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
  export JAVA_HOME
fi
java_full="$("${JAVA_HOME}/bin/java" -version 2>&1 | sed -n 1p | sed -E 's/.*version "([^"]+)".*/\1/')"
[[ "${java_full%%.*}" == "${AREGOLAND_TOOLCHAIN_JAVA_MAJOR}" ]] \
  || fail "JDK ${AREGOLAND_TOOLCHAIN_JAVA_MAJOR} needed, found ${java_full} (JAVA_HOME=${JAVA_HOME})"

if [[ -z "${GRADLE_BIN:-}" ]]; then
  GRADLE_BIN="$(ls -d "${HOME}"/.gradle/wrapper/dists/gradle-8.*-bin/*/gradle-8.*/bin/gradle 2>/dev/null \
    | sort -V | tail -n 1 || true)"
fi
[[ -n "${GRADLE_BIN}" && -x "${GRADLE_BIN}" ]] \
  || fail "no Gradle 8 found under ~/.gradle/wrapper/dists (the Tauri Android build downloads it) — or set GRADLE_BIN"
log "Gradle: ${GRADLE_BIN} | JDK ${java_full} | SDK ${ANDROID_HOME}"

# ── Reproducible: the commit's time, not the clock (985) ────────────────────
if [[ -z "${SOURCE_DATE_EPOCH:-}" ]]; then
  SOURCE_DATE_EPOCH="$(git -C "${REPO_ROOT}" log -1 --format=%ct 2>/dev/null || true)"
fi
[[ "${SOURCE_DATE_EPOCH:-}" =~ ^[0-9]+$ ]] && export SOURCE_DATE_EPOCH || unset SOURCE_DATE_EPOCH
COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo unknown)"

# ── 1. The web bundle the shell embeds — the same step as the Tauri build ───
log "web bundle (vite build → dist/)…"
( cd "${REPO_ROOT}" && pnpm install --frozen-lockfile && pnpm exec vite build --outDir dist --emptyOutDir )

# ── 2. The APK ───────────────────────────────────────────────────────────────
# 3041n/3346: the NativeHttp guard and picker checks run first in the same Gradle call — red
# there, no APK.
# 3653d: two flavors from one source — `store` (the real app, eu.aregoland.app.kotlin)
# and `devapp` (the test app, ….test, page = dev). The store APK is checked to
# carry nothing of the test app (scripts/check-store-shell.mjs), the test APK
# the other way round.
log "checkNativeHttpGuard + checkMediaPickerChoice + assembleStoreDebug + assembleDevappDebug…"
"${GRADLE_BIN}" --no-daemon -p "${PROJECT}" :app:checkNativeHttpGuard :app:checkMediaPickerChoice assembleStoreDebug assembleDevappDebug
APK="${PROJECT}/app/build/outputs/apk/store/debug/app-store-debug.apk"
TEST_APK="${PROJECT}/app/build/outputs/apk/devapp/debug/app-devapp-debug.apk"
[[ -f "${APK}" ]] || fail "no APK at ${APK}"
[[ -f "${TEST_APK}" ]] || fail "no APK at ${TEST_APK}"
node "${REPO_ROOT}/scripts/check-store-shell.mjs" "${APK}" || fail "the store APK carries the test app (3653d)"
node "${REPO_ROOT}/scripts/check-store-shell.mjs" "${TEST_APK}" --test || fail "the test APK lacks the test app's markers (3653d)"
OUT_NAME="aregoland-kotlin-test-${COMMIT:0:12}.apk"
OUT="${OUT_DIR}/${OUT_NAME}"
cp "${APK}" "${OUT}"
SHA="$(sha256sum "${OUT}" | cut -d' ' -f1)"
log "built ${OUT_NAME} ($(du -h "${OUT}" | cut -f1), sha256 ${SHA})"
TEST_OUT_NAME="aregoland-kotlin-testapp-${COMMIT:0:12}.apk"
cp "${TEST_APK}" "${OUT_DIR}/${TEST_OUT_NAME}"
log "built ${TEST_OUT_NAME} (the test app, eu.aregoland.app.kotlin.test)"

# 3381: a seat's build check (scripts/seat-build.sh) keeps the APKs — the
# folder above is removed on exit.
if [[ -n "${SHELL_APK_OUT:-}" ]]; then
  cp "${OUT}" "${SHELL_APK_OUT}/${OUT_NAME}"
  cp "${OUT_DIR}/${TEST_OUT_NAME}" "${SHELL_APK_OUT}/${TEST_OUT_NAME}"
  log "kept in ${SHELL_APK_OUT}/${OUT_NAME} and ${TEST_OUT_NAME}"
fi

[[ "${NATIVE_PUBLISH:-0}" == "1" ]] || { log "NATIVE_PUBLISH not set — not published."; exit 0; }

# ── 3. The one pre-release asset (replaced every run, nothing piles up) ─────
# 2981: on build-android's runner the release-only token lies in its home and
# native-android.yml names it; root's checkout keeps secrets/forgejo.env.
FORGEJO_ENV="${AREGOLAND_FORGEJO_ENV:-${SECRETS}/forgejo.env}"
[[ -f "${FORGEJO_ENV}" ]] || fail "Forgejo env missing: ${FORGEJO_ENV}"
set -a; . "${FORGEJO_ENV}"; set +a
: "${FORGEJO_BASE:?}" "${FORGEJO_REPO:?}" "${FORGEJO_TOKEN:?}"
API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"
AUTH=(-H "Authorization: token ${FORGEJO_TOKEN}")

BODY="$(cat <<NOTE
**Aregoland — Kotlin-Hülle, Stufe 2 (Test, Deckblatt 2711)**

Wird NEBEN der Tauri-App installiert (\`eu.aregoland.app.kotlin\`), mit eigenem
Konto über Kopplung. Debug-signiert, kein Play-Store. Alle nativen Funktionen der
Tauri-App außer einer: kein Over-the-air-Update — es wartet auf eine Entscheidung.
Push läuft (Weckruf und Anruf an die geschlossene App). Plan:
Doku/Operations/Native-Shells.md.

| Feld | Wert |
|------|------|
| Commit | \`${COMMIT}\` |
| Datei | \`${OUT_NAME}\` |
| SHA-256 | \`${SHA}\` |
NOTE
)"

code="$(curl -sk -o /tmp/native-android-release.json -w '%{http_code}' "${AUTH[@]}" "${API}/releases/tags/${RELEASE_TAG}")"
if [[ "${code}" == "200" ]]; then
  RELEASE_ID="$(jq -r '.id // empty' /tmp/native-android-release.json)"
  curl -sk -X PATCH "${AUTH[@]}" -H 'Content-Type: application/json' \
    -d "$(jq -n --arg body "${BODY}" '{body:$body}')" "${API}/releases/${RELEASE_ID}" >/dev/null
else
  RELEASE_ID="$(curl -sk -X POST "${AUTH[@]}" -H 'Content-Type: application/json' \
    -d "$(jq -n --arg tag "${RELEASE_TAG}" --arg target "${COMMIT}" --arg body "${BODY}" \
          '{tag_name:$tag, target_commitish:$target, name:"Aregoland Kotlin-Hülle (Test)", body:$body, draft:false, prerelease:true}')" \
    "${API}/releases" | jq -r '.id // empty')"
fi
rm -f /tmp/native-android-release.json
[[ -n "${RELEASE_ID}" ]] || fail "pre-release ${RELEASE_TAG} could not be read or created"

# 3907 — upload first, then drop the older assets: a failed upload used to
# leave the pre-release empty (#1583). Forgejo answered one upload with an
# error after 11 s while the same file went through in 1 s before, so a
# failed try is retried and its status and answer are logged.
# An asset of the same name (a re-run on the same commit) goes before the upload.
ASSETS_JSON="$(curl -sk "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets")"
for aid in $(jq -r --arg n "${OUT_NAME}" '.[]? | select(.name == $n) | .id' <<<"${ASSETS_JSON}"); do
  curl -sk -X DELETE "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets/${aid}" >/dev/null
done
OLD_ASSETS="$(jq -r --arg n "${OUT_NAME}" '.[]? | select(.name != $n) | .id' <<<"${ASSETS_JSON}")"
URL=""
for attempt in 1 2 3; do
  code="$(curl -sk -X POST "${AUTH[@]}" -o /tmp/native-android-upload.json -w '%{http_code}' \
    -F "attachment=@${OUT};type=application/vnd.android.package-archive" \
    "${API}/releases/${RELEASE_ID}/assets?name=${OUT_NAME}" || true)"
  URL="$(jq -r '.browser_download_url // empty' /tmp/native-android-upload.json 2>/dev/null || true)"
  [[ -n "${URL}" ]] && break
  log "upload try ${attempt} of ${OUT_NAME}: HTTP ${code}, answer: $(head -c 300 /tmp/native-android-upload.json 2>/dev/null)"
  sleep $((attempt * 10))
done
rm -f /tmp/native-android-upload.json
[[ -n "${URL}" ]] || fail "upload of ${OUT_NAME} failed"
for aid in ${OLD_ASSETS}; do
  curl -sk -X DELETE "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets/${aid}" >/dev/null
done
log "published: ${URL}"
