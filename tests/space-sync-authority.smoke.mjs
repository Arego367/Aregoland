// SPACE-SYNC AUTHORITY (2945) — what a member may change on another member's
// device, and the three HIGH holes next to it.
//
// Covered (real functions, real WebCrypto where needed, no browser, no net):
//   1. Version poisoning: a malformed meta is refused; a forged huge version
//      moves the STORED counter by one step for a member and by a bound for a
//      privileged sender; the role comes from the local roster, so an equal
//      version with a forged `founder` claim no longer wins the tie-break.
//   2. Field authority (`spaceSyncSenderAuthority` / `spaceSyncSenderMay`):
//      guest changes no house metadata, no channel ACL, no room mask, no
//      schedule; admin/founder/own devices change everything; a custom role
//      only what it grants.
//   3. `is_child` never comes from the wire and none is kept (3404).
//   4. Join-request quick accept: the server's answer decides — a refused
//      `respondJoinRequest` writes no roster and sends no house state; a
//      (3329az: the approval itself moved into `space-join-approve.ts`; here
//      the handler's part is driven — card, accept through
//      `approveJoinRequestFromStore`, its refusal said, my own child taken in
//      without a card. The roster half runs against the real function in
//      `tests/space-join-approve.smoke.mjs`.) A
//      repeated accept adds no second entry; a frame without a pending server
//      row shows no card.
//
// Runs as:  npx tsx tests/space-sync-authority.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { sanitizeIncomingVersionMeta, boundedVersionMeta, resolveConflict, MAX_PRIVILEGED_VERSION_JUMP } =
  await import("../src/app/lib/gossip.ts");
const { spaceSyncSenderAuthority, spaceSyncSenderMay, mergeSpaceRoster, isSpaceMemberDevice, sanitizeAttachmentCloudFolder } =
  await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── 1. Version poisoning ────────────────────────────────────────────────────
ok(sanitizeIncomingVersionMeta({ version: "9" }) === null, "a string version is malformed");
ok(sanitizeIncomingVersionMeta({ version: -1 }) === null, "a negative version is malformed");
ok(sanitizeIncomingVersionMeta({ version: 1e300 }) === null, "a version beyond safe integers is malformed");
ok(sanitizeIncomingVersionMeta({ version: 1.5 }) === null, "a fractional version is malformed");
ok(sanitizeIncomingVersionMeta(null) === null, "no object, no meta");

const local = { version: 5, lastChangedBy: "F", lastChangedRole: "founder", lastChangedAt: "2026-10-01T00:00:00.000Z" };
const poison = sanitizeIncomingVersionMeta({ version: 1e15, lastChangedBy: "X", lastChangedRole: "founder", lastChangedAt: "9999-01-01T00:00:00.000Z" });
ok(!!poison, "a huge but integral version is well-formed (decided by the bound, not refused)");
const storedAfterGuest = boundedVersionMeta(local, poison, { deviceId: "G", role: "guest", privileged: false }, Date.parse("2026-10-05T00:00:00.000Z"));
ok(storedAfterGuest.version === 6, `a guest's forged version moves the stored counter by one (got ${storedAfterGuest.version})`);
ok(storedAfterGuest.lastChangedRole === "guest" && storedAfterGuest.lastChangedBy === "G",
  "role and author come from the authenticated sender and the local roster, not from the wire");
