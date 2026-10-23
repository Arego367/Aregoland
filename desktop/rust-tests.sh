#!/usr/bin/env bash
# Runs the Rust unit tests of the shell (desktop/src-tauri) — cover sheet 1308.
#
# Called by desktop/release.sh and desktop/android-release.sh BEFORE anything
# is built for release: both ship this crate, so a red test stops the release
# before a single artifact exists. The tests guard what must not break silently
# on a rebuild — the path guard of the file bridge (validate_storage_key,
# resolve_under_root), the OTA signature check and extraction, and the rest of
# `#[cfg(test)]` in src/. A test that never runs is a claim, not a proof (S7).
#
# Needs the web bundle in `dist/` already: `tauri::generate_context!()` embeds
# it at compile time, so the test binary does not compile without it.
#
# Plain `cargo test`, no third-party runner (P2). Host target, debug profile —
# `target/debug` stays warm between releases (build-cache-prune.sh, rule 1).

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="${REPO_ROOT}/desktop/src-tauri"

log() { printf "[rust-tests] %s\n" "$*"; }

[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"
[[ -d "${REPO_ROOT}/dist" ]] \
  || { printf "[rust-tests] FEHLER: dist/ fehlt — erst den Web-Bundle bauen (vite build), dann testen.\n" >&2; exit 1; }

# The caller's Rust flags belong to its release targets (android-release.sh
# sets path remapping per Android triple). A global RUSTFLAGS here would only
# invalidate the warm debug cache, so the tests run without it.
log "cargo test (desktop/src-tauri)…"
if ! ( cd "${TAURI_DIR}" && env -u RUSTFLAGS -u CARGO_ENCODED_RUSTFLAGS -u AREGOLAND_TEST_APP cargo test --locked ); then
  printf "[rust-tests] FEHLER: Rust-Tests rot — es wird nichts gebaut und nichts ausgeliefert. Welcher Test, steht direkt darüber.\n" >&2
  exit 1
fi
# 3653d: the test app's own module (src/test_app.rs) compiles only with the flag.
log "cargo test (desktop/src-tauri, test app)…"
if ! ( cd "${TAURI_DIR}" && env -u RUSTFLAGS -u CARGO_ENCODED_RUSTFLAGS AREGOLAND_TEST_APP=1 cargo test --locked ); then
  printf "[rust-tests] FEHLER: Rust-Tests der Test-App rot — welcher Test, steht direkt darüber.\n" >&2
  exit 1
fi
# A fully cached run writes nothing, so build-cache-prune.sh would take the
# warm tree for abandoned after 7 days. This marker is what it sees as "used".
touch "${CARGO_TARGET_DIR:-${TAURI_DIR}/target}/debug/.rust-tests-ran" 2>/dev/null || true
log "Rust-Tests grün."
