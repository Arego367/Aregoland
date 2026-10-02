// A list of names as one phrase — and no throw where the engine lacks
// `Intl.ListFormat` (2786f, HeldBackCard on older WebViews / Safari).
//
// Runs as:  npx tsx tests/list-format.smoke.mjs
const { formatNameList } = await import("../src/app/lib/list-format.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

ok(formatNameList("de", ["Handy", "Laptop", "Tablet"]) === "Handy, Laptop und Tablet", "with the API: the language's own phrase");
ok(formatNameList("de", ["Handy"]) === "Handy", "one name stands alone");
ok(formatNameList("de-x-zu-lang-und-falsch-$", ["A", "B"]) === "A, B", "a locale tag the engine refuses: the plain form, no throw");

const real = Intl.ListFormat;
delete Intl.ListFormat;
try {
  let threw = false;
  let out = "";
  try { out = formatNameList("de", ["Handy", "Laptop"]); } catch { threw = true; }
  ok(!threw && out === "Handy, Laptop", `without Intl.ListFormat (older WebView): the plain form, no throw (${out})`);
} finally {
  Intl.ListFormat = real;
}

const card = (await import("node:fs")).readFileSync(new URL("../src/app/components/settings/HeldBackCard.tsx", import.meta.url), "utf8");
ok(!/new Intl\.ListFormat/.test(card), "HeldBackCard goes through the guarded helper, not Intl.ListFormat directly");

console.log(failed === 0 ? "\nlist-format: all passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
