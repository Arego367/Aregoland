#!/usr/bin/env bash
# An unsigned build is never delivered — on every path (task 2465; S7, S8, S12).
#
# Runs the REAL restart-frontend.sh in a scratch copy, with stubs in front of
# PATH for what would touch the machine: `pnpm` (install, and `vite build` writes
# a tiny page), `cargo` (plays `cargo tauri signer`), `nginx` and `systemctl`
# (record the call). No network, no server, no browser, about a second.
#
# What it holds:
#   * one-machine path (`all`, no switch — deploy-manual, the way back):
#     unsigned → exit 90, dist-* (what nginx serves), the signaling manifest and
#     nginx untouched, the staged folders gone; the message says who resolves it;
#   * delivery door (`--publish-only`, the push path's app server): an unsigned
#     dist-incoming-* → exit 90, nothing swapped, nothing reloaded;
#   * `--build-only` (the push path's build server): unsigned → exit 90, the
#     code deploy.yml keys "do not transfer" on (tests/deploy-watchdog-selftest.py);
#   * the controls: signed, both the one-machine path and the door deliver —
#     so it is the signature that stops them, not a broken rig.
#
# The only change to the copy: the root check is cut out (the stubs need no
# root), and that cut is asserted, so a changed check shows here.
#
# By hand:  bash tests/unsigned-delivery-selftest.sh
set -uo pipefail

WURZEL="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRATCH="$(mktemp -d "${TMPDIR:-/tmp}/unsigned-delivery.XXXXXX")"
trap 'rm -rf "$SCRATCH"' EXIT
FEHLER=0

pruefe() {  # <description> <0 = true>
  if [ "$2" -eq 0 ]; then echo "  ok   $1"; else echo "  RED  $1"; FEHLER=$((FEHLER + 1)); fi
}
wahr() { "$@" >/dev/null 2>&1 && echo 0 || echo 1; }

