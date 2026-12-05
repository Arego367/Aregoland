// 5937 (6:P27) — the founder's offline description edit must survive an
// admin's strictly newer house state.
//
// THE FINDING. The founder (browser offline) appended „ 2" to the house
// description; meanwhile the admin made a chat. Back online the admin's state
// was strictly newer, the full-sync merge took every plain field of it, and
// the admin's old description overwrote the edit — at the founder, and from
// there everywhere (dev 5922f run 1: lost at B, C and after a reload at A).
//
// WHAT IS MEASURED (`space-field-stamps.ts`, rules in the core
// `core/src/cards/house/line/stamps.rs`):
//   1. a local edit is stamped (`plainFieldStamps`), an unchanged field not;
//   2. a newer sync without the edit keeps the local value and says
//      `ownNewer`; the other fields still come;
//   3. a not-newer sync with a newer stamp brings the field;
//   4. unstamped fields follow the version as before; a sender without the
//      right never sets the field;
//   5. the listener merges by the pick on both paths and shows a kept own
//      edit; persistSpace stamps local edits.
//
// Runs as:  npx tsx tests/space-field-stamps.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { plainFieldStamps, plainFieldsPick } = await import("../src/app/lib/space-field-stamps.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const T1 = "2026-12-05T11:00:00.000Z";
const NOW = "2026-12-05T12:00:00.000Z";
const all = () => true;

{
  const s = plainFieldStamps({ name: "H", description: "d" }, { name: "H", description: "d 2" }, NOW);
  ok(s?.description === NOW && !("name" in (s ?? {})), "1a the edited description is stamped, the name not");
  ok(plainFieldStamps({ description: "d" }, { description: "d" }, NOW) === undefined, "1b nothing changed → no stamps");
}
{
  const founder = { name: "H", description: "d 2", fieldStamps: { description: T1 } };
  const admin = { name: "H", description: "d", visibility: "public" };
  const p = plainFieldsPick({ local: founder, incoming: admin, may: all, fallbackTake: true, now: NOW });
  ok(!p.take.has("description"), "2a the admin's newer state does not take the founder's edit back");
  ok(p.take.has("name") && p.take.has("visibility"), "2b the other fields still come");
  ok(p.ownNewer === true, "2c the founder learns that he must show his edit");
  ok(p.stamps?.description === T1, "2d the founder keeps his stamp");
}
{
  const p = plainFieldsPick({ local: { description: "d" }, incoming: { description: "d 2", fieldStamps: { description: T1 } }, may: all, fallbackTake: false, now: NOW });
  ok(p.take.has("description") && p.stamps?.description === T1, "3 the admin takes the founder's edit from a not-newer sync");
}
{
  const p = plainFieldsPick({ local: { description: "a" }, incoming: { description: "b" }, may: all, fallbackTake: false, now: NOW });
  ok(!p.take.has("description"), "4a unstamped + not newer → kept as before");
  const q = plainFieldsPick({ local: { description: "a" }, incoming: { description: "b" }, may: all, fallbackTake: true, now: NOW });
  ok(q.take.has("description") && !q.ownNewer, "4b unstamped + newer → taken as before");
  const r = plainFieldsPick({ local: { description: "a" }, incoming: { description: "b", fieldStamps: { description: T1 } }, may: (f) => f !== "identity", fallbackTake: true, now: NOW });
  ok(!r.take.has("description"), "4c a sender without the right never sets the description");
}
{
  const { readFileSync } = await import("node:fs");
  const strip = (t) => t.replace(/\/\/.*$/gm, "");
  const src = strip(readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8"));
  ok(/const pick5937 = plainFieldsPick\(\{ local: local2945, incoming: msg, may: may2945, fallbackTake: true \}\)/.test(src),
    "5a the newer path asks the pick");
  ok(/description: take5937\('description'\) \? \(msg\.description/.test(src) && /fieldStamps: pick5937\.stamps,/.test(src),
    "5b the newer path takes the description by the pick and stores the stamps");
  ok(/if \(stored2957 && pick5937\.ownNewer[\s\S]{0,400}SpaceVersionStore\.increment\([\s\S]{0,400}sendSpaceSyncTo\(m\.deviceId, mergedSpace/.test(src),
    "5c a kept own edit counts a change and is shown to the members");
  ok(/plainFieldsPick\(\{\s*local: local5937, incoming: msg,\s*may: \(field\) => spaceSyncSenderMay\(localAuth2945, field\), fallbackTake: false,/.test(src),
    "5d the not-newer path takes a newer-stamped field");
  const scr = strip(readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8"));
  ok(/const persistSpace = [\s\S]{0,2500}plainFieldStamps\(current\.find\(s => s\.id === updated\.id\), updated\)[\s\S]{0,200}saveSpaces\(list\)/.test(scr),
    "5e persistSpace stamps a local edit before it is stored");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
