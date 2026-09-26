#!/usr/bin/env bash
# Phase 2's warn specs, after the delivery (cover sheet 2563aq).
#
# WHY. A spec that only warns never stops a delivery (A28), yet the delivery
# waited for it: measured 26.09.2026 on the build server, 66 % of Phase 2 —
# 18 of 27 minutes, 874 of 1377 tests — were specs that only warn, and the gate
# had grown from 37.5 to 51 minutes in two days. deploy.yml now runs the gate
# with GATE_PHASE2_WARN=nachher: the specs that block run before the delivery,
# the gate writes the rest to a list, and this script runs that list after the
# delivery, on the same tested state.
#
# ONE SOURCE. Nothing here repeats the gate: the class block and the whole
# Phase 2 section are cut from tests/core-flows-gate.sh as they stand (the same
# cut tests/gate-runs-selftest.sh drives), so the results land in the same
# result file ($GATE_ERGEBNIS_DATEI) in the same form, and a red warn spec is
# printed under [gate-warnings] and told to whoever brought it by CC, as before.
#
# NEVER RED. Whatever happens here, the delivery is already out and nothing
# here could have stopped it: the script always ends 0 and says how Phase 2
# ended. Check: tests/gate-phase2-split-selftest.sh.
#
# Usage: GATE_ERGEBNIS_DATEI=<results.jsonl> bash scripts/gate-phase2-after.sh <list>
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0
LISTE="${1:-}"
if [ -z "$LISTE" ] || [ ! -s "$LISTE" ]; then
  echo "[phase2-after] no warn spec to run (${LISTE:-no list named})."
  exit 0
fi
GATE=tests/core-flows-gate.sh
export CI=1
GATE_WARNPUNKTE="$(mktemp "${TMPDIR:-/tmp}/gate-warnpunkte.XXXXXX")"
export GATE_WARNPUNKTE
GATE_ERGEBNIS_DATEI="${GATE_ERGEBNIS_DATEI:-}"
PLAYWRIGHT_TESTS=()
while IFS= read -r spec; do
  [ -n "$spec" ] && [ -f "$spec" ] && PLAYWRIGHT_TESTS+=("$spec")
done < "$LISTE"
echo "[phase2-after] ${#PLAYWRIGHT_TESTS[@]} warn spec(s) after the delivery (list: $LISTE)."
[ "${#PLAYWRIGHT_TESTS[@]}" -gt 0 ] || exit 0
timeout 600 pnpm install --frozen-lockfile >/dev/null 2>&1 || echo "[phase2-after] pnpm install did not end cleanly — going on with what is installed."
npx playwright install chromium chromium-headless-shell >/dev/null 2>&1 || true
# The generated files are untracked (2458l): after the reset they may still be a
# newer state's, when another gate ran in this folder between the deploy and this
# job (2563bc). Written again for the state under test.
timeout 300 pnpm generate >/dev/null 2>&1 || echo "[phase2-after] pnpm generate did not end cleanly — the generated files may not match $(git rev-parse --short HEAD 2>/dev/null)."
rc=0
(
  unset GATE_PHASE2_WARN
  # shellcheck disable=SC1090
  source <(sed -n '/^declare -A GATE_KLASSE=()/,/^# ── Ab hier SAMMELT Phase 0 (1748)/p' "$GATE")
  # shellcheck disable=SC1090
  # The gate's closing banner speaks of the whole gate, not of this pass: left out.
  source <(sed -n '/^echo "── Phase 2: browser E2E (Playwright)/,$p' "$GATE" | grep -v 'CORE FLOW GATE GREEN')
) || rc=$?
rm -f "$GATE_WARNPUNKTE"
echo "[phase2-after] Phase 2's warn specs ended with $rc — the delivery was already out; a red here warns, it stops nothing."
exit 0
