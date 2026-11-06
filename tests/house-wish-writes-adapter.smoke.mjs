// 4016d — the Wünsche writers run on the core (card 6 part 9d): the writing
// half of `space-wishes.ts` is an adapter. This drives the real adapter over
// the real core with real keys.
//
//   1 a member posts a wish: stored, signed, the proof on the stored record, the change event
//   2 a category the house does not have, a locked person, a stranger: refused, nothing stored
//   3 a vote, an „egal", taking it back: one ballot, egal in its own list
//   4 a moderator's decision: points, hide and the ladder's lock with its reason
//   5 without an account key: stored, unsigned, the unsigned event
//
// MUTANT (tests/mutants/tests/house-wish-writes-adapter.smoke.mjs.patch):
// the proof never reaches the stored record → ✗ 1.
//
// Lauf: npx tsx tests/house-wish-writes-adapter.smoke.mjs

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
async function actAs(p, withAccount = true) {
  for (const k of ["aregoland_identity", "aregoland_account_key", "aregoland_account_key_cert"]) ls.delete(k);
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.id.publicKeyJwk, privateKeyJwk: p.id.privateKeyJwk, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  if (!withAccount) return;
  ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acct.publicKeyJwk, privateKeyJwk: p.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  await ensureAccountKeyCert({ allowTouch: false });
}

const F = await person(), M = await person(), A = await person(), B = await person(), X = await person();
const S = "space-smoke-wish-writes";
ls.set("aregoland_spaces", JSON.stringify([{
  id: S, name: "Verein", description: "", template: "verein", color: "#123456", founderId: F.deviceId, features: { wishes: true },
  members: [{ deviceId: F.deviceId, role: "founder" }, { deviceId: M.deviceId, roles: ["Moderation"] }, { deviceId: A.deviceId, role: "member" }, { deviceId: B.deviceId, role: "member" }],
  customRoles: [{ id: "r1", name: "Moderation", permissions: { moderateWishes: true } }],
}]));
const wishes = () => JSON.parse(ls.get("aregoland_space_wishes") ?? "[]");

// 1
await actAs(A);
events.length = 0;
const r1 = await w.postWish(S, { text: "  Ein Grill  ", category: "Idee" });
ok(r1.ok && r1.record.text === "Ein Grill" && !!r1.record.writeProof, "1 a member posts a wish, signed", JSON.stringify(r1).slice(0, 160));
ok(wishes().length === 1 && !!wishes()[0].writeProof, "1 the proof is on the stored record", JSON.stringify(wishes()).slice(0, 160));
ok(events.some((e) => e.type === w.SPACE_WISHES_CHANGED_EVENT), "1 the change event fires");
// 2
const r2 = await w.postWish(S, { text: "Grill", category: "Wetter" });
await actAs(X);
const r3 = await w.postWish(S, { text: "Grill", category: "Idee" });
ok(!r2.ok && r2.reason === "invalid" && !r3.ok && r3.reason === "not-member" && wishes().length === 1, "2 refused, nothing stored", JSON.stringify([r2, r3]));
// 3
await actAs(A);
await w.castWishVote(S, r1.record.id, "ja");
await w.castWishVote(S, "p-1", "egal");
let b = w.ownBallot(S);
ok(b?.votes?.[r1.record.id] === "ja" && b?.egal?.includes("p-1") && !("p-1" in b.votes), "3 Ja in votes, Egal in its own list", JSON.stringify(b));
await w.castWishVote(S, "p-1", null);
b = w.ownBallot(S);
ok(!b.egal && w.ballotVote(b, "p-1") === null, "3 taken back", JSON.stringify(b));
// 4 — B comments, A reports, M decides
await actAs(B);
const c = await w.addWishComment(S, r1.record.id, "Ihr Spinner");
await actAs(M);
const d = await w.decideWishReport(S, { targetId: c.record.id, targetKind: "comment", offence: "insult", outcome: "violation", hideReason: "Beleidigung" });
ok(d.ok && d.record.personId === B.deviceId && d.record.points === 2, "4 the decision books the default 2 points on the author", JSON.stringify(d).slice(0, 200));
const lock = w.activeWishLock(S, B.deviceId);
ok(!!lock && JSON.parse(ls.get("aregoland_space_wish_hides")).some((h) => h.targetId === c.record.id && h.hidden), "4 hidden and locked by the ladder", JSON.stringify(lock));
await actAs(B);
ok(w.ownWishLockNotice(S)?.reason === "Beleidigung" && w.ownWishLockNotice(S)?.points === 2, "4 the locked person sees end, reason and points", JSON.stringify(w.ownWishLockNotice(S)));
// 5
await actAs(F, false);
events.length = 0;
const r5 = await w.setWishHidden(S, r1.record.id, "wish", true, "Doppelt");
ok(r5.ok && !r5.record.writeProof && events.some((e) => e.type === w.SPACE_WISHES_UNSIGNED_EVENT), "5 without an account key: stored, unsigned, said so", JSON.stringify(r5).slice(0, 160));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
