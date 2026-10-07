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

const { channelsRemovedBySync, listDeletionGate, syncLeavesDeletionsOpen } = await import("../src/app/lib/spaces-domain.ts");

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


// ── 9) 2957bk: the member who was offline (check 6:P10) ─────────────────────
// C was at house version 5. The founder deleted a channel (version 6). C came
// back online and heard B (plain member, may not change channels) FIRST: B's
// sync moved C's house version to 6. Then the founder's sync (version 6, with
// the deletion) arrived — "not newer than 6", so the deletion was never read
// and C kept the channel. Starting in exactly that state:
{
  // C's earlier founder sync recorded the floor 5.
  let seen = listDeletionGate({ seen: undefined, localVersion: 4, incomingVersion: 5, mayChannels: true, mayRooms: true }).seen;
  ok(seen?.channels === 5 && seen?.rooms === 5, "9a an authorised sync records its version per list");
  // B's sync: version 6, not authorised for the lists.
  const fromB = listDeletionGate({ seen, localVersion: 5, incomingVersion: 6, mayChannels: false, mayRooms: false });
  ok(!fromB.channels && !fromB.rooms, "9b a plain member's sync deletes nothing");
  ok(fromB.seen?.channels === 5 && fromB.seen?.rooms === 5, "9c and does not move the floor");
  seen = fromB.seen;
  // Founder's sync: version 6 — the house version is already 6 now.
  const fromFounder = listDeletionGate({ seen, localVersion: 6, incomingVersion: 6, mayChannels: true, mayRooms: true });
  ok(fromFounder.channels && fromFounder.rooms, "9d the founder's sync with the deletion still counts (6 > floor 5)");
  ok(fromFounder.seen?.channels === 6, "9e the floor moves to 6");
  const again = listDeletionGate({ seen: fromFounder.seen, localVersion: 6, incomingVersion: 6, mayChannels: true, mayRooms: true });
  ok(!again.channels && !again.rooms, "9f the same state once more says nothing about deletions");
  const stale = listDeletionGate({ seen: fromFounder.seen, localVersion: 6, incomingVersion: 5, mayChannels: true, mayRooms: true });
  ok(!stale.channels && stale.seen?.channels === 6, "9g an older authorised state deletes nothing and keeps the floor");
  // End to end with the founder's payload: the channel is gone for C.
  const r = channelsRemovedBySync({ ...base, localChannels: [ch("ch-pruef"), ch("ch-global")], incomingChannels: [ch("ch-global")], channelsAuthoritative: fromFounder.channels });
  ok(r.channelIds.length === 1 && r.channelIds[0] === "ch-pruef", "9h so C drops „Prüf-Kanal“ and keeps the other chat");
  // Houses from before 2957bk (no floor yet): the house version is the floor, as before.
  const legacy = listDeletionGate({ seen: undefined, localVersion: 6, incomingVersion: 7, mayChannels: true, mayRooms: false });
  ok(legacy.channels && !legacy.rooms && legacy.seen?.channels === 7 && legacy.seen?.rooms === undefined, "9i without a floor the house version decides, and the floor starts");
  ok(!listDeletionGate({ seen: undefined, localVersion: null, incomingVersion: 3, mayChannels: true, mayRooms: true }).channels,
    "9j a house new to this device deletes nothing on its first sync");
  ok(!listDeletionGate({ seen, localVersion: 6, incomingVersion: undefined, mayChannels: true, mayRooms: true }).channels,
    "9k a sync without a version deletes nothing");
}

