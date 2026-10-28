// A file sent before the peer introduced itself waits for its receipt (3993).
//
// THE FINDING. media.pictures on the Windows app (freund → grosseltern) red
// with „grosseltern hat 1 von 3 Bildern bestätigt": both pages had just
// reloaded for a new dev build, the scenario ran one second after freund's
// page start. A fresh line is open and encrypted a moment before the peer's
// introduction is read — and until then `peerSupportsDelivery` says no. The
// door took that as „old client, never acknowledges files": the entry was
// cleared the moment the channel took the bytes, no receipt was awaited, and
// a picture lost on that young line was never sent again. A text has no such
// gap (its row is always receipt-cleared).
//
// WHAT THIS RUN PINS. `peerMayAcknowledgeFile` — yes when the peer said so or
// has not introduced itself yet, no only after an introduction without the
// capability. And `fanOutFile` towards a not-yet-introduced peer whose line
// takes the bytes: the entry stays in the resend queue. Counter-check: towards
// a peer that introduced itself as old, the entry is cleared as before.
//
// Run: npx tsx tests/file-unintroduced-peer.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB({ fail: () => false }).indexedDB;

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const { loadPendingFiles } = await import("../src/app/lib/chats.ts");
const { fanOutFile } = await import("../src/app/lib/message-fanout.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const { TEST_PNG_B64 } = await import("../src/app/lib/testmode/test-text.ts");

let failed = 0;
function ok(cond, what) {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${what}`);
  if (!cond) failed++;
}

async function newDevice() {
  const kp = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

const me = await newDevice();
const peer = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: peer.deviceId, displayName: "B", addedAt: "2026-01-01T00:00:00.000Z" },
]));
const roomId = deriveRoomId(me.deviceId, peer.deviceId);
const waker = { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: me.privateKeyJwk } };

/** The manager's own two answers, read off a line whose introduction said `capable` (undefined = not yet). */
function lineWith(capable) {
  const self = { conns: new Map([[roomId, { peerDeliveryCapable: capable }]]) };
  return {
    peerSupportsDelivery: (r) => P2PManager.prototype.peerSupportsDelivery.call(self, r),
    peerMayAcknowledgeFile: (r) => P2PManager.prototype.peerMayAcknowledgeFile.call(self, r),
  };
}

console.log("── what the line says ──");
ok(lineWith(undefined).peerMayAcknowledgeFile(roomId) === true, "not introduced yet: may acknowledge");
ok(lineWith(true).peerMayAcknowledgeFile(roomId) === true, "introduced with the capability: may acknowledge");
ok(lineWith(false).peerMayAcknowledgeFile(roomId) === false, "introduced without it: an old client");
ok(lineWith(undefined).peerSupportsDelivery(roomId) === false, "precondition: before the introduction the line does not say it acknowledges");

async function sendOnYoungLine(capable, msgId) {
  const sent = [];
  const manager = {
    ensureFreshConnection: () => {},
    ...lineWith(capable),
    // The line is open and takes the bytes.
    sendFile: async (_room, _data, name) => { sent.push(name); return true; },
  };
  await fanOutFile(manager, me.deviceId, peer.deviceId, TEST_PNG_B64, `${msgId}.png`, "image/png", msgId, waker);
  const parked = await loadPendingFiles(roomId);
  return { sent, parked: parked.some((p) => p.msgId === msgId) };
}

console.log("── a picture on a line whose peer has not introduced itself ──");
{
  const { sent, parked } = await sendOnYoungLine(undefined, "m-3993-young");
  ok(sent.length === 1, `precondition: the channel took the picture (${sent.length}× sendFile)`);
  ok(parked, "the picture stays in the resend queue until its receipt [core]");
}

console.log("── counter-check: a peer that introduced itself as old ──");
{
  const { sent, parked } = await sendOnYoungLine(false, "m-3993-old");
  ok(sent.length === 1, "precondition: the channel took the picture");
  ok(!parked, "towards an old client the entry is cleared once the channel took it");
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
