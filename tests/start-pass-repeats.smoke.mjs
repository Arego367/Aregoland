// 3390 — what the start sent twice or more without a change (diagnoses of
// 18.10, #38–#45), checked on the real modules:
//   1. the device list asked from several places at the same moment goes out
//      ONCE; every caller gets its own copy; a later ask goes out again;
//   2. the own device entry is announced once per run while it stays the same,
//      and again as soon as it changes; 5289e: a next start (a fresh run of
//      the module) does not announce the unchanged entry again either;
//   3. the recording's lines carry whole milliseconds even when the clock
//      hands out fractions (#42 „+10767.02587890625ms").
//
// Runs as:  npx tsx tests/start-pass-repeats.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// The server: `/identity/list` answers after a short pause, so asks overlap.
let listCalls = 0;
globalThis.fetch = async (url) => {
  const path = new URL(String(url), "https://localhost").pathname;
  if (path === "/identity/list") {
    listCalls++;
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true, status: 200,
      json: async () => ({ linked_identities: [{ device_id: "aaaa1111", is_separated: false }] }),
    };
  }
  throw new Error("offline");
};

const { createIdentity } = await import("../src/app/auth/identity.ts");
await createIdentity("Anna");
store.set("aregoland_eudi_hash", "hash-3390");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");
setSessionToken("token-3390");

// 1. Five asks at once → one request; each its own list.
const { listLinkedDevices } = await import("../src/app/auth/identity.ts");
const lists = await Promise.all([1, 2, 3, 4, 5].map(() => listLinkedDevices()));
ok(listCalls === 1, `1 five asks at the same moment → one /identity/list (was ${listCalls})`);
ok(lists.every((l) => l.length === 1 && l[0].deviceId === "aaaa1111"), "1 … every caller has the answer");
lists[0][0].deviceId = "changed by one caller";
ok(lists[1][0].deviceId === "aaaa1111", "1 … each caller holds its own copy");
await listLinkedDevices();
ok(listCalls === 2, "1 an ask after the answer goes to the server again");

// 2. The own entry: once while unchanged, again once it changed.
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const sent = [];
getDeviceSync().onBroadcast((e) => { if (e.type === "sync_change" && e.pot === "account_device") sent.push(e); });
const { initAccountDevices, announceSelfDevice, renameAccountDevice } = await import("../src/app/lib/account-devices.ts");
initAccountDevices(); // the start: wires the pot and announces the own entry
announceSelfDevice(); // the second start announce (BackgroundPiece, 3305)
ok(sent.length === 1, `2 the unchanged own entry is announced once per run (was ${sent.length})`);
const { loadIdentity } = await import("../src/app/auth/identity.ts");
renameAccountDevice(loadIdentity().deviceId, "Neuer Name");
ok(sent.at(-1)?.item?.name === "Neuer Name", "2 a changed entry still travels");
announceSelfDevice();
const after = sent.length;
announceSelfDevice();
ok(sent.length === after, "2 … and is not announced again while it stays so");
// 5289e: the next start — a fresh run of the module, its in-run mark empty.
const nextStart = await import("../src/app/lib/account-devices.ts?start=2");
nextStart.announceSelfDevice();
ok(sent.length === after, `2 the next start does not announce the unchanged entry again (5289e, was ${sent.length - after} more)`);
renameAccountDevice(loadIdentity().deviceId, "Noch ein Name");
ok(sent.at(-1)?.item?.name === "Noch ein Name", "2 … a change after it still travels");

// 3. Whole milliseconds in the lines.
const { entryLines } = await import("../src/app/lib/diag-time.ts");
const t0 = Date.UTC(2026, 9, 17, 22, 42, 28, 892);
const lines = entryLines([
  { t: t0, ev: "mux connect timeout" },
  { t: t0 + 10767.02587890625, ev: "mux connect timeout" },
]);
ok(lines.some((l) => /\+10767ms/.test(l)) && !lines.some((l) => /\d\.\d+ms/.test(l)), `3 the delta is whole ms (${lines.at(-1)?.trim()})`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
