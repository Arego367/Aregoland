#!/usr/bin/env bash
#
# BUILD AND START — the one check before main (cover sheet 2869, Aras 2869aq).
#
# Not a test. It answers three questions about exactly the checked-out commit:
# does the app build (and the browser extension, 5430b), does the built app open its
# listen latch with a fresh account (5897), and does the signaling server start and answer — started
# from the files its Docker image holds, not the whole checkout (2986p). Nothing
# about behaviour: whether a change does what it should is the Türsteher's own
# reading of its diff and the cards it touches (Doku/Agents/Lander.md). Aras
# (2869f/j, 2608): no script wall before main — tests/core-flows-gate.sh and
# its ~600 scripts no longer run on the landing path.
#
# Called by .forgejo/workflows/land-gate.yml (on the candidate, before it may
# land) and by deploy.yml's gate job (on main). Exit 0 = builds and starts.
#
#   bash scripts/build-start-check.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
start=$(date +%s)
schritt() { echo "[build-start] $*"; }

# One folder per run for the build log and the server's throwaway data: the
# land gate and deploy.yml's gate job can run at the same time on the build
# server, and a shared fixed log name would show the other run's tail.
DATEN=$(mktemp -d "${TMPDIR:-/tmp}/build-start-XXXXXX") || exit 2

# 5900 — a button label never runs past its button (card 0.1.7). The
# building block lets a squeezed label wrap; a `whitespace-nowrap` on a call
# site or back in `buttonClasses` brings back the overflow of 5356ce at every
# shared row of `flex-1` buttons at once. Static, on the syntax tree, ~1 s.
schritt "guard: button labels wrap (scripts/check-button-wrap.mjs)"
if ! node scripts/check-button-wrap.mjs > "$DATEN/button-wrap.log" 2>&1; then
  cat "$DATEN/button-wrap.log"
  schritt "RED — a button label can overflow its button again."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 6005 — no early-quitting reader right of a pipe in a shell script
# (`| grep -q`, `| head`): under pipefail the writer gets SIGPIPE (141) and a
# hit reads as a miss, about 1 in 1500 runs. The guard stood only in
# core-flows-gate.sh Phase 0 and ran nowhere after 2869; by 6.12 the form was
# back in 105 lines of 38 scripts. Static text scan over `git ls-files`, ~2 s.
schritt "guard: no early-quitting reader right of a pipe (tests/rohr-abbruch.sh)"
if ! timeout -k 10s 120s bash tests/rohr-abbruch.sh > "$DATEN/rohr-abbruch.log" 2>&1; then
  cat "$DATEN/rohr-abbruch.log"
  schritt "RED — a shell script quits reading a pipe early; replacement forms at the top of tests/rohr-abbruch.sh."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 5969 — an announcement that appears is announced (cards 0.1.13 / 0.1.64).
# The live-region guard stood only in tests/core-flows-gate.sh Phase 0, which
# left the landing path with 2869 — and 13 silent announcements landed
# unseen (CameraViewfinder, cloud pickers, the Nest page …). Static, on the
# syntax tree, ~7 s. Its ledger half (--ledger) stays in maintenance (2238).
schritt "guard: announcements stand before their text (tests/live-region-guard.smoke.mjs)"
if ! node tests/live-region-guard.smoke.mjs > "$DATEN/live-region.log" 2>&1; then
  cat "$DATEN/live-region.log"
  schritt "RED — an announcement is mounted together with its text and stays silent."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 5972 — no fixed wait as the last barrier before a test writes account data
# (initFsk() would overwrite it: green alone, red in a full run), in the specs
# and in the smokes. Both stood only in core-flows-gate.sh Phase 0 and ran
# nowhere after 2869; the spec guard was red on main from 15.10 to 6.12.
# Static text scans, < 1 s together. Every other Phase 0 guard runs once a
# day as a helper routine (scripts/phase0-guards.sh), never before main.
for guard in tests/fixed-wait-guard.mjs tests/smoke-fixed-wait-guard.mjs; do
  schritt "guard: no fixed wait before account data ($guard)"
  if ! node "$guard" > "$DATEN/fixed-wait.log" 2>&1; then
    cat "$DATEN/fixed-wait.log"
    schritt "RED — a test bets on the clock before it writes account data."
    rm -rf -- "${DATEN:?}"
    exit 1
  fi
done

