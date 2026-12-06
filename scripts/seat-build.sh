#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# A SEAT'S BUILD CHECK on the build server (cover sheet 3381).
#
#   scripts/seat-build.sh <kinds> <out-dir>
#
#   kinds   comma list, each one at most once, in this order:
#             rust     desktop/rust-tests.sh (cargo test of desktop/src-tauri)
#             android  the Tauri debug APK, aarch64, plus the plugin's Gradle
#                      logic checks (the same ones android-release.sh runs)
#             shell    the Kotlin test shell (native/android/build-shell.sh)
#             android-native
#                      the native Android app (Compose, 4075): Android lint with
#                      the accessibility rules, the building-block gallery
#                      photographed on the JVM with the ATF checks, the debug
#                      APK — all in one zip aregoland-android-native-*.zip
#                      (native/android-app/build-app.sh); never a loose APK
#             windows  the NSIS installer, cross-built with cargo-xwin
#             msix     the Microsoft Store package (597dg): the exe built as the
#                      Store's (AREGOLAND_STORE_BUILD, cross-built like windows)
#                      and packed by scripts/build-msix.ts — a test package with
#                      the unsigned test identity, and the Store package when
#                      desktop/msix/identity.env holds Partner Center's identity
#             linux    the AppImage
#             wasm     the core (core/): its cargo tests with the attack tests
#                      (3640a), then rebuilt as WebAssembly and compared byte
#                      for byte with the copy the web app commits (3534c) —
#                      scripts/core-check.sh; no web bundle needed
#             wasm-write
#                      the core's modules REBUILT on this commit
#                      (scripts/core-wasm.sh, write mode) and packed as
#                      aregoland-core-wasm-<short>.zip: every file core-wasm.sh
#                      writes, flat, and vectors/testmode.json read from the
#                      rebuilt test-mode module as vectors-testmode.json
#                      (4953p). No tests, no comparison. The Türsteher's
#                      way past two core changes that both rebuilt one module
#                      (4167): CC commits the zip's files onto the
#                      candidate; a seat may ask for it too
#             bindings the core's native bindings (3997, card 0.133): the
#                      committed Kotlin/Swift/C# compared with what the core
#                      generates, then the Kotlin smoke on the JVM with JNA and
#                      the C# smoke on .NET against the core's library —
#                      scripts/bindings-smoke.sh (compilers fetched once into
#                      ~/.cache/aregoland-bindings by pinned hash); Swift runs
#                      on the Mac (devices/bindings-swift.sh). Before the
#                      check it packs the bindings this commit's core
#                      generates as aregoland-core-bindings-<short>.zip,
#                      published green or red (4476c): a seat without cargo
#                      lays its files into native/shared/generated/bindings
#             android-test, windows-test, linux-test
#                      the TEST APP of that shell (3653d, card 0.130): the same
#                      source built with AREGOLAND_TEST_APP=1 under its own
#                      identifier (tauri.android-test.conf.json / tauri.test.conf.json),
#                      page = dev; files named aregoland-test-*; android-test
#                      also builds an x86_64 APK (aregoland-test-tauri-debug-
#                      x86_64-*) for the laptop's emulators (4518). `shell` builds
#                      the Kotlin shell's test app beside its store one anyway.
#           Every store artifact is checked to carry nothing of the test app,
#           every test artifact the other way round (scripts/check-store-shell.mjs).
#   out-dir one folder per run: <kind>.log, the built files, summary
#
# Run by .forgejo/workflows/seat-build.yml as `build-check`, an account
# without root, sudo, ssh key or token — the commit may be a builder's work
# that is not on `main` yet (CC pushes it to check/<id>). Everything it
# writes stays in that account's home; the toolchains are the build server's
# shared, read-only ones under SEAT_BUILD_SHARED. Nothing is signed for
# release, nothing is published: debug APKs and an installer without updater
# signatures, for the test devices only.
#
# What CC reads from the job log (server/seatBuild.ts):
#   [seat-build] <kind>: green (<s> s) | red (<s> s)
#   [seat-build] artifact <kind> <file> <bytes> <sha256>
#   [seat-build] RESULT green|red
# On red, the end of that kind's log is printed between
#   [seat-build] --- <kind> log end ---   and   [seat-build] --- end ---
# ────────────────────────────────────────────────────────────────────
set -uo pipefail

