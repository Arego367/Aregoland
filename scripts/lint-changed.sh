#!/usr/bin/env bash
#
# LINT WHAT THIS CHANGE TOUCHES (6002) — eslint before main, on the files the
# checked-out commit changes.
#
# Why: `pnpm lint --quiet` stood only in tests/core-flows-gate.sh Phase 0,
# which left the landing path with 2869. From then on nothing linted before
# main, and by 6.12.2026 main carried 316 lint errors (raw storage reads, new
# senders outside the send-bolt list, new exhaustive-deps hits, the native
# vector writers never linted at all) — found only by the daily Phase 0
# routine (5972d). A full `eslint .` takes ~80 s; the files of one change take
# a few seconds, and that is all a change can break.
#
# Which files: the diff from where the commit leaves main to the commit
# (`git merge-base origin/main HEAD`). On main itself (deploy.yml's gate job)
# that is the last commit (HEAD~1..HEAD). A change to the lint's own setup
# (eslint.config.js, the suppressions, package.json, the lockfile, .gitignore
# — it feeds the ignore list) can turn any file red, so then every file is
# linted. Without git history to compare, every file too.
#
# Errors only (`--quiet`), like the routine: a warning never stopped anything.
#
#   bash scripts/lint-changed.sh      exit 0 = green, 1 = lint errors, 2 = eslint could not run
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

full() {
  echo "[lint-changed] $1 — linting every file (eslint .)"
  exec pnpm exec eslint . --quiet
}

git rev-parse --verify -q HEAD > /dev/null 2>&1 || full "no git history here"
if git rev-parse --verify -q origin/main > /dev/null 2>&1; then
  base=$(git merge-base origin/main HEAD 2> /dev/null) || full "no common base with origin/main"
else
  base=""
fi
if [ -z "$base" ] || [ "$base" = "$(git rev-parse HEAD)" ]; then
  base=$(git rev-parse --verify -q HEAD~1) || full "no parent commit to compare with"
fi

mapfile -t changed < <(git diff --name-only --diff-filter=ACMR "$base" HEAD)
for f in "${changed[@]}"; do
  case "$f" in
    eslint.config.js | eslint-suppressions.json | package.json | pnpm-lock.yaml | .gitignore)
      full "$f changed" ;;
  esac
done

files=()
for f in "${changed[@]}"; do
  case "$f" in
    *.js | *.mjs | *.cjs | *.ts | *.mts | *.cts | *.tsx | *.jsx) [ -f "$f" ] && files+=("$f") ;;
  esac
done
if [ "${#files[@]}" -eq 0 ]; then
  echo "[lint-changed] no script file changed since ${base:0:9} — nothing to lint"
  exit 0
fi
echo "[lint-changed] ${#files[@]} changed file(s) since ${base:0:9}"
# --no-warn-ignored: a changed file under an ignored folder (tests/, core/ …)
# is simply skipped, as `eslint .` skips it.
exec pnpm exec eslint --quiet --no-warn-ignored -- "${files[@]}"
