#!/usr/bin/env bash
# The second half of a test's promotion: red on its named mutant (cover sheet 2457e).
#
# WHY. A new or changed test enters the gate as a warning and blocks only after
# it ran green on the build server against `main` AND red on its named mutant
# (A28; 2456b §5.5: 23 of 73 reports were the rig itself — Node 22 vs 24, a
# relative path, a fixed port, a date bomb, a race, a Junior stub). The gate
# records the green half in its result file ($GATE_ERGEBNIS_DATEI, one JSON line
# per run). This script records the red half, on the same machine, on the same
# checkout, right after the gate: for every run that was GREEN and WARN in that
# pass and has a mutant `tests/mutants/<run>.patch`, it applies the patch, runs
# the run's own command exactly as the gate ran it, and records the exit.
# CC reads both files over ssh and promotes (server/appGateClasses.ts); nobody
# types a promotion (S12).
#
# A MUTANT is a unified diff against the tree (`git apply`), named by the run it
# belongs to: `tests/mutants/tests/x.smoke.mjs.patch` for `tests/x.smoke.mjs`.
# It breaks the thing the test claims to protect — the `# Proof` line of the
# gate says in words what the patch does in code.
#
# NEVER CHANGES THE VERDICT, NEVER LEAVES THE TREE CHANGED: the patch is taken
# back with `git apply -R`, and the caller resets the checkout to the tested
# state afterwards anyway. A patch that does not apply is recorded as such —
# the run then simply stays a warning.
#
# Usage: bash scripts/gate-mutant-probe.sh <results.jsonl>
#        writes <results>.mutants.jsonl beside it.
set -uo pipefail
cd "$(dirname "$0")/.."
ERG="${1:?usage: gate-mutant-probe.sh <results.jsonl>}"
AUS="${ERG%.jsonl}.mutants.jsonl"
# Written beside, moved into place at the end: CC reads a state as complete
# once this file exists, so it must never be seen half-written.
NEU="$AUS.neu"
: > "$NEU"
fertig() { mv -f "$NEU" "$AUS"; }
[ -s "$ERG" ] || { echo "[mutant-probe] no result file ($ERG) — nothing to probe."; fertig; exit 0; }

FRIST="${MUTANT_TIMEOUT:-300s}"
json() { local t="${1//\\/\\\\}"; t="${t//\"/\\\"}"; printf '"%s"' "$t"; }

# green + warn runs of this pass, with their blob and command — read by node,
# not by a regex over JSON.
mapfile -t KANDIDATEN < <(node -e '
  const fs = require("fs");
  const gesehen = new Set();
  for (const z of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
    if (!z.trim()) continue;
    let e; try { e = JSON.parse(z); } catch { continue; }
    if (e.ergebnis !== "gruen" || e.klasse !== "warn" || !e.blob || e.blob === "-" || gesehen.has(e.lauf)) continue;
    if (!fs.existsSync(`tests/mutants/${e.lauf}.patch`)) continue;
    gesehen.add(e.lauf);
    console.log([e.lauf, e.blob, e.befehl].join("\t"));
  }
' "$ERG")

echo "[mutant-probe] ${#KANDIDATEN[@]} green warning run(s) with a named mutant."
for k in "${KANDIDATEN[@]}"; do
  IFS=$'\t' read -r lauf blob befehl <<< "$k"
  patch="tests/mutants/$lauf.patch"
  if ! git apply --check "$patch" 2>/dev/null; then
    echo "[mutant-probe] $lauf: $patch does not apply to this tree — stays a warning."
    printf '{"lauf":%s,"blob":%s,"mutante":"passt-nicht","ausgang":-1}\n' "$(json "$lauf")" "$(json "$blob")" >> "$NEU"
    continue
  fi
  git apply "$patch"
  rc=0
  # shellcheck disable=SC2086
  timeout -k 30s "$FRIST" $befehl > /dev/null 2>&1 < /dev/null || rc=$?
  git apply -R "$patch" || { echo "[mutant-probe] $lauf: could not take the patch back — stopping here."; git checkout -- . ; fertig; exit 0; }
  if [ "$rc" -eq 0 ]; then urteil=gruen; elif [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then urteil=haenger; else urteil=rot; fi
  echo "[mutant-probe] $lauf: on its mutant $urteil (exit $rc)."
  printf '{"lauf":%s,"blob":%s,"mutante":"%s","ausgang":%d}\n' "$(json "$lauf")" "$(json "$blob")" "$urteil" "$rc" >> "$NEU"
done
fertig
exit 0
