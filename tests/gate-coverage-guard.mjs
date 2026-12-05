#!/usr/bin/env node
// Gate coverage guard (cover sheet 1322d) — no test file lies undecided.
//
// WHY: at 1322 there were 125 files under tests/ that ran nowhere. They stood in
// no list of tests/core-flows-gate.sh, fell under no glob, and nobody had decided
// to leave them out; four checks of the GDPR export path were found missing by a
// human, by hand (1256). A check nobody runs rots — one of them carried an R5
// breach unseen (1795), the whole ui-standard-audit family stopped parsing
// within two days of a bad commit and nothing noticed (2176f).
//
// THE RULE this guard holds: every runnable check under tests/ is either run by
// the gate or stands on GATE_OUTSIDE with one sentence why. Decided, not
// forgotten. It goes red the moment a new file lies there undecided, so the next
// forgotten check shows at the first push instead of months later.
//
// WHAT COUNTS AS A RUNNABLE CHECK (by name, recursively under tests/):
//   *.smoke.mjs, *.spec.ts, *.sh, *.py. Helpers (*.mount.ts, fixtures, imported
//   modules) are not entry points and are not counted. tests/core-flows-gate.sh
//   is the gate itself.
// "RUN BY THE GATE" means one of:
//   - taken by the glob of Phase 1 (tests/*.smoke.mjs) or Phase 2
//     (tests/*.spec.ts) — read by sourcing tests/gate-runs.bash, the very
//     derivation the gate runs (2458i), not a copy of it;
//   - a call in a code line of the gate: `bash|sh|node|npx tsx|python3 [-B]
//     tests/<file>` (the Phase-0 guards and their self-tests).
// Since 2458 no author keeps a list for a smoke or a spec: the directory is
// the list, and this guard no longer asks for an entry. What it still asks
// for is a decision on what the globs cannot take — a *.sh or *.py, which
// runs only if a code line calls it.
// THE GLOBS DO NOT RECURSE: Phases 1 and 2 take tests/ one level deep, 1b
// signaling-server/*.smoke.mjs and 1c daemon/*smoke.mjs. A test put into a
// subfolder would fall out silently (noticed at 1391), so such a file is a
// gap too.
//
// ALSO CHECKED, because each is the same silence in another form:
//   - the gate still calls the guards in REQUIRED_CALLS — this one among them
//     (1322ae: one commented line switched it off, and Phase 0 stayed green),
//   - the gate no longer sources tests/gate-runs.bash or calls gate_laeufe
//     (without them Phases 1 and 2 run nothing), and a GATE_FIRST entry
//     whose file does not exist (a rename that left the order behind),
//   - a GATE_OUTSIDE entry whose file does not exist, whose reason is empty or
//     too short to be a reason, that is also run by the gate, or that stands
//     twice.
// And an empty result is never a pass: if a glob took nothing or hardly any
// file was found, the guard says it measured nothing and goes red.
//
// It COLLECTS and judges at the end, and names the entry form for every gap —
// the build is that of signaling-server/account-export-scope-guard.mjs: one
// report that does the work, not one red per file.
//
// GATE_OUTSIDE and GATE_FIRST are read by bash itself (the same parse the gate
// gets), not by a regex over the script, and the globs by the gate's own
// tests/gate-runs.bash.
//
// Runs as:  node tests/gate-coverage-guard.mjs [--root <repo root>]
// Also in `pnpm build` since 5935 (the land path): two selftests from 3372k
// lay undecided for seven weeks because the gate is not on that path.
// Self-test: node tests/gate-coverage-guard-selftest.mjs (Phase 0 as well).

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const argRoot = process.argv.indexOf("--root");
const ROOT = argRoot > 0
  ? resolve(process.argv[argRoot + 1])
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GATE = "tests/core-flows-gate.sh";
const MIN_REASON = 20;
const CHECK_FILE = /(\.smoke\.mjs|\.spec\.ts|\.sh|\.py)$/;
const CALL = /(?:^|[^A-Za-z0-9_-])(?:bash|sh|node|npx tsx|tsx|python3(?: -B)?)\s+((?:tests|signaling-server|daemon)\/[A-Za-z0-9._/-]+)/g;

