// 4011j — who owns a circle group runs on the core (card 6 6.141 part 4b2,
// card 11.41): the read side of `group-ownership.ts` is the adapter. This
// drives the real adapter over the real core with real keys.
//
//   1 the founder owns a bound group through the anchor in its id; a member does not
//   2 an old group: the owner entry owns it; my entry under a device gone says so; taken out it does not
//   3 the candidates and the successor are the caller's own member entries, adults first
//
// MUTANT (tests/mutants/tests/circle-ownership-adapter.smoke.mjs.patch):
// the adapter hands the core no stored meta → ✗ 2 (taken out reads as a device gone).
//
// Lauf: npx tsx tests/circle-ownership-adapter.smoke.mjs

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
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { id: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk, anchor: await deriveDeviceIdFromJwk(acct.publicKeyJwk) };
}
function actAs(p) {
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.id, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: "jwk", displayName: "V", isMainDevice: true, createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
}
const seed = (id, meta, members) => {
  ls.set("aregoland_group_meta", JSON.stringify({ [id]: meta }));
  ls.set("aregoland_group_members", JSON.stringify({ [id]: members }));
};
const F = await person(), M = await person(), X = await person();
const row = (p, role) => ({ deviceId: typeof p === "string" ? p : p.id, displayName: "N", role });
const T0 = "2026-09-01T10:00:00.000Z";

const G = `group-g${F.anchor}${"a1".repeat(12)}`;
seed(G, { id: G, name: "G", createdAt: T0 }, [row(F, "owner"), row(M, "member")]);
actAs(F);
const f = await own.groupOwnership(G, F.id);
actAs(M);
const m = await own.groupOwnership(G, M.id);
ok(f.mine && f.via === "anchor" && !m.mine && m.reason === "someone-else", "1: the founder owns a bound group through its anchor; a member does not", JSON.stringify({ f, m }));

const OLD = "group-1700000000000";
seed(OLD, { id: OLD, name: "Alt", createdAt: T0 }, [row(F, "owner"), row(M, "member")]);
actAs(F);
const o = await own.groupOwnership(OLD, F.id);
actAs(X);
const gone = await own.groupOwnership(OLD, X.id);
seed(OLD, { id: OLD, name: "Alt", createdAt: T0, membershipEndedAt: Date.now() }, [row(F, "owner"), row(M, "member")]);
const out = await own.groupOwnership(OLD, X.id);
ok(o.mine && o.via === "devices" && gone.reason === "device-gone" && out.reason === "someone-else",
  "2: the owner entry owns an old group; my entry under a device gone says so; taken out it does not", JSON.stringify({ o, gone, out }));

actAs(F);
seed(OLD, { id: OLD, name: "Alt", createdAt: T0 }, [row(F, "owner"), row("kid", "member"), row(M, "member")]);
const list = gm.loadGroupMembers(OLD);
const cands = own.successorCandidates(OLD, F.id);
const next = own.defaultSuccessor(OLD, F.id);
ok(cands.length === 2 && cands[0].deviceId === "kid" && cands[1].deviceId === M.id && next?.deviceId === "kid" && !own.namesForeignOwner(OLD, F.id),
  "3: the candidates and the successor are the members after me; no foreign owner", JSON.stringify({ cands, next, list: list.length }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
