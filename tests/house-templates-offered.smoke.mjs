// 3306 — houses are for organisations; family and friends belong in the
// circle. The template picker offers offeredTemplates() (the core's list,
// 5329), which leaves out
// „family"; TEMPLATES keeps it so a house made from it earlier keeps its look
// and defaults (getTemplate).
//
// Runs as:  npx tsx tests/house-templates-offered.smoke.mjs

import { code } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const { TEMPLATES, offeredTemplates, getTemplate } = await import("../src/app/lib/spaces-domain.ts");
const offered = offeredTemplates().map((t) => t.id);

ok(!offered.includes("family"), "the picker does not offer „family“");
ok(offered.length === TEMPLATES.length - 1 && TEMPLATES.every((t) => t.id === "family" || offered.includes(t.id)),
  "every other template is still offered");
ok(offered.includes("custom"), "„custom“ is still offered");
ok(getTemplate("family").id === "family", "an existing family house still resolves its template");

const src = code("src/app/components/SpacesScreen.tsx");
ok(/offeredTemplates\(\)\.sort\(/.test(src), "the picker lists offeredTemplates()");
ok(!/\[\.\.\.TEMPLATES\]\.sort\(/.test(src), "the picker no longer lists all TEMPLATES");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nhouse-templates-offered: all checks green");