ok(storedAfterGuest.lastChangedAt <= "2026-10-05T00:00:00.000Z", "a future timestamp is capped at now");
const storedAfterAdmin = boundedVersionMeta(local, poison, { deviceId: "A", role: "admin", privileged: true });
ok(storedAfterAdmin.version === 5 + MAX_PRIVILEGED_VERSION_JUMP, "a privileged sender's jump is bounded as well");
// The founder's next honest change (local 5 -> 6) still lands on the device the guest tried to poison.
const founderNext = { version: 6, lastChangedBy: "F", lastChangedRole: "founder", lastChangedAt: "2026-10-05T00:00:01.000Z" };
ok(resolveConflict(storedAfterGuest, founderNext) === "accept", "the founder's next change is accepted after a poisoning attempt");
// A far-ahead honest device converges: each accepted sync moves the counter on.
let conv = { ...local };
const ahead = { version: 300, lastChangedBy: "F", lastChangedRole: "founder", lastChangedAt: "2026-10-01T00:00:00.000Z" };
let rounds = 0;
while (conv.version < 300 && rounds < 20) {
  if (resolveConflict(conv, { ...ahead, lastChangedRole: "founder" }) !== "accept") break;
  conv = boundedVersionMeta(conv, ahead, { deviceId: "F", role: "founder", privileged: true });
  rounds++;
}
ok(conv.version === 300, `a far-ahead honest founder converges in a few syncs (rounds: ${rounds})`);

// ── 2. Field authority ──────────────────────────────────────────────────────
const members = [
  { deviceId: "F", role: "founder", roles: ["founder"] },
  { deviceId: "A", role: "admin", roles: ["admin"] },
  { deviceId: "G", role: "guest", roles: ["guest"] },
  { deviceId: "T", role: "Lehrkraft", roles: ["Lehrkraft"] },
  { deviceId: "C", role: "Chat-Mod", roles: ["Chat-Mod"] },
  { deviceId: "ME", role: "guest", roles: ["guest"], memberDevices: { devices: [{ deviceId: "MY_PC" }] } },
];
const customRoles = [
  { id: "r1", name: "Lehrkraft", color: "", permissions: { manageSchedule: true, viewSettings: false, visibleSettingsSections: [] } },
  { id: "r2", name: "Chat-Mod", color: "", permissions: { manageChats: true, viewSettings: true, visibleSettingsSections: ["tags"] } },
];
const authOf = (sender, myDeviceId = "ME") => spaceSyncSenderAuthority({ members, customRoles, founderId: "F", senderDeviceId: sender, myDeviceId });
const FIELDS = ["identity", "tags", "visibility", "joinIdentity", "features", "restrictReactions", "channels", "rooms", "taskTemplates", "schedule", "founderGoneAction", "attachmentCloudFolder"];
const guest = authOf("G");
ok(FIELDS.every(f => !spaceSyncSenderMay(guest, f)), "a guest changes none of the gated fields");
ok(guest.role === "guest", "the guest's role is read from the local roster");
const founder = authOf("F");
ok(FIELDS.every(f => spaceSyncSenderMay(founder, f)), "the founder changes every field");
const admin = authOf("A");
ok(FIELDS.every(f => f === "founderGoneAction" ? !spaceSyncSenderMay(admin, f) : spaceSyncSenderMay(admin, f)),
  "an admin changes everything except the founder's own leave-or-dissolve choice");
const teacher = authOf("T");
ok(spaceSyncSenderMay(teacher, "schedule") && !spaceSyncSenderMay(teacher, "channels") && !spaceSyncSenderMay(teacher, "identity"),
  "a custom role with manageSchedule changes the schedule only");
const chatMod = authOf("C");
ok(spaceSyncSenderMay(chatMod, "channels") && spaceSyncSenderMay(chatMod, "tags") && !spaceSyncSenderMay(chatMod, "rooms") && !spaceSyncSenderMay(chatMod, "visibility"),
  "manageChats opens channels, a visible settings section opens that section only");
const stranger = authOf("X");
ok(FIELDS.every(f => !spaceSyncSenderMay(stranger, f)), "a device the roster does not know changes nothing");
// My own phone (a guest in this house) pushes to my new PC: my own copy, trusted.
const ownPhone = spaceSyncSenderAuthority({ members, customRoles, founderId: "F", senderDeviceId: "ME", myDeviceId: "MY_PC" });
ok(ownPhone.self && FIELDS.every(f => spaceSyncSenderMay(ownPhone, f)), "a device of my own account counts as me");
// A forged body cannot lift a guest: authority reads only the roster handed in.
ok(!spaceSyncSenderAuthority({ members, customRoles, founderId: "F", senderDeviceId: "G", myDeviceId: "ME" }).admin,
  "the sender's role is never taken from the payload");