KINDS=${1:-}
OUT=${2:-}
[[ -n "$KINDS" && -n "$OUT" ]] || { echo "usage: scripts/seat-build.sh <kinds> <out-dir>" >&2; exit 2; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="$REPO_ROOT/desktop/src-tauri"
SHARED=${SEAT_BUILD_SHARED:-/mnt/HC_Volume_106260231/build}
mkdir -p "$OUT" || exit 2

log() { printf '[seat-build] %s\n' "$*"; }

# ── tools: the shared toolchains, read-only; caches and targets are ours ──
# shellcheck source=/dev/null
. "$REPO_ROOT/toolchain.lock"
export RUSTUP_HOME="$SHARED/rustup"
export CARGO_HOME="$HOME/.cargo"
export PATH="$SHARED/cargo/bin:$PATH"
export ANDROID_HOME="$SHARED/android-sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$AREGOLAND_TOOLCHAIN_NDK"
export ANDROID_NDK_ROOT="$NDK_HOME"
JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
export JAVA_HOME
export XWIN_CACHE_DIR="$HOME/.cache/cargo-xwin"
export XWIN_ACCEPT_LICENSE=1
export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"
# Beside deploys and releases on 8 cores: half of them.
export CARGO_BUILD_JOBS=4
export CI=true
# 3424: the shell under test stays itself over restarts — no live OTA bundle,
# no shell update (desktop/src-tauri/src/ota_assets.rs CHECK_BUILD).
export AREGOLAND_CHECK_BUILD=1
COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD)"
SHORT=${COMMIT:0:12}
SOURCE_DATE_EPOCH="$(git -C "$REPO_ROOT" log -1 --format=%ct)"
export SOURCE_DATE_EPOCH

# ── room on the volume: our own build trees go first, never anybody else's ──
frei_gb() { df -P -BG "$HOME" | awk 'NR==2 { sub("G", "", $4); print $4 }'; }
if [ "$(frei_gb)" -lt 12 ]; then
	log "only $(frei_gb) GB free — removing this account's build trees first"
	rm -rf "$TAURI_DIR/target" "$TAURI_DIR/gen/android" "$REPO_ROOT"/native/android/*/build "$REPO_ROOT"/native/android-app/*/build
fi
if [ "$(frei_gb)" -lt 8 ]; then
	log "only $(frei_gb) GB free on the build volume — not a code error, nothing was built"
	log "RESULT red"
	exit 1
fi

ablegen() { # kind source name → copied into OUT under name, announced
	cp "$2" "$OUT/.$3.part" && mv "$OUT/.$3.part" "$OUT/$3" || return 1
	log "artifact $1 $3 $(stat -c %s "$OUT/$3") $(sha256sum "$OUT/$3" | cut -d' ' -f1)"
}

# ── the kinds ────────────────────────────────────────────────────────────
web() {
	( cd "$REPO_ROOT" && pnpm install --frozen-lockfile && pnpm exec vite build --outDir dist --emptyOutDir )
}

kind_wasm() {
	# The core's tests and its byte proof — the same script the land gate
	# runs on a candidate that touches the core (4094).
	"$REPO_ROOT/scripts/core-check.sh"
}

kind_bindings() {
	# 4476c — first the bindings as this commit's core generates them, packed
	# and published green or red: a seat has no cargo, so this zip is how a
	# change to core/src/ffi.rs gets its generated files.
	local zip="$OUT/.core-bindings.zip"
	bash "$REPO_ROOT/scripts/core-bindings.sh" --pack "$zip" || return 1
	ablegen bindings "$zip" "aregoland-core-bindings-$SHORT.zip" || return 1
	# 3997 — the bindings' byte check, then the Kotlin and C# smokes.
	bash "$REPO_ROOT/scripts/bindings-smoke.sh"
}

