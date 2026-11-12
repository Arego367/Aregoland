// Smoke test (4351e): a founder's waiting MLS welcomes travel to the own
// devices (pot `mls_welcome_pending`, src/app/lib/mls/welcome-pending.ts), so a
// SISTER founder device delivers the finished welcome verbatim.
//
//   1) the welcomes of the page's own rooms travel, named by their TARGET device
//      (a room carries my own id and cannot travel); a profile's room stays out
//   2) a sister keeps a travelled welcome under ITS room with the target, the
//      bytes unchanged, and names that room to join (WELCOME_ADOPTED_EVENT)
//   3) the same welcome again changes nothing; an older epoch does not replace
//      a newer one; a later epoch does
//   4) a sister's end removes exactly that welcome
//
// Mutant: tests/mutants/tests/mls-welcome-sister.smoke.mjs.patch (an older
// epoch replaces the newer one) — 3 goes red.
//
// Runs as:  npx tsx tests/mls-welcome-sister.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const fired = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => { fired.push(e); return true; };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const pending = await import("../src/app/lib/mls/welcome-pending.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

const A = "a".repeat(24); // the founder's phone
const S = "5".repeat(24); // its sister
const N = "n".repeat(24); // the house's new device
const P = "p".repeat(24); // a further identity (a profile) on the phone
const inner = (epoch) => ({ v: 1, spaceId: "space-1", welcome: `W${epoch}`, ownKeyPackage: "KP", epoch });

// 1) on the phone
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: A }));
pending.addWelcomePending(deriveRoomId(A, N), inner(3));
pending.addWelcomePending(deriveRoomId(P, N), inner(3));
const travelled = pending.travellingWelcomes();
check("1 the page's welcome travels, named by its target", travelled.length === 1 && travelled[0].target === N && travelled[0].inner.welcome === "W3");
const key = travelled[0].key;

// 2) on the sister
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: S }));
fired.length = 0;
check("2 the sister takes it in", pending.adoptSiblingWelcome(travelled[0]) === true);
const room = deriveRoomId(S, N);
const held = pending.loadWelcomePending(room);
check("2 under its own room with the target, the bytes unchanged", held.length === 1 && held[0].key === key && JSON.stringify(held[0].inner) === JSON.stringify(inner(3)));
check("2 and it names that room to join", fired.some((e) => e.type === pending.WELCOME_ADOPTED_EVENT && e.detail?.roomId === room));
// 3)
check("3 the same welcome again changes nothing", pending.adoptSiblingWelcome(travelled[0]) === false);
check("3 an older epoch does not replace the newer one", pending.adoptSiblingWelcome({ ...travelled[0], inner: inner(2) }) === false
  && pending.loadWelcomePending(room)[0].inner.epoch === 3);
check("3 a later epoch does", pending.adoptSiblingWelcome({ ...travelled[0], inner: inner(4) }) === true
  && pending.loadWelcomePending(room)[0].inner.epoch === 4);
check("3 a copy without bytes is refused", pending.adoptSiblingWelcome({ ...travelled[0], inner: { ...inner(9), welcome: "" } }) === false);
// 4)
check("4 the end of another welcome removes nothing", pending.forgetSiblingWelcome(`${N}|welcome:space-2`) === false && pending.loadWelcomePending(room).length === 1);
check("4 the end of this welcome removes it", pending.forgetSiblingWelcome(pending.welcomePotId({ target: N, key })) === true && pending.loadWelcomePending(room).length === 0);

if (failed) { console.error(`mls-welcome-sister: ${failed} failed`); process.exit(1); }
console.log("mls-welcome-sister: all ok");
