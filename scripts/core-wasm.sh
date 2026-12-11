#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# THE CORE AS WEBASSEMBLY (3534c) — `pnpm core:wasm`
#
#   scripts/core-wasm.sh            build core/ for wasm32 and write the
#                                   web app's copy to src/app/lib/core/wasm/
#   scripts/core-wasm.sh --check    build it in a scratch folder and fail when
#                                   one byte differs from the committed copy
#
# Why the built files are committed: the land gate builds the web app with
# `env -i pnpm build` on an account without Rust (Vision 1B.2D.3A, build-gate), and
# the deploy does the same. So the .wasm and its JS glue travel in the repo,
# and `--check` proves they are exactly what this source builds — run by the
# seat build's kind `wasm` (scripts/seat-build.sh), where the toolchain is.
# `pnpm build` only checks the files against MANIFEST.json (no Rust needed).
#
# Tools, pinned: Rust from core/rust-toolchain.toml (= toolchain.lock), the
# crates from core/Cargo.lock (--locked), wasm-bindgen-cli = the wasm-bindgen
# crate's version (they must match, or the glue does not fit the module).
#
# TWO MODULES (card 0.134.5, 3642by): the start module `aregoland_core` (the
# frame, the 1:1 sessions, the cards the first screen needs) and the cards
# module `aregoland_cards` (cargo feature `cards-module`: the other cards,
# loaded after the first paint). One crate, built twice; one manifest.
#
# A THIRD module (card 0.130, 3642bl): `aregoland_testmode` (cargo feature
# `test-module`: the test mode's rules, no card), loaded only by the test
# app's bundle (src/app/lib/testmode/testmode-core.ts) — never by a store
# bundle (scripts/check-store-bundle.mjs). Same manifest.
#
# A FOURTH module (3901a; CEO 3901n, card 0.134.5): `aregoland_mls` (cargo
# feature `mls-module`: the MLS groups on openmls, no card), fetched only on
# a device that holds a house on MLS (src/app/lib/core/mls-core.ts). Same
# manifest.
#
# A FIFTH module (4457ab; ceo 4457j, card 0.134.5): `aregoland_page` (cargo
# feature `page-module`: the report rules of a house's public page, no card),
# loaded by the public page bundle and the app only when „Melden" opens
# (src/app/lib/core/page-core.ts) — the public page loads no card. Same
# manifest.
# ────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$REPO_ROOT/core"
OUT="$REPO_ROOT/src/app/lib/core/wasm"
NAME=aregoland_core
CARDS=aregoland_cards
TESTMODE=aregoland_testmode
MLS=aregoland_mls
PAGE=aregoland_page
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
( cd "$CORE" && cargo build --release --locked --target wasm32-unknown-unknown --features cards-module --target-dir "$scratch/target-cards" )
wasm-bindgen --target web --out-dir "$scratch/out" --out-name "$CARDS" \
	"$scratch/target-cards/wasm32-unknown-unknown/release/$NAME.wasm"
( cd "$CORE" && cargo build --release --locked --target wasm32-unknown-unknown --features test-module --target-dir "$scratch/target-testmode" )
wasm-bindgen --target web --out-dir "$scratch/out" --out-name "$TESTMODE" \
	"$scratch/target-testmode/wasm32-unknown-unknown/release/$NAME.wasm"
( cd "$CORE" && cargo build --release --locked --target wasm32-unknown-unknown --features mls-module --target-dir "$scratch/target-mls" )
wasm-bindgen --target web --out-dir "$scratch/out" --out-name "$MLS" \
	"$scratch/target-mls/wasm32-unknown-unknown/release/$NAME.wasm"
( cd "$CORE" && cargo build --release --locked --target wasm32-unknown-unknown --features page-module --target-dir "$scratch/target-page" )
wasm-bindgen --target web --out-dir "$scratch/out" --out-name "$PAGE" \
	"$scratch/target-page/wasm32-unknown-unknown/release/$NAME.wasm"

files=("$NAME.js" "$NAME.d.ts" "${NAME}_bg.wasm" "${NAME}_bg.wasm.d.ts" "$CARDS.js" "$CARDS.d.ts" "${CARDS}_bg.wasm" "${CARDS}_bg.wasm.d.ts" "$TESTMODE.js" "$TESTMODE.d.ts" "${TESTMODE}_bg.wasm" "${TESTMODE}_bg.wasm.d.ts" "$MLS.js" "$MLS.d.ts" "${MLS}_bg.wasm" "${MLS}_bg.wasm.d.ts" "$PAGE.js" "$PAGE.d.ts" "${PAGE}_bg.wasm" "${PAGE}_bg.wasm.d.ts")
# What the modules are built from (4006m): every Rust source, the crate's
# manifest, lock and toolchain pin, and the two generated files build.rs reads.
# Recorded in MANIFEST.json as `sources`; scripts/check-core-wasm.mjs (every
# `pnpm build`, the land gate too, which has no Rust) recomputes it and fails
# when the Rust changed and the modules were not built again. The same rule
# stands there — a change to this list changes both files, and the path
# filter CORE_PATHS in scripts/core-check.sh (the land gate's core step, 4094).
sources_hash() {
	( cd "$REPO_ROOT" && {
		find core/src -type f
		printf '%s\n' core/build.rs core/Cargo.toml core/Cargo.lock core/rust-toolchain.toml \
			native/shared/generated/doors/local-keys.json native/shared/generated/vectors/delivery-rules.json
	} | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum | cut -d' ' -f1 )
}
SOURCES="$(sources_hash)"

