#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# THE CORE'S NATIVE BINDINGS (N2 bindings, cover sheet 3997; card 0.133).
#
#   scripts/core-bindings.sh --write    generate and lay them into the repo
#   scripts/core-bindings.sh --check    generate and compare; red on a diff
#   scripts/core-bindings.sh --pack <zip>
#                                       generate and pack them into <zip>, laid
#                                       out as under native/shared/generated/
#                                       bindings (nothing in the repo changes)
#
# Builds the core as a library (`cargo build --lib --locked` in core/) and the
# generators (`core/bindgen`, UniFFI 0.31.0 and uniffi-bindgen-cs v0.11.1),
# then generates in library mode from that library, with `core/uniffi.toml`:
#
#   native/shared/generated/bindings/kotlin/eu/aregoland/core/aregoland_core.kt
#   native/shared/generated/bindings/swift/AregolandCore.swift
#   native/shared/generated/bindings/swift/AregolandCoreFFI.h
#   native/shared/generated/bindings/swift/AregolandCoreFFI.modulemap
#   native/shared/generated/bindings/cs/aregoland_core.cs
#
# Unformatted (`--no-format`: no ktlint, swiftformat or CSharpier, so the
# output depends on the core's source and the pinned generators only — the
# same bytes on every machine, as `pnpm native:gen`'s files). The library's
# build profile or platform does not change them: the generators read the
# interface UniFFI's macros wrote into it, not its code.
#
# `--check` is what scripts/bindings-smoke.sh runs before its smokes (seat
# build kind `bindings`): a change to `core/src/ffi.rs` or `core/uniffi.toml`
# without `--write` is red there.
#
# `--pack` is how a seat without cargo gets them (4476c): the seat build kind
# `bindings` packs them before its check and publishes the zip
# (aregoland-core-bindings-<short>.zip), green or red; the seat lays its
# files into native/shared/generated/bindings.
#
# Env: CARGO_TARGET_DIR is honoured (both crates build into it).
# Exit 0 = green / written / packed; 1 = differs; 2 = could not run.
# ────────────────────────────────────────────────────────────────────
set -uo pipefail

MODE=${1:-}
PACK=${2:-}
[[ "$MODE" == --write || "$MODE" == --check || ( "$MODE" == --pack && -n "$PACK" ) ]] \
	|| { echo "usage: scripts/core-bindings.sh --write|--check|--pack <zip>" >&2; exit 2; }
# The zip's path is taken absolute now: the generators run in core/.
[[ "$MODE" != --pack || "$PACK" == /* ]] || PACK="$PWD/$PACK"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$REPO_ROOT/core"
DEST="$REPO_ROOT/native/shared/generated/bindings"
log() { printf '[core-bindings] %s\n' "$*"; }

( cd "$CORE" && cargo build --lib --locked --quiet ) || { log "the core does not build"; exit 2; }
( cd "$CORE/bindgen" && cargo build --locked --quiet ) || { log "the generators do not build"; exit 2; }

target_dir() { # crate dir → its target directory
	( cd "$1" && cargo metadata --format-version 1 --no-deps --locked ) | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])'
}
LIB_DIR="$(target_dir "$CORE")/debug"
GEN_DIR="$(target_dir "$CORE/bindgen")/debug"
case "$(uname -s)" in
	Darwin) LIB="$LIB_DIR/libaregoland_core.dylib" ;;
	*) LIB="$LIB_DIR/libaregoland_core.so" ;;
esac
[ -f "$LIB" ] || { log "no library at $LIB"; exit 2; }

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
out="$scratch/bindings"

# The generators find the crate (and with it its name) through `cargo
# metadata` in the working directory: they run in core/.
cd "$CORE" || exit 2
for lang in kotlin swift; do
	"$GEN_DIR/uniffi-bindgen" generate --library "$LIB" --language "$lang" --out-dir "$out/$lang" \
		--no-format --config "$CORE/uniffi.toml" >"$scratch/$lang.log" 2>&1 \
		|| { cat "$scratch/$lang.log"; log "$lang: the generator failed"; exit 2; }
done
"$GEN_DIR/uniffi-bindgen-cs" --library "$LIB" --out-dir "$out/cs" --no-format \
	--config "$CORE/uniffi.toml" >"$scratch/cs.log" 2>&1 \
	|| { cat "$scratch/cs.log"; log "cs: the generator failed"; exit 2; }
cp "$REPO_ROOT/native/shared/bindings/README.generated.md" "$out/README.md" || exit 2

if [ "$MODE" = --write ]; then
	rm -rf "$DEST"
	mkdir -p "$(dirname "$DEST")" && cp -R "$out" "$DEST" || exit 2
	log "written: $(cd "$DEST" && find . -type f | LC_ALL=C sort | tr '\n' ' ')"
	exit 0
fi

if [ "$MODE" = --pack ]; then
	# Stored, nothing compressed, sorted names, paths relative to the bindings
	# folder (kotlin/…, swift/…, cs/…, README.md) — no links, plain files only.
	python3 -I - "$out" "$PACK" <<'PY' || exit 2
import os, sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
names = []
for root, dirs, files in os.walk(src):
    for f in files:
        full = os.path.join(root, f)
        if os.path.islink(full) or not os.path.isfile(full):
            sys.exit("not a plain file: " + full)
        names.append(os.path.relpath(full, src))
names.sort()
tmp = dest + ".part"
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
    for n in names:
        z.write(os.path.join(src, n), n)
os.replace(tmp, dest)
print("[core-bindings] packed %d files: %s" % (len(names), " ".join(names)))
PY
	exit 0
fi

if diff -r "$out" "$DEST" >"$scratch/diff" 2>&1; then
	log "green: the committed bindings are what the core generates"
	exit 0
fi
head -n 60 "$scratch/diff"
log "red: native/shared/generated/bindings differs from what the core generates — run scripts/core-bindings.sh --write"
exit 1
