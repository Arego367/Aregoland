// A file that could not be parked still awaits its receipt (3435l).
//
// THE FINDING. Mac → iPhone in the filehost run: both files arrived, 0 of 2
// got a receipt, and the Mac's probe said „diese Gegenseite quittiert diese
// Sorte nicht (ältere Fassung)" about an iPhone on the same build. The Mac's
// media store had refused the files, so they went out as a Blob without
// `mediaId`, nothing could be parked — and `fanOutFile` answered the door's
// question „does this TARGET acknowledge?" with `!!queued && …`. Whether
// something is parked is not a property of the target.
//
// WHAT THIS RUN PINS. `fanOutFile` with a Blob and no `mediaId`, towards a
// peer whose line says it acknowledges: the door must treat it as receipt-
// clearing — the send history is booked (`note`, only for an acknowledging
// target) and the throttle marker is set. Counter-check: the same send towards
// a peer that does NOT acknowledge books nothing.
//
// Run: npx tsx tests/file-receipt-unparked.smoke.mjs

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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { fanOutFile } = await import("../src/app/lib/message-fanout.ts");
const { wasRecentlySent, packetKey } = await import("../src/app/lib/contact-delivery.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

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

async function sendUnparked(peerAcknowledges, msgId) {
  const sent = [];
  const manager = {
    ensureFreshConnection: () => {},
    peerSupportsDelivery: () => peerAcknowledges,
    peerMayAcknowledgeFile: () => peerAcknowledges,
    sendFile: async (_room, _data, name) => { sent.push(name); return true; },
  };
  // A Blob and no mediaId: the media store refused it, nothing can be parked.
  const res = await fanOutFile(manager, me.deviceId, peer.deviceId, new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "x.png", "image/png", msgId, waker);
  return { sent, res };
}

console.log("── file without media reference, peer acknowledges ──");
{
  const { sent, res } = await sendUnparked(true, "m-3435-yes");
  ok(sent.length === 1, `precondition: the file went out (${sent.length}× sendFile)`);
  ok(res.delivered === true, "precondition: the send counts as delivered");
  ok(wasRecentlySent(packetKey(roomId, "file", "m-3435-yes")),
    "the door treats the acknowledging peer as receipt-clearing although nothing was parked");
}

console.log("── counter-check: peer does not acknowledge ──");
{
  const { sent } = await sendUnparked(false, "m-3435-no");
  ok(sent.length === 1, "precondition: the file went out");
  ok(!wasRecentlySent(packetKey(roomId, "file", "m-3435-no")),
    "towards a peer without receipts nothing is booked");
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
