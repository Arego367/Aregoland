// 4011e — a house's death runs on the core (card 6 6.141 part 4e):
// `space-death.ts` is the adapter. This drives the real adapter over the real
// core with real keys.
//
//   1 the founder signs the close; the check passes against the founder, fails against another
//   2 recorded: the house is dead, the death event and the change event fire
//   3 a second death of the same house replaces nothing and fires no death event
//   4 the outbox: owed to two members, one acknowledges, the other stays
//   5 a book that cannot be read keeps its house dead
//
// MUTANT (tests/mutants/tests/house-death-adapter.smoke.mjs.patch):
// the adapter fires no death event when a house died → ✗ 2.
//
// Lauf: npx tsx tests/house-death-adapter.smoke.mjs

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

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const sd = await import("../src/app/lib/space-death.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk };
}
const F = await person(), M = await person();
store.set("aregoland_identity", JSON.stringify({ deviceId: F.deviceId, publicKeyJwk: F.idPub, privateKeyJwk: F.idPriv, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: F.acctPub, privateKeyJwk: F.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("no cert");
const SPACE = "space-4011e";
store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "Haus", founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder", roles: ["founder"] }, { deviceId: M.deviceId, role: "member", roles: ["member"] }] }]));

const death = await sd.createSpaceDeath({ spaceId: SPACE, allowTouch: false });
ok(!!death && sd.spaceDeathCanonical(death) === `space-death|${SPACE}|${F.deviceId}|${death.died_at}`
  && await sd.verifySpaceDeath(death, { spaceId: SPACE, founderId: F.deviceId })
  && !(await sd.verifySpaceDeath(death, { spaceId: SPACE, founderId: M.deviceId })),
  "1: the founder signs the close; it checks against the founder only");

events.length = 0;
ok(!sd.isSpaceDead(SPACE) && sd.recordSpaceDeath(death) === true && sd.isSpaceDead(SPACE)
  && events.includes("aregoland-space-died") && events.includes("aregoland-space-deaths-changed"),
  "2: recorded — dead, the death and the change event fire", JSON.stringify(events));

events.length = 0;
ok(sd.recordSpaceDeath({ ...death, died_at: 1 }) === false && sd.getSpaceDeath(SPACE)?.died_at === death.died_at && !events.includes("aregoland-space-died"),
  "3: a second death replaces nothing", JSON.stringify(events));

sd.setDeathPending(SPACE, [M.deviceId, "m-2", "aregoland"]);
sd.clearDeathPending(SPACE, [M.deviceId]);
ok(JSON.stringify(sd.getDeathPending(SPACE)) === '["m-2"]' && sd.hasPendingSpaceDeaths(), "4: the outbox keeps who has not acknowledged", JSON.stringify(sd.getDeathPending(SPACE)));

store.set("aregoland_space_deaths", `{"${SPACE}": kaputt`);
ok(sd.isSpaceDead(SPACE) && !sd.isSpaceDead("space-other"), "5: an unreadable book keeps its house dead");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
