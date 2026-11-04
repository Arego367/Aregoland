#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# THE CORE'S OWN CHECK (cover sheet 4094) — its tests, then its wasm proof.
#
#   scripts/core-check.sh                  run it
#   scripts/core-check.sh --since <rev>    run it only when the checkout
#                                          touches the core against <rev>;
#                                          otherwise say so and exit 0
#
# Three steps, in this order, each one red on its own:
#   1. `cargo test --locked` in core/ — its unit tests and the attack tests
#      of Native-Umbau.md §6 (core/tests/attack_*.rs, 3640a). A mutant left
#      in by the mutant check (4071a's two hunks in group_timetable.rs) is
#      red here: the hunk survives the build, not its test.
#   2. `cargo test --locked` in core/cli — the headless core CLI (3640i).
#   3. `scripts/core-wasm.sh --check` — the four modules rebuilt and compared
#      byte for byte with the copy the web app commits (3534c). `pnpm build`
#      only compares MANIFEST.json's `sources` hash (4006m); this proves the
#      bytes too, so a hand-set hash or a module built from another state is
#      red.
#
# Called by the land gate (.forgejo/workflows/land-gate.yml, with --since the
# main the candidate sits on) and by the seat build's kind `wasm`
# (scripts/seat-build.sh). Both give it the build server's shared Rust
# (RUSTUP_HOME, PATH) and an own CARGO_HOME; wasm-bindgen-cli is installed
# into that cargo home once, at the version the crate pins.
#
# What counts as touching the core is what the modules and their tests are
# built from — the same list as core-wasm.sh's `sources_hash`, plus the
# committed modules themselves, the two toolchain pins and these scripts.
# A NEW PATH THE CORE IS BUILT OR TESTED FROM goes into CORE_PATHS below in
# the same change (tuersteher 4094c) — or a change to only that path lands
# without this check. core-wasm.sh's `sources_hash` and
# scripts/check-core-wasm.mjs's CORE_SOURCE_FILES name the same rule.
# The filter is main's (the land gate runs main's copy of this script) and
# reads the diff against the main the candidate sits on, never a list the
# candidate brings.
# Exit 0 = green or nothing to check; 1 = red; 2 = could not run.
# ────────────────────────────────────────────────────────────────────
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$REPO_ROOT/core"
log() { printf '[core-check] %s\n' "$*"; }

CORE_PATHS=(
	core
	src/app/lib/core/wasm
	native/shared/generated/doors/local-keys.json
	native/shared/generated/vectors/delivery-rules.json
	toolchain.lock
	rust-toolchain.toml
	scripts/core-wasm.sh
	scripts/core-check.sh
)

if [ "${1:-}" = "--since" ]; then
	base="${2:-}"
	[ -n "$base" ] || { log "--since needs a revision"; exit 2; }
	base="$(git -C "$REPO_ROOT" merge-base "$base" HEAD)" || { log "no merge base with ${2}"; exit 2; }
	touched="$(git -C "$REPO_ROOT" diff --name-only "$base" HEAD -- "${CORE_PATHS[@]}")" || exit 2
	if [ -z "$touched" ]; then
		log "no core file changed since ${base:0:12} — nothing to check"
		exit 0
	fi
	log "core files changed since ${base:0:12}: $(printf '%s\n' "$touched" | wc -l)"
fi

command -v cargo >/dev/null || { log "cargo missing"; exit 2; }
# The test build without debug info and incremental state: with them the
# test target of core/ alone passed 16 GB (measured 30.10.2026, 4094) — one
# test binary per attack file, each linked with full debug info. And at
# opt-level 2: unoptimized, the 280 test binaries RUN ~800 s (attack_api
# alone 103 s), optimized ~90 s; a core change then rebuilds them in ~500 s
# instead of ~165 s, still ~6 min less in all (4 jobs, 30.10.2026). Debug
# assertions and overflow checks stay on — they are their own profile
# settings, not the opt-level — and Cargo.toml's per-package overrides hold.
# A test's verdict depends on none of the three. A caller may still set them.
export CARGO_PROFILE_DEV_DEBUG="${CARGO_PROFILE_DEV_DEBUG:-0}"
export CARGO_PROFILE_TEST_DEBUG="${CARGO_PROFILE_TEST_DEBUG:-0}"
export CARGO_PROFILE_DEV_OPT_LEVEL="${CARGO_PROFILE_DEV_OPT_LEVEL:-2}"
export CARGO_PROFILE_TEST_OPT_LEVEL="${CARGO_PROFILE_TEST_OPT_LEVEL:-2}"
export CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}"
start=$(date +%s)
schritt() { # name command… → runs it, red with its name
	local s name=$1
	s=$(date +%s)
	log "$name"
	shift
	if ! "$@"; then
		log "RED — $name ($(( $(date +%s) - s )) s)"
		return 1
	fi
	log "green ($(( $(date +%s) - s )) s)"
}

# wasm-bindgen-cli must be the crate's version; it goes into the caller's own
# cargo home, never into a shared toolchain.
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
want="$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' "$CORE/Cargo.toml")"
if [ "$(wasm-bindgen --version 2>/dev/null | awk '{print $2}')" != "$want" ]; then
	# from inside core/, so core/rust-toolchain.toml picks the Rust
	( cd "$CORE" && cargo install wasm-bindgen-cli --version "$want" --locked ) || { log "wasm-bindgen-cli $want could not be installed"; exit 2; }
fi

schritt "core tests: cargo test --locked (unit tests and core/tests/attack_*)" \
	bash -c 'cd "$1" && cargo test --locked' _ "$CORE" || exit 1
schritt "core CLI tests: cargo test --locked in core/cli" \
	bash -c 'cd "$1" && cargo test --locked' _ "$CORE/cli" || exit 1
schritt "wasm proof: scripts/core-wasm.sh --check (byte for byte)" \
	"$REPO_ROOT/scripts/core-wasm.sh" --check || exit 1
log "GREEN ($(( $(date +%s) - start )) s)"
