// 4011r — building and adopting a circle group's owner handover run on the
// core (card 6 6.141 part 4b3, card 11.41): the write side of
// `group-ownership.ts` is the adapter. This drives the real adapter over the
// real core with real keys.
//
//   1 the owner of an old group builds the handover to a member (certificate route), signed
//   2 the member adopts it: the successor is owner in the mirror, the chain is stored
//   3 the same chain again changes nothing
//
// MUTANT (tests/mutants/tests/circle-handover-write-adapter.smoke.mjs.patch):
// the adapter does not hand the new member list to the mirror → ✗ 2.
//
// Lauf: npx tsx tests/circle-handover-write-adapter.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const own = await import("../src/app/lib/group-ownership.ts");
const gm = await import("../src/app/lib/menschen-group-members.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const CERT = "aregoland-account-key-cert:v1:";
const pub = (j) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { id: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk };
}
async function actAs(p) {
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.id, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: "jwk", displayName: "V", isMainDevice: true, createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.set("aregoland_account_key_cert", JSON.stringify({ pub: pub(p.acctPub), sig: await signData({ privateKeyJwk: p.idPriv }, CERT + pub(p.acctPub)) }));
}
const F = await person(), M = await person();
const OLD = "group-1700000000000";
const T0 = "2026-09-01T10:00:00.000Z";
const seed = (members) => {
  ls.set("aregoland_group_meta", JSON.stringify({ [OLD]: { id: OLD, name: "Alt", createdAt: T0 } }));
  ls.set("aregoland_group_members", JSON.stringify({ [OLD]: members }));
};
const members = [{ deviceId: F.id, displayName: "F", role: "owner" }, { deviceId: M.id, displayName: "M", role: "member" }];

await actAs(F);
seed(members);
const chain = await own.buildOwnerHandover(OLD, "page", M.id);
const l = chain?.[0];
ok(chain?.length === 1 && l.from_member_id === F.id && l.to_member_id === M.id && typeof l.sig === "string" && l.from_identity_public_key_jwk && typeof l.from_account_key_cert === "string",
  "1: the owner builds the handover to a member on the certificate route, signed", JSON.stringify(l));

await actAs(M);
seed(members);
const adopted = await own.adoptOwnerHandover(OLD, chain);
const after = gm.loadGroupMembers(OLD);
const meta = gm.loadGroupMeta(OLD);
ok(adopted && after.find((m) => m.deviceId === M.id)?.role === "owner" && after.find((m) => m.deviceId === F.id)?.role === "member" && meta?.ownerHandover?.length === 1,
  "2: the member adopts it: the successor is owner, the chain is stored", JSON.stringify({ adopted, after, stored: meta?.ownerHandover?.length }));

ok(!(await own.adoptOwnerHandover(OLD, chain)), "3: the same chain again changes nothing");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
