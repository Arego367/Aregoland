// 4012d — a guardian's yes to a child's circle request and a group coming into
// being run on the core (card 6 6.141 part 5d, for card 11):
// `group-join-approval.ts` and `group-create-request.ts` are the adapters.
// This drives the real adapters over the real core.
//
//   1 the digest: the whole list shown → the guardian's own; a shortened list → the child's
//   2 the three yeses send their own type and members, the guardian key along
//   3 the gate: self creates, a child only on the guardian's yes, at most 30 on that path
//   4 the chat card and the wish (its request id from the random bytes)
//
// MUTANT (tests/mutants/tests/circle-join-request-adapter.smoke.mjs.patch):
// the digest adapter forgets the child's digest → ✗ 1.
//
// Lauf: npx tsx tests/circle-join-request-adapter.smoke.mjs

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
const gj = await import("../src/app/lib/group-join-approval.ts");
const gc = await import("../src/app/lib/group-create-request.ts");
const ga = await import("../src/app/lib/group-guardian-admission.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const members = [{ deviceId: "a" }, { deviceId: "b" }];
const own = ga.groupJoinRosterDigest("grp", "Kreis", ["a", "b"]);
const full = gj.groupJoinApprovalDigest({ groupId: "grp", groupName: "Kreis", members, memberCount: 2, rosterDigest: "child" });
const short = gj.groupJoinApprovalDigest({ groupId: "grp", groupName: "Kreis", members: members.slice(0, 1), memberCount: 2, rosterDigest: "child" });
ok(full === own && short === "child", "1: the whole list → the guardian's own digest, a shortened one → the child's", JSON.stringify({ full, own, short }));

const yes = { parentId: "g1", childId: "k1", id: "x", digest: "d", parentPublicKeyJwk: { kty: "EC" }, signature: "s", timestamp: "t" };
const join = gj.guardianYesDelivery("group_join", yes);
const create = gj.guardianYesDelivery("group_create", yes);
const cal = gj.guardianYesDelivery("calendar_invite", yes);
ok(join.type === "child_group_join_approved" && join.group_id === "x" && join.roster_digest === "d"
  && create.request_id === "x" && create.content_digest === "d" && cal.event_id === "x" && cal.invite_digest === "d"
  && Object.keys(join).join() === "type,parent_id,child_id,group_id,roster_digest,parent_public_key_jwk,signature,timestamp",
  "2: each yes sends its own type and members, in order, the guardian key along", JSON.stringify({ join, create, cal }));

ok(gc.groupCreateGate("self", undefined, 40) === "ok" && gc.groupCreateGate("guardian", undefined, 1) === "admission"
  && gc.groupCreateGate("guardian", true, 30) === "ok" && gc.groupCreateGate("guardian", true, 31) === "too_many" && gc.groupCreateGate("none", true, 1) === "admission",
  "3: self creates, a child only on the guardian's yes, at most 30 there");

const card = gc.groupChatCard({ id: "g1", name: "Kreis" }, "10:00", 5);
const wish = gc.groupCreationWish({ name: "Kreis", members: [{ deviceId: "a" }] }, new Uint8Array([0, 1, 15, 16, 127, 128, 254, 255, 9, 10, 11, 12]), 7);
ok(card.roomId === "g1" && card.avatarUrl === "" && card.isGroup === true && card.sortKey === 5
  && wish.kind === "wish" && wish.creation.requestId === "00010f107f80feff090a0b0c" && wish.creation.requestedAt === 7 && wish.bitte.groupName === "Kreis",
  "4: the chat card and the wish with its request id from the bytes", JSON.stringify({ card, wish }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