// CALLS THE GATE MUST KEEP (1322ae). A check file that loses its call becomes an
// orphan and the rule below catches it — but these are not check files by name
// (plain .mjs guards), so one commented-out line switched them off with nothing
// red. Measured at 1322y: the call of THIS guard commented out, an orphan in
// place, Phase 0 green. So the guard holds its own call and those of its
// neighbours, and the self-test holds the guard's call: unhooking now takes two
// deliberate edits, and the first one is already red.
const REQUIRED_CALLS = [
  ["tests/gate-coverage-guard.mjs", "this guard — without its call no test file is decided"],
  ["tests/gate-coverage-guard-selftest.mjs", "the self-test that holds this guard's call"],
  ["tests/fixed-wait-guard.mjs", "Phase 0: fixed waits in the browser tests"],
  ["tests/smoke-fixed-wait-guard.mjs", "Phase 0: fixed waits in the smokes"],
  ["signaling-server/account-export-scope-guard.mjs", "Phase 0: every table of the GDPR export is classified"],
  ["tests/live-region-guard.smoke.mjs", "Phase 0: no announcement that stays silent on appearing — before the push (2355)"],
  ["tests/gate-transport-verdict.mjs", "Phase 2: tells a dead dev server from a finding"],
];

// What Phases 1 and 2 run: GATE_OUTSIDE and GATE_FIRST sourced out of the gate,
// then tests/gate-runs.bash — in ROOT, where the globs look.
function readRuns() {
  const out = execFileSync(
    "bash",
    ["-c", [
      "set -eu",
      "declare -a GATE_OUTSIDE GATE_FIRST",
      'source <(sed -n "/^GATE_OUTSIDE=(/,/^)/p" "$1")',
      'source <(sed -n "/^GATE_FIRST=(/,/^)/p" "$1")',
      "source tests/gate-runs.bash",
      'gate_laeufe "$1"',
      "for e in \"${SMOKE_TESTS[@]}\"; do printf '1 %s\\0' \"$e\"; done",
      "for e in \"${PLAYWRIGHT_TESTS[@]}\"; do printf '2 %s\\0' \"$e\"; done",
    ].join("\n"), "_", GATE],
    { cwd: ROOT, encoding: "utf8" },
  );
  const smoke = [], playwright = [];
  for (const e of out.split("\0")) {
    if (e.startsWith("1 ")) smoke.push(e.slice(2));
    else if (e.startsWith("2 ")) playwright.push(e.slice(2));
  }
  return { smoke, playwright };
}

function readArray(name) {
  const script = join(ROOT, GATE);
  // Only the array block is sourced — nothing else of the gate runs.
  const out = execFileSync(
    "bash",
    ["-c", `set -eu; declare -a ${name}; source <(sed -n "/^${name}=(/,/^)/p" "$1"); for e in "\${${name}[@]}"; do printf '%s\\0' "$e"; done`, "_", script],
    { encoding: "utf8" },
  );
  return out.split("\0").filter((e) => e !== "");
}

function walk(dir, pick, out = []) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return out;
  for (const name of readdirSync(abs)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, pick, out);
    else if (pick(rel)) out.push(rel);
  }
  return out;
}

const gaps = [];
const gap = (what, form) => gaps.push({ what, form });

const outsideRaw = readArray("GATE_OUTSIDE");
const first = readArray("GATE_FIRST");
const RUNS = "tests/gate-runs.bash";
let smoke = [], playwright = [];
if (existsSync(join(ROOT, RUNS))) ({ smoke, playwright } = readRuns());
else gap(`${RUNS} does not exist — Phases 1 and 2 have no runs`, `restore the file`);

