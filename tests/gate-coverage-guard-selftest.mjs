#!/usr/bin/env node
// Self-test of tests/gate-coverage-guard.mjs (1322d).
//
// A guard that is green on the healthy tree says nothing by that alone — green
// is also what a guard that reads nothing prints. So it is run here against
// small fixture trees, one healthy and one per way it must go red, and each
// verdict is held: the exit code AND the line that names the case. Two controls
// must stay green (a call in a code line counts; a commented-out call does not,
// and that one is a red case). Everything lives in a temp folder of its own;
// the real tree is not touched.
//
// Since 2458i Phases 1 and 2 take their runs by glob: each fixture tree carries
// the REAL tests/gate-runs.bash (copied, not imitated), and a new smoke or spec
// is green without any list — that is the case the guard used to make red.
//
// Runs as:  node tests/gate-coverage-guard-selftest.mjs

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GUARD = resolve(dirname(fileURLToPath(import.meta.url)), "gate-coverage-guard.mjs");
const SMOKES = Array.from({ length: 10 }, (_, i) => `tests/s${i}.smoke.mjs`);
// The calls the guard requires (its REQUIRED_CALLS). A fixture gate carries
// them in code lines, so the healthy tree is healthy; one red case below takes
// one of them out.
const REQUIRED = [
  "tests/gate-coverage-guard.mjs", "tests/gate-coverage-guard-selftest.mjs", "tests/fixed-wait-guard.mjs",
  "tests/smoke-fixed-wait-guard.mjs", "tests/signaling-image-vollstaendig.mjs",
  "signaling-server/account-export-scope-guard.mjs", "tests/gate-transport-verdict.mjs", "tests/live-region-guard.smoke.mjs",
];
const REQUIRED_CODE = REQUIRED.map((f) => `node ${f} || true`);

const RUNS = ["source tests/gate-runs.bash", "gate_laeufe tests/core-flows-gate.sh"];

function gateScript({ first = ["tests/s1.smoke.mjs"], outside = ['tests/o.spec.ts|stale-red since an old refactor, kept for the record'], code = ["bash tests/w.sh || true", ...REQUIRED_CODE], runs = RUNS } = {}) {
  const arr = (name, items) => `${name}=(\n${items.map((e) => `  "${e}"`).join("\n")}\n)\n`;
  return `#!/usr/bin/env bash\n${code.join("\n")}\n${arr("GATE_OUTSIDE", outside)}${arr("GATE_FIRST", first)}${runs.join("\n")}\n`;
}

function tree(opts = {}, extra = [], { smokes = SMOKES } = {}) {
  const root = mkdtempSync(join(tmpdir(), "gate-coverage-"));
  const put = (f, body = "") => {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  };
  put("tests/core-flows-gate.sh", gateScript(opts));
  for (const f of [...smokes, ...REQUIRED, "tests/a.spec.ts", "tests/o.spec.ts", "tests/w.sh", "tests/helper.mount.ts", "signaling-server/x.smoke.mjs"]) put(f);
  copyFileSync(resolve(dirname(GUARD), "gate-runs.bash"), join(root, "tests/gate-runs.bash"));
  for (const f of extra) put(f);
  return root;
}

let failed = 0;
function expectRun(name, root, { rc, has }) {
  const r = spawnSync(process.execPath, [GUARD, "--root", root], { encoding: "utf8" });
  rmSync(root, { recursive: true, force: true });
  const out = (r.stdout || "") + (r.stderr || "");
  const ok = r.status === rc && out.includes(has);
  console.log(`${ok ? "✓" : "✗"} ${name} (exit ${r.status}, expected ${rc})`);
  if (!ok) {
    failed++;
    console.log(out.split("\n").map((l) => "    " + l).join("\n"));
  }
}

