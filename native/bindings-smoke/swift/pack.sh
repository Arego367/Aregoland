#!/usr/bin/env bash
# Lays the small folder the Mac's Swift bindings smoke runs on (N2 bindings,
# 3997): the core's sources (no tests, no CLI, no generator), the two
# generated files its build reads, the generated Swift, the smoke table and
# the job. A few MB instead of the whole checkout (the door hangs on big ones).
#
#   native/bindings-smoke/swift/pack.sh <out-folder>
#   kz-device mac start <out-folder> bindings-swift
set -euo pipefail
OUT=${1:?usage: native/bindings-smoke/swift/pack.sh <out-folder>}
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
rm -rf "$OUT"
mkdir -p "$OUT"
cd "$REPO_ROOT"
for p in core/src core/build.rs core/Cargo.toml core/Cargo.lock core/rust-toolchain.toml core/uniffi.toml \
	native/shared/generated/doors/local-keys.json native/shared/generated/vectors/delivery-rules.json \
	native/shared/generated/bindings/swift native/shared/bindings/smoke.tsv \
	native/bindings-smoke/swift/main.swift devices/bindings-swift.sh rust-toolchain.toml; do
	mkdir -p "$OUT/$(dirname "$p")"
	cp -R "$p" "$OUT/$p"
done
git -C "$REPO_ROOT" rev-parse HEAD >"$OUT/.build-commit" 2>/dev/null || true
du -sh "$OUT"
