#!/usr/bin/env bash
# Records the app server's work folder before the deploy resets it (1396d) and
# reports a finding: measured over there through the door, judged here by
# worktree-foreign.py. Called by both deploy jobs of deploy.yml.
#
#   worktree-record.sh <dssh>      env: REPO_API, FORGEJO_TOKEN
#
# A call that fails writes its REAL reason (7005): exit 255 is ssh itself, any
# other code is the door's or the measurement's, with its last line. Until then
# every failure read "ssh-failed", also when ssh had worked.
set -u
DSSH=$1
HERE="$(cd "$(dirname "$0")" && pwd)"
# A fresh folder per run: /tmp outlives the job, an old report must not be sent again.
T="$(mktemp -d "${RUNNER_TEMP:-/tmp}/worktree-record.XXXXXX")"
trap 'rm -rf "$T"' EXIT

rc=0
"$DSSH" measure worktree > "$T/messung" 2> "$T/err" || rc=$?
cat "$T/err" >&2
if [ "$rc" -ne 0 ]; then
  if [ "$rc" -eq 255 ]; then wer="the SSH connection failed"
  else wer="the measurement on the server failed"; fi
  grund="$(grep -v '^[[:space:]]*$' "$T/err" | tail -n 1 | tr -d '`\r' | cut -c1-300)"
  # On a line of its own: a measurement cut off in the middle ends without one.
  printf '\narbeitsordner-blind %s (exit %s): %s\n' "$wer" "$rc" "${grund:-no message}" >> "$T/messung"
fi
python3 -B "$HERE/worktree-foreign.py" "$T/messung" "$T/issue.json" --ort deploy
if [ -f "$T/issue.json" ]; then
  python3 "$HERE/report-failure.py" "$T/issue.json"
fi
