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
# ONCE RED IS RED (2563aq). CC keeps a mutant verdict per run AND file version
# (the blob; server/appGateClasses.ts: „red once is red"). A run whose blob was
# already probed red in an earlier probe file beside this one proves nothing new
# on its mutant: it is not probed again. Measured 26.09.2026: 41 probes, ~8 min
# after every green gate — on the delivery path — for runs whose mutant had been
# red on the same blob a pass before. The key is the run's blob, the patch's
# blob and the blobs of the files the patch touches (2563bc): a changed test, an
# edited mutant or changed code under test is probed again.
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
  const path = require("path");
  const gesehen = new Set();
  // Earlier probe files beside this one: run TAB key (run, mutant, code it breaks) already red.
  const schonRot = new Set();
  const ordner = path.dirname(process.argv[1]);
  const eigene = path.basename(process.argv[1]).replace(/\.jsonl$/, ".mutants.jsonl");
  for (const n of fs.readdirSync(ordner)) {
    if (!n.endsWith(".mutants.jsonl") || n === eigene) continue;
    let text = "";
    try { text = fs.readFileSync(path.join(ordner, n), "utf8"); } catch { continue; }
    for (const z of text.split("\n")) {
      let m; try { m = JSON.parse(z); } catch { continue; }
      if (m && m.mutante === "rot" && m.schluessel) schonRot.add(`${m.lauf}\t${m.schluessel}`);
    }
  }
  for (const z of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
    if (!z.trim()) continue;
    let e; try { e = JSON.parse(z); } catch { continue; }
    if (e.ergebnis !== "gruen" || e.klasse !== "warn" || !e.blob || e.blob === "-" || gesehen.has(e.lauf)) continue;
    if (!fs.existsSync(`tests/mutants/${e.lauf}.patch`)) continue;
    gesehen.add(e.lauf);
    // What the mutant verdict stands on: the run, its mutant, and the code the mutant breaks.
    const crypto = require("crypto");
    const blob = (buf) => crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
    const patch = fs.readFileSync(`tests/mutants/${e.lauf}.patch`);
    const teile = [e.lauf, e.blob, blob(patch)];
    for (const m of patch.toString("utf8").matchAll(/^\+\+\+ b\/(\S+)/gm)) {
      try { teile.push(`${m[1]}:${blob(fs.readFileSync(m[1]))}`); } catch { teile.push(`${m[1]}:-`); }
    }
    const schluessel = crypto.createHash("sha1").update(teile.join("\n")).digest("hex");
    if (schonRot.has(`${e.lauf}\t${schluessel}`)) { console.log(["#", e.lauf].join("\t")); continue; }
    console.log([e.lauf, e.blob, e.befehl, schluessel].join("\t"));
  }
' "$ERG")

SCHON=0
for k in "${KANDIDATEN[@]}"; do [ "${k%%$'\t'*}" = "#" ] && SCHON=$((SCHON + 1)); done
echo "[mutant-probe] $(( ${#KANDIDATEN[@]} - SCHON )) green warning run(s) with a named mutant to probe; $SCHON already red on this same run, mutant and code (not probed again)."
for k in "${KANDIDATEN[@]}"; do
  [ "${k%%$'\t'*}" = "#" ] && continue
  IFS=$'\t' read -r lauf blob befehl schluessel <<< "$k"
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
  printf '{"lauf":%s,"blob":%s,"mutante":"%s","ausgang":%d,"schluessel":%s}\n' "$(json "$lauf")" "$(json "$blob")" "$urteil" "$rc" "$(json "$schluessel")" >> "$NEU"
done
fertig
exit 0