// ── 10) wiring: the receive path uses the per-list floor ─────────────────────
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  ok(/const listGate2957 = listDeletionGate\(\{\s*seen: local2945\?\.listAuthorityVersion,/.test(src), "10a the gate reads the stored floor");
  ok(/channelsAuthoritative: listGate2957\.channels,\s*roomsAuthoritative: listGate2957\.rooms,/.test(src), "10b deletion is read only through the gate");
  ok(/listAuthorityVersion: listGate2957\.seen/.test(src), "10c the new floor is stored with the house");
  const dom = readFileSync(new URL("../src/app/lib/spaces-domain.ts", import.meta.url), "utf8");
  const payload = dom.slice(dom.indexOf("export function buildSyncPayload"), dom.indexOf("export function buildSyncPayload") + 12000);
  ok(!/listAuthorityVersion/.test(payload), "10d the floor never travels in the sync");
}


// ── 11) 2957am: deleting a chat asks first ──────────────────────────────────
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  ok(!/onClick=\{\(\) => handleDeleteChannel\(/.test(src), "11a the trash button no longer deletes on one tap");
  ok(/onClick=\{\(\) => setConfirmDeleteChannelId\(ch\.id\)\}/.test(src), "11b it opens the question");
  ok(/open=\{confirmDeleteChannelId === ch\.id\}[\s\S]{0,400}title=\{t\('spaces\.chatDeleteConfirmTitle', \{ name: ch\.name \}\)\}[\s\S]{0,400}onConfirm=\{\(\) => \{\s*setConfirmDeleteChannelId\(null\);\s*handleDeleteChannel\(ch\.id\);/.test(src),
    "11c only confirming deletes");
  const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
  ok(de.spaces.chatDeleteConfirmTitle === "Chat „{{name}}“ löschen?" && /bei allen Mitgliedern/.test(de.spaces.chatDeleteConfirmBody), "11d the German texts stand");
}


// ── 12) 2957bu: the member's newer sync must not make C look up to date ─────
// C came back online and heard B first. B (no channel right) already lacks
// „Prüf-Kanal“. If C stored B's version, C's probe showed no gap and the
// founder never sent the deletion — C kept the chat ~2.5 min (check dev:P1).
{
  const args = { ...base, localChannels: [ch("ch-pruef"), ch("ch-global")], incomingChannels: [ch("ch-global")] };
  ok(syncLeavesDeletionsOpen({ ...args, mayChannels: false, mayRooms: false, strictlyNewer: true }),
    "12a B's newer sync without the chat C holds: keep C's version");
  ok(!syncLeavesDeletionsOpen({ ...args, mayChannels: true, mayRooms: true, strictlyNewer: true }),
    "12b the founder's sync (deletion applied) stores its version");
  ok(!syncLeavesDeletionsOpen({ ...args, mayChannels: false, mayRooms: false, strictlyNewer: false }),
    "12c a not-newer sync changes nothing either way");
  ok(!syncLeavesDeletionsOpen({ ...base, localChannels: [ch("ch-global")], incomingChannels: [ch("ch-global")], mayChannels: false, mayRooms: false, strictlyNewer: true }),
    "12d nothing missing: a member's newer sync stores its version as before");
  ok(!syncLeavesDeletionsOpen({ ...args, incomingMembers: [], mayChannels: false, mayRooms: false, strictlyNewer: true }),
    "12e a guest payload (I am not in its roster) says nothing about deletions");
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  ok(/if \(versionIn2945 && !holdVersion2957\) \{\s*SpaceVersionStore\.set\(/.test(src), "12f the listener keeps the version when the helper says so");
}

// ── 13) 3004: a channel the sender never showed here is not deleted ─────────
// Admin A creates „ch-new“ (createdAt t1). The founder, who never received it,
// edits something at t2 > t1 and his counter runs ahead of A's. His sync lacks
// „ch-new“ and passes every guard above — but it never KNEW the channel. Only
// an id this sender showed before counts as deleted.
{
  const { removalsKnownToSender, recordListKnownBy, listIdsOf } = await import("../src/app/lib/space-list-known-by.ts");
  const concurrent = ch("ch-new");
  const args = { ...base, localChannels: [general, deleted, concurrent], incomingChannels: [general] };
  const raw = channelsRemovedBySync(args);
  ok(raw.channelIds.includes("ch-new") && raw.channelIds.includes("ch-deleted"), "13a the plain guards take both for deleted");
  const knownBy = { [FOUNDER]: ["ch-general", "ch-deleted"] };
  const r = removalsKnownToSender(raw, knownBy, FOUNDER, []);
  ok(r.channelIds.includes("ch-deleted"), "13b the channel the founder showed before and now lacks → deleted");
  ok(!r.channelIds.includes("ch-new"), "13c the channel he never showed (concurrent) → kept, not purged");
  ok(removalsKnownToSender(raw, undefined, FOUNDER, []).channelIds.length === 0, "13d no record yet → nothing deleted");
  ok(removalsKnownToSender(raw, knownBy, "AC-FOUNDER-PC", []).channelIds.length === 0, "13e another device of the founder does not speak for this one");
  // Rooms: a known room takes its channels along, an unknown one stays.
  const roomCh = ch("ch-in-room");
  const rooms = [{ id: "room-known", channels: [roomCh] }, { id: "room-new", channels: [ch("ch-in-new")] }];
  const rr = removalsKnownToSender({ channelIds: ["ch-in-room", "ch-in-new"], roomIds: ["room-known", "room-new"] }, { [FOUNDER]: ["room-known"] }, FOUNDER, rooms);
  ok(rr.roomIds.join() === "room-known" && rr.channelIds.join() === "ch-in-room", "13f a known room goes with its channels, an unknown one stays");
  // The record: grows with what an authorised sender shows, cut to what the house holds.
  const held = new Set(["ch-general", "ch-new"]);
  const rec = recordListKnownBy(knownBy, FOUNDER, true, listIdsOf([general, concurrent], []), held);
  ok(rec[FOUNDER].sort().join() === "ch-general,ch-new", "13g the record learns the shown ids and drops the deleted one");
  ok(recordListKnownBy(undefined, ME, false, listIdsOf([general], []), held) === undefined, "13h a sender without the list right is not recorded");
  ok(listIdsOf([general], [{ id: "r", channels: [roomCh] }]).has("ch-in-room"), "13i room channels count as shown");
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  ok(/removalsKnownToSender\(channelsRemovedBySync\(\{/.test(src) && /\}\), local2945\?\.listKnownBy, sender2945,/.test(src), "13j the listener filters the removals by the record");
  ok(/recordListKnownBy\(\s*local2945\?\.listKnownBy,\s*sender2945,/.test(src), "13k the listener keeps the record with the house");
  const dom = readFileSync(new URL("../src/app/lib/spaces-domain.ts", import.meta.url), "utf8");
  const payload = dom.slice(dom.indexOf("export function buildSyncPayload"), dom.indexOf("export function buildSyncPayload") + 12000);
  ok(!/listKnownBy/.test(payload), "13l the record never travels in the sync");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
