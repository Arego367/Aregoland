// 3510cf — an own channel key rotates when a device that holds it stops
// reading the channel (src/app/lib/sender-key-distribution.ts,
// sender-key-reader-watch.ts).
//
// The case: a member's device is removed from its account. The member's
// renewed device proof arrives by sync, its list is one device shorter — and
// before, nothing on this device rotated: the removed device kept reading
// every new message written with the key it held. Measured:
//   1. a key remembers whom it went to (`sharedWith`)
//   2. the same readers → nothing rotates, nothing is sent
//   3. one device gone from the member's list → that channel's key rotates,
//      a channel the device never got a key for does not
//   4. right after, nothing rotates again
//   5. a key from before the list existed takes the current readers as its
//      list, without rotating
//   6. a reader lost by a role change that arrived from elsewhere rotates too
//   7. the watch finds it in the stored houses (house and room channels) and
//      is started with the app (BackgroundPiece)
//
// Run: `npx tsx tests/sender-key-reader-left.smoke.mjs`.

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
// No relay here: every share fails and is skipped — the rotation itself is
// what is measured (a fresh key stored, its list empty).
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB();
// The fake store cannot hold a Signal store: every send fails and says so — expected here.
console.warn = () => {};

const { getOrCreateOwnSenderKey, rotateOwnSenderKeysWhereReadersLeft } = await import("../src/app/lib/sender-key-distribution.ts");
const { loadOwnSenderKey, noteOwnSenderKeyShared, saveOwnSenderKey } = await import("../src/app/lib/sender-keys.ts");
const { rotateSenderKeysOfLeftReaders } = await import("../src/app/lib/sender-key-reader-watch.ts");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };

const ME = "dev-me";
const P = "dev-member";
const P2 = "dev-member-phone";
const SPACE = "space-3510cf";
const members = (pDevices, pRole = "admin") => [
  { deviceId: ME, role: "founder" },
  { deviceId: P, role: pRole, memberDevices: { devices: pDevices.map((deviceId) => ({ deviceId })) } },
];
const OPEN = { id: "ch-open", isGlobal: true };
const ADMINS = { id: "ch-admins", readRoles: ["founder", "admin"] };
const QUIET = { id: "ch-quiet", isGlobal: true };
const run = (ms, channels = [OPEN, ADMINS, QUIET]) =>
  rotateOwnSenderKeysWhereReadersLeft({ myDeviceId: ME, spaceId: SPACE, channels, members: ms });

console.log("1. a key remembers whom it went to");
const open0 = getOrCreateOwnSenderKey(OPEN.id);
const admins0 = getOrCreateOwnSenderKey(ADMINS.id);
const quiet0 = getOrCreateOwnSenderKey(QUIET.id);
expect(Array.isArray(open0.sharedWith) && open0.sharedWith.length === 0, "a new key starts with an empty list");
noteOwnSenderKeyShared(OPEN.id, open0.keyBase64, [P, P2]);
noteOwnSenderKeyShared(ADMINS.id, admins0.keyBase64, [P, P2]);
noteOwnSenderKeyShared(QUIET.id, quiet0.keyBase64, [P]);
expect(loadOwnSenderKey(OPEN.id).sharedWith.join() === [P, P2].sort().join(), "the delivered devices are noted");
noteOwnSenderKeyShared(OPEN.id, "an-older-key", ["dev-stranger"]);
expect(!loadOwnSenderKey(OPEN.id).sharedWith.includes("dev-stranger"), "a share of a replaced key is not noted on the current one");

console.log("2. the same readers");
expect((await run(members([P2]))).length === 0, "nothing rotates");
expect(loadOwnSenderKey(OPEN.id).keyBase64 === open0.keyBase64, "the key stays");

console.log("3. the member's phone leaves its device list");
const rotated = await run(members([]));
expect(rotated.includes(OPEN.id) && rotated.includes(ADMINS.id), `the channels whose key the phone held rotate [core] ${JSON.stringify(rotated)}`);
expect(!rotated.includes(QUIET.id), "a channel whose key never went to the phone does not");
const open1 = loadOwnSenderKey(OPEN.id);
expect(open1.keyBase64 !== open0.keyBase64, "a fresh key is stored");
expect(Array.isArray(open1.sharedWith) && !open1.sharedWith.includes(P2), "the phone is not on the fresh key's list");
expect(loadOwnSenderKey(QUIET.id).keyBase64 === quiet0.keyBase64, "the untouched channel keeps its key");

console.log("4. right after");
expect((await run(members([]))).length === 0, "nothing rotates again");

console.log("5. a key from before the list");
const legacy = { channelId: "ch-legacy", keyBase64: "bGVnYWN5LWtleS1ieXRlcy0wMDAwMDAwMDAwMDAwMDA=", generatedAt: "2026-01-01T00:00:00.000Z" };
saveOwnSenderKey(legacy);
expect((await run(members([P2]), [{ id: "ch-legacy", isGlobal: true }])).length === 0, "does not rotate");
expect(loadOwnSenderKey("ch-legacy").sharedWith.join() === [P, P2].sort().join(), "takes the current readers as its list (without me)");
expect((await run(members([]), [{ id: "ch-legacy", isGlobal: true }])).length === 1, "and a later leave rotates it");

console.log("6. a role change that arrived from elsewhere");
const admins1 = loadOwnSenderKey(ADMINS.id);
noteOwnSenderKeyShared(ADMINS.id, admins1.keyBase64, [P]);
expect((await run(members([], "guest"), [ADMINS])).length === 1, "the member no longer reads the admin channel → its key rotates");

console.log("7. the watch over the stored houses");
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, publicKeyJwk: { kty: "EC" }, privateKeyJwk: { kty: "EC" }, keyType: "jwk", displayName: "Ich", createdAt: "2026-01-01T00:00:00.000Z" }));
const ROOM_CH = { id: "ch-room", isGlobal: true };
const roomKey = getOrCreateOwnSenderKey(ROOM_CH.id);
noteOwnSenderKeyShared(ROOM_CH.id, roomKey.keyBase64, [P, P2]);
const houseKey = loadOwnSenderKey(QUIET.id);
noteOwnSenderKeyShared(QUIET.id, houseKey.keyBase64, [P2]);
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, founderId: ME, name: "Haus", members: members([]), channels: [QUIET], rooms: [{ id: "room-1", channels: [ROOM_CH] }],
}]));
const swept = await rotateSenderKeysOfLeftReaders();
expect(swept.includes(`${SPACE}/${QUIET.id}`) && swept.includes(`${SPACE}/${ROOM_CH.id}`), `house and room channel rotate [core] ${JSON.stringify(swept)}`);
expect((await rotateSenderKeysOfLeftReaders()).length === 0, "a second pass rotates nothing");
const bg = readFileSync(new URL("../src/app/components/BackgroundPiece.tsx", import.meta.url), "utf8");
expect(/runInit\(\(\) => initSenderKeyReaderWatch\(\)\)/.test(bg), "the watch starts with the app");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
