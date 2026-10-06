// 2957 — a channel deleted elsewhere is removed (and purged) here too, but
// only on an AUTHORITATIVE sync.
//
// THE FINDING. The channel and room merges of the house sync are unions
// (`mergeSpaceChannels`, 237g) so that a partial payload can never delete. A
// deletion therefore never reached the other members: they kept the channel
// and its whole history for good.
//
// WHAT IS MEASURED (`channelsRemovedBySync`, the decision the listener uses
// before it filters the merged lists and calls `purgeChannelData`):
//   1. Authoritative sync without the channel → it counts as deleted.
//   2. Not authoritative (sender may not change channels, or the version is
//      not strictly newer — the listener's verdict) → nothing.
//   3. Guest payload (sender's roster does not list me) → nothing.
//   4. Channel the sender filters away for me (no read role in the sender's
//      view) → not evidence, kept.
//   5. Channel created after the sender's change → kept.
//   6. Missing/unparsable stamps → kept.
//   7. Rooms: a deleted room takes its channels along; a room the sender
//      would not send me is kept.
//   8. A channel deleted inside a room that stays counts as deleted; one the
//      sender filters away for me, or created after its change, is kept.
//
// Runs as:  npx tsx tests/space-channel-delete-sync.smoke.mjs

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
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { channelsRemovedBySync } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const NOW = Date.parse("2026-10-05T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const ME = "AC-ME";
const FOUNDER = "AC-FOUNDER";
const ch = (id, over = {}) => ({ id, spaceId: "s", name: id, isGlobal: false, readRoles: ["guest", "admin"], writeRoles: ["guest"], createdAt: iso(NOW - 60000), ...over });
const general = ch("ch-general", { isGlobal: true });
const deleted = ch("ch-deleted");
const adminOnly = ch("ch-admin", { readRoles: ["admin"] });
const fresh = ch("ch-fresh", { createdAt: iso(NOW - 1000) });
const noStamp = ch("ch-nostamp", { createdAt: undefined });
const members = [
  { deviceId: FOUNDER, role: "founder", roles: ["founder"] },
  { deviceId: ME, role: "guest", roles: ["guest"] },
];
const base = {
  localChannels: [general, deleted, adminOnly, fresh, noStamp],
  localRooms: [],
  incomingChannels: [general],
  incomingRooms: [],
  incomingMembers: members,
  myDeviceId: ME,
  founderId: FOUNDER,
  senderChangedAt: iso(NOW - 5000),
  channelsAuthoritative: true,
  roomsAuthoritative: true,
  nowMs: NOW,
};

{
  const r = channelsRemovedBySync(base);
  ok(r.channelIds.includes("ch-deleted"), "1 authoritative sync without the channel → deleted");
  ok(!r.channelIds.includes("ch-general"), "1b a channel still in the sync stays");
  ok(!r.channelIds.includes("ch-admin"), "4 a channel the sender filters away for me (no read role) is kept");
  ok(!r.channelIds.includes("ch-fresh"), "5 a channel created after the sender's change is kept");
  ok(!r.channelIds.includes("ch-nostamp"), "6a a channel without creation stamp is kept");
  ok(r.channelIds.length === 1, `exactly one deletion (${r.channelIds.join(",")})`);
}
ok(channelsRemovedBySync({ ...base, channelsAuthoritative: false }).channelIds.length === 0,
  "2 not authoritative (no right / version not newer) → nothing");
ok(channelsRemovedBySync({ ...base, incomingMembers: [members[0]] }).channelIds.length === 0,
  "3 guest payload (sender's roster does not list me) → nothing");
ok(channelsRemovedBySync({ ...base, incomingMembers: undefined }).channelIds.length === 0,
  "3b no roster at all → nothing");
ok(channelsRemovedBySync({ ...base, incomingChannels: undefined }).channelIds.length === 0,
  "2b channel field missing (no statement) → nothing");
ok(channelsRemovedBySync({ ...base, senderChangedAt: "" }).channelIds.length === 0,
  "6b no sender change stamp → nothing");
ok(channelsRemovedBySync({ ...base, senderChangedAt: "9999-01-01T00:00:00.000Z" }).channelIds.includes("ch-deleted")
  && !channelsRemovedBySync({ ...base, senderChangedAt: "9999-01-01T00:00:00.000Z" }).channelIds.includes("ch-nostamp"),
  "6c a future sender stamp is capped at now (no wider window than now)");
{
  // My role in the SENDER's view is admin → the admin channel would have come.
  const asAdmin = [members[0], { deviceId: ME, role: "admin", roles: ["admin"] }];
  ok(channelsRemovedBySync({ ...base, incomingMembers: asAdmin }).channelIds.includes("ch-admin"),
    "4b with read role in the sender's view, its absence counts as deletion");
}
// ── 7. Rooms ────────────────────────────────────────────────────────────────
{
  const roomCh = ch("ch-room");
  const room = { id: "room-1", spaceId: "s", name: "R", creatorId: FOUNDER, memberIds: [ME, FOUNDER], channels: [roomCh], createdAt: iso(NOW - 60000) };
  const kept = { id: "room-2", spaceId: "s", name: "K", creatorId: FOUNDER, memberIds: [ME, FOUNDER], channels: [ch("ch-kept")], createdAt: iso(NOW - 60000) };
  const r = channelsRemovedBySync({
    ...base, localChannels: [], localRooms: [room, kept], incomingChannels: [], incomingRooms: [kept],
  });
  ok(r.roomIds.length === 1 && r.roomIds[0] === "room-1", "7a a room missing from an authoritative sync counts as deleted");
  ok(r.channelIds.includes("ch-room") && !r.channelIds.includes("ch-kept"), "7b its channels go with it, the other room's stay");
  ok(channelsRemovedBySync({ ...base, localChannels: [], localRooms: [room], incomingChannels: [], incomingRooms: [], roomsAuthoritative: false }).roomIds.length === 0,
    "7c rooms: not authoritative → nothing");
  const hidden = { ...room, id: "room-hidden", memberIds: [FOUNDER], orgVisibility: "room_members" };
  const r2 = channelsRemovedBySync({ ...base, localChannels: [], localRooms: [hidden], incomingChannels: [], incomingRooms: [] });
  ok(r2.roomIds.length === 0, "7d a room the sender would not send me is kept");
}

{
  const gone = ch("ch-room-gone");
  const stays = ch("ch-room-stays");
  const hiddenCh = ch("ch-room-admin", { readRoles: ["admin"] });
  const late = ch("ch-room-late", { createdAt: iso(NOW - 1000) });
  const mk = (channels) => ({ id: "room-3", spaceId: "s", name: "S", creatorId: FOUNDER, memberIds: [ME, FOUNDER], channels, createdAt: iso(NOW - 60000) });
  const args = { ...base, localChannels: [], localRooms: [mk([gone, stays, hiddenCh, late])], incomingChannels: [], incomingRooms: [mk([stays])] };
  const r = channelsRemovedBySync(args);
  ok(r.roomIds.length === 0, "8a the room itself stays");
  ok(r.channelIds.length === 1 && r.channelIds[0] === "ch-room-gone", "8b only the channel deleted inside it counts as deleted");
  ok(channelsRemovedBySync({ ...args, roomsAuthoritative: false }).channelIds.length === 0, "8c room list not authoritative → nothing");
  ok(channelsRemovedBySync({ ...args, incomingRooms: [{ ...mk([stays]), channels: undefined }] }).channelIds.length === 0,
    "8d incoming room without a channel list → nothing");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
