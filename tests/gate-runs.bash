# The runs of Phases 1 and 2 of tests/core-flows-gate.sh — by glob (2458i).
#
# WHY A GLOB: until 2458 the gate named every test file in SMOKE_TESTS and
# PLAYWRIGHT_TESTS, and tests/gate-coverage-guard.mjs went red on a file in
# neither. That made every author keep a second, hand-written list beside the
# file they had just written (2456b B4) — and a list a guard demands is a list
# that goes stale. Now the directory is the list:
#   * Phase 1 — every tests/*.smoke.mjs, GATE_FIRST in front;
#   * Phase 2 — every tests/*.spec.ts;
# minus a file on GATE_OUTSIDE (with its one sentence why) and minus a file a
# code line of the gate already calls by name (the Phase-0 guards, e.g.
# `node tests/live-region-guard.smoke.mjs`), so nothing runs twice.
# A new test runs from its first push. It warns until CC promotes it (2457e,
# card 0.87 „Which red stops: block or warn") — the split, not the list, says
# whether its red stops the gate.
#
# ONE LEVEL, like the Phase 1b/1c globs: a test in a subfolder of tests/ is not
# taken; the coverage guard names it.
#
# Read by the gate (sourced before the bolt) AND by the coverage guard, which
# sources this same file to know what the gate runs — one derivation, not two.
# Self-test: tests/gate-runs-selftest.sh (Phase 0).
#
# Needs: cwd = repo root; GATE_OUTSIDE and GATE_FIRST set.
# Sets:  SMOKE_TESTS, PLAYWRIGHT_TESTS (arrays).

gate_laeufe() {  # <gate file>
  local f
  local -A aus=() da=()
  for f in "${GATE_OUTSIDE[@]}"; do aus["${f%%|*}"]=1; done
  # The same call form the coverage guard counts as "called in a code line".
  while read -r f; do
    [ -n "$f" ] && aus["$f"]=1
  done < <(grep -v '^[[:space:]]*#' "$1" \
    | grep -oE '(node|tsx|bash|sh|python3( -B)?)[[:space:]]+tests/[A-Za-z0-9._-]+\.(smoke\.mjs|spec\.ts)' \
    | awk '{print $NF}')
  SMOKE_TESTS=()
  PLAYWRIGHT_TESTS=()
  for f in "${GATE_FIRST[@]}" tests/*.smoke.mjs; do
    [ -f "$f" ] || continue
    [ -n "${aus[$f]:-}${da[$f]:-}" ] && continue
    da["$f"]=1
    SMOKE_TESTS+=("$f")
  done
  for f in tests/*.spec.ts; do
    [ -f "$f" ] || continue
    [ -n "${aus[$f]:-}" ] && continue
    PLAYWRIGHT_TESTS+=("$f")
  done
}
