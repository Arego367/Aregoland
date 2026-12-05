// 2957cx — a chat created while the founder was offline reaches the founder.
//
// WHAT WAS BROKEN (check 6:P27, dev adecd402). Prüf-B (custom role with
// „Chats verwalten") creates a chat while founder Prüf-A is offline: B's
// house version goes v → v+1 (member rank). A, still offline, edits the house:
// v → v+1 (founder rank). Online again, B's sync ties at A and loses the
// tie-break (`resolveConflict`: higher role wins); the stale path merged only
// the roster. Every later sync of B carried the version it had taken over from
// A — tie again. A never got the chat (8 minutes, reloads, re-syncs).
//
// WHAT IS MEASURED HERE:
//   1. The tie really goes to the founder (the precondition of the bug).
//   2. `listEntriesNewToDevice` takes the new chat from the not-newer sync, and
//      a new room, and a new channel inside a held room; it moves no field of
//      an entry held here.
//   3. An entry this device DELETED does not come back (`noteListDeleted`),
//      neither as a channel, a room, nor a channel inside a room; the record
//      is bounded and keeps the newest ids.
//   4. Wiring: the stale path of `use-inbox-listener.ts` adds new entries only
//      from a sender with the list right, before the 3004b record, re-shows
//      them; the newer path drops deleted ids and records the ones a sync
//      deleted; SpacesScreen records its own channel / room deletions.
//
//   6. 5922 (6:P10): a not-newer sync from a sender with the list right still
//      applies the ids it NAMES as deleted (a member back online whose version
//      stood level with the founder's kept his deleted chat for minutes).
//
// Runs as:  npx tsx tests/space-list-stale-new.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { resolveConflict } = await import("../src/app/lib/gossip.ts");
const { listEntriesNewToDevice, noteListDeleted, listDeletedSet, withoutDeleted, roomsWithoutDeleted, MAX_LIST_DELETED } = await import("../src/app/lib/space-list-deleted.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const ch = (id, extra = {}) => ({ id, spaceId: "s", name: id, readRoles: ["guest"], writeRoles: ["guest"], createdAt: "2026-10-07T09:03:00.000Z", ...extra });
const room = (id, channels, extra = {}) => ({ id, spaceId: "s", name: id, memberIds: [], channels, createdAt: "2026-10-07T08:00:00.000Z", ...extra });

// ── 1) the tie goes to the founder ───────────────────────────────────────────
{
  const atA = { version: 5, lastChangedBy: "A", lastChangedRole: "founder", lastChangedAt: "2026-10-07T09:06:00.000Z" };
  const fromB = { version: 5, lastChangedBy: "B", lastChangedRole: "Chatwart", lastChangedAt: "2026-10-07T09:03:00.000Z" };
  ok(resolveConflict(atA, fromB) === "reject", "1 B's sync ties at the founder and is rejected — the stale path is where the chat must come in");
}

// ── 2) new entries come in, held ones do not move ────────────────────────────
{
  const localChannels = [ch("global", { name: "Global" })];
  const localRooms = [room("r1", [ch("r1c1")])];
  const res = listEntriesNewToDevice({
    localChannels,
    localRooms,
    incomingChannels: [ch("global", { name: "Umbenannt" }), ch("pruef-neu", { name: "Prüf-Neu" })],
    incomingRooms: [room("r1", [ch("r1c1", { name: "x" }), ch("r1c2")], { name: "anders" }), room("r2", [ch("r2c1")])],
    deleted: new Set(),
  });
  ok(res.added, "2 something was added");
  ok(res.channels.map(c => c.id).join(",") === "global,pruef-neu", "2 the new chat „Prüf-Neu“ is added");
  ok(res.channels[0].name === "Global", "2 a held channel keeps its fields (no stale overwrite)");
  const r1 = res.rooms.find(r => r.id === "r1");
  ok(r1.name === "r1" && r1.channels.map(c => c.id).join(",") === "r1c1,r1c2" && r1.channels[0].name === "r1c1", "2 a held room only gains its new channel");
  ok(res.rooms.some(r => r.id === "r2"), "2 a new room is added");
  const again = listEntriesNewToDevice({ localChannels: res.channels, localRooms: res.rooms, incomingChannels: [ch("pruef-neu")], incomingRooms: [room("r2", [ch("r2c1")])], deleted: new Set() });
  ok(!again.added, "2 a second identical sync adds nothing (the re-show ends)");
}

// ── 3) deleted entries stay deleted ──────────────────────────────────────────
{
  let rec = noteListDeleted(undefined, ["old-chat"]);
  rec = noteListDeleted(rec, ["old-room", "old-room-ch"]);
  const deleted = listDeletedSet(rec);
  const res = listEntriesNewToDevice({
    localChannels: [ch("global")],
    localRooms: [room("r1", [])],
    incomingChannels: [ch("old-chat"), ch("global")],
    incomingRooms: [room("old-room", [ch("old-room-ch")]), room("r1", [ch("old-room-ch")])],
    deleted,
  });
  ok(!res.added && res.channels.length === 1 && res.rooms.length === 1 && res.rooms[0].channels.length === 0, "3 a deleted chat, room or room channel does not come back");
  ok(withoutDeleted([ch("old-chat"), ch("x")], deleted).map(c => c.id).join(",") === "x", "3 the newer path drops deleted channels too");
  ok(roomsWithoutDeleted([room("old-room", []), room("r1", [ch("old-room-ch"), ch("y")])], deleted).map(r => `${r.id}:${r.channels.map(c => c.id)}`).join("|") === "r1:y", "3 … and deleted rooms and room channels");
  let big;
  for (let i = 0; i < MAX_LIST_DELETED + 10; i++) big = noteListDeleted(big, [`id-${i}`]);
  ok(big.length === MAX_LIST_DELETED && big[big.length - 1] === `id-${MAX_LIST_DELETED + 9}` && !big.includes("id-0"), "3 the record is bounded and keeps the newest");
  ok(noteListDeleted(undefined, []) === undefined, "3 no record without ids");
}

// ── 4) wiring ────────────────────────────────────────────────────────────────
{
  const L = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  const S = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  const staleAt = L.indexOf("!SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945))) {");
  const addAt = L.indexOf("listEntriesNewToDevice({", staleAt);
  const recordAt = L.indexOf("const known3004b = recordListKnownBy(", staleAt);
  ok(staleAt > 0 && addAt > staleAt && addAt < recordAt, "4 the stale path adds new entries before the 3004b record");
  const block = L.slice(staleAt, recordAt);
  ok(/if \(localAuth2945 && \(spaceSyncSenderMay\(localAuth2945, 'channels'\) \|\| spaceSyncSenderMay\(localAuth2945, 'rooms'\)\)\)/.test(block), "4 only from a sender with the list right");
  ok(/filterChannelsForRecipient\(withoutDeleted\(/.test(block) && /filterRoomsForRecipient\(roomsWithoutDeleted\(/.test(block), "4 filtered to what this device may see, without deleted ids");
  ok(/if \(gained2957cx && identity\?\.deviceId\)[\s\S]*showGainedList\(spaceId2957cx, myId2957cx, gainedIds2957cx\)/.test(block)
    && /gainedIds2957cx = gainedIdsOf\(/.test(block), "4 what was gained is shown to the members (on the ladder since 4012an, `space-list-gained.smoke.mjs`)");
  ok(/mergeSpaceChannels\(existing\[idx\]\?\.channels, filterChannelsForRecipient\(withoutDeleted\(/.test(L), "4 the newer path drops deleted channels");
  ok(/filterRoomsForRecipient\(roomsWithoutDeleted\(/.test(L.slice(recordAt)), "4 the newer path drops deleted rooms");
  ok(/noteListDeleted\(local2945\?\.listDeletedIds, \[\.\.\.removedRooms2957, \.\.\.removedChannels2957\]\)/.test(L), "4 ids a sync deleted are recorded");
  ok(/listDeletedIds: noteListDeleted\(fresh\.listDeletedIds, \[channelId\]\)/.test(S), "4 SpacesScreen records its own chat deletion");
  ok(/listDeletedIds: noteListDeleted\(fresh\.listDeletedIds, \[\.\.\.toRemove, \.\.\.box\.channelIds\]\)/.test(S), "4 SpacesScreen records its own room deletion");
}

// 5. (4007ap, 6:P27 again) The member who made the chat takes the founder's
//    NEWER state (the founder edited offline). The union keeps the chat here,
//    but the founder still lacks it — so it goes back to the founder, once,
//    and only what the founder may see.
{
  const { listGained, listIdsOf } = await import("../src/app/lib/space-list-known-by.ts");
  const { filterChannelsForRecipient } = await import("../src/app/lib/spaces-domain.ts");
  const A = "dev-founder-4007ap", B = "dev-helfer-4007ap";
  const members = [{ deviceId: A, role: "founder", roles: ["founder"] }, { deviceId: B, role: "Helfer", roles: ["Helfer"] }];
  const c = (id, readRoles) => ({ id, spaceId: "s", name: id, isGlobal: id === "global", readRoles, writeRoles: [], createdAt: "2026-11-01T00:00:00.000Z", unreadCount: 0 });
  const merged = [c("global", []), c("pruef-neu", ["founder", "guest", "Helfer"]), c("nur-helfer", ["Helfer"])];
  const visible = listIdsOf(filterChannelsForRecipient(merged, A, members), []);
  ok(listGained(listIdsOf([c("global", [])], []), visible), "5 the founder's newer sync lacks a chat it may read → it goes back to the founder");
  ok(!visible.has("nur-helfer"), "5 a chat the founder does not read is not counted");
  ok(!listGained(listIdsOf([c("global", []), c("pruef-neu", ["founder"])], []), visible), "5 once the founder's sync carries it, nothing more is sent");
  const L = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  const at = L.indexOf("4007ap (6:P27)");
  const block = at > 0 ? L.slice(at, at + 2600) : "";
  ok(at > 0 && /listGained\(shownBySender, visibleToSender\)/.test(block), "5 wiring: the newer path compares what the sender showed with what it may see");
  ok(/spaceSyncSenderMay\(mineP27, 'channels'\) \|\| spaceSyncSenderMay\(mineP27, 'rooms'\)/.test(block) && /showListToSender\(msg\.space_id, sender2945, identity\.deviceId\)/.test(block),
    "5 wiring: only with the list right, and only to the sender — on the ladder until its sync shows it (4012ad)");
}

// 6. (5922, 6:P10) The founder's answer to a member back online came not
//    newer — its named deletion must count there too.
{
  const { dropNamedDeletions } = await import("../src/app/lib/space-list-deleted.ts");
  const { deletedBySender } = await import("../src/app/lib/space-list-known-by.ts");
  const held = [ch("global"), ch("pruef-drei"), ch("bleibt")];
  const rooms = [room("r-weg", [ch("r-weg-ch")]), room("r-bleibt", [ch("r-ch-weg"), ch("r-ch-bleibt")])];
  const named = deletedBySender({ channelIds: [], roomIds: [] }, ["pruef-drei", "r-weg", "r-ch-weg", "nie-gehalten"], true, true, held, rooms);
  const d = dropNamedDeletions({ localChannels: held, localRooms: rooms, named });
  ok(!!d && d.channels.map((c) => c.id).join() === "global,bleibt", "6 the named chat goes, the others stay");
  ok(!!d && d.rooms.map((r) => r.id).join() === "r-bleibt" && d.rooms[0].channels.map((c) => c.id).join() === "r-ch-bleibt", "6 a named room goes, a named channel leaves its room");
  ok(!!d && ["pruef-drei", "r-ch-weg", "r-weg-ch"].every((id) => d.purge.includes(id)) && !d.purge.includes("bleibt"), "6 the data of the named chats and of the named room's chats is cleared");
  ok(dropNamedDeletions({ localChannels: held, localRooms: rooms, named: { channelIds: [], roomIds: [] } }) === null, "6 nothing named → nothing changes");
  const noRight = deletedBySender({ channelIds: [], roomIds: [] }, ["pruef-drei"], false, false, held, rooms);
  ok(dropNamedDeletions({ localChannels: held, localRooms: rooms, named: noRight }) === null, "6 a sender without the list right deletes nothing");
  const L = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  const staleAt = L.indexOf("!SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945))) {");
  const newerAt = L.indexOf("const localVersion2957 = ", staleAt);
  const stale = L.slice(staleAt, newerAt);
  ok(/deletedBySender\(\s*\{ channelIds: \[\], roomIds: \[\] \}, \(msg as any\)\.listDeletedIds,/.test(stale)
    && /const drop5922 = dropNamedDeletions\(\{ localChannels: local\.channels/.test(stale) && /if \(drop5922\) \{[\s\S]*existing\[idx\] = next5922;/.test(stale) && /noteListDeleted\(local\.listDeletedIds, \[\.\.\.named5922\.roomIds, \.\.\.named5922\.channelIds\]\)/.test(stale)
    && /purgeChannelData\(channelId\)/.test(stale), "6 wiring: the stale path applies, records and clears the named deletions");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
