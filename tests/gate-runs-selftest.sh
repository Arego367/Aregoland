#!/usr/bin/env bash
# Self-test of the glob of Phases 1 and 2 (tests/gate-runs.bash, cover sheet 2458i).
#
# WHAT IS DRIVEN: the real tests/gate-runs.bash, and the LITERAL text of the
# gate's class block and its Phase 1 loop (cut out of tests/core-flows-gate.sh,
# never a copy of their idea), on a throwaway tree with a staged
# tests/gate-classes.json. Only the runner (`npx tsx`) is swapped for `node`, so a fixture
# smoke needs no package tree.
#
#   S1 a new tests/*.smoke.mjs that no list names runs in Phase 1;
#   S2 a new tests/*.spec.ts that no list names is a Phase 2 run;
#   S3 a new smoke that is red warns — it is new (2457e) — and Phase 1 goes on;
#   S4 a promoted block smoke that is red turns Phase 1 red;
#   S5 a file on GATE_OUTSIDE is not taken, a smoke or a spec;
#   S6 a file a code line of the gate calls by name is not taken twice, and a
#      commented-out call does not count;
#   S7 GATE_FIRST runs first, and once;
#   S8 a smoke in a subfolder of tests/ is not taken (the coverage guard names
#      it — tests/gate-coverage-guard-selftest.mjs).
#
# MUTANTS (26.09.2026, each against tests/gate-runs.bash, restored after;
# healthy green, each red at its points):
#   M1 the smoke glob `tests/*.smoke.mjs` taken out of the loop . S1 S3 S4 S6
#   M2 the spec glob `tests/*.spec.ts` replaced by `tests/a.spec.ts` ... S2
#   M3 the GATE_OUTSIDE exclusion taken out ............................ S5
#   M4 the grep over the gate's code lines taken out ................... S6
#   M5 the `da` de-duplication taken out ............................... S7
#
# Runs as:  bash tests/gate-runs-selftest.sh   (Phase 0 of the gate)
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
W="$(mktemp -d "${TMPDIR:-/tmp}/gate-runs-selftest.XXXXXX")"
trap 'rm -rf "$W"' EXIT
pass=0 fail=0
ok() { if [ "$1" = 0 ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  FAIL: $2"; fi; }

mkdir -p "$W/tests/sub"
cp "$ROOT/tests/gate-runs.bash" "$ROOT/tests/gate-classes.mjs" "$W/tests/"
echo 'process.exit(0);' > "$W/tests/first.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/new.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/old.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/called.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/uncalled.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/outside.smoke.mjs"
echo 'process.exit(0);' > "$W/tests/sub/deep.smoke.mjs"
: > "$W/tests/a.spec.ts"
: > "$W/tests/new.spec.ts"
: > "$W/tests/outside.spec.ts"
cat > "$W/tests/core-flows-gate.sh" <<'EOF'
node tests/called.smoke.mjs || phase0_rot $? $LINENO
# node tests/uncalled.smoke.mjs || phase0_rot $? $LINENO
GATE_OUTSIDE=(
  "tests/outside.smoke.mjs|a library test, no mutation in src/ turns it red"
  "tests/outside.spec.ts|a hand run, too long for every push"
)
GATE_FIRST=(
  tests/first.smoke.mjs
)
EOF
blob() { (cd "$W" && git hash-object "$1"); }
schreibe_klassen() {
  printf '{"art":"aregoland-gate-classes","fassung":1,"laeufe":{"tests/old.smoke.mjs":{"gate":"block","needs":"none","blob":"%s"}}}\n' \
    "$(blob tests/old.smoke.mjs)" > "$W/tests/gate-classes.json"
}
schreibe_klassen

GATE="$ROOT/tests/core-flows-gate.sh"
KLASSEN="$(sed -n '/^declare -A GATE_KLASSE=()/,/^# ── Ab hier SAMMELT Phase 0 (1748)/p' "$GATE")"
PHASE1="$(sed -n '/^echo "── Phase 1: smoke tests (Node)/,/^echo "Phase 1 green."/p' "$GATE")"
[ -n "$KLASSEN" ] && [ -n "$PHASE1" ]
ok $? "the gate carries its class block and its Phase 1 loop"
grep -q 'for t in "${SMOKE_TESTS\[@\]}"; do' <<< "$PHASE1"
ok $? "the Phase 1 loop runs SMOKE_TESTS"

# Derive the runs as the gate does, then run its literal Phase 1 loop.
treiber() {
  (cd "$W" && GATE_WARNPUNKTE="$W/warnpunkte.txt" GATE_ERGEBNIS_DATEI="" bash -c "
set -uo pipefail
: > \"\$GATE_WARNPUNKTE\"
source <(sed -n '/^GATE_OUTSIDE=(/,/^)/p;/^GATE_FIRST=(/,/^)/p' tests/core-flows-gate.sh)
source tests/gate-runs.bash
gate_laeufe tests/core-flows-gate.sh
GATE_TSX=\"npx tsx\"
# The runner is swapped for node: whatever stands between the label and the
# file (\`npx tsx\` or \$GATE_TSX, 2563) goes, the file itself is the last word.
run_guarded() { shift; while [ \$# -gt 1 ]; do shift; done; node \"\$1\"; }
$KLASSEN
echo \"SMOKE: \${SMOKE_TESTS[*]}\"
echo \"SPECS: \${PLAYWRIGHT_TESTS[*]}\"
$PHASE1
" 2>&1)
}

aus="$(treiber)"; rc=$?
smoke="$(sed -n 's/^SMOKE: //p' <<< "$aus")"
specs="$(sed -n 's/^SPECS: //p' <<< "$aus")"
[ "$rc" = 0 ] && grep -q '^>>> tests/new.smoke.mjs$' <<< "$aus" && grep -q '^Phase 1 green.$' <<< "$aus"
ok $? "S1: a new smoke in no list runs in Phase 1 (rc $rc)"
grep -qw 'tests/new.spec.ts' <<< "$specs" && grep -qw 'tests/a.spec.ts' <<< "$specs"
ok $? "S2: a new spec in no list is a Phase 2 run ($specs)"
! grep -q 'outside' <<< "$smoke $specs"
ok $? "S5: GATE_OUTSIDE keeps a smoke and a spec out"
! grep -qw 'tests/called.smoke.mjs' <<< "$smoke" && grep -qw 'tests/uncalled.smoke.mjs' <<< "$smoke"
ok $? "S6: a file called in a code line is not taken twice; a commented call does not count"
[ "${smoke%% *}" = tests/first.smoke.mjs ] && [ "$(grep -o 'tests/first.smoke.mjs' <<< "$smoke" | wc -l)" = 1 ]
ok $? "S7: GATE_FIRST runs first, and once ($smoke)"
! grep -q 'deep' <<< "$smoke"
ok $? "S8: a smoke in a subfolder is not taken"

echo 'process.exit(3);' > "$W/tests/new.smoke.mjs"
aus="$(treiber)"; rc=$?
[ "$rc" = 0 ] && grep -q "WARN: 'tests/new.smoke.mjs' red (exit 3)" <<< "$aus" && grep -q '^Phase 1 green.$' <<< "$aus"
ok $? "S3: a red new smoke warns (2457e) and Phase 1 goes on (rc $rc)"
echo 'process.exit(0);' > "$W/tests/new.smoke.mjs"

echo 'process.exit(4);' > "$W/tests/old.smoke.mjs"
schreibe_klassen
aus="$(treiber)"; rc=$?
[ "$rc" = 4 ] && grep -q "Phase 1 RED — 'tests/old.smoke.mjs' (exit 4) blocks" <<< "$aus"
ok $? "S4: a red promoted block smoke turns Phase 1 red (rc $rc)"

if [ "$fail" -gt 0 ]; then
  echo "gate-runs-selftest: $fail of $((pass + fail)) wrong"
  exit 1
fi
echo "gate-runs-selftest: green ($pass points)"
