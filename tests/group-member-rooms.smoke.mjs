// 2943dp — a group's pair rooms open while the app runs, not only at start.
//
// Seen on dev (7357f673, 2 of 2 runs): A creates a group with B and C, who
// are no contacts of each other. B's and C's group messages to each other did
// not arrive within 150 s and came only after both reloaded: the pair room
// B↔C, over which each `group_msg` goes, was opened only by the cold start
// (`BackgroundPiece`, per group chat). Now one rule says which rooms a group
// needs (`groupMemberRoomIds`), and a watch on the group members opens them
// the moment the group arrives or grows.
//
//   1  the rule: one room per other member, sorted pair ids, not my own, none
//      twice; none for a group whose membership ended here, none for an id
//      that is no group id;
//   2  the watch (cut out of BackgroundPiece, driven on the REAL event): saving
//      the members of a new group connects the room to each other member;
//   3  … not before the start connections ran (502a: no connect before the
//      Signal setup — the start covers it), and not after the cleanup;
//   4  the start reads the same rule;
//   5  (2943dr) the watch spreads its joins like the start (`staggerConnects`):
//      a big group connects its first room at once and the rest within the
//      stagger window, not all in one go;
//   6  rooms that already stand, or wait in an earlier spread, are not handed
//      over again — a member change of a big group adds only the new room.
//
// Runs as:  npx tsx tests/group-member-rooms.smoke.mjs

import { cut, drive, code } from "./harness/source-reader.mjs";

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (e) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const G = await import("../src/app/lib/menschen-group-members.ts");
const { groupMemberRoomIds } = await import("../src/app/lib/group-member-rooms.ts");
const { staggerConnects, staggerNumbers } = await import("../src/app/lib/connect-stagger.ts");
const CONNECT_STAGGER_WINDOW_MS = staggerNumbers().windowMs;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.error(`FAIL: ${msg}`); } };

const ME = "mmmm00000000me";
const B = "bbbb0000000b";
const C = "cccc0000000c";
const GID = `group-g${"1".repeat(48)}`;
const GID2 = `group-g${"2".repeat(48)}`;
ok(G.isGroupId(GID), "stage: the test ids are group ids");
const meta = (id, extra = {}) => ({ id, name: id, createdAt: new Date().toISOString(), ...extra });
const members = [
  { deviceId: ME, displayName: "Me", role: "owner" },
  { deviceId: B, displayName: "B", role: "member" },
  { deviceId: C, displayName: "C", role: "member" },
  { deviceId: C, displayName: "C again", role: "member" },
];

// ── 1. the rule ──────────────────────────────────────────────────────────────
G.saveGroupMeta(meta(GID));
G.saveGroupMembers(GID, members);
const rooms = groupMemberRoomIds(GID, ME);
ok(JSON.stringify(rooms) === JSON.stringify([`${B}:${ME}`, `${C}:${ME}`]),
  `1 one sorted pair room per other member, none twice, not my own (${JSON.stringify(rooms)})`);
G.saveGroupMeta(meta(GID, { membershipEndedAt: new Date().toISOString() }));
ok(groupMemberRoomIds(GID, ME).length === 0, "1 none for a group whose membership ended here");
ok(groupMemberRoomIds("not-a-group", ME).length === 0, "1 none for an id that is no group id");

// ── 2./3. the watch, driven on the real event ────────────────────────────────
const watch = cut("src/app/components/BackgroundPiece.tsx", { callArg: "subscribeGroupMembersChanged" });
ok(!!watch.node, "stage: the group-members watch is cut out of BackgroundPiece");
const connected = [];
const standing = new Set();
const scope = {
  connectsCancelled: false,
  connectsStarted: false,
  identity: { deviceId: ME },
  loadIdentity: () => ({ deviceId: ME }),
  // 3301 (H5c): the rooms of the identity the group knows — here the page.
  kreisDeviceId: () => ME,
  groupMemberRoomIds,
  staggerConnects,
  watchStaggers: [],
  watchQueued: new Set(),
  manager: { connect: (r) => { connected.push(r); standing.add(r); }, hasConnection: (r) => standing.has(r) },
};
const deriveRoom = (a, b) => [a, b].sort().join(":");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const handler = watch.node ? drive(watch.text, scope, { name: "src/app/components/BackgroundPiece.tsx" }).value : () => {};
const stop = G.subscribeGroupMembersChanged(handler);

G.saveGroupMeta(meta(GID2));
G.saveGroupMembers(GID2, members);
ok(connected.length === 0, "3 before the start connections ran, the watch connects nothing (the start covers it)");

scope.connectsStarted = true;
G.saveGroupMembers(GID2, members.slice(0, 2));
G.saveGroupMembers(GID2, members);
await sleep(CONNECT_STAGGER_WINDOW_MS + 300);
ok(connected.includes(`${B}:${ME}`) && connected.includes(`${C}:${ME}`),
  `2 saving the members of a group connects the room to each other member (${JSON.stringify([...new Set(connected)])})`);
ok(!connected.some((r) => r === `${ME}:${ME}` || !r.includes(":")), "2 … never a room with myself");

// ── 5./6. a big group: spread, and nothing handed over twice ───────────────
{
  connected.length = 0;
  const GID3 = `group-g${"3".repeat(48)}`;
  const big = [{ deviceId: ME, displayName: "Me", role: "owner" }];
  for (let i = 0; i < 40; i++) big.push({ deviceId: `m${String(i).padStart(11, "0")}`, displayName: `M${i}`, role: "member" });
  G.saveGroupMeta(meta(GID3));
  G.saveGroupMembers(GID3, big);
  ok(connected.length === 1, `5 a group of 40 others: one room at once, not all (${connected.length})`);
  G.saveGroupMembers(GID3, big); // a member change while the spread still runs
  await sleep(CONNECT_STAGGER_WINDOW_MS + 300);
  ok(connected.length === 40 && new Set(connected).size === 40,
    `5/6 … all 40 within the stagger window, none twice (${connected.length}, ${new Set(connected).size} distinct)`);
  ok(scope.watchStaggers.length === 0, `5 a spent spread leaves the cleanup list (${scope.watchStaggers.length})`);
  connected.length = 0;
  big.push({ deviceId: "n00000000041", displayName: "New", role: "member" });
  G.saveGroupMembers(GID3, big);
  ok(connected.length === 1 && connected[0] === deriveRoom(ME, "n00000000041"),
    `6 a new member: only that one room is handed over (${JSON.stringify(connected)})`);
}

connected.length = 0;
scope.connectsCancelled = true;
G.saveGroupMembers(GID2, members.slice(0, 2));
ok(connected.length === 0, "3 after the cleanup it connects nothing");
stop();

// ── 4. the start reads the same rule ─────────────────────────────────────────
const bg = code("src/app/components/BackgroundPiece.tsx");
ok(/roomIds\.push\(\.\.\.groupMemberRoomIds\(chat\.roomId, self\)\)/.test(bg) && /const self = kreisDeviceId\(chat\.roomId\)/.test(bg),
  "4 the cold start opens the group rooms through groupMemberRoomIds too");

console.log(failed ? `\n${failed} failed` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
