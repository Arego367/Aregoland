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
// Runs as:  node tests/gate-coverage-guard-selftest.mjs

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GUARD = resolve(dirname(fileURLToPath(import.meta.url)), "gate-coverage-guard.mjs");
const SMOKES = Array.from({ length: 10 }, (_, i) => `tests/s${i}.smoke.mjs`);

function gateScript({ smoke = SMOKES, pw = ["tests/a.spec.ts"], outside = ['tests/o.spec.ts|stale-red since an old refactor, kept for the record'], code = ["bash tests/w.sh || true"] } = {}) {
  const arr = (name, items) => `${name}=(\n${items.map((e) => `  "${e}"`).join("\n")}\n)\n`;
  return `#!/usr/bin/env bash\n${arr("SMOKE_TESTS", smoke)}${code.join("\n")}\n${arr("PLAYWRIGHT_TESTS", pw)}${arr("GATE_OUTSIDE", outside)}`;
}

function tree(opts = {}, extra = []) {
  const root = mkdtempSync(join(tmpdir(), "gate-coverage-"));
  const put = (f, body = "") => {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  };
  put("tests/core-flows-gate.sh", gateScript(opts));
  for (const f of [...SMOKES, "tests/a.spec.ts", "tests/o.spec.ts", "tests/w.sh", "tests/helper.mount.ts", "signaling-server/x.smoke.mjs"]) put(f);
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
expectRun("a new smoke lying undecided is red", tree({}, ["tests/new.smoke.mjs"]), { rc: 1, has: "tests/new.smoke.mjs runs nowhere" });
expectRun("a new spec lying undecided is red", tree({}, ["tests/new.spec.ts"]), { rc: 1, has: "tests/new.spec.ts runs nowhere" });
expectRun("a new shell script lying undecided is red", tree({}, ["tests/new.sh"]), { rc: 1, has: "tests/new.sh runs nowhere" });
expectRun("a new check in a subfolder of tests/ is red", tree({}, ["tests/sub/deep.spec.ts"]), { rc: 1, has: "tests/sub/deep.spec.ts runs nowhere" });
expectRun("a commented-out call does not count", tree({ code: ["# bash tests/w.sh"] }), { rc: 1, has: "tests/w.sh runs nowhere" });
expectRun("a list entry without its file is red", tree({ pw: ["tests/a.spec.ts", "tests/gone.spec.ts"] }), { rc: 1, has: "PLAYWRIGHT_TESTS names tests/gone.spec.ts" });
expectRun("an outside entry without its file is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/gone.sh|a reason long enough to count here"] }), { rc: 1, has: "GATE_OUTSIDE names tests/gone.sh" });
expectRun("an outside entry without a reason is red", tree({ outside: ["tests/o.spec.ts|"] }), { rc: 1, has: "carries no reason" });
expectRun("an outside entry that also runs is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/a.spec.ts|it also stands in Phase 2 by mistake"] }), { rc: 1, has: "runs in the gate AND stands on GATE_OUTSIDE" });
expectRun("an outside entry standing twice is red", tree({ outside: ["tests/o.spec.ts|stale-red since an old refactor, kept", "tests/o.spec.ts|stale-red since an old refactor, kept"] }), { rc: 1, has: "names tests/o.spec.ts twice" });
expectRun("a server smoke in a subfolder the glob misses is red", tree({}, ["signaling-server/sub/y.smoke.mjs"]), { rc: 1, has: "signaling-server/sub/y.smoke.mjs lies in a subfolder" });
expectRun("a daemon smoke in a subfolder the glob misses is red", tree({}, ["daemon/nest/z.smoke.mjs"]), { rc: 1, has: "daemon/nest/z.smoke.mjs lies in a subfolder" });
expectRun("an empty Phase-1 list measured nothing and is red", tree({ smoke: [] }), { rc: 1, has: "it measured nothing" });

if (failed) {
  console.log(`gate-coverage-guard-selftest: ${failed} case(s) wrong`);
  process.exit(1);
}
console.log("gate-coverage-guard-selftest: green (15 cases)");