ok(sanitizeAttachmentCloudFolder(null) === undefined, "a cleared storage pointer is undefined");
ok(sanitizeAttachmentCloudFolder({ folderId: "f1", providers: [{ position: 2, provider: "s3" }, { position: 1, provider: "webdav" }] })?.providers[0].provider === "webdav",
  "a well-formed storage pointer passes, chain sorted");
ok(sanitizeAttachmentCloudFolder({ folderId: "f1", providers: [{ position: "x", provider: 5 }] }) === undefined, "a malformed chain is dropped");

// ── 3. is_child never from the wire, never kept ─────────────────────────────────────
const localRoster = [
  { deviceId: "F", role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: "K", role: "guest", joinedAt: "2026-01-02T00:00:00.000Z", is_child: true, updatedAt: "2026-01-02T00:00:00.000Z" },
];
const forged = [
  { deviceId: "F", role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: "K", role: "guest", joinedAt: "2026-01-02T00:00:00.000Z", is_child: false, updatedAt: "2026-09-01T00:00:00.000Z" },
  { deviceId: "N", role: "guest", joinedAt: "2026-01-03T00:00:00.000Z", is_child: false },
];
const union = mergeSpaceRoster({ members: localRoster, removedMembers: [] }, { members: forged, removedMembers: [] }, "F", "F");
ok(union.members.find(m => m.deviceId === "K")?.is_child === undefined, "union path: no child flag survives — none is kept (3404)");
ok(union.members.find(m => m.deviceId === "N")?.is_child === undefined, "union path: a new member's wire is_child is dropped");
const alt = mergeSpaceRoster({ members: localRoster }, { members: forged }, "F", "F");
ok(alt.members.find(m => m.deviceId === "K")?.is_child === undefined, "old-sender path: no child flag survives (3404)");
ok(alt.members.find(m => m.deviceId === "N")?.is_child === undefined, "old-sender path: a wire is_child is dropped");

