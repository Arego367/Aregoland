// 2952cz / 3006a — a house template does not offer „In der Suche zu finden“
// (publicVisibility) to a founder whose age level may not list a house.
//
// The „Amt“ (government) and „Gemeinschaft“ (community) templates start with
// publicVisibility on. Listing a house needs `space:publish` (FSK 16); the
// settings switch already asked for it, the template did not — a founder below
// 16 got a house that claimed to be findable. Since 2952cz the template start,
// the feature step and the created house all ask `hasFskFor('space:publish')`,
// and a house created with the feature on is listed right away.
//
// The real closures are cut out of SpacesScreen.tsx and run (harness level 3)
// with the real templates (spaces-domain.ts).
//
// HOLDS:
//   T1  the templates that list a house are government and community
//   T2  templateStartFeatures: below `space:publish` the feature is off, every
//       other feature of the template unchanged; with it, it stays on
//   T3  „Sofort erstellen“ and „Anpassen“ hand the gated features to the form
//   T4  the feature step hides the switch below `space:publish` (other keys stay)
//   T5  the created house carries publicVisibility only with `space:publish`
//       (a feature set from elsewhere is gated again at creation)
//   T6  a house created with the feature on goes through publishSpaceListing
//
// Run:  npx tsx tests/template-public-visibility-fsk.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

import { parse, findAll, ts, drive, cut } from "./harness/source-reader.mjs";

const { TEMPLATES, getTemplate } = await import("../src/app/lib/spaces-domain.ts");
const { FSK_REQUIRED } = await import("../src/app/lib/fsk-catalog.ts");

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const FILE = "src/app/components/SpacesScreen.tsx";
const sf = parse(FILE);
/** hasFskFor for an account of `level`, against the real table. */
const fskAt = (level) => (feature) => level >= (Object.hasOwn(FSK_REQUIRED, feature) ? FSK_REQUIRED[feature] : 18);
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };

// T1
const listing = TEMPLATES.filter((tpl) => tpl.defaultFeatures.publicVisibility).map((tpl) => tpl.id).sort();
ok(JSON.stringify(listing) === JSON.stringify(["community", "government"]), "T1 government and community start listed");
ok(FSK_REQUIRED["space:publish"] === 16, "T1b listing a house needs FSK 16");

// T2
const startText = cut(FILE, "templateStartFeatures").text;
ok(!!startText, "T2 templateStartFeatures found");
const startAt = (level) => drive(startText, { hasFskFor: fskAt(level) }, { strict: true }).value;
for (const id of ["government", "community"]) {
  const defaults = getTemplate(id).defaultFeatures;
  const low = startAt(12)(defaults);
  ok(low.publicVisibility === false, `T2a ${id}: FSK 12 starts without „In der Suche zu finden“`);
  ok(JSON.stringify(without(low, "publicVisibility")) === JSON.stringify(without(defaults, "publicVisibility")),
    `T2b ${id}: the other features stay as the template says`);
  ok(startAt(16)(defaults).publicVisibility === true, `T2c ${id}: FSK 16 keeps it on`);
}
ok(startAt(18)(getTemplate("family").defaultFeatures).publicVisibility === false, "T2d a template without it never gains it");

// T3
for (const fn of ["startCreateNow", "startCustomize"]) {
  const text = cut(FILE, fn).text;
  let handed = null;
  const run = drive(text, {
    getTemplate, templateStartFeatures: startAt(12), setSelectedFeatures: (f) => { handed = f; },
  }).value;
  run("government");
  ok(!!handed && handed.publicVisibility === false && handed.channels === true, `T3 ${fn}: the form gets the gated features`);
}

// T4
{
  const filterArrow = findAll(sf, (n) => ts.isCallExpression(n) && n.expression.getText(sf) === "group.keys.filter")[0]?.arguments[0];
  ok(!!filterArrow, "T4 feature-step filter found");
  const keys = ["channels", "news", "publicVisibility", "events"];
  const shown = (level) => keys.filter(drive(filterArrow.getText(sf), { hasFskFor: fskAt(level) }, { strict: true }).value);
  ok(!shown(12).includes("publicVisibility") && shown(12).length === 3, "T4a FSK 12: the switch is not offered, the others are");
  ok(shown(16).includes("publicVisibility"), "T4b FSK 16: it is offered");
}

// T5
{
  const create = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === "createSpaceNow")[0];
  const featuresProp = create && findAll(create, (n) => ts.isPropertyAssignment(n) && n.name.getText(sf) === "features"
    && n.initializer.getText(sf).includes("selectedFeatures"))[0];
  ok(!!featuresProp, "T5 the created house's features found");
  const selectedFeatures = { ...getTemplate("government").defaultFeatures, publicVisibility: true };
  const built = (level) => drive(featuresProp.initializer.getText(sf), { selectedFeatures, hasFskFor: fskAt(level) }, { strict: true }).value;
  ok(built(12).publicVisibility === false && built(12).channels === true, "T5a FSK 12: the house is made unlisted even if the form said on");
  ok(built(16).publicVisibility === true, "T5b FSK 16: it is made with the feature on");

  // T6
  const ifs = findAll(create, (n) => ts.isIfStatement(n) && n.expression.getText(sf) === "space.features?.publicVisibility");
  const publishes = ifs.length === 1 && findAll(ifs[0].thenStatement, (n) => ts.isCallExpression(n)
    && n.expression.getText(sf) === "publishSpaceListing").length > 0;
  ok(publishes, "T6 a house created with the feature on is listed via publishSpaceListing");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
