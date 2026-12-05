// Build check 3505/5818 — every pot of the device sync stands in a named row of
// the restore question.
//
// The question on a freshly linked device groups the pots into rows; a pot no
// row names lands in „Aus einer neueren App-Fassung" — the catch-all meant for
// pots THIS app version does not know. A known pot there is mislabelled, and a
// person who leaves that row unticked never gets it: 3505h, the house profile
// (`own_identities`) and the houses (`own_house`) stood there, and the house
// never reached the second device.
//
// Checked: every pot name defined in src/app (definePot / defineValuePot) maps
// to a named group; the house pots and the identities are basics (always come).
//
// CROSS-CHECKED: with "own_house" taken out of the basics row, both checks go red;
// 5938: with the old `<[^>]*>` pattern the three per-identity shopping pots vanish.
//
// IN pnpm build since 5818: as a smoke beside the tests it stood red on main
// after 5737a/b brought `nest_invite`/`nest_invite_sent` without a row — the
// land gate runs no test scripts (2869aq), only the build. A new pot without a
// row now stops the build, so it cannot land.
//
// Run: npx tsx scripts/check-restore-groups.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
globalThis.window = globalThis;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

const root = new URL("../src/app/", import.meta.url).pathname;
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) files.push(p);
  }
})(root);
const pots = new Set();
for (const f of files) {
  const text = readFileSync(f, "utf8");
  // 5938: the type argument may nest (`definePot<IdentityShoppingEntry<ShoppingItem>>(…)`);
  // `<[^>]*>` stopped at the first `>` and never saw the three per-identity shopping pots.
  for (const m of text.matchAll(/define(?:Value)?Pot\s*(?:<[^()]*?>)?\s*\(\s*['"]([a-z_]+)['"]/g)) pots.add(m[1]);
  // A pot named on a local key (`localKey(…, { travels: "pot", pot: "x" })`) travels too.
  for (const m of text.matchAll(/travels:\s*['"]pot['"]\s*,\s*pot:\s*['"]([a-z_]+)['"]/g)) pots.add(m[1]);
}
for (const p of ["shopping_item_identity", "shopping_pantry_identity", "shopping_member_identity"]) {
  ok(pots.has(p), `nested-generic pot ${p} is read from the source`);
}
ok(pots.size > 50, `pot names found in the source (${pots.size})`);

const { groupForPot, alwaysGroupIds } = await import("../src/app/lib/restore-choice.ts");
const unnamed = [...pots].filter((p) => groupForPot(p) === "other").sort();
ok(unnamed.length === 0, `every known pot stands in a named row (${unnamed.join(", ") || "none in „Aus einer neueren App-Fassung“"})`);
const always = new Set(alwaysGroupIds());
const notBasic = ["own_identities", "own_house"].filter((p) => !always.has(groupForPot(p)));
ok(notBasic.length === 0, `identities and houses always come (${notBasic.join(", ") || "both basics"})`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
