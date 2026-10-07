// 2950ae (2950f) / 3006a — `createGroupWithCard` asks the admission itself
// (src/app/lib/group-create-request.ts ~:70).
//
// Before 2950f only the sheet (KreisScreen) asked `groupAdmission`; any other
// caller of `createGroupWithCard` created a group for a child account below 12
// without the guardian. Now the one door refuses:
//   - `self` (verified adult / child from 12) creates
//   - `guardian` (child below 12 with a CONFIRMED guardian) creates only on the
//     guardian's checked yes (`opts.guardianYes === true`)
//   - `none` (unverified account, child without a confirmed guardian) never
//   - on the guardian path more than MAX_GROUP_CREATE_MEMBERS members → `too_many`
// A refusal throws `GroupCreateRefused` and leaves NOTHING behind (no group
// meta, no chat card).
//
// Checks:
//   1) adult FSK 18 → created, chat card written
//   2) child FSK 6 with confirmed guardian, no yes → refused „admission",
//      nothing stored
//   3) same child, `guardianYes: "yes"` (truthy but not true) → refused
//   4) same child, `guardianYes: true` → created
//   5) child, guardian yes, 31 members → refused „too_many", nothing stored
//   6) adult with 31 members → created (the cap is the guardian path's rule)
//   7) child FSK 6, guardian NOT confirmed, even with yes → refused „admission"
//   8) unverified account (FSK 0) → refused „admission"
//
// Run:  npx tsx tests/group-create-child-refusal.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { META_KEY } = await import("../src/app/lib/menschen-group-members.ts");
const { MAX_GROUP_CREATE_MEMBERS } = await import("../src/app/lib/parent-inbox.ts");
const { createGroupWithCard, GroupCreateRefused } = await import("../src/app/lib/group-create-request.ts");

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const pair = await generateIdentityKeyPair();
const ME = await deriveDeviceId(pair.publicKey);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const GUARDIAN = "112233445566";

const FSK = (level) => saveFsk({ level, verified: level > 0, verifiedAt: level > 0 ? "2026-01-01T00:00:00.000Z" : null, method: level > 0 ? "self" : null });
function world({ level, child = false, confirmed = true }) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: ME, displayName: "Me", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString(),
    ...(child ? { is_child: true, guardians: [GUARDIAN], ...(confirmed ? { guardian_confirmed: true } : {}) } : {}),
  }));
  FSK(level);
}
const groupsStored = () => {
  try { const v = JSON.parse(store.get(META_KEY) ?? "null"); return v ? Object.keys(v).length : 0; } catch { return -1; }
};
const chatCards = () => [...store.keys()].filter((k) => k.includes("chat")).map((k) => store.get(k)).join("");
const members = (count) => Array.from({ length: count }, (_, i) => ({ deviceId: (0x100000000000 + i).toString(16), displayName: `M${i}`, role: "member" }));
const owner = () => ({ deviceId: ME, displayName: "Me", role: "owner" });

async function attempt(args, opts) {
  try {
    const meta = await createGroupWithCard(args, opts);
    return { meta };
  } catch (e) {
    return { error: e };
  }
}
const refusedWith = (r, reason) => r.error instanceof GroupCreateRefused && r.error.reason === reason;

console.log("── adult ──");
world({ level: 18 });
let r = await attempt({ name: "Adults", owner: owner(), members: members(2) });
ok("adult FSK 18 → group created", !!r.meta?.id && groupsStored() === 1);
ok("…with its chat card", !!r.meta && chatCards().includes(r.meta.id));

world({ level: 18 });
r = await attempt({ name: "Big", owner: owner(), members: members(MAX_GROUP_CREATE_MEMBERS + 1) });
ok("adult with 31 members → created (cap is the guardian path's)", !!r.meta?.id);

console.log("── child below 12, confirmed guardian ──");
world({ level: 6, child: true });
r = await attempt({ name: "Kids", owner: owner(), members: members(2) });
ok("no guardian yes → GroupCreateRefused(admission)", refusedWith(r, "admission"));
ok("…nothing stored", groupsStored() === 0);

world({ level: 6, child: true });
r = await attempt({ name: "Kids", owner: owner(), members: members(2) }, { guardianYes: "yes" });
ok("truthy non-true guardianYes → refused", refusedWith(r, "admission") && groupsStored() === 0);

world({ level: 6, child: true });
r = await attempt({ name: "Kids", owner: owner(), members: members(2) }, { guardianYes: true });
ok("guardian yes → created", !!r.meta?.id && groupsStored() === 1);

world({ level: 6, child: true });
r = await attempt({ name: "Kids", owner: owner(), members: members(MAX_GROUP_CREATE_MEMBERS + 1) }, { guardianYes: true });
ok("guardian yes but 31 members → GroupCreateRefused(too_many)", refusedWith(r, "too_many"));
ok("…nothing stored", groupsStored() === 0);

world({ level: 6, child: true });
r = await attempt({ name: "Kids", owner: owner(), members: members(MAX_GROUP_CREATE_MEMBERS) }, { guardianYes: true });
ok("guardian yes with exactly 30 members → created", !!r.meta?.id);

console.log("── none ──");
world({ level: 6, child: true, confirmed: false });
r = await attempt({ name: "Kids", owner: owner(), members: members(2) }, { guardianYes: true });
ok("guardian not confirmed, even with yes → refused(admission)", refusedWith(r, "admission") && groupsStored() === 0);

world({ level: 0 });
r = await attempt({ name: "X", owner: owner(), members: members(1) });
ok("unverified account (FSK 0) → refused(admission)", refusedWith(r, "admission") && groupsStored() === 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
