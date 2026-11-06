// 4016c — the Wünsche messages run on the core (card 6 part 9c): the message
// half of `space-wishes.ts` is an adapter. This drives the real adapter over
// the real core with real keys.
//
//   1 a signed wish from a member is taken and fires the change event
//   2 a changed text, a stranger's device, another house: nothing taken
//   3 a request from a member is answered with snapshots (no report for a member)
//   4 a snapshot carries other members' records; each checked against its signer
//   5 the node roster lists every member with its moderator flag
//   6 the node gets the name a member gave the house, never my nickname for him (0.1.60, 4016m)
//
// MUTANT (tests/mutants/tests/house-wish-messages-adapter.smoke.mjs.patch):
// a taken record fires no change event → ✗ 1.
//
// Lauf: npx tsx tests/house-wish-messages-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!String(a[0] ?? "").startsWith("[space-sync]")) real(...a); };
}

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const w = await import("../src/app/lib/space-wishes.ts");
const { createWishWriteProof } = await import("../src/app/lib/space-wishes-signature.ts");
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

const F = await person(), M = await person(), A = await person(), X = await person();
const S = "space-smoke-wish-messages";
ls.set("aregoland_spaces", JSON.stringify([{
  id: S, name: "Verein", description: "", template: "verein", color: "#123456", founderId: F.deviceId, features: { wishes: true },
  members: [{ deviceId: F.deviceId, role: "founder" }, { deviceId: M.deviceId, roles: ["Moderation"] }, { deviceId: A.deviceId, role: "member" }],
  customRoles: [{ id: "r1", name: "Moderation", permissions: { moderateWishes: true } }],
}]));
const now = new Date().toISOString();
await actAs(A);
const raw = { id: "w-1", spaceId: S, updatedAt: now, text: "Eine Bank", category: "Idee", authorId: A.deviceId, createdAt: now };
const wish = { ...raw, writeProof: await createWishWriteProof("wish", raw) };
const rawReport = { id: "r-1", spaceId: S, updatedAt: now, targetId: "w-1", targetKind: "wish", offence: "spam", reporterId: A.deviceId, createdAt: now };
const report = { ...rawReport, writeProof: await createWishWriteProof("report", rawReport) };
const add = (record, kind = "wish") => ({ kind: "space-wishes", op: "add", space_id: S, record_kind: kind, record, ts: now });

// 1 — on the founder's device
await actAs(F);
events.length = 0;
await w.applyIncomingSpaceWishes(add(wish), { spaceId: S, senderDeviceId: A.deviceId });
ok(w.readWishRecords("wish", S).some((r) => r.id === "w-1"), "1 a signed wish from a member is taken");
ok(events.some((e) => e.type === w.SPACE_WISHES_CHANGED_EVENT && e.detail?.spaceId === S), "1 the change event fires", JSON.stringify(events.map((e) => e.type)));
// 2
await w.applyIncomingSpaceWishes(add({ ...wish, id: "w-2", text: "Anders" }), { spaceId: S, senderDeviceId: A.deviceId });
await w.applyIncomingSpaceWishes(add({ ...wish, id: "w-3" }), { spaceId: S, senderDeviceId: X.deviceId });
await w.applyIncomingSpaceWishes(add(wish), { spaceId: "space-other", senderDeviceId: A.deviceId });
ok(w.readWishRecords("wish", S).length === 1 && w.readWishRecords("wish", "space-other").length === 0, "2 forged, foreign or misaddressed: nothing taken");
// 3
await w.applyIncomingSpaceWishes(add(report, "report"), { spaceId: S, senderDeviceId: A.deviceId });
const forMember = w.buildWishSnapshots(S, A.deviceId);
const forMod = w.buildWishSnapshots(S, M.deviceId);
ok(w.isSpaceWishesMessage(forMember[0]) && JSON.stringify(forMember).includes("w-1") && !JSON.stringify(forMember).includes("r-1"), "3 a member's snapshot holds the wish, not the report");
ok(JSON.stringify(forMod).includes("r-1"), "3 the moderator's holds the report");
// 4 — the moderator's device takes the founder's snapshot of A's records
await actAs(M);
for (const snap of forMod) await w.applyIncomingSpaceWishes(snap, { spaceId: S, senderDeviceId: F.deviceId });
ok(w.readWishRecords("wish", S).length === 1 && w.readWishRecords("report", S).length === 1, "4 a snapshot of other members' records, each checked against its signer");
// 5
await actAs(F);
const roster = w.wishNodeRoster(JSON.parse(ls.get("aregoland_spaces"))[0]);
ok(roster.length === 3 && roster.find((r) => r.member_id === M.deviceId)?.moderator === true && roster.find((r) => r.member_id === A.deviceId)?.moderator === false && roster[0].founder === true, "5 the node roster", JSON.stringify(roster).slice(0, 200));

// 6
const { saveContactNote } = await import("../src/app/lib/contact-notes.ts");
const named = JSON.parse(ls.get("aregoland_spaces"));
named[0].members = named[0].members.map((m) => (m.deviceId === M.deviceId ? { ...m, displayName: "Moritz" } : m));
saveContactNote(M.deviceId, { nickname: "Mo der Strenge" });
saveContactNote(A.deviceId, { nickname: "Anni" });
const named6 = w.wishNodeRoster(named[0]);
const mod6 = named6.find((r) => r.member_id === M.deviceId)?.name;
const a6 = named6.find((r) => r.member_id === A.deviceId)?.name;
ok(mod6 === "Moritz" && a6 !== "Anni" && !JSON.stringify(named6).includes("Mo der Strenge"), "6 the node gets the house name, never my nickname", JSON.stringify(named6.map((r) => r.name)));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
