// Smoke test: every manual heading and every `kapitel-…` anchor that a test
// source types out literally really exists in public/bedienung/*.md.
//
// Why this exists: the browser runs that open the manual (Phase 2 of the gate)
// name chapter headings and anchor ids verbatim. A heading renamed in
// Bedienung/ breaks them — but only in Phase 2, behind everything else and far
// from whoever renamed it. `help-link.smoke.mjs` covers only the targets the
// app code itself builds (`section` props); a heading a test merely LOOKS for
// fell through (measured in 1807 step B: renamed heading → help-link-jump red,
// help-link green). This run asks the same question statically, without a
// browser or a dev server, in Phase 1.
//
// What counts as a test source that opens the manual: a file under tests/ that
// names a manual file literally (`'… Bedienung.md'`) or dispatches
// `aregoland-open-bedienung`. From those it takes:
//   • `getByRole('heading', { name: '…' })` — a heading the run expects,
//   • `requestChapter(page, '…')` and `section: '…'` — a chapter it requests,
//   • every `'kapitel-…'` literal — an anchor id it expects focus on.
// Headings are matched against the manual files the source names (all files
// if it names none); anchors against `sectionAnchor` of the real headings —
// the app's own function, not a copy of it.
//
// Counter-check built in: finding NOTHING is red, not green. An extraction that
// silently stopped matching (file moved, call style changed) would otherwise
// report "all fine" forever.
//
// Runs as:  npx tsx tests/bedienung-test-targets.smoke.mjs
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const { sectionAnchor } = await import("../src/app/lib/text-format.ts");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const root = path.resolve(import.meta.dirname, "..");
const bedienungDir = path.join(root, "public", "bedienung");
const testsDir = path.join(root, "tests");
const SELF = path.basename(import.meta.filename);
const VERBOSE = process.argv.includes("-v");

// Headings of the shipped manual, per file.
const manual = new Map(); // file -> { headings: Set<string>, anchors: Set<string> }
for (const file of readdirSync(bedienungDir).filter((f) => f.endsWith(".md"))) {
  const headings = new Set();
  const anchors = new Set();
  for (const line of readFileSync(path.join(bedienungDir, file), "utf-8").split("\n")) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (!m) continue;
    headings.add(m[1]);
    const a = sectionAnchor(m[1]);
    if (a) anchors.add(a);
  }
  manual.set(file, { headings, anchors });
}
ok(manual.size > 0, "public/bedienung holds manual files at all");

// Literals that look like a target and are not one. Each entry is itself
// checked: it must still stand in its source (else the exception is stale),
// and an `absent` one must still be missing from the manual (else the run it
// belongs to tests nothing).
const NOT_A_TARGET = [
  // The fallback run: a renamed chapter must still open the manual at the top.
  { file: "help-link-jump.spec.ts", text: "Dieses Kapitel gibt es nicht mehr", absent: true },
  // Not a manual heading — the welcome layer the run asserts is gone.
  { file: "help-link-jump.spec.ts", text: "Willkommen bei Aregoland", absent: true },
  // Unit check of `sectionAnchor` itself on a made-up heading.
  { file: "help-link.smoke.mjs", text: "kapitel-haeuser-raeume" },
];
const skip = (file, text) => {
  if (!NOT_A_TARGET.some((e) => e.file === file && e.text === text)) return false;
  seenException.add(`${file}\0${text}`);
  return true;
};

const STR = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"`;
const lit = (m, i) => (m[i] ?? m[i + 1]).replace(/\\(.)/g, "$1");
const HEADING_RE = new RegExp(String.raw`getByRole\(\s*['"]heading['"]\s*,\s*\{[^}]*?\bname\s*:\s*(?:${STR})`, "g");
const CHAPTER_RE = new RegExp(String.raw`(?:requestChapter\(\s*\w+\s*,\s*|\bsection\s*:\s*)(?:${STR})`, "g");
const ANCHOR_RE = /['"`](kapitel-[a-z0-9-]+)['"`]/g;
const FILE_RE = /['"`]([^'"`\n]*? Bedienung\.md)['"`]/g;

let scopeFiles = 0, headingCount = 0, anchorCount = 0;
// Raw hits per pattern, before exceptions: each pattern has to find something
// on its own, so one that went dead is not hidden by the others.
const hits = { heading: 0, chapter: 0, anchor: 0 };
const seenException = new Set();

for (const name of readdirSync(testsDir).sort()) {
  if (name === SELF || !/\.(?:ts|tsx|mjs|js)$/.test(name)) continue;
  const src = readFileSync(path.join(testsDir, name), "utf-8");
  const named = [...new Set([...src.matchAll(FILE_RE)].map((m) => path.basename(m[1])))];
  if (named.length === 0 && !src.includes("aregoland-open-bedienung")) continue;
  scopeFiles++;

  for (const f of named) ok(manual.has(f), `${name}: manual file „${f}" exists in public/bedienung`);
  const targets = (named.length ? named : [...manual.keys()]).filter((f) => manual.has(f));
  const where = named.length ? targets.join(", ") : "public/bedienung";

  const byRole = [...src.matchAll(HEADING_RE)].map((m) => lit(m, 1));
  const requested = [...src.matchAll(CHAPTER_RE)].map((m) => lit(m, 1));
  const anchorLits = [...src.matchAll(ANCHOR_RE)].map((m) => m[1]);
  hits.heading += byRole.length;
  hits.chapter += requested.length;
  hits.anchor += anchorLits.length;
  const headingLits = [...byRole, ...requested];
  for (const h of new Set(headingLits)) {
    if (skip(name, h)) continue;
    headingCount++;
    if (VERBOSE) console.log(`  ${name}: heading „${h}"`);
    ok(targets.some((f) => manual.get(f).headings.has(h)), `${name}: heading „${h}" exists in ${where}`);
  }

  for (const a of new Set(anchorLits)) {
    if (skip(name, a)) continue;
    anchorCount++;
    if (VERBOSE) console.log(`  ${name}: anchor ${a}`);
    ok(targets.some((f) => manual.get(f).anchors.has(a)), `${name}: anchor ${a} belongs to a heading in ${where}`);
  }
}

for (const e of NOT_A_TARGET) {
  ok(seenException.has(`${e.file}\0${e.text}`), `exception „${e.text}" still stands in ${e.file} (else remove it here)`);
  if (e.absent) ok(![...manual.values()].some((m) => m.headings.has(e.text)), `exception „${e.text}" is really absent from the manual`);
}

// No verdict is not green.
ok(scopeFiles > 0, "found test sources that open the manual");
ok(hits.heading > 0, "getByRole('heading') pattern finds something");
ok(hits.chapter > 0, "requested-chapter pattern finds something");
ok(hits.anchor > 0, "kapitel- anchor pattern finds something");
ok(headingCount > 0 && anchorCount > 0, "real targets are left to check after the exceptions");

console.log(`bedienung-test-targets: ${scopeFiles} sources, ${headingCount} headings, ${anchorCount} anchors — ${pass} pass, ${fail} fail`);
if (fail) process.exit(1);
