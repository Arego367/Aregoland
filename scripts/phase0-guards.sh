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
# PHASE 1, THE STATIC HALF (6017b): the same cut left the ~1000 smokes of
# Phase 1 (every tests/*.smoke.mjs, tests/gate-runs.bash) running nowhere too;
# tests/deploy-health-form.smoke.mjs was red on main from 1.11 to 6.12 unseen
# (6015). The ceo decided at 6017b: the static ones — no device, no server, no
# browser — run here as well, after the Phase 0 guards. The set is the gate's
# own Phase 1 glob (same file, same derivation) minus PHASE1_NOT_STATIC below,
# so a new smoke runs here from its first day. What needs a device stays with
# the test devices (2869). Measured 6.12.2026 on a copy of main: 963 static
# smokes, 8 at a time ~6 min (46 CPU min), 10 red (tasks named at 6017).
#
#   bash scripts/phase0-guards.sh [--only phase0|phase1]
#                                        exit 0 = every guard and smoke green
#                                        exit 1 = at least one red (named at the end)
#                                        exit 2 = a list could not be read
#   PHASE1_PARALLEL=<n>                  static smokes at a time (default 8)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

ONLY=""
if [ "${1:-}" = "--only" ]; then
  case "${2:-}" in phase0|phase1) ONLY="$2" ;; *) echo "[phase0-guards] --only phase0|phase1"; exit 2 ;; esac