# ── stubs ────────────────────────────────────────────────────────────────────
STUBS="$SCRATCH/stubs"
mkdir -p "$STUBS"
cat > "$STUBS/pnpm" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = install ] && exit 0
if [ "${1:-} ${2:-} ${3:-}" = "exec vite build" ]; then
  out=""; while [ $# -gt 0 ]; do [ "$1" = --outDir ] && out="$2"; shift; done
  [ -n "$out" ] || exit 2
  rm -rf "$out"; mkdir -p "$out/assets"
  echo "<html>NEW</html>" > "$out/index.html"
  echo "console.log(1)" > "$out/assets/a.js"
  exit 0
fi
echo "pnpm stub: unexpected call $*" >&2; exit 2
EOF
# cargo tauri signer sign [-f key] -p pw FILE → FILE.sig, base64 of a minisig text.
cat > "$STUBS/cargo" <<'EOF'
#!/usr/bin/env bash
[ "${1:-} ${2:-} ${3:-}" = "tauri signer sign" ] || exit 2
f="${!#}"
printf 'untrusted comment: stub\nRWQstub\ntrusted comment: stub\nstub\n' | base64 -w0 > "$f.sig"
EOF
cat > "$STUBS/nginx" <<'EOF'
#!/usr/bin/env bash
echo "nginx $*" >> "$AUFRUFE"
EOF
cat > "$STUBS/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >> "$AUFRUFE"
[ "${1:-}" = is-active ] && exit 3
exit 0
EOF
chmod +x "$STUBS"/*

# A fresh checkout: the script, a git HEAD, a signaling volume, the previous
# (served) state in dist-*.
neuer_ort() {  # <name> [signed] → path
  local ort="$SCRATCH/$1"
  mkdir -p "$ort/signaling-server/data"
  # Cut exactly the root check out; everything else is the script as it stands.
  # Matched by its start: 2650aj added a build-account exception after the
  # EUID test on the same line, and the whole-line match found nothing.
  awk '
    /^if \[\[ \$EUID -ne 0 \]\]/ { skip = 1; cut++; next }
    skip && /^fi$/ { skip = 0; next }
    !skip { print }
    END { if (cut != 1) exit 3 }
  ' "$WURZEL/restart-frontend.sh" > "$ort/restart-frontend.sh" || { echo "root check not found exactly once in restart-frontend.sh — this test needs updating" >&2; : > "$SCRATCH/rig-broken"; exit 1; }
  chmod +x "$ort/restart-frontend.sh"
  # restart-frontend.sh calls helpers from scripts/ (2650bz Nest installer,
  # 3510bp node installer, 3653c store-bundle check, …); the copy has no
  # scripts/, so a stub stands in for EVERY helper the script names — read
  # from the script itself, not a hand-kept list (6003: two helpers added
  # after the list was written broke every build run here). This test is
  # about signing.
  mkdir -p "$ort/scripts"
  local helfer
  for helfer in $(grep -o '\$SCRIPT_DIR/scripts/[A-Za-z0-9._-]*' "$WURZEL/restart-frontend.sh" | sed 's|.*/||' | sort -u); do
    case "$helfer" in
      *.sh)       printf '#!/bin/bash\necho "%s stub $*" >> "${AUFRUFE:-/dev/null}"\n' "$helfer" > "$ort/scripts/$helfer" ;;
      *.mjs|*.js) printf 'import { appendFileSync } from "node:fs";\nif (process.env.AUFRUFE) appendFileSync(process.env.AUFRUFE, "%s stub " + process.argv.slice(2).join(" ") + "\\n");\n' "$helfer" > "$ort/scripts/$helfer" ;;
      *) echo "restart-frontend.sh calls scripts/$helfer — no stub kind for it; this test needs updating" >&2; : > "$SCRATCH/rig-broken"; exit 1 ;;
    esac
  done
  ( cd "$ort" && git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m t )
  for z in dev app; do
    mkdir -p "$ort/dist-$z"
    echo "<html>OLD</html>" > "$ort/dist-$z/index.html"
    echo "old" > "$ort/dist-$z/build-commit.txt"
    echo '{"hash":"old"}' > "$ort/dist-$z/version.json"
  done
  echo '{"hash":"old"}' > "$ort/signaling-server/data/version-dev.json"
  echo '{"hash":"old"}' > "$ort/signaling-server/data/version-prod.json"
  if [ "${2:-}" = signed ]; then mkdir -p "$ort/secrets"; : > "$ort/secrets/tauri-signing.env"; fi
  echo "$ort"
}
lauf() {  # <place> <args…> → exit code; output in <place>/out.txt, calls in <place>/calls.txt
  local ort="$1"; shift
  local rc=0
  : > "$ort/calls.txt"
  ( cd "$ort" && AUFRUFE="$ort/calls.txt" HOME="$SCRATCH/home" PATH="$STUBS:$PATH" \
      NODE_COMPILE_CACHE="$SCRATCH/ncc" ./restart-frontend.sh "$@" ) > "$ort/out.txt" 2>&1 || rc=$?
  echo "$rc"
}
unveraendert() {  # <place> — served state and signaling manifest are the old ones
  local ort="$1"
  grep -q OLD "$ort/dist-dev/index.html" && grep -q OLD "$ort/dist-app/index.html" \
    && grep -q '"old"' "$ort/signaling-server/data/version-dev.json" \
    && grep -q '"old"' "$ort/signaling-server/data/version-prod.json" \
    && [ ! -e "$ort/signaling-server/data/known-commits-dev.log" ] \
    && ! grep -q "reload" "$ort/calls.txt"
}

# ── 1. one-machine path, unsigned ────────────────────────────────────────────
echo "One-machine path (deploy-manual), no signing key:"
ORT="$(neuer_ort voll)"
RC="$(lauf "$ORT" all)"
pruefe "ends with 90 (got $RC)" "$([ "$RC" = 90 ] && echo 0 || echo 1)"
pruefe "dist-*, signaling manifest and nginx stay at the previous state" "$(wahr unveraendert "$ORT")"
pruefe "the staged folders are thrown away" "$(wahr test ! -e "$ORT/dist-build-tmp-dev" -a ! -e "$ORT/dist-build-tmp-app")"
pruefe "says it was not delivered and who resolves it (P14)" \
  "$(grep -q "NOT delivered" "$ORT/out.txt" && grep -q "whoever holds the signing key" "$ORT/out.txt" && echo 0 || echo 1)"
RC_PROD="$(lauf "$(neuer_ort voll-prod)" prod)"
pruefe "prod alone: ends with 90 too (got $RC_PROD)" "$([ "$RC_PROD" = 90 ] && echo 0 || echo 1)"

# ── 2. build-only, unsigned ──────────────────────────────────────────────────
echo "Build server (--build-only), no signing key:"
ORT="$(neuer_ort bau)"
RC="$(lauf "$ORT" all --build-only)"
pruefe "ends with 90 — deploy.yml then does not transfer (got $RC)" "$([ "$RC" = 90 ] && echo 0 || echo 1)"
pruefe "touches neither the signaling volume nor nginx" \
  "$(grep -q '"old"' "$ORT/signaling-server/data/version-prod.json" && ! grep -q reload "$ORT/calls.txt" && echo 0 || echo 1)"

