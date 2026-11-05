// 4016b — the Wünsche records run on the core (card 6 part 9b): the record
// half of `space-wishes.ts` is an adapter. This drives the real adapter over
// the real core and the real store.
//
//   1 a new wish goes in, fires the change event and reads back
//   2 a wish is written once; another house's id stays the other house's
//   3 the form: a good ballot holds, a blank reason or a private node key is refused
//   4 the ids, a ballot's vote, a running lock and an item's author
//   5 who may: own wish yes, another's no; the moderator yes, the delegate's role no
//   6 a report goes to moderators only; a decision also to its person
//
// MUTANT (tests/mutants/tests/house-wish-records-adapter.smoke.mjs.patch):
// the adapter stores without the change event → ✗ 1.
//
// Lauf: npx tsx tests/house-wish-records-adapter.smoke.mjs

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

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const w = await import("../src/app/lib/space-wishes.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke-wish-records";
const F = "f0000000000000000000aaaa", MOD = "m0000000000000000000bbbb", DEL = "d0000000000000000000cccc", MEM = "e0000000000000000000eeee";
const space = {
  id: S, founderId: F,
  members: [{ deviceId: F, role: "founder" }, { deviceId: MOD, roles: ["Moderation"] }, { deviceId: DEL, roles: ["Moderation"], roleGrant: { issuer_id: MOD } }, { deviceId: MEM, role: "member" }],
  customRoles: [{ name: "Moderation", permissions: { moderateWishes: true } }],
};
const now = new Date().toISOString();
const wish = { id: "w1", spaceId: S, updatedAt: now, text: "Mehr Bänke", category: "Idee", authorId: MEM, createdAt: now };

// 1
ok(w.storeWishRecord("wish", wish) === true, "1 a new wish goes in");
ok(events.some((e) => e.type === w.SPACE_WISHES_CHANGED_EVENT && e.detail?.spaceId === S), "1 the change event fires", JSON.stringify(events.map((e) => e.type)));
ok(JSON.stringify(w.readWishRecords("wish", S)) === JSON.stringify([wish]), "1 it reads back as it went in");
// 2
ok(w.storeWishRecord("wish", { ...wish, text: "Anders", updatedAt: new Date(Date.now() + 1000).toISOString() }) === false && w.readWishRecords("wish", S)[0].text === "Mehr Bänke", "2 a wish is written once");
ok(w.storeWishRecord("wish", { ...wish, spaceId: "space-other" }) === false && w.readWishRecords("wish", "space-other").length === 0, "2 another house's id stays the other house's");
// 3
const ballot = { id: w.ballotId(MEM), spaceId: S, updatedAt: now, voterId: MEM, votes: { w1: "ja" }, egal: ["p1"] };
ok(w.wishRecordIsWellFormed("ballot", ballot), "3 a good ballot holds");
ok(!w.wishRecordIsWellFormed("verdict", { id: "verdict:w1", spaceId: S, updatedAt: now, itemId: "w1", itemKind: "wish", status: "geplant", reason: " ", byId: MOD }), "3 a blank reason is refused");
ok(!w.wishRecordIsWellFormed("node", { id: "node:node-AbCdEfGh", spaceId: S, updatedAt: now, nodeId: "node-AbCdEfGh", nodeKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" }, label: "K", moderates: true, byId: F }), "3 a private node key is refused");
// 4
ok(w.ballotId("a") === "ballot:a" && w.lockNoteId("a") === "locknote:a" && w.nodeGrantId("node-x") === "node:node-x" && w.isNodeId("node-AbCdEfGh") && !w.isNodeId(MEM), "4 the ids");
ok(w.ballotVote(ballot, "w1") === "ja" && w.ballotVote(ballot, "p1") === "egal" && w.ballotVote(ballot, "w9") === null, "4 a ballot's vote");
w.storeWishRecord("lock", { id: w.lockId(MEM), spaceId: S, updatedAt: now, personId: MEM, setAt: now, until: new Date(Date.now() + 86_400_000).toISOString(), lifted: false, byId: MOD });
ok(w.activeWishLock(S, MEM)?.personId === MEM && w.activeWishLock(S, MEM, Date.now() + 2 * 86_400_000) === null, "4 a running lock, and its end");
ok(w.wishTargetAuthor(S, "w1", "wish") === MEM && w.wishTargetAuthor(S, "w9", "wish") === null, "4 an item's author");
// 5
ok(w.mayWriteWishRecord(space, "wish", wish, MEM) && !w.mayWriteWishRecord(space, "wish", wish, MOD), "5 own wish yes, another's no");
ok(w.mayModerateWishes(space, MOD) && !w.mayModerateWishes(space, DEL) && w.mayModerateWishes(space, F) && !w.mayModerateWishes(space, MEM), "5 the moderator yes, the delegate's role no");
ok(w.wishMemberIdOf(space, MEM) === MEM && w.wishMemberIdOf(space, "x0000000000000000000abcd") === null, "5 the member a device writes for");
// 6
const report = { id: "r1", spaceId: S, updatedAt: now, targetId: "w1", targetKind: "wish", offence: "spam", reporterId: MOD, createdAt: now };
ok(w.mayHoldWishRecord(space, "report", report, MOD) && !w.mayHoldWishRecord(space, "report", report, MEM), "6 a report goes to moderators only");
const decision = { id: "decision:w1", spaceId: S, updatedAt: now, targetId: "w1", targetKind: "wish", personId: MEM, offence: "spam", outcome: "no-violation", points: 0, decidedAt: now, expiresAt: null, revoked: false, byId: MOD };
ok(w.mayHoldWishRecord(space, "decision", decision, MEM) && !w.mayHoldWishRecord(space, "decision", decision, DEL), "6 a decision also to its person");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
