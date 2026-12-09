#!/usr/bin/env bash
# The native Android app — check build (cover sheet 4075, card 0 App Module.md 0.135).
#
# The core for the phone ABIs (NDK, cover 4076b), Android lint (accessibility rules
# as errors), the JVM tests — the core opened through its Kotlin face, the building-block
# gallery photographed in light/dark, 100/200 % text, German and Arabic, with the
# Accessibility Test Framework on every picture — and the debug APK. Everything
# lands in ONE zip, aregoland-android-native-<commit>.zip: gallery/, lint.txt, the
# APK. The APK never goes out loose: it carries the real app's id eu.aregoland.app,
# and `install-apk <run>` installs every loose APK of a run — over the Tauri app
# on a test phone it would be refused (another signature) or, with `replace`, wipe it.
#
# Usage:  native/android-app/build-app.sh <out-dir>
# Run by scripts/seat-build.sh (kind android-native) on the build server, no root.
#
# Env:
#   GRADLE_BIN    a Gradle ≥ 8.13 (AGP 8.11's floor). Without it the newest such one
#                 under ~/.gradle/wrapper/dists is taken, else Gradle 8.14.3 is
#                 downloaded once into ~/.cache/aregoland-gradle, checked by SHA-256.
#   ANDROID_HOME  default /opt/android-sdk; needs platforms/android-36, build-tools 35.0.0.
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

# ── The words: generated from the 27 locale files, never committed (card 0.131).
# gen-locales first: the strings part imports src/i18n/locales.generated.ts,
# which a fresh checkout does not have (seat build run 14719 was red on it). ─
( cd "${REPO_ROOT}" && pnpm install --frozen-lockfile && pnpm exec tsx scripts/gen-locales.ts && pnpm exec tsx scripts/native-shared/run.ts --write strings manual )

# ── The core (cover 4076b, card 0.133/0.135) ─────────────────────────────────
# libaregoland_core.so for the two phone ABIs the app ships (arm64-v8a: the
# phones; x86_64: the emulators), cross-compiled with the NDK of toolchain.lock
# at the app's minSdk, 16 KB pages (Android 15 devices refuse 4 KB-aligned
# libraries); plus the host build the JVM tests load through JNA. Release
# profile of core/Cargo.toml (size, LTO, stripped) for all three.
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
      cargo build --manifest-path "${REPO_ROOT}/core/Cargo.toml" --locked --release --lib --target "${triple}" \
    || fail "the core does not build for ${triple}"
  mkdir -p "${AREGOLAND_CORE_JNILIBS}/${abi}"
  cp "${CORE_TARGET_DIR}/${triple}/release/libaregoland_core.so" "${AREGOLAND_CORE_JNILIBS}/${abi}/"
done
log "core for the JVM tests (host)…"
cargo build --manifest-path "${REPO_ROOT}/core/Cargo.toml" --locked --release --lib || fail "the core does not build for the host"
export AREGOLAND_CORE_HOST_LIB="${CORE_TARGET_DIR}/release/libaregoland_core.so"
[[ -f "${AREGOLAND_CORE_HOST_LIB}" ]] || fail "no ${AREGOLAND_CORE_HOST_LIB}"

# ── Lint, the gallery tests, the APK ─────────────────────────────────────────
rc=0
"${GRADLE_BIN}" --no-daemon --console=plain -p "${PROJECT}" :app:lintDebug :app:testDebugUnitTest :app:assembleDebug || rc=$?

COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo unknown)"
PACK="$(mktemp -d)"
mkdir -p "${PACK}/aregoland-android-native"
P="${PACK}/aregoland-android-native"
[[ -d "${PROJECT}/app/build/gallery" ]] && cp -r "${PROJECT}/app/build/gallery" "${P}/gallery"
[[ -f "${PROJECT}/app/build/reports/lint.txt" ]] && cp "${PROJECT}/app/build/reports/lint.txt" "${P}/lint.txt"
[[ -d "${PROJECT}/app/build/reports/tests/testDebugUnitTest" ]] && cp -r "${PROJECT}/app/build/reports/tests/testDebugUnitTest" "${P}/tests"
APK="${PROJECT}/app/build/outputs/apk/debug/app-debug.apk"
[[ -f "${APK}" ]] && cp "${APK}" "${P}/aregoland-native-debug-${COMMIT:0:12}.apk"
printf 'commit %s\nbuilt %s\n' "${COMMIT}" "$(date -u +%FT%TZ)" > "${P}/BUILD.txt"
ZIP="${OUT}/aregoland-android-native-${COMMIT:0:12}.zip"
( cd "${PACK}" && python3 -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', '.', 'aregoland-android-native')" "${ZIP%.zip}" )
rm -rf "${PACK}"
log "packed $(basename "${ZIP}") ($(du -h "${ZIP}" | cut -f1)): gallery pictures $(find "${PROJECT}/app/build/gallery" -name '*.png' 2>/dev/null | wc -l), lint report, APK"
[[ "${rc}" -eq 0 ]] || fail "lint, the gallery tests or the APK build is red (Gradle exit ${rc}) — the zip holds the reports"
