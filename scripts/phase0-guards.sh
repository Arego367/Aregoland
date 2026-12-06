#!/usr/bin/env bash
#
# PHASE 0 GUARDS ON A SCHEDULE — the static guards that left the landing path
# with tests/core-flows-gate.sh (Aras 2869: no script wall before main) and then
# ran nowhere (5972). The ceo decided at 5972b: the few quick, deterministic
# ones run in scripts/build-start-check.sh before main; ALL of them, plus the
# live-region ledger (maintenance, 2238), run here, as a helper routine on a
# fresh copy of origin/main (`kz-main-copy`). A red line opens a task with its
# cause (Regel 144) — it never stops a delivery.
#
# ONE LIST, NOT TWO: the guards are read from the Phase 0 lines of
# tests/core-flows-gate.sh (`<cmd> || phase0_rot $? $LINENO`), so a guard added
# there runs here without anyone having to know. The gate's own pre-run
# (GATE_NUR_PHASE0=1) is no substitute: it turns a red guard into a warning
# and ends "Phase 0 green" (measured 6.12.2026: lint, rohr-abbruch and
# live-region red, verdict green).
#
#   bash scripts/phase0-guards.sh        exit 0 = every guard green
#                                        exit 1 = at least one red (named at the end)
#                                        exit 2 = the list could not be read
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

GATE=tests/core-flows-gate.sh
mapfile -t GUARDS < <(sed -nE 's/^((node|bash|python3|pnpm) [^|]*[^ |]) *\|\| phase0_rot \$\? \$LINENO$/\1/p' "$GATE")
# The ledger half of the live-region guard (2238): not a Phase 0 line, it was
# the maintenance loop's — and nobody read it from 18.11 to 6.12 (78 vs 139).
GUARDS+=("node tests/live-region-guard.smoke.mjs --ledger")

# Anchor: on 6.12.2026 the gate held 25 Phase 0 lines. Far fewer means the
# pattern no longer matches the gate's form — then this run would be green
# about nothing.
if [ "${#GUARDS[@]}" -lt 20 ]; then
  echo "[phase0-guards] only ${#GUARDS[@]} guard line(s) read from $GATE — the form of its Phase 0 lines changed; fix the pattern here."
  exit 2
fi

# Several guards read the tree through git (rohr-abbruch: `git ls-files`,
# report-texts-english: `git grep`) — they were written for the gate's
# checkout. `kz-main-copy` is no git tree, and there rohr-abbruch went red with
# "not a git repository" (helper's dry run, 5972h). So a tree without git gets
# a throwaway one: everything not ignored by .gitignore, committed once — the
# same file set a checkout of main has. A real checkout is left alone.
if ! git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  echo "[phase0-guards] no git tree here — making a throwaway one so the git-reading guards see the tracked files"
  if ! { git init -q && git add -A && git -c user.name=phase0-guards -c user.email=phase0-guards@localhost commit -qm "phase0-guards: copy of main"; } > /dev/null 2>&1; then
    echo "[phase0-guards] could not make the throwaway git tree — the git-reading guards would measure nothing."
    exit 2
  fi
fi

LOGS=$(mktemp -d "${TMPDIR:-/tmp}/phase0-guards-XXXXXX") || exit 2
RED=()
i=0
for cmd in "${GUARDS[@]}"; do
  i=$((i + 1))
  log="$LOGS/$i.log"
  t0=$(date +%s)
  # Each guard under its own budget: one that hangs must not hide the others.
  read -r -a argv <<< "$cmd"
  timeout -k 10s 600s "${argv[@]}" > "$log" 2>&1
  rc=$?
  dt=$(( $(date +%s) - t0 ))
  if [ $rc -eq 0 ]; then
    echo "[phase0-guards] green  ${dt}s  $cmd"
  else
    echo "[phase0-guards] RED    ${dt}s  $cmd  (exit $rc)"
    RED+=("$cmd")
    tail -n 30 "$log" | sed 's/^/    /'
  fi
done
rm -rf -- "${LOGS:?}"

echo
if [ "${#RED[@]}" -eq 0 ]; then
  echo "[phase0-guards] all ${#GUARDS[@]} guards green."
  exit 0
fi
echo "[phase0-guards] ${#RED[@]} of ${#GUARDS[@]} guards RED — one task each, with its cause (Regel 144):"
for cmd in "${RED[@]}"; do echo "  - $cmd"; done
exit 1