expectRun("healthy tree is green", tree(), { rc: 0, has: "gate-coverage-guard green" });
expectRun("a helper (*.mount.ts) is not a check", tree({}, ["tests/other.mount.ts"]), { rc: 0, has: "green" });
expectRun("a new smoke in no list runs in Phase 1 (glob)", tree({}, ["tests/new.smoke.mjs"]), { rc: 0, has: "decided = 11 Phase 1 + 1 Phase 2" });
expectRun("a new spec in no list runs in Phase 2 (glob)", tree({}, ["tests/new.spec.ts"]), { rc: 0, has: "decided = 10 Phase 1 + 2 Phase 2" });
expectRun("a new shell script lying undecided is red", tree({}, ["tests/new.sh"]), { rc: 1, has: "tests/new.sh runs nowhere" });
expectRun("a new check in a subfolder of tests/ is red", tree({}, ["tests/sub/deep.spec.ts"]), { rc: 1, has: "tests/sub/deep.spec.ts runs nowhere" });
expectRun("a commented-out call does not count", tree({ code: ["# bash tests/w.sh", ...REQUIRED_CODE] }), { rc: 1, has: "tests/w.sh runs nowhere" });
expectRun("a GATE_FIRST entry without its file is red", tree({ first: ["tests/gone.smoke.mjs"] }), { rc: 1, has: "GATE_FIRST names tests/gone.smoke.mjs" });
expectRun("the gate no longer sourcing gate-runs.bash is red", tree({ runs: ["# " + RUNS[0], RUNS[1]] }), { rc: 1, has: "no longer sources tests/gate-runs.bash" });
expectRun("the gate no longer calling gate_laeufe is red", tree({ runs: [RUNS[0], "# " + RUNS[1]] }), { rc: 1, has: "no longer calls gate_laeufe" });
expectRun("an outside entry without its file is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/gone.sh|a reason long enough to count here"] }), { rc: 1, has: "GATE_OUTSIDE names tests/gone.sh" });
expectRun("an outside entry without a reason is red", tree({ outside: ["tests/o.spec.ts|"] }), { rc: 1, has: "carries no reason" });
expectRun("an outside entry that is also called is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/w.sh|it is also called in Phase 0 by mistake"] }), { rc: 1, has: "runs in the gate AND stands on GATE_OUTSIDE" });
expectRun("an outside spec is not taken by the glob", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/a.spec.ts|a hand run, taken out of Phase 2 here"] }, ["tests/b.spec.ts"]), { rc: 0, has: "decided = 10 Phase 1 + 1 Phase 2 + 2 called in the gate + 2 outside" });
expectRun("an outside entry standing twice is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/o.spec.ts|stale-red since an old refactor, kept"] }), { rc: 1, has: "names tests/o.spec.ts twice" });
expectRun("a server smoke in a subfolder the glob misses is red", tree({}, ["signaling-server/sub/y.smoke.mjs"]), { rc: 1, has: "signaling-server/sub/y.smoke.mjs lies in a subfolder" });
expectRun("a daemon smoke in a subfolder the glob misses is red", tree({}, ["daemon/nest/z.smoke.mjs"]), { rc: 1, has: "daemon/nest/z.smoke.mjs lies in a subfolder" });
expectRun("the guard's own call commented out is red", tree({ code: ["bash tests/w.sh || true", ...REQUIRED_CODE.map((c) => (c.includes("gate-coverage-guard.mjs") ? "# " + c : c))] }), { rc: 1, has: "no longer calls tests/gate-coverage-guard.mjs" });
expectRun("a plain Phase-0 guard's call commented out is red", tree({ code: ["bash tests/w.sh || true", ...REQUIRED_CODE.map((c) => (c.includes("fixed-wait-guard.mjs") && !c.includes("smoke-") ? "# " + c : c))] }), { rc: 1, has: "no longer calls tests/fixed-wait-guard.mjs" });
expectRun("the summary adds up to the file count", tree(), { rc: 0, has: "14 check files under tests/ decided = 10 Phase 1 + 1 Phase 2 + 2 called in the gate + 1 outside" });
expectRun("an empty Phase-1 glob measured nothing and is red", tree({ first: [] }, [], { smokes: [] }), { rc: 1, has: "it measured nothing" });

// And the REAL gate: the guard is called from a code line of it. The guard
// holds its own call too — but if that line goes, the guard does not run to
// say so. This half runs whenever the self-test runs, so unhooking the guard
// takes two deliberate edits (1322ae).
{
  const gate = readFileSync(resolve(dirname(GUARD), "core-flows-gate.sh"), "utf8");
  const calls = gate.split("\n").some((l) => !/^\s*#/.test(l) && /(?:^|\s)node\s+tests\/gate-coverage-guard\.mjs(?:\s|$)/.test(l));
  console.log(`${calls ? "✓" : "✗"} the real gate calls tests/gate-coverage-guard.mjs from a code line`);
  if (!calls) failed++;
}

if (failed) {
  console.log(`gate-coverage-guard-selftest: ${failed} case(s) wrong`);
  process.exit(1);
}
console.log("gate-coverage-guard-selftest: green (21 fixture cases + the real gate's call)");