kind_wasm_write() {
	# 4167 — the modules rebuilt on this tree, then every file core-wasm.sh
	# writes into one flat zip (stored, nothing compressed: CC reads it itself).
	# wasm-bindgen-cli at the crate's version, in our own cargo home — as core-check.sh does.
	export PATH="$CARGO_HOME/bin:$PATH"
	local want
	want="$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' "$REPO_ROOT/core/Cargo.toml")"
	if [ "$(wasm-bindgen --version 2>/dev/null | awk '{print $2}')" != "$want" ]; then
		( cd "$REPO_ROOT/core" && cargo install wasm-bindgen-cli --version "$want" --locked ) || return 1
	fi
	"$REPO_ROOT/scripts/core-wasm.sh" || return 1
	# 4953p — the scenario table lives in the test-mode module, and
	# vectors/testmode.json is read from it: rebuilt with the modules, carried
	# in the zip as `vectors-testmode.json` (CC lays it in place with them).
	local vector="$OUT/.vectors-testmode.json"
	( cd "$REPO_ROOT" && pnpm install --frozen-lockfile >/dev/null && pnpm exec tsx scripts/native-shared/testmode-vector.ts "$vector" ) || return 1
	local zip="$OUT/.core-wasm.zip"
	python3 -I - "$REPO_ROOT/src/app/lib/core/wasm" "$zip" "$vector" <<'PY' || return 1
import os, sys, zipfile
src, out, vector = sys.argv[1], sys.argv[2], sys.argv[3]
names = sorted(n for n in os.listdir(src) if (n.startswith("aregoland_") or n in ("MANIFEST.json", "THIRD-PARTY.md", "THIRD-PARTY.json")) and os.path.isfile(os.path.join(src, n)) and not os.path.islink(os.path.join(src, n)))
if "MANIFEST.json" not in names: sys.exit("no MANIFEST.json written")
with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
    for n in names:
        z.write(os.path.join(src, n), n)
    z.write(vector, "vectors-testmode.json")
print("[core-wasm] packed %d files and vectors-testmode.json" % len(names))
PY
	ablegen wasm-write "$zip" "aregoland-core-wasm-$SHORT.zip"
}

kind_rust() {
	# generate_context!() embeds the icon set, which the repo holds only as
	# icons/icon.png — release.sh makes it before its tests too.
	( cd "$TAURI_DIR" && cargo tauri icon icons/icon.png ) || return 1
	"$REPO_ROOT/desktop/rust-tests.sh"
}

