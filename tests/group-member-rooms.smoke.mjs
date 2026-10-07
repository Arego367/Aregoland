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
//   4  the start reads the same rule.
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
const scope = {
  connectsCancelled: false,
  connectsStarted: false,
  identity: { deviceId: ME },
  loadIdentity: () => ({ deviceId: ME }),
  groupMemberRoomIds,
  manager: { connect: (r) => connected.push(r) },
};
const handler = watch.node ? drive(watch.text, scope, { name: "src/app/components/BackgroundPiece.tsx" }).value : () => {};
const stop = G.subscribeGroupMembersChanged(handler);

G.saveGroupMeta(meta(GID2));
G.saveGroupMembers(GID2, members);
ok(connected.length === 0, "3 before the start connections ran, the watch connects nothing (the start covers it)");

scope.connectsStarted = true;
G.saveGroupMembers(GID2, members.slice(0, 2));
G.saveGroupMembers(GID2, members);
ok(connected.includes(`${B}:${ME}`) && connected.includes(`${C}:${ME}`),
  `2 saving the members of a group connects the room to each other member (${JSON.stringify([...new Set(connected)])})`);
ok(!connected.some((r) => r === `${ME}:${ME}` || !r.includes(":")), "2 … never a room with myself");

connected.length = 0;
scope.connectsCancelled = true;
G.saveGroupMembers(GID2, members.slice(0, 2));
ok(connected.length === 0, "3 after the cleanup it connects nothing");
stop();

// ── 4. the start reads the same rule ─────────────────────────────────────────
const bg = code("src/app/components/BackgroundPiece.tsx");
ok(/roomIds\.push\(\.\.\.groupMemberRoomIds\(chat\.roomId, me\.deviceId\)\)/.test(bg),
  "4 the cold start opens the group rooms through groupMemberRoomIds too");

console.log(failed ? `\n${failed} failed` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
