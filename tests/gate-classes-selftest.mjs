#!/usr/bin/env node
// Self-test of the block/warn split of the gate (cover sheet 2457f, 2457e).
//
// WHAT IS DRIVEN is the LITERAL text of tests/core-flows-gate.sh — the block
// from `declare -A GATE_KLASSE` to the start of Phase 0, never a copy of its
// idea — and tests/gate-classes.mjs, both on a throwaway tree with a staged
// tests/gate-classes.json. Each point is one rule of the split:
//
//   R1 reader: a block run whose file is the promoted version blocks;
//   R2 reader: the same run with its file changed warns (2457e — what is new
//      warns first), and says why;
//   R3 reader: a run the catalogue marks warn warns;
//   R4 reader: no readable file → exit 3 (the gate then blocks on every red);
//   R5 reader: `stale` names a run whose test file is gone, and only that
//      (2912bb — CC's writer is gone, the seat that deletes a test drops it);
//   T1 this tree: tests/gate-classes.json names no deleted test (2912bb);
//   G1 gate: a red warn run is reported and the gate goes on (return 0), and
//      the summary names it;
//   G2 gate: a red block run stops (return 1);
//   G3 gate: a run the file does not name is new — it warns;
//   G4 gate: without a readable file every red blocks (P16), and it says so;
//   G5 gate: every run lands in $GATE_ERGEBNIS_DATEI with result, class and
//      blob — what CC reads to promote a test (2457e);
//   G6 gate: a red warning point inside a green run ($GATE_WARNPUNKTE) comes
//      out in the summary;
//   P1 Phase 2: the red specs of a Playwright report are read by file;
//   P2 the mutant probe (scripts/gate-mutant-probe.sh): a green warning run
//      with a named mutant is run on it and recorded red, the tree is back
//      as it was, and a patch that does not apply is recorded as such.
//
// MUTANTS (25.09.2026, each against the file named, restored after; healthy
// green, each mutant red at its point):
//   M1 gate_klasse: an unnamed run defaults to block ................... G3
//   M2 aufloesen ignores the blob (a changed test keeps blocking) ...... R2 G3b
//   M3 an unreadable file lets every red warn .......................... G4
//   M4 gate_nach_lauf returns 0 for a red block run .................... G2 G4
//   M5 the probe records a red mutant as green (scripts/…probe.sh) ..... P2
//   M6 the probe skips every run (the „already red" set ignores the blob) P3
//   M7 the key leaves the patch out (an edited mutant is never probed) .. P3
//   M8 verwaist returns nothing (05.10.2026, 2912bb) ................... R5
//   M9 a stale entry in this tree's tests/gate-classes.json .............. T1
//
// Runs as:  node tests/gate-classes-selftest.mjs   (Phase 0 of the gate)
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { blobHash, pwRot } = await import(join(ROOT, "tests/gate-classes.mjs"));

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const W = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "gate-classes-selftest-"));
try {
  mkdirSync(join(W, "tests"), { recursive: true });
  copyFileSync(join(ROOT, "tests/gate-classes.mjs"), join(W, "tests/gate-classes.mjs"));
  const inhalt = { "tests/a.smoke.mjs": "// a\n", "tests/b.smoke.mjs": "// b\n", "tests/c.smoke.mjs": "// c\n" };
  for (const [n, t] of Object.entries(inhalt)) writeFileSync(join(W, n), t);
  const datei = (laeufe) =>
    writeFileSync(join(W, "tests/gate-classes.json"), JSON.stringify({ art: "aregoland-gate-classes", fassung: 1, laeufe }));
  datei({
    "tests/a.smoke.mjs": { gate: "block", needs: "none", blob: blobHash(Buffer.from(inhalt["tests/a.smoke.mjs"])) },
    "tests/b.smoke.mjs": { gate: "block", needs: "none", blob: blobHash(Buffer.from("// b, the promoted version\n")) },
    "tests/c.smoke.mjs": { gate: "warn", needs: "local server" },
    "pnpm lint": { gate: "warn", needs: "none" },
  });

  // ── the reader ──
  const tabelle = () => {
    const r = spawnSync("node", ["tests/gate-classes.mjs", "table"], { cwd: W, encoding: "utf8" });
    const zeilen = new Map(r.stdout.trim().split("\n").filter(Boolean).map((z) => { const c = z.split("\t"); return [c[0], c]; }));
    return { code: r.status, zeilen };
  };
  let t = tabelle();
  ok(t.code === 0, `R: the reader answers (exit ${t.code})`);
  ok(t.zeilen.get("tests/a.smoke.mjs")?.[1] === "block", "R1: the promoted version blocks");
  ok(t.zeilen.get("tests/b.smoke.mjs")?.[1] === "warn" && /changed since it was promoted/.test(t.zeilen.get("tests/b.smoke.mjs")?.[3] ?? ""),
    "R2: a changed test warns, and says why");
  ok(t.zeilen.get("tests/c.smoke.mjs")?.[1] === "warn" && t.zeilen.get("tests/c.smoke.mjs")?.[2] === "local server",
    "R3: a warn row warns, its needs carried");
  ok(t.zeilen.get("tests/a.smoke.mjs")?.[4] === blobHash(Buffer.from(inhalt["tests/a.smoke.mjs"])), "R: the blob of the file is printed");

  // ── stale entries: a deleted test leaves no run behind (2912bb) ──
  const stale = () => spawnSync("node", ["tests/gate-classes.mjs", "stale"], { cwd: W, encoding: "utf8" });
  let st = stale();
  ok(st.status === 0 && st.stdout === "", `R5: every named file there — nothing stale (exit ${st.status})`);
  const vorher = readFileSync(join(W, "tests/gate-classes.json"), "utf8");
  const mitWeg = JSON.parse(vorher);
  mitWeg.laeufe["tests/gone.smoke.mjs"] = { gate: "block", needs: "none", blob: "0".repeat(40) };
  mitWeg.laeufe["(some/host check)"] = { gate: "block", needs: "host state" };
  writeFileSync(join(W, "tests/gate-classes.json"), JSON.stringify(mitWeg));
  st = stale();
  ok(st.status === 1 && st.stdout === "tests/gone.smoke.mjs\n",
    "R5: a run whose file is gone is named stale; a gate step and a (…) check are not");
  writeFileSync(join(W, "tests/gate-classes.json"), vorher);

  // ── this tree: tests/gate-classes.json names no deleted test (2912bb) ──
  const echt = spawnSync("node", ["tests/gate-classes.mjs", "stale"], { cwd: ROOT, encoding: "utf8" });
  ok(echt.status === 0,
    `T1: tests/gate-classes.json names runs whose file is gone — drop their entries in the commit that deletes them:\n${echt.stdout}${echt.stderr}`);

  // ── the gate's literal block ──
  const gate = readFileSync(join(ROOT, "tests/core-flows-gate.sh"), "utf8");
  const von = gate.indexOf("declare -A GATE_KLASSE=()");
  const bis = gate.indexOf("# ── Ab hier SAMMELT Phase 0 (1748)");
  ok(von > 0 && bis > von, "the gate carries the class block before Phase 0");
  const block = gate.slice(von, bis);
  const treiber = (skript, extra = {}) => {
    const ergebnis = join(W, "ergebnis.jsonl");
    rmSync(ergebnis, { force: true });
    writeFileSync(join(W, "warnpunkte.txt"), "");
    const r = spawnSync("bash", ["-c", `set -uo pipefail\n${block}\n${skript}`], {
      cwd: W, encoding: "utf8",
      env: { ...process.env, GATE_ERGEBNIS_DATEI: ergebnis, GATE_WARNPUNKTE: join(W, "warnpunkte.txt"), TMPDIR: W, ...extra },
    });
    let zeilen = [];
    try { zeilen = readFileSync(ergebnis, "utf8").trim().split("\n").filter(Boolean).map((z) => JSON.parse(z)); } catch { /* none */ }
    return { ...r, aus: `${r.stdout}\n${r.stderr}`, zeilen };
  };

  let r = treiber(`gate_nach_lauf tests/c.smoke.mjs 1 1 "npx tsx tests/c.smoke.mjs"; echo "rc=$?"; gate_warnungen_ausgeben`);
  ok(/rc=0/.test(r.aus) && /WARN: 'tests\/c\.smoke\.mjs' red/.test(r.aus) && /\[gate-warnings\] 1 warning/.test(r.aus),
    "G1: a red warn run is reported, the gate goes on, the summary names it");
  r = treiber(`gate_nach_lauf tests/a.smoke.mjs 1 1 "npx tsx tests/a.smoke.mjs"; echo "rc=$?"`);
  ok(/rc=1/.test(r.aus), "G2: a red block run stops");
  r = treiber(`gate_nach_lauf tests/new.smoke.mjs 1 1 "npx tsx tests/new.smoke.mjs"; echo "rc=$?"`);
  ok(/rc=0/.test(r.aus) && /new — tests\/gate-classes\.json does not name it/.test(r.aus), "G3: a run the file does not name is new and warns");
  r = treiber(`gate_nach_lauf tests/b.smoke.mjs 1 1 "npx tsx tests/b.smoke.mjs"; echo "rc=$?"`);
  ok(/rc=0/.test(r.aus), "G3b: a changed block run warns in the gate too");

  r = treiber(`gate_nach_lauf tests/a.smoke.mjs 0 1 "npx tsx tests/a.smoke.mjs"; gate_nach_lauf tests/c.smoke.mjs 3 1b "node tests/c.smoke.mjs"`);
  const a = r.zeilen.find((z) => z.lauf === "tests/a.smoke.mjs");
  const c = r.zeilen.find((z) => z.lauf === "tests/c.smoke.mjs");
  ok(a?.ergebnis === "gruen" && a?.klasse === "block" && a?.blob === blobHash(Buffer.from(inhalt["tests/a.smoke.mjs"])) && a?.befehl === "npx tsx tests/a.smoke.mjs",
    "G5: a green run is recorded with class, blob and command");
  ok(c?.ergebnis === "rot" && c?.ausgang === 3 && c?.klasse === "warn" && c?.phase === "1b", "G5: a red run is recorded with its exit and phase");

  r = treiber(`printf 'tests/a.smoke.mjs\\tApp.tsx still loads lazily\\n' >> "$GATE_WARNPUNKTE"; gate_warnungen_ausgeben`);
  ok(/tests\/a\.smoke\.mjs — a source-text\/machine point is red: App\.tsx still loads lazily/.test(r.aus), "G6: a red warning point comes out in the summary");

  writeFileSync(join(W, "tests/gate-classes.json"), "{ not json");
  t = tabelle();
  ok(t.code === 3, `R4: an unreadable file makes the reader exit 3 (exit ${t.code})`);
  r = treiber(`gate_nach_lauf tests/c.smoke.mjs 1 1 "x"; echo "rc=$?"`);
  ok(/rc=1/.test(r.aus) && /EVERY red blocks/.test(r.aus), "G4: without a readable file every red blocks, and the gate says so");

  // ── Phase 2 report ──
  const bericht = {
    suites: [
      { file: "x.spec.ts", specs: [{ file: "x.spec.ts", tests: [{ status: "unexpected" }] }] },
      { file: "y.spec.ts", specs: [{ file: "y.spec.ts", tests: [{ status: "flaky" }, { status: "expected" }] }],
        suites: [{ specs: [{ file: "y.spec.ts", tests: [{ status: "expected" }] }] }] },
      { file: "z.spec.ts", suites: [{ specs: [{ file: "z.spec.ts", tests: [{ status: "unexpected" }] }] }] },
    ],
  };
  ok(JSON.stringify(pwRot(bericht)) === JSON.stringify(["tests/x.spec.ts", "tests/z.spec.ts"]), "P1: the red specs are read by file, flaky is not red");

  // ── the mutant probe ──
  const Q = join(W, "probe");
  mkdirSync(join(Q, "tests/mutants/tests"), { recursive: true });
  mkdirSync(join(Q, "scripts"));
  mkdirSync(join(Q, "src"));
  copyFileSync(join(ROOT, "scripts/gate-mutant-probe.sh"), join(Q, "scripts/gate-mutant-probe.sh"));
  const g = (...a) => spawnSync("git", ["-C", Q, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  g("init", "-q");
  writeFileSync(join(Q, "src/x.txt"), "fine\n");
  writeFileSync(join(Q, "tests/t.smoke.mjs"), 'import { readFileSync } from "node:fs";\nprocess.exit(readFileSync("src/x.txt", "utf8") === "fine\\n" ? 0 : 1);\n');
  writeFileSync(join(Q, "tests/u.smoke.mjs"), "process.exit(0);\n");
  g("add", "-A"); g("commit", "-qm", "base");
  writeFileSync(join(Q, "src/x.txt"), "broken\n");
  writeFileSync(join(Q, "tests/mutants/tests/t.smoke.mjs.patch"), g("diff").stdout);
  g("checkout", "--", "src/x.txt");
  writeFileSync(join(Q, "tests/mutants/tests/u.smoke.mjs.patch"), "--- a/src/nope.txt\n+++ b/src/nope.txt\n@@ -1 +1 @@\n-a\n+b\n");
  const blobT = blobHash(readFileSync(join(Q, "tests/t.smoke.mjs")));
  const erg = join(Q, "erg.jsonl");
  writeFileSync(erg, [
    { lauf: "tests/t.smoke.mjs", ergebnis: "gruen", klasse: "warn", blob: blobT, befehl: "node tests/t.smoke.mjs" },
    { lauf: "tests/u.smoke.mjs", ergebnis: "gruen", klasse: "warn", blob: "b".repeat(40), befehl: "node tests/u.smoke.mjs" },
    { lauf: "tests/v.smoke.mjs", ergebnis: "gruen", klasse: "block", blob: "c".repeat(40), befehl: "node tests/v.smoke.mjs" },
  ].map((z) => JSON.stringify(z)).join("\n") + "\n");
  const p = spawnSync("bash", [join(Q, "scripts/gate-mutant-probe.sh"), erg], { cwd: Q, encoding: "utf8" });
  let mz = [];
  try { mz = readFileSync(join(Q, "erg.mutants.jsonl"), "utf8").trim().split("\n").map((z) => JSON.parse(z)); } catch { /* none */ }
  ok(p.status === 0, `P2: the probe ends 0 (${p.status})`);
  ok(mz.find((z) => z.lauf === "tests/t.smoke.mjs")?.mutante === "rot" && mz.find((z) => z.lauf === "tests/t.smoke.mjs")?.blob === blobT,
    "P2: the green warning run is red on its mutant, recorded with its blob");
  ok(mz.find((z) => z.lauf === "tests/u.smoke.mjs")?.mutante === "passt-nicht", "P2: a patch that does not apply is recorded as such");
  ok(!mz.some((z) => z.lauf === "tests/v.smoke.mjs"), "P2: a block run is not probed");
  ok(g("status", "--porcelain", "--", "src").stdout.trim() === "" && readFileSync(join(Q, "src/x.txt"), "utf8") === "fine\n",
    "P2: the tree is back as it was");

  // P3 (2563aq) — once red is red: the next pass beside it does not probe the same blob again,
  // and a changed test (another blob) is probed.
  const erg2 = join(Q, "erg2.jsonl");
  const blobNeu = "d".repeat(40);
  writeFileSync(erg2, [
    { lauf: "tests/t.smoke.mjs", ergebnis: "gruen", klasse: "warn", blob: blobT, befehl: "node tests/t.smoke.mjs" },
  ].map((z) => JSON.stringify(z)).join("\n") + "\n");
  const p2 = spawnSync("bash", [join(Q, "scripts/gate-mutant-probe.sh"), erg2], { cwd: Q, encoding: "utf8" });
  let mz2 = [];
  try { mz2 = readFileSync(join(Q, "erg2.mutants.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((z) => JSON.parse(z)); } catch { /* none */ }
  ok(p2.status === 0 && !mz2.some((z) => z.lauf === "tests/t.smoke.mjs") && /1 already red/.test(p2.stdout),
    "P3: a blob already red on its mutant is not probed again");
  const erg3 = join(Q, "erg3.jsonl");
  writeFileSync(erg3, JSON.stringify({ lauf: "tests/t.smoke.mjs", ergebnis: "gruen", klasse: "warn", blob: blobNeu, befehl: "node tests/t.smoke.mjs" }) + "\n");
  spawnSync("bash", [join(Q, "scripts/gate-mutant-probe.sh"), erg3], { cwd: Q, encoding: "utf8" });
  let mz3 = [];
  try { mz3 = readFileSync(join(Q, "erg3.mutants.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((z) => JSON.parse(z)); } catch { /* none */ }
  ok(mz3.find((z) => z.lauf === "tests/t.smoke.mjs")?.mutante === "rot", "P3: a changed test (another blob) is probed");
  // 2563bc — an edited mutant (same test blob) is probed again: the key holds the patch too.
  writeFileSync(join(Q, "src/x.txt"), "broken, otherwise\n");
  writeFileSync(join(Q, "tests/mutants/tests/t.smoke.mjs.patch"), g("diff", "--", "src/x.txt").stdout);
  g("checkout", "--", "src/x.txt");
  const erg4 = join(Q, "erg4.jsonl");
  writeFileSync(erg4, JSON.stringify({ lauf: "tests/t.smoke.mjs", ergebnis: "gruen", klasse: "warn", blob: blobT, befehl: "node tests/t.smoke.mjs" }) + "\n");
  spawnSync("bash", [join(Q, "scripts/gate-mutant-probe.sh"), erg4], { cwd: Q, encoding: "utf8" });
  let mz4 = [];
  try { mz4 = readFileSync(join(Q, "erg4.mutants.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((z) => JSON.parse(z)); } catch { /* none */ }
  ok(mz4.find((z) => z.lauf === "tests/t.smoke.mjs")?.mutante === "rot", "P3: an edited mutant on the same test is probed again (2563bc)");
} finally {
  rmSync(W, { recursive: true, force: true });
}

console.log(`\n${fail === 0 ? "OK" : "RED"}: ${pass} passed, ${fail} failed · gate-classes self-test`);
process.exit(fail === 0 ? 0 : 1);
