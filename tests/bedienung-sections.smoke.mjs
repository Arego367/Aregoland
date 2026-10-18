// Smoke for 2941ag: parts of a manual chapter that explain a feature above the
// chapter's level are separate modules and are loaded only at that level.
// Checks the cutting itself (scripts/gen-bedienung-index.ts cutSections) and
// the assembled text a device of level 0, 16 and 18 gets.
//
// Runs as:  npx tsx tests/bedienung-sections.smoke.mjs
import path from "node:path";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// The app reads the level from localStorage; node has none.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; }, clear: () => store.clear(),
};
globalThis.window ??= globalThis;
globalThis.dispatchEvent ??= () => true;

const gen = await import("../scripts/gen-bedienung-index.ts");

// ── Cutting, on a fixed text ────────────────────────────────────────────────
const text = ["# K", "## A", "a1", "", "### B", "b1", "", "b2", "### C", "* x", "* y", "", "**P** p1", "p2", "", "after", "## D", "d"].join("\n");
const secs = [
  { file: "t.md", kind: "heading", start: "### B", feature: "f:b" },
  { file: "t.md", kind: "line", start: "* y", feature: "f:y" },
  { file: "t.md", kind: "paragraph", start: "**P**", feature: "f:p" },
  { file: "t.md", kind: "heading", start: "### Gone", feature: "f:g" },
];
const cut = gen.cutSections("t.md", text, secs);
ok(cut.parts.length === 3, `three parts cut (${cut.parts.length})`);
ok(cut.parts[0].text === "### B\nb1\n\nb2", "heading part runs to the next heading of its level");
ok(cut.parts[1].text === "* y", "line part is the one line");
ok(cut.parts[2].text === "**P** p1\np2", "paragraph part runs to the blank line");
ok(cut.missing.length === 1 && cut.missing[0].includes("### Gone"), "a start that is not there is reported");
ok(!cut.rest.includes("b1") && !cut.rest.includes("* y") && !cut.rest.includes("p1"), "the rest holds none of the parts");
ok(cut.rest.includes("after") && cut.rest.includes("## D") && cut.rest.includes("* x"), "the rest keeps everything else");
const rest = gen.cutSections("t.md", "## S\n**R** r\n\nmore\n### T\nt", [{ file: "t.md", kind: "rest", start: "**R**", feature: "f:r" }]);
ok(rest.parts[0]?.text === "**R** r\n\nmore", "rest part runs to the next heading of any level");

// ── The real chapters, as a device of each level gets them ─────────────────
gen.schreiben(path.resolve(import.meta.dirname, ".."));
ok(gen.bauen(path.resolve(import.meta.dirname, "..")).missing.length === 0, "every BEDIENUNG_SECTIONS entry is found in the chapters");
const { loadBedienungBody } = await import("../src/app/data/bedienung-index.generated.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const PROFILE = "### Mehrere Profile verwenden";
const ESCALATION = "Nur mit dem Entsperr-Geheimnis wieder öffnen";
const CREATE = "Voraussetzung fürs Erstellen";
const SWAP = "Nach einem Tausch gilt die alte ID nicht mehr";
// 3301 (U2): „Mehrere Profile verwenden" from 12, like creating a profile (`account:identity-create`).
for (const [level, sees] of [[0, []], [12, [SWAP, PROFILE]], [16, [SWAP, CREATE, PROFILE]], [18, [SWAP, CREATE, PROFILE, ESCALATION]]]) {
  if (level) saveFsk({ level, verified: true });
  const all = (await loadBedienungBody("2 Mein Konto Bedienung.md")) + (await loadBedienungBody("6 Haus Bedienung.md"));
  for (const t of [PROFILE, ESCALATION, CREATE, SWAP]) {
    ok(all.includes(t) === sees.includes(t), `level ${level}: „${t}" ${sees.includes(t) ? "is" : "is not"} in the text`);
  }
  ok(!all.includes("bedienung-part:"), `level ${level}: no placeholder is left in the text`);
  ok(all.includes("### Daten löschen") && all.includes("Häuser entdecken"), `level ${level}: the free sections stay`);
}

console.log(`\n${fail ? "FAIL" : "OK"} — ${pass} bestanden, ${fail} gescheitert`);
process.exit(fail ? 1 : 0);
