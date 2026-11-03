// 4011b — a circle group's owner handover runs on the core (card 6 6.141
// part 4b, card 11.41): `group-owner-handover.ts` is the adapter for the link's
// sentence, the chain's check, its tip, the one that stays and the successor.
// This drives the real adapter over the real core with real keys.
//
//   1 a bound chain — the founder's link on the anchor route, the next on the certificate route — holds, and the caller keeps its objects
//   2 a link whose successor was swapped under the kept signature breaks the chain
//   3 an old-kind chain is read from the last owner the caller's mirror names (its isRoot)
//   4 the successor and the chain that stays are the caller's own objects
//
// MUTANT (tests/mutants/tests/circle-owner-handover-adapter.smoke.mjs.patch):
// the adapter stops answering the caller's isRoot → ✗ 3.
//
// Lauf: npx tsx tests/circle-owner-handover-adapter.smoke.mjs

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

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const h = await import("../src/app/lib/group-owner-handover.ts");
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
  return {
    id: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk,
    anchor: await deriveDeviceIdFromJwk(acct.publicKeyJwk), cert: await signData({ privateKeyJwk: id.privateKeyJwk }, CERT + pub(acct.publicKeyJwk)),
  };
}
const F = await person(), M = await person(), N = await person();
const G = `group-g${F.anchor}${"a1".repeat(12)}`;
const T = Date.now() - 60_000;
async function link(group, from, to, at, cert) {
  const core = { group_id: group, from_member_id: from.id, to_member_id: to.id, issued_at: at };
  const sig = await signData({ privateKeyJwk: from.acctPriv }, h.ownerHandoverCanonical(core));
  return { v: 1, ...core, account_key_jwk: from.acctPub, ...(cert ? { from_identity_public_key_jwk: from.idPub, from_account_key_cert: from.cert } : {}), sig };
}

const chain = [await link(G, F, M, T, false), await link(G, M, N, T + 1, true)];
const held = await h.verifyOwnerHandoverChain(chain, { groupId: G, anchor: F.anchor, root: F.id });
ok(held?.length === 2 && held[0] === chain[0] && held[1] === chain[1] && h.handoverTip(held) === N.id,
  "1: a bound chain holds and the caller keeps its objects", JSON.stringify(held?.map((l) => l.to_member_id)));

const forged = [chain[0], { ...chain[1], to_member_id: F.id }];
ok(await h.verifyOwnerHandoverChain(forged, { groupId: G, anchor: F.anchor, root: F.id }) === null,
  "2: a swapped successor under the kept signature breaks the chain");

const OLD = "group-1700000000000";
const old = [await link(OLD, F, M, T, true), await link(OLD, M, N, T + 1, true)];
const suffix = await h.verifyOwnerHandoverChain(old, { groupId: OLD, anchor: null, isRoot: (id) => id === M.id });
ok(suffix?.length === 1 && suffix[0] === old[1], "3: an old-kind chain is read from the last owner the mirror names", JSON.stringify(suffix));

const members = [{ deviceId: F.id }, { deviceId: "kid" }, { deviceId: M.id }];
const pick = h.pickDefaultSuccessor(members, { isLeaving: (id) => id === F.id, isKnownChild: (id) => id === "kid" });
const here = [chain[0]];
ok(pick === members[2] && h.longerChain(here, chain) === chain && h.longerChain(chain, here) === chain && h.sameHandoverLink(chain[0], { ...chain[0] }),
  "4: the successor and the chain that stays are the caller's own objects", JSON.stringify(pick));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
