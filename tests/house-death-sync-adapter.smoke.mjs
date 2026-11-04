// 4011f — how a house's death travels runs on the core (card 6 6.141 part 4f):
// `space-death-sync.ts` is the adapter. This drives the real adapter over the
// real core with real keys; the sends are watched where `sendSpaceSync` hands
// them to the core.
//
//   1 the member takes the founder's notice in: recorded, the death event, true
//   2 it acknowledges the founder and forwards to the other member, not to the founder
//   3 the same notice again: false, acknowledged again
//   4 an acknowledgement takes only its sender out of the outbox
//   5 a peer writing to the dead house gets the death once a minute
//
// MUTANT (tests/mutants/tests/house-death-sync-adapter.smoke.mjs.patch):
// the adapter drops the core's `ack` event → ✗ 2.
//
// Lauf: npx tsx tests/house-death-sync-adapter.smoke.mjs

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
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

const wasm = await import("../src/app/lib/core/wasm/aregoland_core.js");
const sends = [];
const realQuery = wasm.AppCore.prototype.query;
wasm.AppCore.prototype.query = function (card, q) {
  try {
    const s = JSON.parse(q).server;
    if (s?.q === "sendSpaceSync" && s.answers && Object.keys(s.answers).length === 0) {
      sends.push({ to: JSON.parse(s.targetUserId), opts: JSON.parse(s.opts ?? "null") });
    }
  } catch { /* not ours */ }
  return realQuery.call(this, card, q);
};
await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const sd = await import("../src/app/lib/space-death.ts");
const ss = await import("../src/app/lib/space-death-sync.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk };
}
async function actAs(p) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("no cert");
}
const F = await person(), M = await person(), N = await person();
const SPACE = "space-4011f";
store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "Haus", founderId: F.deviceId, members: [
  { deviceId: F.deviceId, role: "founder", roles: ["founder"] }, { deviceId: M.deviceId, role: "member", roles: ["member"] }, { deviceId: N.deviceId, role: "member", roles: ["member"] },
] }]));
await actAs(F);
const death = await sd.createSpaceDeath({ spaceId: SPACE, allowTouch: false });
await actAs(M);
const msg = { kind: "space-death", space_id: SPACE, death };

events.length = 0; sends.length = 0;
const first = await ss.applyIncomingSpaceDeath(msg, SPACE, M.deviceId, F.deviceId);
await settle();
ok(first === true && sd.isSpaceDead(SPACE) && events.includes("aregoland-space-died"), "1: the notice is taken in", JSON.stringify({ first, events }));
const ackToF = sends.some((x) => x.to === F.deviceId && x.opts?.allowDead && !x.opts?.notice);
const deathToN = sends.some((x) => x.to === N.deviceId && x.opts?.notice);
ok(ackToF && deathToN && !sends.some((x) => x.to === F.deviceId && x.opts?.notice), "2: acknowledged to the founder, forwarded to the other member only", JSON.stringify(sends));

sends.length = 0;
const again = await ss.applyIncomingSpaceDeath(msg, SPACE, M.deviceId, F.deviceId);
await settle();
ok(again === false && sends.some((x) => x.to === F.deviceId && !x.opts?.notice), "3: again — acknowledged again", JSON.stringify(sends));

ss.applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, "stranger");
const before = sd.getDeathPending(SPACE);
ss.applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, N.deviceId);
ok(before.includes(N.deviceId) && !sd.getDeathPending(SPACE).includes(N.deviceId), "4: only the sender leaves the outbox", JSON.stringify({ before, after: sd.getDeathPending(SPACE) }));

sends.length = 0;
const t0 = 1_800_000_000_000;
ss.answerWithSpaceDeath("peer-x", SPACE, t0);
ss.answerWithSpaceDeath("peer-x", SPACE, t0 + 30_000);
ss.answerWithSpaceDeath("peer-x", SPACE, t0 + 60_000);
await settle();
ok(sends.filter((x) => x.to === "peer-x").length === 2, "5: one answer a minute", JSON.stringify(sends));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
