// 4010x — a child's admission to a circle group runs on the core (card 6
// 6.141 part 3m for card 11): `group-guardian-admission.ts` keeps the facts of
// other modules, the sync engine and the events. This drives the real adapter
// over the real core.
//
//   1 a guardian's yes is stored once
//   2 a held invitation is held and announced; dismissing it drops it and announces again
//   3 a child under a confirmed guardian may join only the group the yes names
//
// MUTANT (tests/mutants/tests/circle-group-admission-adapter.smoke.mjs.patch):
// a held invitation is never announced → ✗ 2.
//
// Lauf: npx tsx tests/circle-group-admission-adapter.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(t) { this.type = t; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const adm = await import("../src/app/lib/group-guardian-admission.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const G = "group-" + "a".repeat(24), G2 = "group-" + "b".repeat(24);
const first = adm.markGroupAdmittedByGuardian(G);
const once = store.get("aregoland_group_guardian_admitted");
const second = adm.markGroupAdmittedByGuardian(G);
const stored = JSON.parse(store.get("aregoland_group_guardian_admitted") ?? "[]");
ok(first && second && stored.length === 1 && stored[0].id === G && store.get("aregoland_group_guardian_admitted") === once && adm.isGroupAdmittedByGuardian(G),
  "1: the yes is stored once", JSON.stringify(stored));

events.length = 0;
const held = adm.holdGroupInvitation({ groupId: G2, name: "Kochen", members: [], senderDeviceId: "x", fromInvitation: true, heldAt: 1 });
const announced = events.includes(adm.HELD_GROUP_INVITATIONS_EVENT);
events.length = 0;
const dismissed = adm.dismissGroupInvitation(G2);
ok(held && announced && dismissed && adm.heldGroupInvitation(G2) === null && adm.isGroupInvitationDismissed(G2) && events.includes(adm.HELD_GROUP_INVITATIONS_EVENT),
  "2: held and announced; dismissing drops it and announces again");

const admission = adm.admissionFrom({ childLocked: true, guardianConfirmed: true, unverified: false });
ok(admission === "guardian" && adm.mayJoinFrom(admission, G) && !adm.mayJoinFrom(admission, G2),
  "3: a child under a confirmed guardian may join only the group the yes names");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
