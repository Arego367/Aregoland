#!/usr/bin/env bash
# Holds the shell's crate graph to the committed Cargo.lock — cover sheet 2177.
#
# toolchain.lock pins the tools; this pins what they compile. Without it the
# crate set came from whatever Cargo.lock happened to lie on the build server:
# a clean clone resolved a different set every time crates.io moved, and nobody
# chose the difference (S8).
#
# Called by desktop/release.sh and desktop/android-release.sh:
#
#   before  — BEFORE anything is built: the lock is tracked, equals the
#             committed one, and satisfies both Cargo.toml files as it stands
#             (`cargo metadata --locked`). A lock that would need updating stops
#             the release here instead of being resolved anew.
#   after   — AFTER the build, BEFORE anything is published: the lock is still
#             the committed one. `cargo tauri android build` starts cargo from
#             Gradle, where no `--locked` reaches it — if anything on that path
#             rewrote the lock, the artifacts were built from a set nobody
#             committed, and they do not go out.
#
# No bypass switch. A deliberate dependency update is a commit of the new lock
# (`cargo update` in desktop/src-tauri), named as such.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="${REPO_ROOT}/desktop/src-tauri"
LOCK_PATH="desktop/src-tauri/Cargo.lock"

log() { printf "[cargo-lock] %s\n" "$*"; }
fail() { printf "[cargo-lock] ERROR: %s\n" "$*" >&2; exit 1; }

mode="${1:-}"
[[ "${mode}" == before || "${mode}" == after ]] || fail "usage: $0 before|after"

[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"

git -C "${REPO_ROOT}" ls-files --error-unmatch "${LOCK_PATH}" >/dev/null 2>&1 \
  || fail "${LOCK_PATH} is not tracked — without it the crate set is whatever this machine resolves today."
[[ -f "${REPO_ROOT}/${LOCK_PATH}" ]] \
  || fail "${LOCK_PATH} is missing from the working tree."
if ! git -C "${REPO_ROOT}" diff --quiet HEAD -- "${LOCK_PATH}"; then
  git -C "${REPO_ROOT}" diff --stat HEAD -- "${LOCK_PATH}" >&2 || true
  if [[ "${mode}" == after ]]; then
    fail "${LOCK_PATH} was rewritten during the build — the artifacts were built from a crate set nobody committed. Nothing is published."
  fi
  fail "${LOCK_PATH} differs from the committed one — build only what is committed."
fi

if [[ "${mode}" == before ]]; then
  ( cd "${TAURI_DIR}" && cargo metadata --locked --format-version 1 >/dev/null ) \
    || fail "${LOCK_PATH} does not satisfy Cargo.toml. Update it deliberately (cargo update in desktop/src-tauri) and commit it as a dependency update."
fi

log "${mode}: ${LOCK_PATH} is the committed one ($(sha256sum "${REPO_ROOT}/${LOCK_PATH}" | cut -c1-16)…, $(grep -c '^\[\[package\]\]' "${REPO_ROOT}/${LOCK_PATH}") packages)."
