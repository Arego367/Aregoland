// The smoke mutants are guards only while they still apply (cover 4456, step
// 4456bi; CEO 4456bh/4456bj).
//
// WHY. A mutant patch under tests/mutants/tests/ proves its run: applied to
// the tree, the run must go red. When the code it mutates moves (most of all
// into the core, N2), the patch no longer applies — and nothing said so: on
// 17.11.2026 71 of 763 patches were dead, guarding nothing.
//
// THE RULE (the house's ledger form, like OPEN_LOGIC_MAX): every patch that
// does not apply on this tree must stand in tests/mutants/dead-mutants.tsv
// with one sentence why; a NEW dead patch is refused by name, and so is a
// ledger row whose patch applies again (or is gone) — the ledger only shrinks.
// Re-anchoring or deleting the listed ones is a cover of its own (CEO 4456bk).
//
// „Applies" = `git apply --check -p1`, or with one line of context less
// (`-C1`): git stands on every runner, and a patch that needs more fuzz than
// that is no longer the change it was written as.
//
// Its own attack (a dead patch is refused, a stale row is refused) runs first,
// in a throwaway ledger, so a check that let everything through goes red here.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "tests/mutants/tests");
const LEDGER = join(ROOT, "tests/mutants/dead-mutants.tsv");

let failed = 0;
const ok = (cond, label) => { if (cond) console.log(`ok   ${label}`); else { failed++; console.error(`FAIL ${label}`); } };

function applies(patchPath) {
  for (const args of [["apply", "--check", "-p1", patchPath], ["apply", "--check", "-p1", "-C1", patchPath]]) {
    try {
      execFileSync("git", args, { cwd: ROOT, stdio: "ignore" });
      return true;
    } catch { /* next form */ }
  }
  return false;
}

function readLedger(path) {
  const rows = new Map();
  const lines = readFileSync(path, "utf8").split("\n").slice(1).filter((l) => l.trim());
  for (const line of lines) {
    const [name, why] = line.split("\t");
    rows.set(name, (why ?? "").trim());
  }
  return rows;
}

/** The problems: dead patches the ledger does not name, rows whose patch applies again or is gone, rows without a sentence. */
function verdict(dir, ledger) {
  const problems = [];
  const patches = readdirSync(dir).filter((f) => f.endsWith(".patch"));
  for (const name of patches) {
    const dead = !applies(join(dir, name));
    if (dead && !ledger.has(name)) problems.push(`dead mutant not in the ledger: tests/mutants/tests/${name} — re-anchor it where its code moved, or list it with one sentence`);
    if (!dead && ledger.has(name)) problems.push(`ledger row applies again: ${name} — take it out of tests/mutants/dead-mutants.tsv`);
  }
  for (const [name, why] of ledger) {
    if (!patches.includes(name)) problems.push(`ledger row without its patch: ${name} — take it out`);
    if (!why) problems.push(`ledger row without its sentence: ${name}`);
  }
  return problems;
}

// ── Its own attack, in a throwaway copy ──────────────────────────────────────
{
  const tmp = mkdtempSync(join(tmpdir(), "mutant-ledger-"));
  try {
    const live = readdirSync(DIR).find((f) => f.endsWith(".patch") && applies(join(DIR, f)));
    ok(!!live, "precondition: a patch that applies exists");
    writeFileSync(join(tmp, live), readFileSync(join(DIR, live)));
    writeFileSync(join(tmp, "dead-on-purpose.smoke.mjs.patch"), [
      "--- a/package.json", "+++ b/package.json", "@@ -1,1 +1,1 @@", "-this line stands nowhere in package.json", "+nor does this one", "",
    ].join("\n"));
    const empty = new Map();
    const p1 = verdict(tmp, empty);
    ok(p1.some((p) => p.includes("dead-on-purpose") && p.startsWith("dead mutant not in the ledger")), "attack: a dead patch not in the ledger is refused, by name");
    ok(!p1.some((p) => p.includes(live)), "attack: a patch that applies passes");
    const stale = new Map([["dead-on-purpose.smoke.mjs.patch", "on purpose"], [live, "claimed dead"]]);
    const p2 = verdict(tmp, stale);
    ok(p2.some((p) => p.includes(live) && p.startsWith("ledger row applies again")), "attack: a ledger row whose patch applies is refused (the ledger only shrinks)");
    ok(!p2.some((p) => p.includes("dead-on-purpose")), "attack: a listed dead patch passes");
    const gone = new Map([["never-was.smoke.mjs.patch", "x"]]);
    ok(verdict(tmp, gone).some((p) => p.startsWith("ledger row without its patch")), "attack: a row without its patch is refused");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ── The real tree ────────────────────────────────────────────────────────────
const ledger = readLedger(LEDGER);
const problems = verdict(DIR, ledger);
for (const p of problems) console.error(`  ${p}`);
ok(problems.length === 0, `every dead smoke mutant stands in the ledger, and no row is stale (${ledger.size} listed)`);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nALL GREEN");
