// Smoke for „Du bist nicht mehr Mitglied in dieser Gruppe" (task 2759,
// card `0 App Module.md` 0.1.78).
//
// WHAT IS ASSURED — about OUR code: the state holds exactly while the group
// carries the removal mark AND I am missing from its member list; it travels
// to my other devices with the group; it ends when I am taken back in; and in
// it, removing the group sends nobody a `left`.
//
//   (1) MEMBER    — in the list, no mark: not ended.
//   (2) REMOVED   — mark + not in the list: ended.
//   (3) NOT GONE  — missing WITHOUT the mark is the other case (`device-gone`,
//                   group-ownership.ts) and must stay that; with the mark it is
//                   `someone-else`, so the profile shows no second notice.
//   (4) SURVIVES  — a meta rebuild from the wire (`meta_updated` builds name +
//                   picture only) keeps the mark.
//   (5) TRAVELS   — another of my devices receives the group state (mark + list
//                   without my canonical entry) and is ended too.
//   (6) BACK      — taken back in: not ended at once, and settling drops the
//                   mark, so a later `device-gone` is never read as a removal.
//   (7) NO LEFT   — removing the group in this state does not announce `left`;
//                   outside it, it does.
//
// Runs as:  npx tsx tests/group-membership-ended.smoke.mjs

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

const {
  groupMembershipEnded, noteGroupMembershipEnded, settleGroupMembershipEnded,
} = await import("../src/app/lib/group-membership-ended.ts");
const {
  saveGroupMembers, saveGroupMeta, loadGroupMeta, loadGroupMembers, addGroupMember, removeGroupMember,
  applyIncomingGroup,
} = await import("../src/app/lib/menschen-group-members.ts");
const { groupOwnership } = await import("../src/app/lib/group-ownership.ts");
const { removeGroupForMe } = await import("../src/app/lib/group-teardown.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const stage = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const KNOWN_DEVICES_KEY = "aregoland_device_sync_known_devices";
function asDevice(deviceId, ownDevices = []) {
  store.set("aregoland_identity", JSON.stringify({ deviceId, displayName: "Ich" }));
  store.set(KNOWN_DEVICES_KEY, JSON.stringify(ownDevices));
}

const ME = "ME-PHONE";        // my canonical entry in the group
const ME2 = "ME-LAPTOP";      // my second device, never named in the list
const ANNA = "ANNA-PHONE";    // founder
const BEN = "BEN-PHONE";      // member
const G = "group-" + "b".repeat(24);

function makeGroup(id) {
  saveGroupMeta({ id, name: "Grillfest", createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(id, [
    { deviceId: ANNA, displayName: "Anna", role: "owner" },
    { deviceId: ME, displayName: "Ich", role: "member" },
    { deviceId: BEN, displayName: "Ben", role: "member" },
  ]);
}

asDevice(ME);
makeGroup(G);

// ── (1) MEMBER ──────────────────────────────────────────────────────────────
ok(groupMembershipEnded(G, ME) === false, "(1) a member with no mark reads as removed");

// ── (2) REMOVED — the order the receive path uses: mark, then the entry ─────
noteGroupMembershipEnded(G);
removeGroupMember(G, ME);
stage(!loadGroupMembers(G).some((m) => m.deviceId === ME), "(2) my entry did not leave the list");
ok(groupMembershipEnded(G, ME) === true, "(2) mark + not in the list does not read as removed");
ok(groupMembershipEnded(G) === true, "(2) without an explicit device the state is not read from this device's identity");

// ── (3) NOT GONE: missing without the mark stays `device-gone` ──────────────
const H = "group-" + "c".repeat(24);
saveGroupMeta({ id: H, name: "Nachbarn", createdAt: "2026-01-02T03:04:05.000Z" });
saveGroupMembers(H, [
  { deviceId: ANNA, displayName: "Anna", role: "owner" },
  { deviceId: "ME-OLD-UNLINKED", displayName: "Ich", role: "member" },
]);
ok(groupMembershipEnded(H, ME) === false, "(3) missing without the mark was read as a removal");
const vGone = await groupOwnership(H, ME);
ok(vGone.mine === false && vGone.reason === "device-gone", "(3) the device-gone case lost its reason");
const vRemoved = await groupOwnership(G, ME);
ok(vRemoved.mine === false && vRemoved.reason === "someone-else",
   "(3) a removed member still gets the device-gone notice on top of the sentence");

// ── (4) SURVIVES a rebuild from the wire ────────────────────────────────────
saveGroupMeta({ id: G, name: "Grillfest 2026", createdAt: loadGroupMeta(G).createdAt });
ok(!!loadGroupMeta(G)?.membershipEndedAt, "(4) a meta_updated-style rebuild dropped the mark");
ok(groupMembershipEnded(G, ME) === true, "(4) after the rebuild the state is gone");

// ── (5) TRAVELS to my second device ─────────────────────────────────────────
const travelling = { ...loadGroupMeta(G), members: loadGroupMembers(G) };
stage(!!travelling.membershipEndedAt, "(5) the state that travels carries no mark");
store.clear();
asDevice(ME2, [ME]);           // the device sync has learned my phone
makeGroup(G);                  // the laptop still has the old state
stage(groupMembershipEnded(G, ME2) === false, "(5) the laptop starts out ended");
const later = new Date(Date.now() + 60_000).toISOString();
const applied = applyIncomingGroup({ ...travelling, updatedAt: later });
stage(applied === true, "(5) the laptop did not take the newer group state");
ok(groupMembershipEnded(G, ME2) === true, "(5) my second device does not know it was taken out");

// ── (6) BACK ────────────────────────────────────────────────────────────────
addGroupMember(G, { deviceId: ME, displayName: "Ich", role: "member" });
ok(groupMembershipEnded(G, ME2) === false, "(6) taken back in, still reads as removed");
ok(settleGroupMembershipEnded(G, ME2) === true, "(6) settling did not drop the mark");
ok(!loadGroupMeta(G)?.membershipEndedAt, "(6) the mark is still on the group");
ok(settleGroupMembershipEnded(G, ME2) === false, "(6) settling twice changed something again");

// ── (7) NO LEFT in this state ───────────────────────────────────────────────
let announced = 0;
noteGroupMembershipEnded(G);
removeGroupMember(G, ME);
stage(groupMembershipEnded(G, ME2) === true, "(7) the stage is not ended");
removeGroupForMe(G, () => { announced++; });
ok(announced === 0, "(7) removing a group I was taken out of still announced `left`");
ok(!loadGroupMeta(G), "(7) the group was not removed");
makeGroup(G);
let announcedAsMember = 0;
removeGroupForMe(G, () => { announcedAsMember++; });
ok(announcedAsMember === 1, "(7) leaving as a member no longer announces `left`");

console.log(fail === 0 ? `OK: ${pass} passed, 0 failed` : `${pass} passed, ${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