# ── 3. delivery door, unsigned incoming ──────────────────────────────────────
echo "Delivery door (--publish-only), an unsigned bundle arrives:"
BAU="$(neuer_ort bau-fuer-tuer)"
lauf "$BAU" all --build-only >/dev/null
ORT="$(neuer_ort tuer)"
cp -a "$BAU/dist-dev" "$ORT/dist-incoming-dev"
cp -a "$BAU/dist-app" "$ORT/dist-incoming-app"
RC="$(lauf "$ORT" all --publish-only)"
pruefe "ends with 90 (got $RC)" "$([ "$RC" = 90 ] && echo 0 || echo 1)"
pruefe "nothing swapped in, signaling manifest and nginx untouched" "$(wahr unveraendert "$ORT")"
pruefe "names what is missing" "$(wahr grep -q "SHA256SUMS.minisig" "$ORT/out.txt")"
# app signed list, but version.json without a shell signature: the door still refuses.
ORT="$(neuer_ort tuer-app)"
SIG_BAU="$(neuer_ort bau-signiert signed)"
lauf "$SIG_BAU" prod --build-only >/dev/null
cp -a "$SIG_BAU/dist-app" "$ORT/dist-incoming-app"
sed -i '/shellBundle/d; s/"buildCommit": "\([0-9a-f]*\)",$/"buildCommit": "\1"/' "$ORT/dist-incoming-app/version.json"
RC="$(lauf "$ORT" prod --publish-only)"
pruefe "app without shellBundleSignature is refused (got $RC)" \
  "$([ "$RC" = 90 ] && grep -q OLD "$ORT/dist-app/index.html" && echo 0 || echo 1)"

# ── 4. controls: signed, both paths deliver ──────────────────────────────────
echo "Controls, with a signature:"
ORT="$(neuer_ort voll-signiert signed)"
RC="$(lauf "$ORT" all)"
pruefe "one-machine path delivers (exit $RC, new page served)" \
  "$([ "$RC" = 0 ] && grep -q NEW "$ORT/dist-dev/index.html" && grep -q NEW "$ORT/dist-app/index.html" \
      && [ -s "$ORT/dist-app/SHA256SUMS.minisig" ] && grep -q shellBundleSignature "$ORT/dist-app/version.json" \
      && grep -q shellBundleSignature "$ORT/signaling-server/data/version-prod.json" \
      && grep -q "reload" "$ORT/calls.txt" && echo 0 || echo 1)"
BAU="$(neuer_ort bau-signiert-alle signed)"
RC_BAU="$(lauf "$BAU" all --build-only)"
ORT="$(neuer_ort tuer-signiert)"
cp -a "$BAU/dist-dev" "$ORT/dist-incoming-dev"
cp -a "$BAU/dist-app" "$ORT/dist-incoming-app"
RC="$(lauf "$ORT" all --publish-only)"
pruefe "build-only signed ends 0, the door delivers it (exits $RC_BAU/$RC)" \
  "$([ "$RC_BAU" = 0 ] && [ "$RC" = 0 ] && grep -q NEW "$ORT/dist-dev/index.html" && grep -q NEW "$ORT/dist-app/index.html" \
      && [ ! -e "$ORT/dist-incoming-app" ] && grep -q "reload" "$ORT/calls.txt" && echo 0 || echo 1)"

# ── 5. the rig itself ────────────────────────────────────────────────────────
# neuer_ort runs in $(…): its exit cannot stop this script, so it leaves a mark.
# A run that died on a file the copy lacks is a broken rig, not a verdict on
# signing — named here, so the next red says so at once (6003).
echo "The rig:"
pruefe "every place was set up (root check cut, helpers stubbed)" "$(wahr test ! -e "$SCRATCH/rig-broken")"
FEHLT="$(grep -l -e 'Cannot find module' -e 'No such file or directory' "$SCRATCH"/*/out.txt 2>/dev/null | sed "s|$SCRATCH/||; s|/out.txt||" | tr '\n' ' ')"
pruefe "no run reached for a file the copy lacks${FEHLT:+ (in: $FEHLT— see its out.txt)}" "$([ -z "$FEHLT" ] && echo 0 || echo 1)"

if [ "$FEHLER" -gt 0 ]; then
  echo
  echo "Unsigned-delivery self-test RED — $FEHLER point(s). Output of the last run:"
  sed 's/^/    /' "$ORT/out.txt"
  exit 1
fi
echo
echo "Unsigned-delivery self-test green."
