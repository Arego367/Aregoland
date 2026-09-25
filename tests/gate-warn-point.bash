# shellcheck shell=bash
# (`.bash`, not `.sh`: it is sourced, not run — tests/gate-coverage-guard.mjs
# counts every `.sh` under tests/ as a check of its own.)
# A point that reads source text, config or this machine instead of running
# the thing — it reports, it does not stop (A28, cover sheet 2457f). The bash
# form of tests/gate-warn-point.mjs (reason there). Source it, then:
#     grep -q 'x' file || warn_point "file still says x"
# The caller's exit code stays the behaviour's alone.
warn_point() {  # <name>
  local datei="${WARN_POINT_FILE:-${BASH_SOURCE[1]:-$0}}"
  datei="${datei#./}"
  echo "  WARN-POINT: $1"
  if [ -n "${GATE_WARNPUNKTE:-}" ]; then
    printf '%s\t%s\n' "$datei" "$(printf '%s' "$1" | tr '\t\n' '  ')" >> "$GATE_WARNPUNKTE" 2>/dev/null || true
  fi
  return 0
}