kind_android() {
	cd "$TAURI_DIR" || return 1
	rm -rf gen/android
	cargo tauri android init || return 1
	cargo tauri icon icons/icon.png || return 1
	cargo tauri android build --apk --debug --target aarch64 || return 1
	# The plugin's Gradle module exists only after the Rust build wrote
	# tauri.settings.gradle — the same order as android-release.sh.
	( cd gen/android && ./gradlew -q :tauri-plugin-aregolandnative:pruefeFaelligRechnung :tauri-plugin-aregolandnative:pruefeAusfuellLogik :tauri-plugin-aregolandnative:pruefePasskeyLogik :tauri-plugin-aregolandnative:pruefeAnrufTor :tauri-plugin-aregolandnative:pruefeFotoAuswahl :tauri-plugin-aregolandnative:pruefeHandyGalerie :tauri-plugin-aregolandnative:pruefeTeilenEingang ) || return 1
	local apk
	apk=$(find gen/android/app/build/outputs/apk -name '*.apk' 2>/dev/null | sed -n 1p)
	[ -n "$apk" ] || { log "no APK under gen/android/app/build/outputs/apk"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" "$apk" || return 1
	ablegen android "$apk" "aregoland-tauri-debug-$SHORT.apk"
}

# 3653d: the test app — its own identifier, so gen/android is made for it.
kind_android_test() {
	cd "$TAURI_DIR" || return 1
	export AREGOLAND_TEST_APP=1
	rm -rf gen/android
	cargo tauri android init --config tauri.android-test.conf.json || return 1
	cargo tauri icon icons/icon.png || return 1
	cargo tauri android build --apk --debug --target aarch64 --config tauri.android-test.conf.json || return 1
	local apk
	apk=$(find gen/android/app/build/outputs/apk -name '*.apk' 2>/dev/null | sed -n 1p)
	[ -n "$apk" ] || { log "no APK under gen/android/app/build/outputs/apk"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" "$apk" --test || return 1
	ablegen android-test "$apk" "aregoland-test-tauri-debug-$SHORT.apk"
	# 4518: the laptop's emulators are x86_64. With only the aarch64 build they
	# ran the whole shell through the ARM translation (libndk_translation) —
	# kind's page waited 50 ms and more for every native call. A second APK for
	# x86_64, its own file, so the Galaxy's stays as small as before;
	# devices/install-apk.ps1 gives each device the one of its ABI.
	# A failing x86_64 build (a toolchain without that target) costs only the
	# emulators' APK: the aarch64 one is laid already, the kind stays green.
	rm -f "$apk"
	if ! cargo tauri android build --apk --debug --target x86_64 --config tauri.android-test.conf.json; then
		log "android-test: the x86_64 APK did not build — only the aarch64 one is laid"
		return 0
	fi
	apk=$(find gen/android/app/build/outputs/apk -name '*.apk' 2>/dev/null | sed -n 1p)
	[ -n "$apk" ] || { log "android-test: no x86_64 APK under gen/android/app/build/outputs/apk — only the aarch64 one is laid"; return 0; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" "$apk" --test || return 1
	ablegen android-test "$apk" "aregoland-test-tauri-debug-x86_64-$SHORT.apk"
}

kind_android_native() {
	bash "$REPO_ROOT/native/android-app/build-app.sh" "$OUT" || return 1
	local f
	for f in "$OUT"/aregoland-android-native-*.zip; do
		[ -f "$f" ] && log "artifact android-native $(basename "$f") $(stat -c %s "$f") $(sha256sum "$f" | cut -d' ' -f1)"
	done
	return 0
}

kind_shell() {
	SHELL_APK_OUT="$OUT" bash "$REPO_ROOT/native/android/build-shell.sh" || return 1
	local f
	for f in "$OUT"/aregoland-kotlin-test-*.apk "$OUT"/aregoland-kotlin-testapp-*.apk; do
		[ -f "$f" ] && log "artifact shell $(basename "$f") $(stat -c %s "$f") $(sha256sum "$f" | cut -d' ' -f1)"
	done
	return 0
}

ohne_updater='{"bundle":{"createUpdaterArtifacts":false}}'

kind_windows() {
	cd "$TAURI_DIR" || return 1
	cargo tauri icon icons/icon.png || return 1
	rm -f target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe
	cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc --config "$ohne_updater" || return 1
	local f
	f=$(ls target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe 2>/dev/null | sed -n 1p)
	[ -n "$f" ] || { log "no *-setup.exe under target/x86_64-pc-windows-msvc/release/bundle/nsis"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" target/x86_64-pc-windows-msvc/release/aregoland-desktop.exe || return 1
	ablegen windows "$f" "aregoland-windows-$SHORT-setup.exe"
}

kind_windows_test() {
	cd "$TAURI_DIR" || return 1
	export AREGOLAND_TEST_APP=1
	cargo tauri icon icons/icon.png || return 1
	rm -f target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe
	cargo tauri build --bundles nsis --runner cargo-xwin --target x86_64-pc-windows-msvc --config tauri.test.conf.json || return 1
	local f
	f=$(ls target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe 2>/dev/null | sed -n 1p)
	[ -n "$f" ] || { log "no *-setup.exe under target/x86_64-pc-windows-msvc/release/bundle/nsis"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" target/x86_64-pc-windows-msvc/release/aregoland-desktop.exe --test || return 1
	ablegen windows-test "$f" "aregoland-test-windows-$SHORT-setup.exe"
}

kind_msix() {
	cd "$TAURI_DIR" || return 1
	cargo tauri icon icons/icon.png || return 1
	# The Store's exe: no shell updater, the startup task for autostart
	# (ota_assets.rs STORE_BUILD). It is the exe the Store gets, so it is not a
	# check build — it may take the live content bundle like every install.
	rm -f target/x86_64-pc-windows-msvc/release/aregoland-desktop.exe
	env -u AREGOLAND_CHECK_BUILD AREGOLAND_STORE_BUILD=1 \
		cargo tauri build --no-bundle --runner cargo-xwin --target x86_64-pc-windows-msvc --config "$ohne_updater" || return 1
	local exe=target/x86_64-pc-windows-msvc/release/aregoland-desktop.exe
	[ -f "$exe" ] || { log "no $exe"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" "$exe" || return 1
	exe=$(realpath "$exe")
	local tmp
	tmp=$(mktemp -d) || return 1
	# The test package: installs on a test PC with Add-AppxPackage -AllowUnsigned.
	( cd "$REPO_ROOT" && env -u AREGOLAND_MSIX_IDENTITY_NAME -u AREGOLAND_MSIX_PUBLISHER -u AREGOLAND_MSIX_PUBLISHER_DISPLAY_NAME \
		pnpm exec tsx scripts/build-msix.ts "$exe" "$tmp/test.msix" ) || return 1
	ablegen msix "$tmp/test.msix" "aregoland-windows-$SHORT-test.msix" || return 1
	# The Store package, once Partner Center's identity is in the repo.
	if [ -f "$REPO_ROOT/desktop/msix/identity.env" ]; then
		( cd "$REPO_ROOT" && set -a && . desktop/msix/identity.env && set +a && \
			pnpm exec tsx scripts/build-msix.ts "$exe" "$tmp/store.msix" ) || return 1
		ablegen msix "$tmp/store.msix" "aregoland-windows-$SHORT-store.msix" || return 1
	else
		log "no desktop/msix/identity.env yet — only the test package (the Store refuses it)"
	fi
	rm -rf "$tmp"
}

kind_linux() {
	cd "$TAURI_DIR" || return 1
	cargo tauri icon icons/icon.png || return 1
	rm -f target/release/bundle/appimage/*.AppImage
	cargo tauri build --bundles appimage --config "$ohne_updater" || return 1
	local f
	f=$(ls target/release/bundle/appimage/*.AppImage 2>/dev/null | sed -n 1p)
	[ -n "$f" ] || { log "no AppImage under target/release/bundle/appimage"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" target/release/aregoland-desktop || return 1
	ablegen linux "$f" "aregoland-linux-$SHORT.AppImage"
}

kind_linux_test() {
	cd "$TAURI_DIR" || return 1
	export AREGOLAND_TEST_APP=1
	cargo tauri icon icons/icon.png || return 1
	rm -f target/release/bundle/appimage/*.AppImage
	cargo tauri build --bundles appimage --config tauri.test.conf.json || return 1
	local f
	f=$(ls target/release/bundle/appimage/*.AppImage 2>/dev/null | sed -n 1p)
	[ -n "$f" ] || { log "no AppImage under target/release/bundle/appimage"; return 1; }
	node "$REPO_ROOT/scripts/check-store-shell.mjs" target/release/aregoland-desktop --test || return 1
	ablegen linux-test "$f" "aregoland-test-linux-$SHORT.AppImage"
}

export OUT SHORT REPO_ROOT TAURI_DIR ohne_updater
export -f log ablegen kind_rust kind_android kind_android_test kind_android_native kind_shell kind_windows kind_windows_test kind_msix kind_linux kind_linux_test kind_wasm kind_wasm_write kind_bindings

# ── run them ─────────────────────────────────────────────────────────────
declare -A gewollt=()
IFS=',' read -r -a liste <<<"$KINDS"
for k in "${liste[@]}"; do
	case "$k" in
		rust | android | android-test | android-native | shell | windows | windows-test | msix | linux | linux-test | wasm | wasm-write | bindings) gewollt[$k]=1 ;;
		*) log "unknown kind '$k' (rust, android, android-test, android-native, shell, windows, windows-test, msix, linux, linux-test, wasm, wasm-write, bindings)"; log "RESULT red"; exit 2 ;;
	esac
done

log "commit $COMMIT, kinds $KINDS, as $(id -un), $(frei_gb) GB free"
gesamt=green

schluss() { # kind rc seconds
	if [ "$2" -eq 0 ]; then
		log "$1: green ($3 s)"
	else
		gesamt=red
		log "$1: red ($3 s)"
		log "--- $1 log end ---"
		tail -n 80 "$OUT/$1.log"
		log "--- end ---"
	fi
}

if [[ -n "${gewollt[rust]:-}${gewollt[android]:-}${gewollt[android-test]:-}${gewollt[windows]:-}${gewollt[windows-test]:-}${gewollt[msix]:-}${gewollt[linux]:-}${gewollt[linux-test]:-}" ]]; then
	t=$SECONDS
	( web ) >"$OUT/web.log" 2>&1
	rc=$?
	schluss web "$rc" $((SECONDS - t))
	if [ "$rc" -ne 0 ]; then
		log "the web bundle is red — rust, android, windows, msix and linux need it and were not built"
		unset 'gewollt[rust]' 'gewollt[android]' 'gewollt[android-test]' 'gewollt[windows]' 'gewollt[windows-test]' 'gewollt[msix]' 'gewollt[linux]' 'gewollt[linux-test]'
	fi
fi

for k in rust android android-test android-native shell windows windows-test msix linux linux-test wasm wasm-write bindings; do
	[ -n "${gewollt[$k]:-}" ] || continue
	t=$SECONDS
	log "$k: building…"
	# Each kind in its own bash (its cd stays inside), 45 min at most; the log
	# goes to the file, the artifact lines to the job log as well.
	timeout -k 60s 2700s bash -c "kind_${k//-/_}" >"$OUT/$k.log" 2>&1
	rc=$?
	[ "$rc" -eq 124 ] && echo "[seat-build] $k ran over 45 min and was stopped" >>"$OUT/$k.log"
	grep '^\[seat-build\] artifact ' "$OUT/$k.log" || true
	schluss "$k" "$rc" $((SECONDS - t))
done

log "RESULT $gesamt"
[ "$gesamt" = green ]
