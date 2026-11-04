// 4011d — a member leaving a house runs on the core (card 6 6.141 part 4d):
// `space-leave.ts` and `space-leave-sync.ts` are the adapters. This drives the
// real adapters over the real core with real keys.
//
//   1 the member starts the leave: parked, posted to the founder at once
//   2 the founder's device applies it: the member is tombstoned and saved, answered
//   3 two copies of the request at the same moment decide once
//   4 the founder's answer ends the parked request
//
// MUTANT (tests/mutants/tests/house-leave-adapter.smoke.mjs.patch):
// the adapter does not save the core's house list on „apply" → ✗ 2.
//
// Lauf: npx tsx tests/house-leave-adapter.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const lsync = await import("../src/app/lib/space-leave-sync.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");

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
async function actAs(p) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("no cert");
}
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); };

const posts = [];
const answers = [];
lsync.leaveTransport.post = async (from, target, payload) => { posts.push({ from, target, payload }); return true; };
lsync.leaveTransport.answer = async (to, done) => { answers.push({ to, done }); };

const F = await person(), M = await person();
const SPACE = "space-4011d";
const seed = () => store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "Haus", founderId: F.deviceId, members: [
  { deviceId: F.deviceId, displayName: "F", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: M.deviceId, displayName: "M", role: "member", roles: ["member"], joinedAt: "2026-01-01T00:00:00.000Z" },
] }]));

await actAs(M);
seed();
const started = await lsync.startSpaceLeave(SPACE, { allowTouch: false });
await settle();
const parked = lsync.pendingLeaveOf(SPACE);
ok(started === "parked" && parked?.leave?.member_id === M.deviceId && posts.some((p) => p.target === F.deviceId && p.payload.kind === "space-leave"),
  "1: the member's leave is parked and posted to the founder", JSON.stringify({ started, targets: parked?.targets, posts: posts.length }));
const msg = posts.find((p) => p.target === F.deviceId)?.payload;
const memberStore = new Map(store);

await actAs(F);
seed();
store.delete("aregoland_space_leave_pending");
const applied = await lsync.applyIncomingSpaceLeave(msg, SPACE, M.deviceId);
const house = loadSpaces().find((s) => s.id === SPACE);
ok(applied === "applied" && !house?.members.some((m) => m.deviceId === M.deviceId) && house?.removedMembers?.some((t) => t.deviceId === M.deviceId)
  && answers.some((a) => a.to === M.deviceId && a.done.kind === "space-leave-done"),
  "2: the founder's device applies it — tombstoned, saved, answered", JSON.stringify({ applied, members: house?.members.map((m) => m.deviceId), removed: house?.removedMembers }));

seed();
const twice = await Promise.all([lsync.applyIncomingSpaceLeave(msg, SPACE, M.deviceId, Date.now() + 120_000), lsync.applyIncomingSpaceLeave(msg, SPACE, M.deviceId, Date.now() + 120_000)]);
ok(twice.filter((r) => r === "applied").length === 1 && twice.includes("ignored"), "3: two copies at once decide once", JSON.stringify(twice));

const done = answers.find((a) => a.to === M.deviceId)?.done;
for (const [k, v] of memberStore) store.set(k, v);
await actAs(M);
ok(lsync.applyIncomingSpaceLeaveDone(done, SPACE, F.deviceId) === true && lsync.pendingLeaveOf(SPACE) === null, "4: the founder's answer ends the parked request");

await settle();
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
