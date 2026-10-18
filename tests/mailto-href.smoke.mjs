// 3347r — the public Haus page links an e-mail field only as one plain address.
//
// Before, `mailto:${email.trim()}` took the founder's field raw: `a@b.de?cc=…`
// opened the visitor's mail app with headers and text the founder chose, a
// comma or semicolon added recipients.
//
// HOLDS:
//   M1  a plain address (also with umlaut, plus, apostrophe) → `mailto:<it>`
//   M2  query, fragment, percent, second recipient, path/colon, brackets,
//       spaces, no @, no dot → no link (shown as text)
//   M3  the page builds its link through `mailtoHref`, no raw `mailto:` template
//
// Runs as:  npx tsx tests/mailto-href.smoke.mjs

import { readFileSync } from "node:fs";

const { mailtoHref } = await import("../src/app/lib/mailto-href.ts");
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

for (const good of ["info@haus.de", "  info@haus.de ", "o'neill+haus@münchen.de", "a.b@c.d.e"]) {
  ok(mailtoHref(good) === `mailto:${good.trim()}`, `M1 a plain address links: ${JSON.stringify(good)}`);
}
for (const bad of [
  "a@b.de?cc=x@y.de", "a@b.de?body=hallo", "a@b.de&cc=x@y.de", "a@b.de#x", "a%40b@c.de",
  "a@b.de,x@y.de", "a@b.de;x@y.de", "a@b.de/x", "javascript:a@b.de", "<a@b.de>", "\"a\"@b.de",
  "a b@c.de", "ab.de", "a@bde", "", null, undefined,
]) {
  ok(mailtoHref(bad) === null, `M2 no link for ${JSON.stringify(bad)}`);
}
const page = readFileSync("src/app/components/PublicSpace.tsx", "utf8");
// The contact block is read as `k` (`const k = blocks.kontakt`) since 3312az — the field, not the name, is what M3 holds.
ok(/mailtoHref\((blocks\.kontakt|k)\.email\)/.test(page) && /const k = blocks\.kontakt;/.test(page) && !/href=\{`mailto:/.test(page), "M3 the page links through mailtoHref, no raw mailto template");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
