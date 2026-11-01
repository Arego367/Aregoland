// 4011a — a house's founder-gone state, its anchor failures and the founder's
// sibling devices run on the core (card 6 6.141 part 4a):
// `space-founder-gone.ts`, `space-founder-gone-status.ts`,
// `space-anchor-failure.ts` and `space-founder-sibling.ts` are the adapters.
// This drives the real adapters over the real core.
//
//   1 the founder's choice falls on „transfer" unless it is „dissolve"
//   2 the founder-gone state: marked fires the event, the same state again fires nothing, cleared fires again
//   3 an anchor failure keeps its first time and name, counts on, lists oldest first, clears with the event
//   4 the founder's own devices leave the roster — the caller keeps its objects, and an unchanged list is the same list
//
// MUTANT (tests/mutants/tests/house-founder-end-adapter.smoke.mjs.patch):
// the adapter hands the roster back as it came → ✗ 4.
//
// Lauf: npx tsx tests/house-founder-end-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const action = await import("../src/app/lib/space-founder-gone.ts");
const gone = await import("../src/app/lib/space-founder-gone-status.ts");
const anchor = await import("../src/app/lib/space-anchor-failure.ts");
const sib = await import("../src/app/lib/space-founder-sibling.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

ok(action.normalizeFounderGoneAction("dissolve") === "dissolve" && action.normalizeFounderGoneAction("Dissolve") === "transfer" && action.normalizeFounderGoneAction(undefined) === "transfer",
  "1: the founder's choice falls on transfer unless it is dissolve");

events.length = 0;
gone.markFounderGone("space-S", "2026-10-01T10:00:00.000Z", "2026-11-30T10:00:00.000Z");
const first = events.length;
gone.markFounderGone("space-S", "2026-10-01T10:00:00.000Z", "2026-11-30T10:00:00.000Z");
const again = events.length;
const read = gone.founderGoneFor("space-S");
gone.clearFounderGone("space-S");
ok(first === 1 && again === 1 && read?.graceEndsAt === "2026-11-30T10:00:00.000Z" && events.length === 2 && gone.founderGoneFor("space-S") === null && JSON.stringify(gone.allFounderGone()) === "{}",
  "2: marked fires, the same state again fires nothing, cleared fires again", JSON.stringify({ first, again, read, events }));

events.length = 0;
anchor.noteSpaceAnchorFailure("space-B", "Birkenweg", "nicht_erreichbar");
anchor.noteSpaceAnchorFailure("space-B", undefined, "fremd", 403, "not_founder");
anchor.noteSpaceAnchorFailure("space-A", "Ahornweg", "uhr_falsch", 401);
const b = anchor.loadSpaceAnchorFailure("space-B");
const order = anchor.loadSpaceAnchorFailures().map((f) => f.spaceId);
anchor.clearSpaceAnchorFailure("space-B");
ok(b?.attempts === 2 && b.spaceName === "Birkenweg" && b.reason === "fremd" && b.status === 403 && order.join() === "space-B,space-A"
  && events.length === 4 && anchor.loadSpaceAnchorFailure("space-B") === null,
  "3: the first time and the name stay, the attempts count on, oldest first, cleared with the event", JSON.stringify({ b, order, events }));

const roster = [
  { deviceId: "f", memberDevices: { devices: [{ deviceId: "f2" }, { deviceId: "f3" }] } },
  { deviceId: "f2" }, { deviceId: "m" }, { deviceId: "f3" },
];
const kept = sib.dropFounderSiblingEntries(roster, "f");
const same = [{ deviceId: "f" }, { deviceId: "m" }];
ok(kept.length === 2 && kept[0] === roster[0] && kept[1] === roster[2] && sib.dropFounderSiblingEntries(same, "f") === same,
  "4: the founder's own devices leave the roster; the caller keeps its objects", JSON.stringify(kept));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
