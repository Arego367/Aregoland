#!/usr/bin/env bash
#
# BUILD AND START — the one check before main (cover sheet 2869, Aras 2869aq).
#
# Not a test. It answers two questions about exactly the checked-out commit:
# does the app build (and the browser extension, 5430b), and does the signaling server start and answer — started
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

schritt "build: pnpm build (generate, delete-confirm check, tsc --noEmit, vite build)"
if ! pnpm build > "$DATEN/build.log" 2>&1; then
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
EINSTIEG="$(printf '%s\n' "$BILD" | head -n 1)"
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
