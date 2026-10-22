#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# THE CORE AS WEBASSEMBLY (3534c) — `pnpm core:wasm`
#
#   scripts/core-wasm.sh            build core/ for wasm32 and write the
#                                   web app's copy to src/app/lib/olm/wasm/
#   scripts/core-wasm.sh --check    build it in a scratch folder and fail when
#                                   one byte differs from the committed copy
#
# Why the built files are committed: the land gate builds the web app with
# `env -i pnpm build` on an account without Rust (Server.md, build-gate), and
# the deploy does the same. So the .wasm and its JS glue travel in the repo,
# and `--check` proves they are exactly what this source builds — run by the
# seat build's kind `wasm` (scripts/seat-build.sh), where the toolchain is.
# `pnpm build` only checks the files against MANIFEST.json (no Rust needed).
#
# Tools, pinned: Rust from core/rust-toolchain.toml (= toolchain.lock), the
# crates from core/Cargo.lock (--locked), wasm-bindgen-cli = the wasm-bindgen
# crate's version (they must match, or the glue does not fit the module).
# ────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$REPO_ROOT/core"
OUT="$REPO_ROOT/src/app/lib/olm/wasm"
NAME=aregoland_core
BINDGEN_VERSION="$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' "$CORE/Cargo.toml")"

mode=write
[ "${1:-}" = "--check" ] && mode=check

command -v cargo >/dev/null || { echo "[core-wasm] cargo missing" >&2; exit 2; }
have="$(wasm-bindgen --version 2>/dev/null | awk '{print $2}')" || true
if [ "$have" != "$BINDGEN_VERSION" ]; then
	echo "[core-wasm] wasm-bindgen-cli $BINDGEN_VERSION needed, found '${have:-none}':" >&2
	echo "  cargo install wasm-bindgen-cli --version $BINDGEN_VERSION --locked" >&2
	exit 2
fi

# Paths that would otherwise end up in the module (panic locations of the
# crates) are mapped to fixed names, so the build does not depend on where
# the repo or the cargo cache lies.
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"
export RUSTFLAGS="--remap-path-prefix=$CARGO_HOME_DIR=/cargo --remap-path-prefix=$REPO_ROOT=/repo"
export SOURCE_DATE_EPOCH=0

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
( cd "$CORE" && cargo build --release --locked --target wasm32-unknown-unknown --target-dir "$scratch/target" )
wasm-bindgen --target web --out-dir "$scratch/out" --out-name "$NAME" \
	"$scratch/target/wasm32-unknown-unknown/release/$NAME.wasm"

files=("$NAME.js" "$NAME.d.ts" "${NAME}_bg.wasm" "${NAME}_bg.wasm.d.ts")
manifest() { # dir → MANIFEST.json on stdout
	printf '{\n  "built_by": "scripts/core-wasm.sh (3534c)",\n  "wasm_bindgen": "%s",\n  "files": {\n' "$BINDGEN_VERSION"
	local i=0
	for f in "${files[@]}"; do
		i=$((i + 1))
		printf '    "%s": "%s"%s\n' "$f" "$(sha256sum "$1/$f" | cut -d' ' -f1)" "$([ $i -lt ${#files[@]} ] && echo ,)"
	done
	printf '  }\n}\n'
}
manifest "$scratch/out" >"$scratch/out/MANIFEST.json"

# The crates inside the module, with their licences (Apache-2.0 §4 and the MIT
# and BSD notices travel with what we ship). From Cargo.lock, wasm32 only.
( cd "$CORE" && cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown ) |
	python3 -c '
import json, sys
d = json.load(sys.stdin)
pk = {p["id"]: p for p in d["packages"]}
nodes = {n["id"]: n for n in d["resolve"]["nodes"]}
root = d["resolve"]["root"]
seen, todo = set(), [root]
while todo:
    i = todo.pop()
    if i in seen:
        continue
    seen.add(i)
    for dep in nodes[i]["deps"]:
        if any(k["kind"] in (None, "normal") for k in dep["dep_kinds"]):
            todo.append(dep["pkg"])
rows = sorted((pk[i]["name"], pk[i]["version"], pk[i].get("license") or "see crate", pk[i].get("repository") or "") for i in seen if i != root)
print("# Third-party crates in the WebAssembly core")
print()
print("Written by `scripts/core-wasm.sh` (3534c) from `core/Cargo.lock`. Every crate the module")
print("`aregoland_core_bg.wasm` is built from (build-time macros included), with its licence as")
print("the crate declares it. The licence texts are in each crate at its source.")
print()
print("| Crate | Version | Licence | Source |")
print("| --- | --- | --- | --- |")
for name, version, lic, repo in rows:
    print(f"| {name} | {version} | {lic} | {repo} |")
' >"$scratch/out/THIRD-PARTY.md"

if [ "$mode" = write ]; then
	mkdir -p "$OUT"
	for f in "${files[@]}" MANIFEST.json THIRD-PARTY.md; do cp "$scratch/out/$f" "$OUT/$f"; done
	echo "[core-wasm] written to src/app/lib/olm/wasm ($(stat -c %s "$OUT/${NAME}_bg.wasm") bytes .wasm)"
	exit 0
fi

bad=0
for f in "${files[@]}" MANIFEST.json THIRD-PARTY.md; do
	if ! cmp -s "$scratch/out/$f" "$OUT/$f"; then
		echo "[core-wasm] DRIFT: src/app/lib/olm/wasm/$f is not what core/ builds" >&2
		bad=1
	fi
done
[ $bad -eq 0 ] && echo "[core-wasm] committed copy = this source's build, byte for byte"
exit $bad
