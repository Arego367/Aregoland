#!/usr/bin/env bash
# The native Android app — check build (cover sheet 4075, card 0 App Module.md 0.135).
#
# The core for the phone ABIs (NDK, cover 4076b), Android lint (accessibility rules
# as errors) and the debug APK (the JVM tests and the gallery went with 6091,
# Aras Q1449/Q1513). Everything lands in ONE zip,
# aregoland-android-native-<commit>.zip: lint.txt, the APK. The debug APK carries
# eu.aregoland.app.native (6147ap) and installs beside the Tauri apps; `install-apk
# <run>` unpacks it from this zip when a run has no loose APK.
#
# Usage:  native/android-app/build-app.sh <out-dir>
# Run by scripts/seat-build.sh (kind android-native) on the build server, no root.
#
# Env:
#   GRADLE_BIN    a Gradle ≥ 8.13 (AGP 8.11's floor). Without it the newest such one
#                 under ~/.gradle/wrapper/dists is taken, else Gradle 8.14.3 is
#                 downloaded once into ~/.cache/aregoland-gradle, checked by SHA-256.
#   ANDROID_HOME  default /opt/android-sdk; needs platforms/android-36, build-tools 35.0.0.
#   AREGOLAND_WEBRTC_AAR  the self-built libwebrtc (6147); default the build
#                 server's cache /mnt/HC_Volume_106260231/cache/libwebrtc-android/current.
set -euo pipefail

OUT=${1:?usage: native/android-app/build-app.sh <out-dir>}
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROJECT="${REPO_ROOT}/native/android-app"
log()  { printf "[android-native] %s\n" "$*"; }
fail() { printf "[android-native] ERROR: %s\n" "$*" >&2; exit 1; }

# As build-shell.sh: nothing of the build stays in the checkout the next job reads.
cleanup_build() { rm -rf "${PROJECT}/app/build" "${PROJECT}/build" "${PROJECT}/.gradle" "${PROJECT}/.kotlin"; }
trap cleanup_build EXIT

# shellcheck source=/dev/null
. "${REPO_ROOT}/toolchain.lock"
: "${ANDROID_HOME:=/opt/android-sdk}"
export ANDROID_HOME
[[ -d "${ANDROID_HOME}/platforms/android-36" ]] || fail "Android platform 36 missing under ${ANDROID_HOME}/platforms"
if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
  export JAVA_HOME
