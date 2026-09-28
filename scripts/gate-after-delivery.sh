#!/usr/bin/env bash
# What deploy.yml's job gate-after-delivery does, on the build server, in the
# checkout of the tested state (cover sheets 2563aq, 2563bk).
#
# WHAT IT RUNS. Phase 2's warn specs (scripts/gate-phase2-after.sh, the list the
# gate wrote beside the result file), then the mutant probe — last, because CC
# reads a state once its probe file stands.
#
# WHEN IT DOES NOT (2563bk). The build server has one runner. Measured
# 27.09.2026: this job takes ~20 min and holds that runner, so a push that came
# during a run waited for it — 69 and 76 min from push to deploy for two pushes
# back to back, against a 25-min gate. So a job whose state is already
# SUPERSEDED — `origin/main` has moved past it, a newer state (which contains
# this one) is queued behind — is dropped before it starts: the newer state's
# job runs the same warn specs on a tree that holds this one. A job that has
# started always finishes; nothing is cancelled mid-run.
#
# THE BOUND (L1 — warn stays seen). Under steady pushing every job could be
# superseded, and the warn specs would never run. So a job is dropped only
# while the last job that really ran is younger than $GATE_AFTER_BOUND_MIN
# minutes (default 360 = 6 h; the stamp `after-delivery.last-ran` beside the
# result files). Past it the job runs, superseded or not.
#
# A DROPPED JOB LEAVES A LINE in its state's result file —
# {"lauf":"(after-delivery)","phase":"2-after","ausgelassen":true,"ersetzt":"<sha>"}
# — and an empty probe file, so CC reads the state at once and knows its
# Phase-2 warn evidence is missing, not green: a Phase-2 warn red on a later
# state is compared with the last state where they ran, and the warning names
# the dropped states as possible causes (server/appGateClasses.ts,
# `standEinordnen`).
#
# Never red: the delivery is out; this stops nothing. Check:
# tests/gate-after-delivery-selftest.sh.
#
# Usage: bash scripts/gate-after-delivery.sh <state>   (cwd: the checkout, at <state>)
#   env: ERG_ORDNER (default /root/.aregoland-gate-results), GATE_AFTER_BOUND_MIN (360)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0
STAND="${1:-}"
ERG_ORDNER="${ERG_ORDNER:-/root/.aregoland-gate-results}"
BOUND_MIN="${GATE_AFTER_BOUND_MIN:-360}"
ERG="$ERG_ORDNER/$STAND.jsonl"
STEMPEL="$ERG_ORDNER/after-delivery.last-ran"
[ -n "$STAND" ] && [ -f "$ERG" ] || { echo "[after-delivery] no result file for ${STAND:-(no state named)} — nothing run."; exit 0; }

neuer="$(git rev-parse --verify --quiet 'origin/main^{commit}' 2>/dev/null || true)"
ueberholt=0
if [ -n "$neuer" ] && [ "$neuer" != "$STAND" ] && git merge-base --is-ancestor "$STAND" "$neuer" 2>/dev/null; then
  ueberholt=1
fi
jung=0
[ -n "$(find "$STEMPEL" -mmin "-$BOUND_MIN" 2>/dev/null)" ] && jung=1

if [ "$ueberholt" = 1 ] && [ "$jung" = 1 ]; then
  printf '{"lauf":"(after-delivery)","phase":"2-after","ausgelassen":true,"ersetzt":"%s"}\n' "$neuer" >> "$ERG"
  : >> "$ERG_ORDNER/$STAND.mutants.jsonl"
  echo "[after-delivery] dropped: $STAND is superseded by $neuer, whose job runs the same warn specs; the last job that ran is younger than $BOUND_MIN min. Noted in the result file."
  exit 0
fi
if [ "$ueberholt" = 1 ]; then
  echo "[after-delivery] superseded by $neuer, but no job has run for $BOUND_MIN min or more — running anyway (the bound, 2563bk)."
fi

GATE_ERGEBNIS_DATEI="$ERG" timeout -k 60s 2400s bash scripts/gate-phase2-after.sh "$ERG_ORDNER/$STAND.phase2-nachher" || true
timeout -k 30s 1200s bash scripts/gate-mutant-probe.sh "$ERG" || true
touch "$STEMPEL" || true
echo "[after-delivery] ran for $STAND."
exit 0