const gateLines = readFileSync(join(ROOT, GATE), "utf8").split("\n");
const called = new Set();
for (const line of gateLines) {
  if (/^\s*#/.test(line)) continue;
  for (const m of line.matchAll(CALL)) called.add(m[1]);
}

const runByGate = new Set([...smoke, ...playwright, ...called]);

for (const [file, what] of REQUIRED_CALLS) {
  if (!called.has(file)) gap(`the gate no longer calls ${file} (${what})`, `restore its call in a code line of ${GATE}`);
  else if (!existsSync(join(ROOT, file))) gap(`the gate calls ${file}, which does not exist`, `restore the file`);
}

// The gate must still take its runs from the glob: one commented line and
// Phases 1 and 2 would run nothing while this guard reads the glob green.
const codeLines = gateLines.filter((l) => !/^\s*#/.test(l));
if (!codeLines.some((l) => /^\s*(?:source|\.)\s+tests\/gate-runs\.bash\s*$/.test(l)))
  gap(`the gate no longer sources ${RUNS}`, `restore \`source ${RUNS}\` in a code line of ${GATE}, before the bolt`);
if (!codeLines.some((l) => /^\s*gate_laeufe\s/.test(l)))
  gap(`the gate no longer calls gate_laeufe — Phases 1 and 2 run nothing`, `restore \`gate_laeufe ${GATE}\` after sourcing ${RUNS}`);
for (const f of first) {
  if (!existsSync(join(ROOT, f))) gap(`GATE_FIRST names ${f}, which does not exist`, `remove the line, or name the file under its new name`);
}

const outside = new Map();
for (const e of outsideRaw) {
  const cut = e.indexOf("|");
  const file = cut < 0 ? e : e.slice(0, cut);
  const reason = cut < 0 ? "" : e.slice(cut + 1).trim();
  if (outside.has(file)) gap(`GATE_OUTSIDE names ${file} twice`, `keep one line`);
  outside.set(file, reason);
  if (!existsSync(join(ROOT, file))) gap(`GATE_OUTSIDE names ${file}, which does not exist`, `remove the line`);
  if (reason.length < MIN_REASON) gap(`GATE_OUTSIDE entry ${file} carries no reason`, `"${file}|<one sentence: why it stays out>"`);
  if (runByGate.has(file)) gap(`${file} runs in the gate AND stands on GATE_OUTSIDE`, `remove its GATE_OUTSIDE line`);
}

const checks = walk("tests", (f) => CHECK_FILE.test(f) && f !== GATE);
for (const f of checks) {
  if (runByGate.has(f) || outside.has(f)) continue;
  const form = /\.(smoke\.mjs|spec\.ts)$/.test(f)
    ? `move it to tests/ itself (the glob takes one level)   — or GATE_OUTSIDE:  "${f}|<why it stays out>"`
    : `a call in Phase 0 (bash|python3 -B ${f})   — or GATE_OUTSIDE:  "${f}|<why it stays out>"`;
  gap(`${f} runs nowhere and is not decided`, form);
}

const deep = [
  ...walk("signaling-server", (f) => f.endsWith(".smoke.mjs")).filter((f) => relative("signaling-server", f).includes("/")),
  ...walk("daemon", (f) => f.endsWith("smoke.mjs")).filter((f) => relative("daemon", f).includes("/")),
];
for (const f of deep) {
  if (runByGate.has(f) || outside.has(f)) continue;
  gap(`${f} lies in a subfolder the Phase 1b/1c glob does not reach`, `move it up one level`);
}

// Nothing measured is not a pass.
const measuredNothing = [];
if (smoke.length === 0) measuredNothing.push("the Phase 1 glob took no smoke");
if (playwright.length === 0) measuredNothing.push("the Phase 2 glob took no spec");
if (checks.length < 10) measuredNothing.push(`only ${checks.length} check files found under tests/`);

if (measuredNothing.length) {
  console.log(`gate-coverage-guard RED — it measured nothing: ${measuredNothing.join("; ")}.`);
  process.exit(1);
}
if (gaps.length) {
  console.log(`gate-coverage-guard RED — ${gaps.length} undecided or broken entr${gaps.length === 1 ? "y" : "ies"}:`);
  for (const g of gaps) console.log(`  ✗ ${g.what}\n      → ${g.form}`);
  console.log(`Every runnable check under tests/ is run by ${GATE} (glob or call) or stands on GATE_OUTSIDE there with its reason (1322).`);
  process.exit(1);
}
// The summary counts exactly the files it decided on, each once, so the parts
// add up to the whole (1322af): a file in a list AND called is counted where
// it runs first. What is counted beside it is named beside it.
const inP1 = new Set(smoke), inP2 = new Set(playwright);
const part = { p1: 0, p2: 0, called: 0, outside: 0 };
for (const f of checks) {
  if (inP1.has(f)) part.p1++;
  else if (inP2.has(f)) part.p2++;
  else if (called.has(f)) part.called++;
  else part.outside++;
}
const plainCalls = [...called].filter((f) => !CHECK_FILE.test(f) || !f.startsWith("tests/")).length;
console.log(
  `gate-coverage-guard green: ${checks.length} check files under tests/ decided = ` +
  `${part.p1} Phase 1 + ${part.p2} Phase 2 + ${part.called} called in the gate + ${part.outside} outside. ` +
  `Beside them: ${plainCalls} other calls held, ${REQUIRED_CALLS.length} of them required.`,
);