fi
java_full="$("${JAVA_HOME}/bin/java" -version 2>&1 | sed -n 1p | sed -E 's/.*version "([^"]+)".*/\1/')"
[[ "${java_full%%.*}" == "${AREGOLAND_TOOLCHAIN_JAVA_MAJOR}" ]] \
  || fail "JDK ${AREGOLAND_TOOLCHAIN_JAVA_MAJOR} needed, found ${java_full}"

# ── Gradle ≥ 8.13 ────────────────────────────────────────────────────────────
GRADLE_PIN=8.14.3
GRADLE_SHA=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531
new_enough() { [[ "$(printf '%s\n8.13\n' "$1" | sort -V | sed -n 1p)" == "8.13" ]]; }
if [[ -z "${GRADLE_BIN:-}" ]]; then
  for g in $(ls -d "${HOME}"/.gradle/wrapper/dists/gradle-8.*-bin/*/gradle-8.*/bin/gradle 2>/dev/null | sort -V -r); do
    v="$(sed -E 's|.*/gradle-([0-9.]+)/bin/gradle$|\1|' <<<"$g")"
    if new_enough "$v"; then GRADLE_BIN="$g"; break; fi
  done
fi
if [[ -z "${GRADLE_BIN:-}" ]]; then
  CACHE="${HOME}/.cache/aregoland-gradle"
  GRADLE_BIN="${CACHE}/gradle-${GRADLE_PIN}/bin/gradle"
  if [[ ! -x "${GRADLE_BIN}" ]]; then
    mkdir -p "${CACHE}"
    log "downloading Gradle ${GRADLE_PIN}…"
    curl -sSfL -o "${CACHE}/gradle.zip" "https://services.gradle.org/distributions/gradle-${GRADLE_PIN}-bin.zip"
    echo "${GRADLE_SHA}  ${CACHE}/gradle.zip" | sha256sum -c --quiet || fail "Gradle ${GRADLE_PIN} download does not match its SHA-256"
    ( cd "${CACHE}" && python3 -c "import zipfile; zipfile.ZipFile('gradle.zip').extractall('.')" && chmod +x "gradle-${GRADLE_PIN}/bin/gradle" && rm gradle.zip )
  fi
fi
log "Gradle: ${GRADLE_BIN} | JDK ${java_full} | SDK ${ANDROID_HOME}"

# ── The words and the glyphs: generated from the 27 locale files and the Lucide
# icons `src` imports, never committed (card 0.131, glyphs since 6217). Tokens
# and content likewise (6303); doors written fresh before the core is compiled,
# because core/build.rs reads them and nothing compares the committed copy. Glyphs
# before strings: the android refs check needs both. gen-locales first: the
# strings part imports src/i18n/locales.generated.ts, which a fresh checkout
# does not have (seat build run 14719 was red on it). ─
( cd "${REPO_ROOT}" && pnpm install --frozen-lockfile && pnpm exec tsx scripts/gen-locales.ts && pnpm exec tsx scripts/native-shared/run.ts --write glyphs strings manual tokens content doors )

# ── The core (cover 4076b, card 0.133/0.135) ─────────────────────────────────
# libaregoland_core.so for the two phone ABIs the app ships (arm64-v8a: the
# phones; x86_64: the emulators), cross-compiled with the NDK of toolchain.lock
# at the app's minSdk, 16 KB pages (Android 15 devices refuse 4 KB-aligned
# libraries). Profile `native` of core/Cargo.toml: the release profile (size,
# LTO, stripped) with `panic = "unwind"`, so a core panic comes back to the
# app as a fault and a fresh model instead of ending the process (6409).
: "${NDK_HOME:=${ANDROID_HOME}/ndk/${AREGOLAND_TOOLCHAIN_NDK}}"
[[ -d "${NDK_HOME}" ]] || fail "Android NDK ${AREGOLAND_TOOLCHAIN_NDK} missing: ${NDK_HOME}"
NDK_BIN="${NDK_HOME}/toolchains/llvm/prebuilt/linux-x86_64/bin"
MIN_SDK=24
CORE_TARGET_DIR="$( (cd "${REPO_ROOT}/core" && cargo metadata --format-version 1 --no-deps --locked) | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"
export AREGOLAND_CORE_JNILIBS="${PROJECT}/app/build/generated/aregoland/jniLibs"
rm -rf "${AREGOLAND_CORE_JNILIBS}"
for pair in arm64-v8a:aarch64-linux-android x86_64:x86_64-linux-android; do
  abi="${pair%%:*}"; triple="${pair#*:}"
  up="$(tr 'a-z-' 'A-Z_' <<<"${triple}")"; low="${triple//-/_}"
  clang="${NDK_BIN}/${triple}${MIN_SDK}-clang"
  [[ -x "${clang}" ]] || fail "no ${clang}"
  log "core for ${abi} (${triple})…"
  env "CC_${low}=${clang}" "AR_${low}=${NDK_BIN}/llvm-ar" \
      "CARGO_TARGET_${up}_LINKER=${clang}" \
      "CARGO_TARGET_${up}_RUSTFLAGS=-C link-arg=-Wl,-z,max-page-size=16384" \
      cargo build --manifest-path "${REPO_ROOT}/core/Cargo.toml" --locked --profile native --lib --target "${triple}" \
    || fail "the core does not build for ${triple}"
  mkdir -p "${AREGOLAND_CORE_JNILIBS}/${abi}"
  cp "${CORE_TARGET_DIR}/${triple}/native/libaregoland_core.so" "${AREGOLAND_CORE_JNILIBS}/${abi}/"
done

# ── The third-party list for „Lizenzen" (6097an, card 2.3.11) ─────────────────
# The core's crates for the phone target with their licence files; the Gradle
# task writeLicences adds the Android libraries and writes the app's list.
export AREGOLAND_CORE_LICENCES="${PROJECT}/app/build/generated/aregoland/core-licences.json"
( cd "${REPO_ROOT}/core" && cargo metadata --format-version 1 --locked --filter-platform aarch64-linux-android ) \
  | python3 "${PROJECT}/crate-licences.py" "${AREGOLAND_CORE_LICENCES}" \
  || fail "the core's crate list for the licences does not build"
export AREGOLAND_COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || true)"

# ── libwebrtc, self-built (6147, Aras Q1538, card 0.135) ─────────────────────
# The AAR the button webrtc-build left in the build server's cache (`current`,
# moved only after a complete, checked build); never committed.
: "${AREGOLAND_WEBRTC_AAR:=/mnt/HC_Volume_106260231/cache/libwebrtc-android/current/libwebrtc.aar}"
[[ -f "${AREGOLAND_WEBRTC_AAR}" ]] || fail "no libwebrtc.aar at ${AREGOLAND_WEBRTC_AAR} — press webrtc-build (kz-knopf) on the build server"
export AREGOLAND_WEBRTC_AAR
log "libwebrtc: $(sed -n 's/^commit: //p' "$(dirname "${AREGOLAND_WEBRTC_AAR}")/BUILD.txt" 2>/dev/null | cut -c1-12)"

# ── Lint and the APK (the JVM tests and the gallery went with 6091) ─────────
rc=0
"${GRADLE_BIN}" --no-daemon --console=plain -p "${PROJECT}" :app:lintDebug :app:assembleDebug || rc=$?

COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo unknown)"
PACK="$(mktemp -d)"
mkdir -p "${PACK}/aregoland-android-native"
P="${PACK}/aregoland-android-native"
[[ -f "${PROJECT}/app/build/reports/lint.txt" ]] && cp "${PROJECT}/app/build/reports/lint.txt" "${P}/lint.txt"
APK="${PROJECT}/app/build/outputs/apk/debug/app-debug.apk"
[[ -f "${APK}" ]] && cp "${APK}" "${P}/aregoland-native-debug-${COMMIT:0:12}.apk"
printf 'commit %s\nbuilt %s\n' "${COMMIT}" "$(date -u +%FT%TZ)" > "${P}/BUILD.txt"
ZIP="${OUT}/aregoland-android-native-${COMMIT:0:12}.zip"
( cd "${PACK}" && python3 -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', '.', 'aregoland-android-native')" "${ZIP%.zip}" )
rm -rf "${PACK}"
log "packed $(basename "${ZIP}") ($(du -h "${ZIP}" | cut -f1)): lint report, APK"
[[ "${rc}" -eq 0 ]] || fail "lint or the APK build is red (Gradle exit ${rc}) — the zip holds the reports"