// ── 4. Join-request quick accept obeys the server ───────────────────────────
{
  const { cut, drive, settle } = await import("./harness/source-reader.mjs");
  const LISTENER = "src/app/hooks/use-inbox-listener.ts";
  const handler = cut(LISTENER, "handleMessage");
  ok(!!handler.node, "stage: handleMessage is cut out of the listener");
  const SPACE = "S-2945";
  const ME = "FOUNDER-DEV";
  const JOINER = "JOINER-DEV";
  const mkScope = ({ serverRows, approved, ownChild = false }) => {
    let spaces = [{ id: SPACE, founderId: ME, name: "Haus", members: [{ deviceId: ME, role: "founder" }] }];
    const calls = { writes: 0, syncs: [], toasts: [], respond: 0, approve: [] };
    const scope = {
      admitInboxMessage: () => ({ pass: true }),
      // 3301 (F6): no frame here is another own identity's.
      routeIdentityFrame: () => false,
      // 3301 (H3): the line's own instance of the handler.
      lineOwner: true,
      furtherId: null,
      identity: { deviceId: ME, displayName: "Gründerin", publicKeyJwk: {}, privateKeyJwk: {} },
      istEigenesHausAlsGruender: (id, me) => id === SPACE && me === ME,
      isSpaceDead: () => false,
      spaceDecision: () => ({ show: true, sound: false }),
      fetchJoinRequests: async () => serverRows,
      getSigningKey: () => ({}),
      respondJoinRequest: async () => { calls.respond++; return approved; },
      learnPeerBundleOffer: async () => ({ ok: false }),
      readLocal: (k) => (k === "aregoland_spaces" ? JSON.stringify(spaces) : null),
      writeLocal: (k, v) => { if (k === "aregoland_spaces") { calls.writes++; spaces = JSON.parse(v); } return true; },
      SPACES_KEY: "aregoland_spaces",
      isSpaceMemberDevice,
      clearRemovedMember: (r) => r ?? [],
      SpaceVersionStore: { increment() {} },
      notifySpacesChanged: () => {},
      sendSpaceSyncTo: async (to) => { calls.syncs.push(to); },
      redistributeFolderKeysToMember: async () => {},
      // 3329az: the approval lives in space-join-approve.ts — recorded here.
      approveJoinRequestFromStore: async (_id, r) => { calls.respond++; calls.approve.push(r); return approved; },
      mayAutoApproveOwnChild: () => ownChild,
      getChildDisplayName: () => "Mia",
      setToast: (t) => calls.toasts.push(t),
      setSpaceDeepLink: () => {},
      setCurrentScreen: () => {},
      i18n: { t: (k) => k },
      console,
    };
    return { scope, calls, roster: () => spaces[0].members };
  };
  const frame = { type: "join_request", space_id: SPACE, user_id: JOINER, user_name: "Mallory der Freche" };
  const row = { id: 1, user_id: JOINER, user_name: "Jo", space_id: SPACE, gruender_id: ME, status: "pending" };

  // a) the server refuses: nothing is written, nothing is sent.
  {
    const { scope, calls, roster } = mkScope({ serverRows: [row], approved: false });
    const run = drive(handler.text, scope, { name: LISTENER });
    run.value({ send() {} }, { data: JSON.stringify(frame) }, undefined);
    await settle();
    const card = calls.toasts.find(t => typeof t.onAction === "function");
    ok(!!card, "stage: a pending server row shows the card");
    ok(card && card.text === "spaceInbox.joinRequestFrom", "the card text comes from the language file");
    if (card) { await card.onAction(); await settle(); }
    ok(calls.respond === 1, "stage: accept asks the server (through approveJoinRequestFromStore)");
    ok(calls.approve[0]?.user_name === "Jo", "the accept carries the SERVER row, not the frame (its name is the row's)");
    ok(calls.writes === 0 && !roster().some(m => m.deviceId === JOINER), "the handler itself writes no roster entry");
    ok(calls.toasts.some(t => t.text === "spaceInbox.joinAcceptFailed"), "a refused accept says so");
  }
  // b) the server approves: no failure is said, a second tap asks again (the
  //    function itself adds no second entry — space-join-approve.smoke).
  {
    const { scope, calls } = mkScope({ serverRows: [row], approved: true });
    const run = drive(handler.text, scope, { name: LISTENER });
    run.value({ send() {} }, { data: JSON.stringify(frame) }, undefined);
    await settle();
    const card = calls.toasts.find(t => typeof t.onAction === "function");
    if (card) { await card.onAction(); await settle(); await card.onAction(); await settle(); }
    ok(calls.respond === 2 && !calls.toasts.some(t => t.text === "spaceInbox.joinAcceptFailed"), "an approved accept says no failure; a second tap asks again");
  }
  // b2) 3329az: my own child over the guardian path — taken in, no card, one line that it is in.
  {
    const { scope, calls } = mkScope({ serverRows: [row], approved: true, ownChild: true });
    const run = drive(handler.text, scope, { name: LISTENER });
    run.value({ send() {} }, { data: JSON.stringify(frame) }, undefined);
    await settle();
    ok(calls.respond === 1 && !calls.toasts.some(t => typeof t.onAction === "function"), "my own child: approved without a card (3329az)");
    ok(calls.toasts.some(t => t.text === "spaceInbox.ownChildJoined"), "…and I am told that it is in");
  }
  // c) no pending server row: no card at all.
  {
    const { scope, calls } = mkScope({ serverRows: [], approved: true });
    const run = drive(handler.text, scope, { name: LISTENER });
    run.value({ send() {} }, { data: JSON.stringify(frame) }, undefined);
    await settle();
    ok(!calls.toasts.some(t => typeof t.onAction === "function"), "a frame without a pending server row shows no card");
  }
}

