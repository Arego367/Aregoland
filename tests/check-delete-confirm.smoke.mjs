// 3372j — the "delete asks twice" checker (scripts/check-delete-confirm.mjs,
// 3276l; card 0.1.8). It calibrates itself on its own cases before it reads the
// tree; this holds it from outside, on cases it does not carry, so a change
// that bends checker and calibration together still goes red here:
// A (home-made question), B (armed inline button), C (one-step destructive),
// the exemption marker (reason ≥ 20 chars, within 6 lines, a following
// comment line counts, code below does not), the reported line, and that the
// real run over src/ is green.
//
// Runs as:  npx tsx tests/check-delete-confirm.smoke.mjs

import { spawnSync } from "node:child_process";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const { checkSource } = await import("../scripts/check-delete-confirm.mjs");
const forms = (code) => checkSource("x.tsx", code).map((f) => f.form).sort().join(",");

ok(forms(`export const X = () => <BottomSheet open><Button variant="danger" onClick={del}>Weg</Button><Button>{t('common.cancel')}</Button></BottomSheet>;`) === "A",
  "A: danger + cancel in a BottomSheet");
ok(forms(`export const X = () => <FullScreenDialog open><button className="bg-danger" onClick={del}>x</button><AlertDialogCancel /></FullScreenDialog>;`) === "A",
  "A: raw bg-danger button + AlertDialogCancel in a FullScreenDialog");
ok(forms(`export const X = () => <div><Button variant="danger" onClick={del}>Weg</Button><Button>{t('common.cancel')}</Button></div>;`) === "",
  "A: the same pair outside a frame is no question");

ok(forms(`export const X = () => <div>{isArmed && <Button variant="danger" onClick={del}>Ja</Button>}</div>;`) === "B",
  "B: danger button only while isArmed");
ok(forms(`export const X = () => <div>{deleteConfirmOpen ? <Button variant="soft" tone="danger" onClick={del}>Ja</Button> : null}</div>;`) === "B",
  "B: danger button only while …Confirm…");
ok(forms(`export const X = () => <div>{open && <Button variant="danger" onClick={() => setAsk(true)}>Löschen</Button>}</div>;`) === "",
  "B: a trigger behind an unrelated state passes");

ok(forms(`export const X = () => <ConfirmDialog open variant='destructive' onConfirm={go} />;`) === "C",
  "C: one-step destructive ConfirmDialog");
ok(forms(`export const X = () => <ConfirmDialog open variant="delete" onConfirm={go} />;`) === "",
  "the two-step delete dialog passes");

const marked = (lead, gap = 0) => `${lead}\n${"\n".repeat(gap)}export const X = () => <ConfirmDialog open variant="destructive" onConfirm={go} />;`;
ok(forms(marked("// delete-confirm-ok: hiding deletes nothing, one tap brings it back")) === "", "marker with a reason exempts");
ok(forms(marked("// delete-confirm-ok: short")) === "C", "marker with a short reason does not");
ok(forms(marked("// delete-confirm-ok: hidden only,\n// one tap in the list brings it back")) === "", "a reason may continue on the next comment line");
ok(forms(`// delete-confirm-ok: weil\nexport const X = () => <ConfirmDialog open variant="destructive" onConfirm={goAndDoSomethingLong} />;`) === "C",
  "code below the marker does not lend it a reason");
ok(forms(marked("// delete-confirm-ok: hiding deletes nothing, one tap brings it back", 5)) === "", "marker 6 lines above still counts");
ok(forms(marked("// delete-confirm-ok: hiding deletes nothing, one tap brings it back", 7)) === "C", "marker 8 lines above does not");

const f = checkSource("y.tsx", `const a = 1;\n\nexport const X = () => <ConfirmDialog open variant="destructive" />;`);
ok(f.length === 1 && f[0].line === 3 && f[0].file === "y.tsx", "a finding names file and 1-based line");

const run = spawnSync(process.execPath, ["scripts/check-delete-confirm.mjs"], { encoding: "utf8" });
ok(run.status === 0, `the real run over src/ is green${run.status ? ": " + (run.stderr || run.stdout).slice(0, 300) : ""}`);

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncheck-delete-confirm: all checks green");