# 6015 — every file a scripts/publish-*-installer.sh lays into the bundle has
# its nginx location and its probe in the deploy's health check, and no
# workflow sends a quoted remote script (3533). The smoke stood only in the
# Phase 1 glob of core-flows-gate.sh, which left the landing path with 2869:
# nest/nest-version.json (1.11) and nest/install-proxmox (5927k) went in
# unprobed and it stayed red unseen. Static text scans, < 1 s.
schritt "guard: published bundle files are probed by the health check (tests/deploy-health-form.smoke.mjs)"
if ! node tests/deploy-health-form.smoke.mjs > "$DATEN/deploy-health-form.log" 2>&1; then
  grep -E '^✗' "$DATEN/deploy-health-form.log" || tail -n 30 "$DATEN/deploy-health-form.log"
  schritt "RED — a published installer file has no nginx location or no probe in .forgejo/scripts/deploy-health.sh."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 6068 — every route of signaling-server/server.js has a location in the
# nginx API snippet. /recovery-copy/* and two house continuations went in
# without one and answered 404 from outside (every app start logged it).
# Static text scan, < 1 s.
schritt "guard: every server route is passed on by nginx (scripts/check-nginx-routes.mjs)"
if ! node scripts/check-nginx-routes.mjs > "$DATEN/nginx-routes.log" 2>&1; then
  cat "$DATEN/nginx-routes.log"
  schritt "RED — a server route has no location in deploy/nginx/snippets/aregoland-api-locations.conf."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 6021 — every smoke mutant still applies, or stands in its ledger with one
# sentence (tests/mutants/dead-mutants.tsv, 4456bi). The smoke stood only in
# the Phase 1 glob of core-flows-gate.sh, which left the landing path with
# 2869: nine patches died unseen while their code moved (into the core, or a
# guard line rewritten) until the daily Phase 1 run (6017b). Here the change
# that moves the code must re-anchor its mutant. `git apply --check` per
# patch, ~10 s.
schritt "guard: every smoke mutant applies or stands in the ledger (tests/mutant-ledger.smoke.mjs)"
if ! node tests/mutant-ledger.smoke.mjs > "$DATEN/mutant-ledger.log" 2>&1; then
  grep -E '^(FAIL|  )' "$DATEN/mutant-ledger.log" || tail -n 30 "$DATEN/mutant-ledger.log"
  schritt "RED — a mutant under tests/mutants/tests/ no longer applies: re-anchor it where its code moved, or list it in tests/mutants/dead-mutants.tsv with one sentence."
  rm -rf -- "${DATEN:?}"
  exit 1
fi

# 6002 — no lint error lands. `pnpm lint --quiet` ran only in core-flows-gate.sh
# Phase 0 and left the landing path with 2869; main gathered 316 lint errors
# unseen until the daily Phase 0 routine (5972d) ran it. Only the files this
# commit changes (all of them when the lint's own setup changes), a few
# seconds. The daily routine keeps the full `pnpm lint --quiet`.
schritt "guard: eslint on the changed files (scripts/lint-changed.sh)"
if ! timeout -k 10s 300s bash scripts/lint-changed.sh > "$DATEN/lint.log" 2>&1; then
  tail -n 60 "$DATEN/lint.log"
  schritt "RED — eslint finds an error in what this change touches."
  rm -rf -- "${DATEN:?}"
  exit 1
fi
tail -n 1 "$DATEN/lint.log" | sed 's/^/[build-start] /'

# 5676 — its own budget INSIDE the gate's 1200 s. The gate's outer timeout
# killed the whole run and said only "something hung" (run 21629): the build
# log lay in $DATEN and nobody saw where it stood (it was the native-shared
# vectors check, grown past the budget, not a hang). Now pnpm build runs under
# BUILD_BUDGET seconds (default 1000, the rest is left for the extension and the
# server start) and, when it runs over, the log's tail is printed with exit 124,
# so the gate's "NOT a red build" line still holds and names the stage.
BUILD_BUDGET="${BUILD_BUDGET:-1000}"
schritt "build: pnpm build (generate, delete-confirm check, native-shared check, tsc --noEmit, vite build; budget ${BUILD_BUDGET} s)"
rc=0
timeout -k 20s "${BUILD_BUDGET}s" pnpm build > "$DATEN/build.log" 2>&1 || rc=$?
if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then
  schritt "OVER BUDGET — pnpm build ran over ${BUILD_BUDGET} s and was stopped. Where it stood (last lines):"
  tail -n 40 "$DATEN/build.log"
  rm -rf -- "${DATEN:?}"
  exit 124
fi
if [ $rc -ne 0 ]; then
  schritt "RED — the app does not build. Its last lines:"
  tail -n 40 "$DATEN/build.log"
  rm -rf -- "${DATEN:?}"
  exit 1