// ── 5. Unread stamp: lastMessageTime travels, lastMessage never ─────────────
{
  const { mergeSpaceChannels, mergeChannelActivityOnly, mergeRoomChannelActivityOnly, buildSyncPayload } =
    await import("../src/app/lib/spaces-domain.ts");
  const now = Date.parse("2026-10-05T12:00:00.000Z");
  const local = [{ id: "c1", spaceId: "S", name: "A", isGlobal: false, readRoles: ["admin"], writeRoles: ["admin"], createdAt: "x", lastMessage: "secret preview", lastMessageTime: "2026-10-05T11:00:00.000Z", unreadCount: 3 }];
  const m1 = mergeSpaceChannels(local, [{ id: "c1", spaceId: "S", name: "A", isGlobal: false, readRoles: ["admin"], writeRoles: ["admin"], createdAt: "x", lastMessage: "wire", lastMessageTime: "2026-10-05T11:30:00.000Z" }], now);
  ok(m1[0].lastMessageTime === "2026-10-05T11:30:00.000Z" && m1[0].lastMessage === "secret preview" && m1[0].unreadCount === 3, "newer stamp wins, local preview/count stay");
  const m2 = mergeSpaceChannels(local, [{ ...local[0], lastMessageTime: "2026-10-05T10:00:00.000Z" }], now);
  ok(m2[0].lastMessageTime === "2026-10-05T11:00:00.000Z", "an older stamp does not move it back");
  const m3 = mergeSpaceChannels(local, [{ ...local[0], lastMessageTime: "2099-01-01T00:00:00.000Z" }], now);
  ok(Date.parse(m3[0].lastMessageTime) === now + 5 * 60 * 1000, "a far-future stamp is clamped to now + 5 min");
  const g = mergeChannelActivityOnly(local, [{ id: "c1", writeRoles: ["guest"], lastMessageTime: "2026-10-05T11:45:00.000Z" }, { id: "c-new", lastMessageTime: "2026-10-05T11:45:00.000Z" }], now);
  ok(g.length === 1 && g[0].writeRoles[0] === "admin" && g[0].lastMessageTime === "2026-10-05T11:45:00.000Z", "activity-only merge: no ACL change, no new channel, stamp moves");
  const rooms = mergeRoomChannelActivityOnly([{ id: "r1", memberIds: ["a"], channels: local }], [{ id: "r1", memberIds: ["a", "intruder"], channels: [{ id: "c1", lastMessageTime: "2026-10-05T11:50:00.000Z" }] }], now);
  ok(rooms[0].memberIds.length === 1 && rooms[0].channels[0].lastMessageTime === "2026-10-05T11:50:00.000Z", "room activity-only merge: mask unchanged, stamp moves");
  const open = [{ ...local[0], isGlobal: true, public: true, readRoles: ["founder", "admin", "guest"] }];
  const payload = buildSyncPayload({ id: "S", name: "H", founderId: "F", members: [{ deviceId: "F", role: "founder" }], channels: open, rooms: [{ id: "r1", spaceId: "S", name: "R", memberIds: ["F"], channels: open, createdAt: "x" }], posts: [] }, "F");
  ok(payload.channels[0].lastMessageTime === "2026-10-05T11:00:00.000Z" && payload.channels[0].lastMessage === undefined, "house channel payload: stamp yes, preview no");
  ok(payload.rooms[0].channels[0].lastMessageTime && payload.rooms[0].channels[0].lastMessage === undefined, "room channel payload: stamp yes, preview no");
}

