// Smoke 4237t — the Nest's address travels to the account's other devices
// (CEO on 4237s; card 10 10.61, 0.78). Before, a Nest added on the Linux PC
// never showed on the linked Windows PC (P61 walk 4237r).
//
// The REAL sync engine with the REAL value pot (src/app/lib/nest/nest-endpoints-sync.ts);
// only the own-device channel is a stand-in (broadcasts are caught), and the
// second device is this process with an emptied store.
//   1. A adds a Nest → ONE change goes out, the address with a stamp.
//   2. B (no Nest, no stamp) takes A's full state: the address lies there, the
//      UI hears NEST_ENDPOINTS_SYNCED_EVENT, nothing is sent back.
//   3. A device that never had a Nest offers NOTHING — its `[]` must not wipe
//      a sister's list from before 4237t (that one has no stamp).
//   4. Removing the last Nest is stamped and travels: a sister's older list goes.
//   5. A list from elsewhere is cleaned: only http(s), each address once.
//
// CROSS-CHECKED: with `return list.length ? list : null;` replaced by
// `return list;` in nest-endpoints-sync.ts, 3 goes red.
//
// Run: npx tsx tests/nest-endpoints-sync.smoke.mjs

let store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.indexedDB ??= { open() { const r = {}; queueMicrotask(() => { r.error = new Error("no idb"); r.onerror?.(); }); return r; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ME = "AC-MMMM-1111-2222-3333-4444-0001";
const SISTER = "AC-SSSS-1111-2222-3333-4444-0001";
const identity = JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } });
store.set("aregoland_identity", identity);

const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const sent = [];
getDeviceSync().broadcast = async (event) => { sent.push(event); };
const transportMod = await import("../src/app/lib/nest/nest-byte-transport.ts");
const { getNestByteTransport, NEST_ENDPOINTS_SYNCED_EVENT } = transportMod;
const { initNestEndpointsSync, cleanEndpoints } = await import("../src/app/lib/nest/nest-endpoints-sync.ts");
const engine = await import("../src/app/lib/sync-engine.ts");
initNestEndpointsSync();
engine.initSyncEngine();
const t = getNestByteTransport();
const ours = () => sent.filter((e) => e.pot === "nest_endpoints");
const NEST = "http://172.30.214.35:8765";
let synced = 0;
addEventListener(NEST_ENDPOINTS_SYNCED_EVENT, () => { synced++; });

// 1
ok(t.setEndpoints([{ url: NEST }]), "1 A stores its Nest address");
await wait(20);
const out = ours();
ok(out.length === 1, `1 one change for nest_endpoints went out (${out.length})`);
const item = out[0]?.item ?? out[0]?.items?.[0];
ok(JSON.stringify(item?.value) === JSON.stringify([{ url: NEST }]) && !!item?.updatedAt, "1 it carries the address and a stamp");
const stateA = engine.buildFullState();

// 2
store = new Map([["aregoland_identity", identity]]);
ok(t.getEndpoints().length === 0, "2 B has no Nest yet");
const before = ours().length;
// 4459g: the list is cleaned by the core (cards module) — before it stands,
// B takes nothing yet and the value comes again.
await engine.applySyncState(stateA, SISTER);
await wait(20);
ok(t.getEndpoints().length === 0 && synced === 0, "2 before the cards module, B does not take it yet");
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
await engine.applySyncState(stateA, SISTER);
await wait(20);
ok(JSON.stringify(t.getEndpoints()) === JSON.stringify([{ url: NEST }]), "2 B took A's address");
ok(synced === 1, `2 the UI heard it once (${synced})`);
ok(ours().length === before, "2 nothing went back from B");

// 3
store = new Map([["aregoland_identity", identity]]);
const empty = engine.buildFullState();
ok(!(empty.pots?.nest_endpoints?.length), "3 a device that never had a Nest offers nothing");
store = new Map([["aregoland_identity", identity], ["aregoland_nest_endpoints", JSON.stringify([{ url: NEST }])]]);
await engine.applySyncState(empty, SISTER);
ok(t.getEndpoints().length === 1, "3 a sister's unstamped list is not wiped by it");

// 4
store = new Map([["aregoland_identity", identity], ["aregoland_nest_endpoints", JSON.stringify([{ url: NEST }])]]);
t.setEndpoints([{ url: NEST }, { url: "http://192.168.1.9:8765" }]);
await wait(20);
t.setEndpoints([]);
await wait(20);
const removal = engine.buildFullState();
const removedItem = removal.pots?.nest_endpoints?.[0];
ok(removedItem && removedItem.value === null && !!removedItem.updatedAt, "4 removing the last Nest is stamped and offered");
store = new Map([["aregoland_identity", identity], ["aregoland_nest_endpoints", JSON.stringify([{ url: NEST }])], ["aregoland_nest_endpoints_at", "2020-01-01T00:00:00.000Z"]]);
await engine.applySyncState(removal, SISTER);
ok(t.getEndpoints().length === 0, "4 the sister's older list goes");

// 5
const cleaned = cleanEndpoints([{ url: NEST, deviceId: "AC-NEST" }, { url: NEST }, { url: "javascript:alert(1)" }, { url: "file:///etc/passwd" }, { url: 5 }, null, { url: "https://nest.example.org" }]);
ok(JSON.stringify(cleaned) === JSON.stringify([{ url: NEST, deviceId: "AC-NEST" }, { url: "https://nest.example.org" }]), "5 only http(s), each address once, the device id kept");
ok(cleanEndpoints("nope") === null && JSON.stringify(cleanEndpoints(null)) === "[]", "5 not a list = nothing; null = the deliberate empty list");

console.log(`\nnest-endpoints-sync.smoke: ${pass} ok, ${fail} red`);
process.exit(fail ? 1 : 0);