manifest() { # dir → MANIFEST.json on stdout
	printf '{\n  "built_by": "scripts/core-wasm.sh (3534c)",\n  "wasm_bindgen": "%s",\n  "sources": "%s",\n  "files": {\n' "$BINDGEN_VERSION" "$SOURCES"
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
# THIRD-PARTY.md is the readable list; THIRD-PARTY.json carries the same rows
# with each crate's licence files, for the web app's „Lizenzen" page (3640f) —
# the land gate builds without the cargo registry, so the texts travel here.
# With the MLS module's feature: its crates ship too (3901a).
( cd "$CORE" && cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown --features mls-module ) |
	python3 -c '
import hashlib, json, os, sys
out = sys.argv[1]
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
rows = sorted((pk[i]["name"], pk[i]["version"], pk[i].get("license") or "see crate", pk[i].get("repository") or "", i) for i in seen if i != root)
with open(os.path.join(out, "THIRD-PARTY.md"), "w") as f:
    f.write("# Third-party crates in the WebAssembly core\n\n")
    f.write("Written by `scripts/core-wasm.sh` (3534c) from `core/Cargo.lock`. Every crate the modules\n")
    f.write("`aregoland_core_bg.wasm`, `aregoland_cards_bg.wasm`, `aregoland_testmode_bg.wasm` and\n")
    f.write("`aregoland_mls_bg.wasm` are built from (build-time macros included), with its licence as\n")
    f.write("the crate declares it. The licence texts are in each crate at its source.\n\n")
    f.write("| Crate | Version | Licence | Source |\n| --- | --- | --- | --- |\n")
    for name, version, lic, repo, _ in rows:
        f.write(f"| {name} | {version} | {lic} | {repo} |\n")
def licence_files(p):
    base = os.path.dirname(p["manifest_path"])
    names = set()
    for n in os.listdir(base):
        u = n.upper()
        if u.startswith(("LICENSE", "LICENCE", "COPYING", "UNLICENSE", "COPYRIGHT", "NOTICE")) and os.path.isfile(os.path.join(base, n)):
            names.add(n)
    if p.get("license_file"):
        names.add(os.path.relpath(os.path.join(base, p["license_file"]), base))
    files = []
    for n in sorted(names):
        path = os.path.normpath(os.path.join(base, n))
        if os.path.isfile(path):
            with open(path, encoding="utf-8", errors="replace") as fh:
                text = fh.read()
            h = hashlib.sha256(text.encode()).hexdigest()
            texts[h] = text
            files.append({"file": os.path.basename(n), "text": h})
    return files
texts = {}
crates = []
for n, v, l, r, i in rows:
    row = {"name": n, "version": v, "license": l, "repository": r, "files": licence_files(pk[i])}
    # A crate that ships no licence file (openmls, hpke-rs, 3901a): its
    # holder from Cargo.toml, so scripts/licences.ts writes the standard text
    # under it (MIT) — as it does for a package.json without a LICENSE file.
    if not row["files"] and pk[i].get("authors"):
        row["author"] = ", ".join(pk[i]["authors"])
    crates.append(row)
# Identical texts (the Apache-2.0 text of many crates) are kept once, by
# SHA-256; each file names its text by that hash.
with open(os.path.join(out, "THIRD-PARTY.json"), "w") as f:
    json.dump({"built_by": "scripts/core-wasm.sh (3534c, 3640f)", "crates": crates, "texts": texts}, f, indent=1, ensure_ascii=False, sort_keys=True)
    f.write("\n")
' "$scratch/out"

if [ "$mode" = write ]; then
	mkdir -p "$OUT"
	for f in "${files[@]}" MANIFEST.json THIRD-PARTY.md THIRD-PARTY.json; do cp "$scratch/out/$f" "$OUT/$f"; done
	echo "[core-wasm] written to src/app/lib/core/wasm ($(stat -c %s "$OUT/${NAME}_bg.wasm") bytes start module, $(stat -c %s "$OUT/${CARDS}_bg.wasm") bytes cards module, $(stat -c %s "$OUT/${TESTMODE}_bg.wasm") bytes test module, $(stat -c %s "$OUT/${MLS}_bg.wasm") bytes MLS module, $(stat -c %s "$OUT/${PAGE}_bg.wasm") bytes page module)"
	exit 0
fi

bad=0
for f in "${files[@]}" MANIFEST.json THIRD-PARTY.md THIRD-PARTY.json; do
	if ! cmp -s "$scratch/out/$f" "$OUT/$f"; then
		echo "[core-wasm] DRIFT: src/app/lib/core/wasm/$f is not what core/ builds" >&2
		bad=1
	fi
done
[ $bad -eq 0 ] && echo "[core-wasm] committed copy = this source's build, byte for byte"
exit $bad
