// 3004 (L3) — the first group attachment from a member's SECOND device is
// admitted when the kinship proof that binds it to the member rides in that
// same `attachment_start`.
//
// The head of an attachment is admitted on the sender's account binding
// (`attachmentAdmitCb`, in the app `attachmentSenderAdmitted` →
// `isSenderAccountProven`). A member's second device stands in no member list;
// only its group actor proof (`_ka`) binds it to the member entry, and that
// binding lives in memory only. The start frame used to be admitted BEFORE its
// proof was absorbed — the head was refused, every chunk dropped, and after
// each restart again.
//
// Measured on a real P2PManager: its real data-channel handler (`bindChannel`
// → `enqueueRx` → `handleFrame`) gets the start frame and the chunk frames as
// they leave Anna's tablet (stamped by the real `groupPacketJson`); only the
// decrypt is stood in for. The admit callback is the app's membership rule on
// the real `isSenderAccountProven`.
//   1. With Anna's valid proof in the start frame: the attachment is filed.
//   2. Without a proof: refused, no buffer, nothing filed.
//   3. With a forged proof (signature changed): refused just the same — the
//      proof is still verified, and one that fails records nothing.
//
// Runs as:  npx tsx tests/attachment-admit-proof.smoke.mjs

const worlds = { annaTablet: new Map(), ben: new Map() };
let cur = worlds.annaTablet;
const useWorld = (name) => { cur = worlds[name]; };
globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document ??= { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { saveGroupMembers, loadGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
const { groupPacketJson, resetGroupActorProofCacheForTests, clearProvenKinship, GROUP_ACTOR_FIELD } =
  await import("../src/app/lib/group-actor-proof.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

async function makeDevice(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
function installIdentity(world, device, accountKey) {
  world.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
}

// ── Setup: Anna's phone is the member, her tablet sends ─────────────────────
const annaHandy = await makeDevice("Anna");
const annaTablet = await makeDevice("Anna");
const ben = await makeDevice("Ben");
const annaAccount = await exportKeyPairAsJWK(await generateIdentityKeyPair());

useWorld("annaTablet");
installIdentity(worlds.annaTablet, annaHandy, annaAccount);
const annaHandyCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.annaTablet.delete("aregoland_account_key_cert");
installIdentity(worlds.annaTablet, annaTablet, annaAccount);
const annaTabletCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.annaTablet.set("aregoland_account_devices", JSON.stringify({
  [annaHandy.deviceId]: { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: annaHandyCert },
  [annaTablet.deviceId]: { deviceId: annaTablet.deviceId, publicKeyJwk: annaTablet.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: annaTabletCert },
}));

const GROUP = "group-3004l3";
const members = [
  { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
];
for (const w of ["annaTablet", "ben"]) { useWorld(w); saveGroupMembers(GROUP, members); }
useWorld("ben");
installIdentity(worlds.ben, ben, await exportKeyPairAsJWK(await generateIdentityKeyPair()));

/** The frames of one attachment as Anna's tablet sends them (start stamped). */
async function framesOf(attachmentId, stamp, tamper) {
  useWorld("annaTablet");
  resetGroupActorProofCacheForTests();
  const start = { _t: "attachment_start", attachmentId, senderDeviceId: annaTablet.deviceId, mime: "image/png", groupId: GROUP, totalChunks: 2 };
  let startText = stamp ? await groupPacketJson(start, GROUP) : JSON.stringify(start);
  if (tamper) {
    const o = JSON.parse(startText);
    const sig = o[GROUP_ACTOR_FIELD].sig;
    o[GROUP_ACTOR_FIELD].sig = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    startText = JSON.stringify(o);
  }
  useWorld("ben");
  return [
    { text: startText, innerMsg: { t: "attachment_start" } },
    { text: JSON.stringify({ _t: "attachment_chunk", attachmentId, idx: 0, data: "data:image/png;base64,AA" }), innerMsg: { t: "attachment_chunk" } },
    { text: JSON.stringify({ _t: "attachment_chunk", attachmentId, idx: 1, data: "AA" }), innerMsg: { t: "attachment_chunk" } },
  ];
}

/** Ben's real manager on a line to Anna's tablet; returns what got filed. */
async function receive(frames, label) {
  useWorld("ben");
  clearProvenKinship(); // a fresh start: the binding is in memory only
  const m = new P2PManager();
  const filed = [];
  // The app's membership rule (`attachmentSenderAdmitted`, group scope).
  m.onAttachmentAdmit((_roomId, head) => loadGroupMembers(head.groupId).some(
    (mm) => mm.deviceId === head.senderDeviceId || isSenderAccountProven(mm.deviceId, head.senderDeviceId),
  ));
  m.onAttachment((_roomId, info) => { filed.push(info); return { filed: true }; });
  m.decryptForConn = async (_c, data) => data;
  const c = { roomId: "raum-anna-tablet", sessionKey: {}, signalSession: null, destroyed: false };
  const ch = { send() {}, close() {} };
  m.bindChannel(c, ch);
  for (const f of frames) ch.onmessage({ data: f });
  for (let i = 0; i < 50 && c.rxChain; i++) await c.rxChain;
  await new Promise((r) => setTimeout(r, 20));
  return { filed, buffers: m.attachmentBuffers.size, label };
}

const ATT = (n) => `att-${String(n).padStart(20, "0")}`;

// ── 1. valid proof in the start frame → filed ───────────────────────────────
{
  const r = await receive(await framesOf(ATT(1), true, false));
  ok(r.filed.length === 1 && r.filed[0].dataUrl === "data:image/png;base64,AAAA" && r.filed[0].senderDeviceId === annaTablet.deviceId,
    `1 the first attachment of Anna's tablet, proof in its start frame, is filed (${r.filed.length}x)`);
}

// ── 2. no proof → refused ───────────────────────────────────────────────────
{
  const r = await receive(await framesOf(ATT(2), false, false));
  ok(r.filed.length === 0 && r.buffers === 0, "2 without a proof the head is refused — no buffer, nothing filed");
}

// ── 3. forged proof → refused ───────────────────────────────────────────────
{
  const r = await receive(await framesOf(ATT(3), true, true));
  ok(r.filed.length === 0 && r.buffers === 0, "3 a proof whose signature fails records nothing — the head is refused");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
