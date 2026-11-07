// 4016g — the house's FSK runs on the core (card 6 part 9g):
// `space-fsk-grant.ts`, `space-fsk-rule.ts` and `space-fsk-load.ts` are
// adapters. This drives the real adapters over the real core with real keys.
//
//   1 the founder's grant holds; a widened, moved or unordered copy does not
//   2 a newer grant wins, an older one replayed does not; the caller's object comes back
//   3 the stored grant is current only for the levels it signed
//   4 the rule: a found public house above my level fails, mine and private ones never
//   5 the purge takes exactly the failing houses
//
// MUTANT (tests/mutants/tests/house-fsk-adapter.smoke.mjs.patch): the rule
// hands the core no own level → ✗ 4.
//
// Lauf: npx tsx tests/house-fsk-adapter.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!/\[(space-sync|sync-engine)\]/.test(String(a[0] ?? ""))) real(...a); };
}

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const grant = await import("../src/app/lib/space-fsk-grant.ts");
const { storedSpaceFailsOwnFsk, purgeSpacesAboveOwnFsk } = await import("../src/app/lib/space-fsk-load.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), id, acct };
}
async function actAs(p) {
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.id.publicKeyJwk, privateKeyJwk: p.id.privateKeyJwk, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acct.publicKeyJwk, privateKeyJwk: p.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.delete("aregoland_account_key_cert");
  await ensureAccountKeyCert({ allowTouch: false });
}

const F = await person(), K = await person();
const S = "space-smoke-fsk";
const now = Date.now();
await actAs(F);
const g1 = await grant.createSpaceFskGrant({ spaceId: S, levels: [18, 12, 16], founderId: F.deviceId, issuedAt: now - 60_000 });
const g2 = await grant.createSpaceFskGrant({ spaceId: S, levels: [16, 18], founderId: F.deviceId, previousIssuedAt: g1?.issued_at });
ok(JSON.stringify(g1?.levels) === "[12,16,18]" && g2?.issued_at > g1?.issued_at, "1 the founder issues grants in canonical order", JSON.stringify(g1)?.slice(0, 120));
ok((await grant.createSpaceFskGrant({ spaceId: S, levels: [7], founderId: F.deviceId })) === null, "1 no grant for no levels");

// 1 — on the child's device
await actAs(K);
const ex = { spaceId: S, founderId: F.deviceId };
ok(await grant.verifySpaceFskGrant(g1, ex), "1 the founder's grant holds");
ok(!(await grant.verifySpaceFskGrant({ ...g1, levels: [0, 6, 12, 16, 18] }, ex)) && !(await grant.verifySpaceFskGrant({ ...g1, levels: [18, 16, 12] }, ex)) && !(await grant.verifySpaceFskGrant(g1, { ...ex, spaceId: "other" })), "1 a widened, unordered or moved copy does not");
ok((await grant.createSpaceFskGrant({ spaceId: S, levels: [0, 6, 12, 16, 18], founderId: F.deviceId })) === null, "1 a member issues none");
// 2
const won = await grant.resolveIncomingSpaceFskGrant({ ...ex, localGrant: g1, incomingGrant: g2 });
const kept = await grant.resolveIncomingSpaceFskGrant({ ...ex, localGrant: g2, incomingGrant: g1 });
ok(won.via === "incoming" && won.fskGrant === g2 && kept.via === "local" && kept.fskGrant === g2, "2 the newer wins, the older replayed does not; the caller's object comes back", JSON.stringify({ won: won.via, kept: kept.via }));
// 3
const house = { id: S, founderId: F.deviceId, fskLevels: [12, 16, 18], fskGrant: g1 };
ok(grant.spaceFskGrantIsCurrent(house) && !grant.spaceFskGrantIsCurrent({ ...house, fskLevels: [0, 6, 12, 16, 18] }), "3 current only for the signed levels");
ok(JSON.stringify(grant.grantableFskLevels({ fsk: 12 })) === "[12,16,18]" && JSON.stringify(grant.canonicalFskLevels([6, 6, 6, 6, 6, 6])) === "null", "3 the grantable set, the over-long one refused");
// 4
const found = { id: "found", visibility: "public", fsk: 18, members: [{ deviceId: "x" }] };
const mine = { id: "mine", visibility: "public", fsk: 18, members: [{ deviceId: K.deviceId }] };
const priv = { id: "priv", visibility: "private", fsk: 18, members: [{ deviceId: "x" }] };
ok(storedSpaceFailsOwnFsk(found, K.deviceId, 6) === true, "4 a found public 18 house fails at 6");
ok(storedSpaceFailsOwnFsk(mine, K.deviceId, 6) === false && storedSpaceFailsOwnFsk(priv, K.deviceId, 6) === false && storedSpaceFailsOwnFsk(found, K.deviceId, null) === false, "4 mine, a private one and an unknown level never");
// 5
ls.set("aregoland_spaces", JSON.stringify([
  { ...found, name: "Gefunden", founderId: "x", posts: [], channels: [], rooms: [], reports: [], customRoles: [] },
  { ...mine, name: "Meins", founderId: "x", posts: [], channels: [], rooms: [], reports: [], customRoles: [] },
]));
const { saveFsk } = await import("../src/app/auth/fsk.ts");
saveFsk({ level: 6, verified: true, verifiedAt: "2026-10-06T00:00:00.000Z", method: "account" });
const removed = await purgeSpacesAboveOwnFsk(K.deviceId);
ok(JSON.stringify(removed) === '["found"]', "5 the purge takes exactly the failing house", JSON.stringify(removed));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
