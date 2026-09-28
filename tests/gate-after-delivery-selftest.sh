#!/usr/bin/env bash
# Self-test of scripts/gate-after-delivery.sh (cover sheet 2563bk): the job
# after the delivery is dropped when a newer state superseded it — but not past
# the bound, and never when it is the newest state.
#
# On a throwaway git tree with an `origin` whose main can move, and stand-ins
# for the two scripts it runs (they note that they ran):
#   A1 the newest state (origin/main = the state) runs, and renews the stamp
#   A2 superseded, the last run young → dropped: nothing runs, the result file
#      gets the marker line naming the newer state, an empty probe file stands
#   A3 superseded, but the last run older than the bound → runs anyway
#   A4 superseded, no stamp at all (no job has ever run) → runs
#   A5 origin/main moved to a state that does NOT contain this one → runs
#   A6 no result file → nothing runs, ends 0
# Mutant: tests/mutants/tests/gate-after-delivery-selftest.sh.patch (the bound
# check dropped: a superseded job is always dropped) → A3 and A4 red.
set -uo pipefail
WURZEL="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/gate-after-delivery-XXXXXX")"
trap 'rm -rf "$T"' EXIT
ok=0
rot=0
check() { if eval "$2"; then ok=$((ok + 1)); echo "✓ $1"; else rot=$((rot + 1)); echo "✗ $1"; fi; }
g() { git -C "$@"; }

# origin with main, and a clone that is the build server's checkout.
git init -q -b main "$T/origin"
g "$T/origin" config user.email t@t; g "$T/origin" config user.name t
mkdir -p "$T/origin/scripts"
cp "$WURZEL/scripts/gate-after-delivery.sh" "$T/origin/scripts/"
cat > "$T/origin/scripts/gate-phase2-after.sh" <<'EOF'
echo phase2 >> "$LAUF_LOG"
EOF
cat > "$T/origin/scripts/gate-mutant-probe.sh" <<'EOF'
echo probe >> "$LAUF_LOG"
EOF
g "$T/origin" add -A; g "$T/origin" commit -qm s1
S1="$(g "$T/origin" rev-parse HEAD)"
git clone -q "$T/origin" "$T/baum"
export ERG_ORDNER="$T/erg" LAUF_LOG="$T/lauf.log"
mkdir -p "$ERG_ORDNER"

lauf() {  # <state> → runs the script in the checkout at <state>
  : > "$LAUF_LOG"
  g "$T/baum" fetch -q origin
  g "$T/baum" checkout -q --detach "$1"
  ( cd "$T/baum" && bash scripts/gate-after-delivery.sh "$1" ) > "$T/out.txt" 2>&1
  echo $? > "$T/rc"
}
lief() { grep -q phase2 "$LAUF_LOG" && grep -q probe "$LAUF_LOG"; }

: > "$ERG_ORDNER/$S1.jsonl"
lauf "$S1"
check "A1 the newest state runs" "lief"
check "A1 and renews the stamp" "[ -f '$ERG_ORDNER/after-delivery.last-ran' ]"

# A newer state on main.
echo x > "$T/origin/x.txt"; g "$T/origin" add -A; g "$T/origin" commit -qm s2
S2="$(g "$T/origin" rev-parse HEAD)"
: > "$ERG_ORDNER/$S1.jsonl"
lauf "$S1"
check "A2 superseded, last run young → nothing runs" "! lief"
check "A2 the result file names the newer state" "grep -q '\"lauf\":\"(after-delivery)\",\"phase\":\"2-after\",\"ausgelassen\":true,\"ersetzt\":\"$S2\"' '$ERG_ORDNER/$S1.jsonl'"
check "A2 an empty probe file stands (CC reads the state at once)" "[ -f '$ERG_ORDNER/$S1.mutants.jsonl' ] && [ ! -s '$ERG_ORDNER/$S1.mutants.jsonl' ]"
check "A2 and says why" "grep -q 'dropped: $S1 is superseded by $S2' '$T/out.txt'"

touch -d '7 hours ago' "$ERG_ORDNER/after-delivery.last-ran"
: > "$ERG_ORDNER/$S1.jsonl"
lauf "$S1"
check "A3 superseded but no run for 6 h → runs anyway" "lief"
check "A3 and says it is the bound" "grep -q 'running anyway (the bound' '$T/out.txt'"

rm -f "$ERG_ORDNER/after-delivery.last-ran"
: > "$ERG_ORDNER/$S1.jsonl"
lauf "$S1"
check "A4 superseded, no job ever ran → runs" "lief"

# origin/main rewound onto a branch that does not contain S2.
g "$T/origin" checkout -q -b other "$S1"
echo y > "$T/origin/y.txt"; g "$T/origin" add -A; g "$T/origin" commit -qm s3
g "$T/origin" branch -qf main HEAD
touch "$ERG_ORDNER/after-delivery.last-ran"
: > "$ERG_ORDNER/$S2.jsonl"
g "$T/baum" fetch -q origin "+refs/heads/main:refs/remotes/origin/main"
lauf "$S2"
check "A5 main moved elsewhere (does not contain the state) → runs" "lief"

lauf "$(g "$T/origin" rev-parse HEAD)"
check "A6 no result file → nothing runs, ends 0" "! lief && [ \"\$(cat '$T/rc')\" = 0 ]"

echo
echo "$([ "$rot" = 0 ] && echo OK || echo RED): $ok passed, $rot failed · gate-after-delivery self-test"
[ "$rot" = 0 ]
