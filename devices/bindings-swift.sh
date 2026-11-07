#!/bin/bash
# The Swift bindings smoke on the Mac (N2 bindings, cover sheet 3997; card
# 0.133). Builds the core for the Mac (cargo, the toolchain rust-toolchain.toml
# pins), compiles the generated Swift (native/shared/generated/bindings/swift)
# with native/bindings-smoke/swift/main.swift against it and runs it: the
# smoke table replayed through the bindings on a fresh profile, then reopened
# (the head of main.swift says what it checks). No app, no window, no phone.
#
# The folder is small — native/bindings-smoke/swift/pack.sh lays it:
#   native/bindings-smoke/swift/pack.sh /tmp/swift-smoke
#   kz-device mac start /tmp/swift-smoke bindings-swift
#
# Rust is a build tool on the Mac (3273c): the first run lays rustup into
# ~/kz/rust (no PATH change outside this job, nothing in the system), checked
# against its pinned hash; later runs reuse it and its build folder.
set -euo pipefail

RUSTUP_VERSION=1.29.3
RUSTUP_SHA256=63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f
export RUSTUP_HOME="$HOME/kz/rust/rustup" CARGO_HOME="$HOME/kz/rust/cargo"
export CARGO_TARGET_DIR="$HOME/kz/rust/target-bindings"
export PATH="$CARGO_HOME/bin:$PATH"

if [ ! -x "$CARGO_HOME/bin/rustup" ]; then
	mkdir -p "$HOME/kz/rust"
	ri="$HOME/kz/rust/rustup-init"
	curl -fsSL --retry 3 -o "$ri" "https://static.rust-lang.org/rustup/archive/$RUSTUP_VERSION/aarch64-apple-darwin/rustup-init"
	echo "$RUSTUP_SHA256  $ri" | shasum -a 256 -c --quiet - || { rm -f "$ri"; echo "rustup-init does not match its pinned hash"; exit 1; }
	chmod +x "$ri"
	"$ri" -y --no-modify-path --profile minimal --default-toolchain none
	rm -f "$ri"
fi

cd "$KZ_SRC/core"
echo "building the core ($(rustup show active-toolchain 2>/dev/null | head -n 1 || true))…"
cargo build --lib --locked --quiet
LIB_DIR="$CARGO_TARGET_DIR/debug"
[ -f "$LIB_DIR/libaregoland_core.dylib" ] || { echo "no libaregoland_core.dylib in $LIB_DIR"; exit 1; }

GEN="$KZ_SRC/native/shared/generated/bindings/swift"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
echo "compiling the Swift smoke ($(swiftc --version 2>&1 | head -n 1))…"
swiftc -module-name BindingsSmoke -O \
	-Xcc -fmodule-map-file="$GEN/AregolandCoreFFI.modulemap" -I "$GEN" \
	-L "$LIB_DIR" -laregoland_core -Xlinker -rpath -Xlinker "$LIB_DIR" \
	"$GEN/AregolandCore.swift" "$KZ_SRC/native/bindings-smoke/swift/main.swift" \
	-o "$work/smoke"
"$work/smoke" "$KZ_SRC/native/shared/bindings/smoke.tsv" "$work/profile.db"