fi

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
[ "$ONLY" = phase1 ] && GUARDS=()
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
# ── Phase 1, static half (6017b) ─────────────────────────────────────────────
# `path|reason`, one sentence why a smoke does not run here. Sorted 6.12.2026
# by what each file does (a spawned signaling server, a byte or HTTP server on
# a port, a live WebSocket line, a launched browser) and by the needs column of
# tests/gate-classes.json. A static smoke never stands here for being red:
# a red one gets a task (Regel 144), an obsolete one is deleted.
PHASE1_NOT_STATIC=(
  "tests/backup-aufbewahrung.smoke.mjs|gate-classes: needs host state"
  "tests/child-switches-signature.smoke.mjs|starts the signaling server on a local port"
  "tests/folder-sync.smoke.mjs|opens a local server on a port"
  "tests/haus-kennung-bindung.smoke.mjs|starts the signaling server on a local port"
  "tests/haus-identity.smoke.mjs|starts the signaling server on a local port"
  "tests/house-call-line.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/house-keys-line.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/house-node-line.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/guardian-relay-zustellung.smoke.mjs|starts the signaling server on a local port"
  "tests/house-sync-line.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/house-rooms.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/identity-join.smoke.mjs|starts the signaling server on a local port"
  "tests/identity-contact-flow.smoke.mjs|starts the signaling server on a local port"
  "tests/identity-recovery.smoke.mjs|starts the signaling server on a local port"
  "tests/inbox-identities.smoke.mjs|starts the signaling server on a local port"
  "tests/inbox-identities-late.smoke.mjs|starts the signaling server on a local port"
  "tests/kanal-leitung-wiederaufbau.smoke.mjs|opens a live WebSocket line to a local server"
  "tests/media-retrieval.smoke.mjs|opens a local server on a port"
  "tests/mls-wiederverbinden.smoke.mjs|starts the signaling server on a local port"
  "tests/nest-browser-line.smoke.mjs|opens a local server on a port"
  "tests/nest-card-line.smoke.mjs|opens a local server on a port"
  "tests/nest-at-rest.smoke.mjs|opens a local server on a port"
  "tests/nest-child-place.smoke.mjs|opens a local server on a port"
  "tests/nest-cors.smoke.mjs|opens a local server on a port"
  "tests/nest-contact-keys.smoke.mjs|opens a local server on a port"
  "tests/nest-folders.smoke.mjs|opens a local server on a port"
  "tests/nest-held-proof.smoke.mjs|opens a local server on a port"
  "tests/nest-low-rest.smoke.mjs|opens a local server on a port"
  "tests/nest-line-per-contact.smoke.mjs|opens a local server on a port"
  "tests/nest-mail-take.smoke.mjs|opens a local server on a port"
  "tests/nest-place-leave.smoke.mjs|opens a local server on a port"
  "tests/nest-relay.smoke.mjs|opens a local server on a port"
  "tests/nest-rotate-app.smoke.mjs|opens a local server on a port"
  "tests/nest-rest-rotation.smoke.mjs|opens a local server on a port"
  "tests/nest-rotation.smoke.mjs|opens a local server on a port"
  "tests/nest-sealed.smoke.mjs|opens a local server on a port"
  "tests/nest-piece-client.smoke.mjs|opens a local server on a port"
  "tests/nest-sync-at-rest.smoke.mjs|opens a local server on a port"
  "tests/nest-sync-child-fill.smoke.mjs|opens a local server on a port"
  "tests/nest-update.smoke.mjs|opens a local server on a port"
  "tests/nest-upload-pieces.smoke.mjs|opens a local server on a port"
  "tests/nest-reseal.smoke.mjs|opens a local server on a port"
  "tests/nest-upload-queue.smoke.mjs|opens a local server on a port"
  "tests/nest-mail-sealed-take.smoke.mjs|opens a local server on a port"
  "tests/nest-mail-body-take.smoke.mjs|opens a local server on a port"
  "tests/olm-core-csp.smoke.mjs|launches a browser (Playwright)"
  "tests/report-failure-read-token.smoke.mjs|opens a local server on a port"
  "tests/report-failure-outdated.smoke.mjs|opens a local server on a port"
  "tests/report-failure-address.smoke.mjs|opens a local server on a port"
  "tests/report-failure-resolved.smoke.mjs|opens a local server on a port"
  "tests/testmode-virtual-accounts.smoke.mjs|starts the signaling server on a local port"
)
SMOKES_RUN=0
if [ "$ONLY" != phase0 ]; then
  # The gate's own derivation: its Phase 1 glob minus GATE_OUTSIDE and minus
  # what a gate code line calls by name (the Phase 0 guards ran above). Its
  # GATE_OUTSIDE holds specs only, GATE_FIRST only orders — neither changes
  # the smoke set, so both are left empty here.
  GATE_OUTSIDE=()
  GATE_FIRST=()
  # shellcheck source=../tests/gate-runs.bash
  source tests/gate-runs.bash
  gate_laeufe "$GATE"
  declare -A NOT_STATIC=()
  for e in "${PHASE1_NOT_STATIC[@]}"; do
    f="${e%%|*}"
    NOT_STATIC["$f"]=1
    # A stale entry hides nothing today but would hide a new file of the same
    # name tomorrow — the list stays true to the tree.
    if [ ! -f "$f" ]; then
      echo "[phase0-guards] RED    PHASE1_NOT_STATIC names $f, which is gone — drop the entry here."
      RED+=("PHASE1_NOT_STATIC: $f gone")
    fi
  done
  STATIC=()
  for f in "${SMOKE_TESTS[@]}"; do
    [ -n "${NOT_STATIC[$f]:-}" ] || STATIC+=("$f")
  done
  # Anchor, like the Phase 0 one: 963 on 6.12.2026. Far fewer means the glob
  # or the gate's call form changed — a green run about nothing.
  if [ "${#STATIC[@]}" -lt 500 ]; then
    echo "[phase0-guards] only ${#STATIC[@]} static smoke(s) from tests/gate-runs.bash — the derivation changed; fix it here."
    rm -rf -- "${LOGS:?}"
    exit 2
  fi
  TSX=node_modules/.bin/tsx
  if [ ! -x "$TSX" ]; then
    echo "[phase0-guards] $TSX missing — the smokes import real modules from src/; run this on kz-main-copy (it installs node_modules)."
    rm -rf -- "${LOGS:?}"
    exit 2
  fi
  echo "[phase0-guards] Phase 1 static: ${#STATIC[@]} smokes, ${PHASE1_PARALLEL:-8} at a time (${#PHASE1_NOT_STATIC[@]} not static, listed in this file)"
  t0=$(date +%s)
  mkdir -p "$LOGS/p1"
  # Each smoke under its own budget and its own log; the exit code lands in
  # <log>.rc so the verdict is read after all have run, not from xargs.
  printf '%s\0' "${STATIC[@]}" | xargs -0 -P "${PHASE1_PARALLEL:-8}" -I{} bash -c '
    f="$1"; log="$2/p1/$(basename "$f" .smoke.mjs).log"
    timeout -k 10s 300s "$3" "$f" > "$log" 2>&1 < /dev/null
    echo $? > "$log.rc"' _ {} "$LOGS" "$TSX"
  for f in "${STATIC[@]}"; do
    log="$LOGS/p1/$(basename "$f" .smoke.mjs).log"
    rc=$(cat "$log.rc" 2>/dev/null || echo "no exit code")
    SMOKES_RUN=$((SMOKES_RUN + 1))
    if [ "$rc" != 0 ]; then
      echo "[phase0-guards] RED    npx tsx $f  (exit $rc)"
      RED+=("npx tsx $f")
      tail -n 30 "$log" | sed 's/^/    /'
    fi
  done
  echo "[phase0-guards] Phase 1 static done in $(( $(date +%s) - t0 ))s"
fi
rm -rf -- "${LOGS:?}"

echo
TOTAL=$(( ${#GUARDS[@]} + SMOKES_RUN ))
if [ "${#RED[@]}" -eq 0 ]; then
  echo "[phase0-guards] all ${#GUARDS[@]} guards and ${SMOKES_RUN} static smokes green."
  exit 0
fi
echo "[phase0-guards] ${#RED[@]} of ${TOTAL} runs RED — one task each, with its cause (Regel 144):"
for cmd in "${RED[@]}"; do echo "  - $cmd"; done
exit 1
