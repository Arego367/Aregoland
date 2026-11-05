// Smoke for the group admission lifecycle fixes of 2950e (card 11, Kreis).
//
// What is pinned here, each against our code:
//   (1) WALL      — `isVouchedGroupCoMember`: a stranger in my group mirror
//                   passes the unknown-sender wall only when the group's owner
//                   is me or someone I know; a list I am not on, or a group I
//                   was taken out of, vouches nothing.
//   (2) OWNER     — `upsertGroupMirror` on an OLD-kind list: only the sender's
//                   own owner claim counts; a list naming ME owner makes me a
//                   member, and `namesForeignOwner` keeps such a group from
//                   being moved to a bound id on its own.
//   (3) QUEUE     — `group-event-pending`: a queued `member_removed` is not
//                   evicted by a later `group_announce` that no longer names
//                   that member; removal of a group's events finds queues that
//                   only lie on the shelf door's list.
//   (4) STAMP     — two group writes in the same millisecond still carry
//                   strictly increasing `updatedAt` (meta, then members).
//   (5) PROOF     — an older founder proof never replaces a newer one kept.
//
// Runs as:  npx tsx tests/group-admission-lifecycle.smoke.mjs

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
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const G = await import("../src/app/lib/menschen-group-members.ts");
const { namesForeignOwner } = await import("../src/app/lib/group-ownership.ts");
const Q = await import("../src/app/lib/group-event-pending.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };

const ME = "me-device-0001";
const FRIEND = "friend-device-01";
const STRANGER_OWNER = "stranger-owner-1";
const X = "stranger-x-00001";
const checks = { isMine: (id) => id === ME, isKnown: (id) => id === FRIEND || id === ME };

// ── (1) WALL ────────────────────────────────────────────────────────────────
{
  store.clear();
  const meta = (id) => ({ id, name: id, createdAt: new Date().toISOString() });
  G.saveGroupMeta(meta("group-a"));
  G.saveGroupMembers("group-a", [
    { deviceId: STRANGER_OWNER, displayName: "S", role: "owner" },
    { deviceId: ME, displayName: "Me", role: "member" },
    { deviceId: X, displayName: "X", role: "member" },
  ]);
  ok(G.isMemberOfAnyGroup(X), "stage: X stands in my mirror");
  ok(!G.isVouchedGroupCoMember(X, checks), "(1a) owner unknown to me: X does not pass the wall");
  G.saveGroupMeta(meta("group-b"));
  G.saveGroupMembers("group-b", [
    { deviceId: FRIEND, displayName: "F", role: "owner" },
    { deviceId: ME, displayName: "Me", role: "member" },
    { deviceId: X, displayName: "X", role: "member" },
  ]);
  ok(G.isVouchedGroupCoMember(X, checks), "(1b) owner is my contact: X passes");
  G.saveGroupMembers("group-b", [
    { deviceId: FRIEND, displayName: "F", role: "owner" },
    { deviceId: X, displayName: "X", role: "member" },
  ]);
  ok(!G.isVouchedGroupCoMember(X, checks), "(1c) a list I am not on vouches nothing");
}

// ── (2) OWNER ───────────────────────────────────────────────────────────────
{
  store.clear();
  const gid = "group-old-kind-1";
  G.saveGroupMeta({ id: gid, name: "Old", createdAt: new Date().toISOString() });
  G.upsertGroupMirror({
    groupId: gid,
    members: [
      { deviceId: "mallory-device-1", displayName: "M", role: "member" },
      { deviceId: ME, displayName: "Me", role: "owner" },
    ],
    verdict: { kind: "none" },
    me: { deviceId: ME, displayName: "Me" },
    isSenderEntry: (id) => id === "mallory-device-1",
  });
  const mine = G.loadGroupMembers(gid).find((m) => m.deviceId === ME);
  ok(mine?.role === "member", "(2a) a wire list naming ME owner does not make me founder");
  G.saveGroupMembers(gid, [
    { deviceId: "mallory-device-1", displayName: "M", role: "owner" },
    { deviceId: ME, displayName: "Me", role: "owner" },
  ]);
  ok(namesForeignOwner(gid, ME), "(2b) a second, foreign owner beside me is seen — no move on its own");
  G.saveGroupMembers(gid, [{ deviceId: ME, displayName: "Me", role: "owner" }]);
  ok(!namesForeignOwner(gid, ME), "(2c) my own group names only me");
}

// ── (3) QUEUE ───────────────────────────────────────────────────────────────
{
  store.clear();
  // 4348: the queue lies in the travelling pot — the line is a pair room of THIS device.
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME }));
  const room = `${ME}:peer-device-0001`;
  const removed = { groupId: "group-q", action: "member_removed", memberDeviceId: "gone-device-01", ts: "1" };
  Q.addGroupEventPending(room, "peer-device-0001", removed);
  Q.addGroupEventPending(room, "peer-device-0001", {
    groupId: "group-q", action: "group_announce", members: [{ deviceId: ME }, { deviceId: "peer-device-0001" }], ts: "2",
  });
  const after = Q.loadGroupEventPending(room).map((q) => q.evt.action);
  ok(after.includes("member_removed") && after.includes("group_announce"),
    "(3a) a later announce does not evict the queued member_removed");
  Q.removeGroupEventPendingForGroup("group-q");
  ok(Q.loadGroupEventPending(room).length === 0, "(3b) removing a group's events empties its queue");
}

// ── (4) STAMP ───────────────────────────────────────────────────────────────
{
  store.clear();
  const realNow = Date.now;
  const fixed = realNow();
  Date.now = () => fixed;
  try {
    G.saveGroupMeta({ id: "group-s", name: "S", createdAt: new Date(fixed).toISOString() });
    const first = G.loadGroupMeta("group-s").updatedAt;
    G.saveGroupMembers("group-s", [{ deviceId: ME, displayName: "Me", role: "owner" }]);
    const second = G.loadGroupMeta("group-s").updatedAt;
    ok(Date.parse(second) > Date.parse(first), "(4a) members written in the same ms still carry a newer stamp");
  } finally {
    Date.now = realNow;
  }
}

// ── (5) PROOF ───────────────────────────────────────────────────────────────
{
  store.clear();
  const now = Date.now();
  const proof = (at) => ({ group_id: "group-p", issued_at: at, members_digest: String(at) });
  G.saveGroupMeta({ id: "group-p", name: "P", createdAt: new Date().toISOString(), founderProof: proof(now) });
  G.saveGroupMeta({ id: "group-p", name: "P2", createdAt: new Date().toISOString(), founderProof: proof(now - 60_000) });
  ok(G.loadGroupMeta("group-p")?.founderProof?.issued_at === now, "(5a) an older proof does not replace the newer kept one");
  G.saveGroupMeta({ id: "group-p", name: "P3", createdAt: new Date().toISOString(), founderProof: proof(now + 1000) });
  ok(G.loadGroupMeta("group-p")?.founderProof?.issued_at === now + 1000, "(5b) a newer one does");
}

console.log(`\ngroup-admission-lifecycle.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
