// A test picture sent before the line stands waits for it (3716).
//
// THE FINDING. media.pictures on the iPhone (elternteil → freund) red with
// „freund hat 0 von 3 Bildern bestätigt": the scenario ran one second after a
// page start, before the pair room stood. Every picture scenario that started
// within 5 s of a page start was red (12 of 12 on 23.10). `sendTestPicture`
// sent a Blob without `mediaId` — `fanOutFile` cannot park that, so the
// picture that found no line was dropped, never resent, and the receipt could
// never come. The app itself never sends that way: the picker hands a
// `mediaId`, the camera a base64 string.
//
// WHAT THIS RUN PINS. `sendTestPicture` towards a peer whose line is down:
// the picture lies in the file resend queue, with its bytes and its name.
// 4108: a red receipt says whether the picture itself arrived — still in that
// queue it did not, gone from it (the partner acknowledged it) it did.
// 4121: still parked, it names the line's state and the resends without receipt.
//
// Run: npx tsx tests/testmode-picture-parked.smoke.mjs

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
const { loadPendingFiles, removePendingFiles } = await import("../src/app/lib/chats.ts");
const { offerTestBridge } = await import("../src/app/lib/test-app.ts");
const { pictureArrivalNote, sendTestPicture } = await import("../src/app/lib/testmode/peer.ts");
const { testFileName, TEST_PNG_B64 } = await import("../src/app/lib/testmode/test-text.ts");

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
const identity = {
  deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
};
store.set("aregoland_identity", JSON.stringify(identity));
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: peer.deviceId, displayName: "B", addedAt: "2026-01-01T00:00:00.000Z" },
]));
const roomId = deriveRoomId(me.deviceId, peer.deviceId);

const tries = [];
const manager = {
  ensureFreshConnection: () => {},
  peerSupportsDelivery: () => true,
  peerMayAcknowledgeFile: () => true,
  // The page has just started: the pair room does not stand yet.
  sendFile: async (_room, data, name) => { tries.push({ data, name }); return false; },
  getStatus: () => "connecting",
};
offerTestBridge({ manager, identity, calls: {} });

console.log("── a test picture while the line is down ──");
const name = testFileName("media.pictures", "abc123");
await sendTestPicture(peer.deviceId, name);
ok(tries.length === 1, `precondition: the send was tried (${tries.length}×)`);
const parked = await loadPendingFiles(roomId);
const entry = parked.find((p) => p.fileName === name);
ok(!!entry, `the picture lies in the resend queue (${parked.length} entries) [core]`);
ok(entry?.fileData === TEST_PNG_B64 || !!entry?.mediaId, "the entry carries what a resend needs — the bytes or their media reference");

console.log("── 4108: what a red receipt says about the picture ──");
const lying = await pictureArrivalNote(peer.deviceId, [name]);
ok(/nicht an/.test(lying), `still parked: it did not arrive („${lying}") [core]`);
// 4121: the parked picture names the line's state and how often it was resent.
ok(/\(Leitung: connecting, 0× nachgesendet ohne Quittung\)$/.test(lying), `it names the line and the resends („${lying}") [core]`);
const other = testFileName("media.pictures", "zzz999");
const some = await pictureArrivalNote(peer.deviceId, [name, other]);
ok(/^; 1 von 2 Bildern kamen dort nicht an/.test(some), `of two, the parked one is counted („${some}")`);
await removePendingFiles(roomId, [entry.msgId]);
const gone = await pictureArrivalNote(peer.deviceId, [name]);
ok(/kam dort an, nur die Antwort fehlt/.test(gone), `acknowledged: it arrived, only the answer is missing („${gone}") [core]`);

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
