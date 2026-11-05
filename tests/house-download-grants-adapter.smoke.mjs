// 4015c — the entitlements to bound download entries run on the core (card 6
// part 8c): `space-download-entitlements.ts` is an adapter. This drives the
// real adapter over the real core with real keys, end to end on one machine:
//
//   1 the founder lays the entry key down and reads it back
//   2 the founder entitles the member in the ledger
//   3 the member asks; the founder answers only that member's device
//   4 a request forwarded under another member's device is not answered
//   5 the member takes the grant in and opens the very key
//   6 a grant from a stranger is not taken in
//
// MUTANT (tests/mutants/tests/house-download-grants-adapter.smoke.mjs.patch):
// the adapter says every asker's chain holds → ✗ 4.
//
// Lauf: npx tsx tests/house-download-grants-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
let events = 0;
globalThis.dispatchEvent = (e) => { if (e?.type === "aregoland-space-download-entitlements-changed") events++; return true; };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const ent = await import("../src/app/lib/space-download-entitlements.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const person = async () => {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), id, acct, accountId: await deriveDeviceIdFromJwk(acct.publicKeyJwk) };
};
const actAs = async (p) => {
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.id.publicKeyJwk, privateKeyJwk: p.id.privateKeyJwk, keyType: "jwk", displayName: "V", createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acct.publicKeyJwk, privateKeyJwk: p.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  ls.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("no cert");
};
const F = await person();
const M = await person();
const N = await person();
const X = await person();
const S = "space-smoke-grants";
ls.set("aregoland_spaces", JSON.stringify([{ id: S, name: "B", founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }, { deviceId: M.deviceId, role: "schreiber" }, { deviceId: N.deviceId, role: "schreiber" }], rooms: [] }]));
ls.set("aregoland_space_index_downloads", JSON.stringify([{ id: "dl-1", spaceId: S, roomId: "r", access: "bound", entryKeyId: "key-1", contentHash: "ab".repeat(32), sizeBytes: 1, publicListed: false, createdByDeviceId: F.deviceId, updatedAt: "2026-10-01T00:00:00.000Z" }]));

let sent = [];
ent.grantTransport.send = async (to, msg) => { sent.push([to, msg]); };
const KEY = { keyId: "key-1", keyBytes: new Uint8Array(32).map((_, i) => i + 7) };

// 1
await actAs(F);
ent.storeDownloadEntryKey(S, "dl-1", KEY);
const back = ent.loadDownloadEntryKey(S, "dl-1");
ok(back?.keyId === "key-1" && Buffer.from(back.keyBytes).equals(Buffer.from(KEY.keyBytes)), "1 the founder's entry key reads back");
// 2
events = 0;
ok(ent.grantDownloadAccess({ spaceId: S, entryId: "dl-1", memberDeviceId: M.deviceId }) === true && events === 1, "2 the member stands in the ledger");
ok(ent.listDownloadGrants(S, "dl-1").length === 1, "2 one row");
// 3
await actAs(M);
sent = [];
await ent.requestDownloadEntitlements(S);
const request = sent.find(([to]) => to === F.deviceId)?.[1];
ok(request?.op === "request" && request.account_id === M.accountId, "3 the member asks the founder", JSON.stringify(sent).slice(0, 200));
await actAs(F);
sent = [];
await ent.applyIncomingSpaceDownloadGrant(request, { spaceId: S, senderDeviceId: M.deviceId });
const grant = sent.find(([to]) => to === M.deviceId)?.[1];
ok(grant?.op === "grant" && grant.entitlement?.account_id === M.accountId && sent.length === 1, "3 the founder answers only that member", JSON.stringify(sent).slice(0, 200));
ok(ent.listDownloadGrants(S, "dl-1")[0]?.accountId === M.accountId, "3 the ledger learned the member's account");
// 4
sent = [];
await ent.applyIncomingSpaceDownloadGrant(request, { spaceId: S, senderDeviceId: N.deviceId });
ok(sent.length === 0, "4 a request under another member's device is not answered", JSON.stringify(sent).slice(0, 200));
// 5
await actAs(M);
await ent.applyIncomingSpaceDownloadGrant(grant, { spaceId: S, senderDeviceId: F.deviceId });
ok(ent.loadHeldEntitlement(S, "dl-1")?.key_id === "key-1", "5 the member holds the grant");
const opened = await ent.loadMyDownloadKey(S, "dl-1", "key-1");
ok(opened && Buffer.from(opened.keyBytes).equals(Buffer.from(KEY.keyBytes)), "5 and opens the very key");
// 6
const heldBefore = ls.get("aregoland_space_download_entitlements");
events = 0;
await ent.applyIncomingSpaceDownloadGrant({ ...grant, entitlement: { ...grant.entitlement, granted_at: new Date(Date.now() + 60_000).toISOString() } }, { spaceId: S, senderDeviceId: X.deviceId });
ok(ls.get("aregoland_space_download_entitlements") === heldBefore && events === 0, "6 a stranger's grant is not taken in");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
