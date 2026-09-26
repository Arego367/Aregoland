#!/usr/bin/env bash
# Self-test of the Phase 2 split (cover sheet 2563aq): the specs that block run
# before the delivery, the ones that only warn after it.
#
# Drives what really runs, cut from the files as they stand: the gate's class
# block and its Phase 2 section (tests/core-flows-gate.sh) with
# GATE_PHASE2_WARN=nachher, and scripts/gate-phase2-after.sh — on a throwaway
# tree, with stand-ins for `npx` (records every call, writes a Playwright JSON
# report with the specs named in $STUB_RED red) and `pnpm`.
#
#   S1 the gate runs only the block spec; the warn and the unnamed spec are
#      written to the list, not run
#   S2 no readable class file → every spec runs in the gate, the list is empty
#   S3 only warn specs → Playwright is not started at all (an empty list would
#      run EVERY spec), the list holds them
#   S4 the list after the delivery: both run, the red one is recorded red with
#      class warn and printed as a warning, the green one green — and the script
#      ends 0
#   S5 an empty list after the delivery starts nothing
#
# Mutant: tests/mutants/tests/gate-phase2-split-selftest.sh.patch (the split
# keeps the warn specs in the gate) → S1 and S3 red.
set -uo pipefail
WURZEL="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/gate-phase2-split-XXXXXX")"
trap 'rm -rf "$T"' EXIT
ok=0
rot=0
check() { if eval "$2"; then ok=$((ok + 1)); echo "✓ $1"; else rot=$((rot + 1)); echo "✗ $1"; fi; }

mkdir -p "$T/baum/tests" "$T/baum/scripts" "$T/bin"
cp "$WURZEL/tests/core-flows-gate.sh" "$WURZEL/tests/gate-classes.mjs" "$WURZEL/tests/gate-space-sampler.sh" \
  "$WURZEL/tests/gate-transport-verdict.mjs" "$T/baum/tests/"
cp "$WURZEL/scripts/gate-phase2-after.sh" "$T/baum/scripts/"
for s in a b c; do echo "// $s" > "$T/baum/tests/$s.spec.ts"; done
BLOB_A="$(git hash-object "$T/baum/tests/a.spec.ts")"
KLASSEN="{\"art\":\"aregoland-gate-classes\",\"fassung\":1,\"laeufe\":{\"tests/a.spec.ts\":{\"gate\":\"block\",\"needs\":\"browser\",\"blob\":\"$BLOB_A\"},\"tests/b.spec.ts\":{\"gate\":\"warn\",\"needs\":\"browser\"}}}"
echo "$KLASSEN" > "$T/baum/tests/gate-classes.json"

cat > "$T/bin/npx" <<'EOF'
#!/usr/bin/env bash
echo "npx $*" >> "$NPX_LOG"
[ "$1 $2" = "playwright test" ] || exit 0
shift 2
node -e '
  const [out, red, ...args] = process.argv.slice(1)
  const specs = args.filter(a => a.startsWith("tests/"))
  const rot = new Set(red.split(" ").filter(Boolean))
  const suites = specs.map(s => ({ file: s.slice(6), specs: [{ file: s.slice(6), tests: [{ status: rot.has(s) ? "unexpected" : "expected" }] }] }))
  require("fs").writeFileSync(out, JSON.stringify({ suites, errors: [] }))
  process.exit(specs.some(s => rot.has(s)) ? 1 : 0)
' "$PLAYWRIGHT_JSON_OUTPUT_NAME" "${STUB_RED:-}" "$@"
EOF
printf '#!/bin/sh\nexit 0\n' > "$T/bin/pnpm"
chmod +x "$T/bin/npx" "$T/bin/pnpm"
export PATH="$T/bin:$PATH"

# The gate's Phase 2, as the gate runs it: class block + Phase 2 section, cut from the file.
gate_phase2() {  # <out-dir>
  (
    cd "$T/baum" || exit 97
    mkdir -p test-results
    export NPX_LOG="$1/npx.log" GATE_ERGEBNIS_DATEI="$1/erg.jsonl" GATE_PHASE2_WARN=nachher
    export GATE_PHASE2_NACHHER_DATEI="$1/nachher.txt" GATE_PLATZ_DATEI="$1/platz.txt"
    GATE_WARNPUNKTE="$(mktemp)"
    : > "$NPX_LOG"
    PLAYWRIGHT_TESTS=(tests/a.spec.ts tests/b.spec.ts tests/c.spec.ts)
    source <(sed -n '/^declare -A GATE_KLASSE=()/,/^# ── Ab hier SAMMELT Phase 0 (1748)/p' tests/core-flows-gate.sh)
    source <(sed -n '/^echo "── Phase 2: browser E2E (Playwright)/,$p' tests/core-flows-gate.sh)
  ) > "$1/out.txt" 2>&1
  echo $? > "$1/rc"
}
pw_aufrufe() { grep -c '^npx playwright test' "$1/npx.log" 2>/dev/null || true; }