// ── 6. Child data only to the child and its guardians (3404) ───────────────
{
  const { filterChildConfigsForRecipient, mayReceiveChildData, buildSyncPayload, loadSpaces } =
    await import("../src/app/lib/spaces-domain.ts");
  const { replaceConfigsForSpace, loadScheduleConfigs, saveScheduleConfigs } =
    await import("../src/app/lib/school-schedule.ts");
  const members = [
    { deviceId: "F", role: "founder", roles: ["founder"] },
    { deviceId: "A", role: "admin", roles: ["admin"] },
    { deviceId: "T", role: "Lehrer", roles: ["Lehrer"] },
    { deviceId: "P", role: "guest", roles: ["guest"], memberDevices: { devices: [{ deviceId: "P2" }] } },
    { deviceId: "G", role: "guest", roles: ["guest"] },
    { deviceId: "K", role: "guest", roles: ["guest"], rewardAwards: [{ id: "t1", points: 3, day: "2026-10-17" }] },
  ];
  const customRoles = [{ name: "Lehrer", permissions: { manageSchedule: true } }];
  const guardians = { K: new Set(["P"]) };
  const ctx = { members, myDeviceId: "P", guardiansOf: (c) => guardians[c] ?? new Set() };
  const cfg = [{ id: "c1", childId: "K", spaceId: "S", busArrival: "07:10", updatedBy: "P", updatedAt: "2026-10-17T08:00:00.000Z" }];
  const to = (r, c = ctx) => filterChildConfigsForRecipient(cfg, r, c).length === 1;
  ok(to("K") && to("P2"), "config: the child and my own other device get it");
  ok(to("P", { ...ctx, myDeviceId: "K" }), "config: the child's device hands it to its guardian");
  ok(!to("F") && !to("A") && !to("T"), "config: founder, admin, manageSchedule role — nothing (no one may tell a child)");
  ok(!to("G") && !to("X") && !to(undefined), "config: a plain member, a stranger, no recipient — nothing");
  ok(mayReceiveChildData("K", "K", ctx) && !mayReceiveChildData("K", "A", ctx), "ledger: to the child, not to an admin");
  ok(!mayReceiveChildData("K", "P", { members, guardiansOf: () => new Set() }), "a device that knows no guardian names none");

  // The real send path, from the guardian's device (P).
  store.set("aregoland_identity", JSON.stringify({ deviceId: "P", displayName: "P" }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: "K", displayName: "K" }]));
  saveScheduleConfigs(cfg);
  const space = { id: "S", name: "H", founderId: "F", members, customRoles, channels: [], rooms: [], posts: [] };
  const toA = buildSyncPayload(space, "A");
  const toK = buildSyncPayload(space, "K");
  ok(toA.childScheduleConfigs.length === 0 && toK.childScheduleConfigs.length === 1, "buildSyncPayload: config to the child, not to the admin");
  ok(!toA.members.find(m => m.deviceId === "K").rewardAwards && toK.members.find(m => m.deviceId === "K").rewardAwards.length === 1, "buildSyncPayload: ledger to the child, not to the admin");

  // A stored child flag goes on load.
  store.set("aregoland_spaces", JSON.stringify([{ id: "S2", name: "H", founderId: "F", members: [{ deviceId: "K", role: "guest", is_child: true }] }]));
  ok(loadSpaces()[0].members[0].is_child === undefined, "loadSpaces drops a stored is_child");

  // Receive: a sync that lacks my child's config does not wipe it; a newer
  // version of it wins; a foreign child's config is never kept.
  saveScheduleConfigs([...cfg, { id: "c2", childId: "Z", spaceId: "S", updatedBy: "Q", updatedAt: "2026-10-01T00:00:00.000Z" }]);
  replaceConfigsForSpace("S", [], (c) => c.childId === "K");
  ok(loadScheduleConfigs().map(c => c.id).join() === "c1", "receive: own child's config kept, a foreign one not");
  replaceConfigsForSpace("S", [{ ...cfg[0], busArrival: "07:30", updatedAt: "2026-10-18T08:00:00.000Z" }], (c) => c.childId === "K");
  ok(loadScheduleConfigs().length === 1 && loadScheduleConfigs()[0].busArrival === "07:30", "receive: a newer version of my child's config wins");
  replaceConfigsForSpace("S", [{ ...cfg[0], busArrival: "06:00", updatedAt: "2026-10-01T08:00:00.000Z" }], (c) => c.childId === "K");
  ok(loadScheduleConfigs()[0].busArrival === "07:30", "receive: an older one does not");
}

console.log("");
if (failed > 0) { console.error(`${failed} check(s) failed.`); process.exit(1); }
console.log("All checks green.");