fi
schritt "build green ($(( $(date +%s) - start )) s)"

# 5430b — the browser extension builds too (pnpm build:extension, ~5 s). Its
# bundle guard (scripts/extension-bundle-guard.ts, 3724) refuses WebAssembly
# and a bundle past the measured size. No gate ran it until 5430: an app change
# that pulled a core module into the extension graph (CoreRefused) left
# build:extension red from 18.11 to 28.11 (5414) and nobody saw it.
schritt "extension: pnpm build:extension (vite builds + bundle guard)"
if ! pnpm build:extension > "$DATEN/extension.log" 2>&1; then
  schritt "RED — the browser extension does not build. Its last lines:"
  tail -n 40 "$DATEN/extension.log"
  rm -rf -- "${DATEN:?}"
  exit 1
fi
schritt "extension green ($(( $(date +%s) - start )) s)"

# 5897 — the built app STARTS with a fresh account: its listen latch opens.
# On 04.12.2026 (5819) a build passed this check in which every start ended
# with the latch shut — the app built, the server answered, and no message
# reached anybody. The receive setup does not crash anything the build can see;
# it fires `aregoland-listen-setup-failed` and stays shut. The script serves
# dist/ locally, creates an account in headless Chromium (nothing leaves the
# machine) and is red on that event or on a latch that never opens. ~15 s.
schritt "start: built app, fresh account, listen latch opens (scripts/listen-latch-start-check.mjs)"
if ! timeout -k 10s 180s node scripts/listen-latch-start-check.mjs --dist dist > "$DATEN/latch.log" 2>&1; then
  cat "$DATEN/latch.log"
  schritt "RED — the built app does not open its listen latch with a fresh account."
  rm -rf -- "${DATEN:?}"
  exit 1
fi
tail -n 1 "$DATEN/latch.log"
schritt "listen latch green ($(( $(date +%s) - start )) s)"

# The signaling server on a free port, with throwaway data — it must come up
# and answer /api/health. Its real data and port are never touched.
#
# 2986p — FROM THE FILES THE IMAGE HOLDS, not from the checkout. The container
# gets only what signaling-server/Dockerfile's COPY lines name; started from the
# full checkout, a module the COPY line forgot is still there, and the check
# was green while the container crash-looped (acae6d58, user-stats.js, PROD
# 502 on 06.10.2026; transfer-approval.js on 09.09.2026). The list is read from
# the Dockerfile itself (scripts/signaling-image-files.mjs); if it cannot be
# read, this is red with the reason — never a fallback to the checkout.
# The copy sits INSIDE signaling-server/, so packages resolve exactly as before
# (its node_modules, then the root's) while relative imports see only the
# copied files.
if ! BILD="$(node scripts/signaling-image-files.mjs 2>"$DATEN/image-files.err")"; then
  schritt "RED — the signaling image's file list cannot be read from signaling-server/Dockerfile:"
  cat "$DATEN/image-files.err"
  rm -rf -- "${DATEN:?}"
  exit 1
fi
EINSTIEG="$(sed -n 1p <<<"$BILD")"
APP=$(mktemp -d signaling-server/.image-start-XXXXXX) || { rm -rf -- "${DATEN:?}"; exit 2; }
trap 'rm -rf -- "${APP:?}"' EXIT
printf '%s\n' "$BILD" | tail -n +2 | while IFS= read -r f; do cp -p -- "signaling-server/$f" "$APP/"; done
schritt "image files: $(( $(printf '%s\n' "$BILD" | wc -l) - 1 )) from the Dockerfile's COPY lines, entry $EINSTIEG"
PORT=$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close()})')
schritt "start: signaling server on port $PORT from the image files (data in $DATEN)"
( cd "$APP" && PORT="$PORT" DB_PATH="$DATEN/spaces.db" VERSION_DATA_DIR="$DATEN" \
    exec node "$EINSTIEG" ) > "$DATEN/server.log" 2>&1 &
PID=$!
ok=0
for _ in $(seq 1 60); do
  if ! kill -0 "$PID" 2>/dev/null; then break; fi
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/api/health" > /dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done
kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null
if [ "$ok" != 1 ]; then
  schritt "RED — the signaling server did not answer /api/health within 30 s. Its last lines:"
  tail -n 40 "$DATEN/server.log"
  rm -rf -- "${DATEN:?}"
  exit 1
fi
rm -rf -- "${DATEN:?}"
schritt "GREEN — builds and starts ($(( $(date +%s) - start )) s)"
