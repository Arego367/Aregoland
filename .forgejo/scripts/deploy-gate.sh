#!/usr/bin/env bash
# deploy.yml's gate — build and start the tip of main (2981; tasks 525, 1909,
# 2869). Runs on the deploy runner as build-deploy (no root, no build lock, no
# /root/Aregoland), in its own workspace ~/workspace/gate, called by the step
# „Build-start check on the build server" of the job `core-flows-gate`.
#
# THE TESTED STATE (1909): `origin/main` is resolved ONCE after the fetch,
# reported as `[gate-stand] <commit>` before anything is checked, and exactly
# this commit is checked out — the step hands it to `deploy` as `stand`, the
# only commit the deploy delivers.
#
# 2869 — the Tuersteher lands only what land-gate.yml built and started green on
# EXACTLY this commit, as a fast-forward; then it is not built a second time.
# The mark lies in build-gate's home (0700): the door aregoland-align only
# answers whether it is a plain file there (exit 0 yes, 1 no) and never reads
# it. A commit without the mark (a hand push) gets the same build/start check as
# the land gate, the commit's code under an emptied environment. 2869as — only
# build and start (Aras 2869aq); no test script runs automatically any more.
set -euo pipefail

W="$HOME/workspace/gate"
[ -d "$W/.git" ] || timeout 600 git clone -q https://forgejo.aregoland.de/Aregoland/aregoland.git "$W"
cd "$W"
timeout 300 git fetch origin main
STAND="$(git rev-parse --verify "origin/main^{commit}")"
echo "[gate-stand] $STAND"
timeout 300 git reset --hard "$STAND"

rc=0
sudo -n /usr/local/sbin/aregoland-align land-green "$STAND" || rc=$?
case "$rc" in
	0) echo "[land-gate] $STAND was built and started green before it landed — not checked a second time (2869)."
	   exit 0 ;;
	1) ;;
	*) echo "[land-gate] the door did not answer for $STAND (exit $rc) — checked here instead." ;;
esac

git clean -fdxq -e node_modules
kandidat() { env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI=true "$@"; }
rc=0
kandidat timeout 900 pnpm install --frozen-lockfile || rc=$?
[ $rc -eq 0 ] && { ( cd signaling-server && kandidat timeout 600 pnpm install --frozen-lockfile ) || rc=$?; }
if [ $rc -ne 0 ]; then
	echo "[build-start] RED — pnpm install did not succeed (exit $rc)."
	exit $rc
fi
# 1200 s against a measured 183 s (2912 round-2 audit).
kandidat timeout -k 30s 1200s bash scripts/build-start-check.sh || rc=$?
if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then
	echo "[build-start] ran over its time and was aborted — NOT a red build; the OVER BUDGET lines above (if any) name where pnpm build stood (5676)."
fi
exit $rc