mkdir -p "$T/s1"; gate_phase2 "$T/s1"
check "S1 the gate runs the block spec" "grep -q '^npx playwright test tests/a.spec.ts --reporter' '$T/s1/npx.log'"
check "S1 and not the warn spec nor the unnamed one" "! grep -qE 'playwright test .*(b|c)\\.spec' '$T/s1/npx.log'"
check "S1 both go to the list for after the delivery" "[ \"\$(cat '$T/s1/nachher.txt')\" = \"\$(printf 'tests/b.spec.ts\\ntests/c.spec.ts')\" ]"
check "S1 the gate ends green" "[ \"\$(cat '$T/s1/rc')\" = 0 ]"

mv "$T/baum/tests/gate-classes.json" "$T/gate-classes.json.weg"
mkdir -p "$T/s2"; gate_phase2 "$T/s2"
check "S2 no class file: every spec runs in the gate" "grep -q 'playwright test tests/a.spec.ts tests/b.spec.ts tests/c.spec.ts' '$T/s2/npx.log'"
check "S2 and the list is empty" "[ ! -s '$T/s2/nachher.txt' ]"
mv "$T/gate-classes.json.weg" "$T/baum/tests/gate-classes.json"

sed -i 's/"tests\/a.spec.ts":{"gate":"block"/"tests\/a.spec.ts":{"gate":"warn"/' "$T/baum/tests/gate-classes.json"
mkdir -p "$T/s3"; gate_phase2 "$T/s3"
check "S3 only warn specs: Playwright is not started" "[ \"\$(pw_aufrufe '$T/s3')\" = 0 ]"
check "S3 the list holds all three" "[ \"\$(wc -l < '$T/s3/nachher.txt')\" = 3 ]"
echo "$KLASSEN" > "$T/baum/tests/gate-classes.json"

mkdir -p "$T/s4"
printf 'tests/b.spec.ts\ntests/c.spec.ts\n' > "$T/s4/liste.txt"
( cd "$T/baum" && NPX_LOG="$T/s4/npx.log" STUB_RED="tests/b.spec.ts" GATE_ERGEBNIS_DATEI="$T/s4/erg.jsonl" \
  GATE_PLATZ_DATEI="$T/s4/platz.txt" bash scripts/gate-phase2-after.sh "$T/s4/liste.txt" ) > "$T/s4/out.txt" 2>&1
echo $? > "$T/s4/rc"
check "S4 after the delivery both warn specs run" "grep -q 'playwright test tests/b.spec.ts tests/c.spec.ts' '$T/s4/npx.log'"
check "S4 the red one is recorded red, class warn" "grep -q '\"lauf\":\"tests/b.spec.ts\",\"phase\":\"2\",\"ergebnis\":\"rot\",\"ausgang\":1,\"klasse\":\"warn\"' '$T/s4/erg.jsonl'"
check "S4 the green one green" "grep -q '\"lauf\":\"tests/c.spec.ts\",\"phase\":\"2\",\"ergebnis\":\"gruen\"' '$T/s4/erg.jsonl'"
check "S4 it is printed as a warning" "grep -q '⚠ tests/b.spec.ts — red' '$T/s4/out.txt'"
check "S4 and the script ends 0" "[ \"\$(cat '$T/s4/rc')\" = 0 ]"

mkdir -p "$T/s5"; : > "$T/s5/liste.txt"
( cd "$T/baum" && NPX_LOG="$T/s5/npx.log" bash scripts/gate-phase2-after.sh "$T/s5/liste.txt" ) > "$T/s5/out.txt" 2>&1
check "S5 an empty list starts nothing" "[ ! -s '$T/s5/npx.log' ] && grep -q 'no warn spec' '$T/s5/out.txt'"

echo
echo "$([ "$rot" = 0 ] && echo OK || echo RED): $ok passed, $rot failed · gate-phase2-split self-test"
[ "$rot" = 0 ]
